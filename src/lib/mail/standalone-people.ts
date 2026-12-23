import { normalizeIdentityEmail } from '@/lib/contacts/identity';
import { matchesPlatformSearch } from '@/lib/search/platform-search';
import { privateJson, standaloneCommunicationsAccess } from './standalone-communications';

const FIELDS = 'id,first_name,last_name,company,job_title,department,contact_role,email,phone,whatsapp_number,relationship_type,archived_at,created_at,updated_at';
const clean = (value: unknown, max = 240) => String(value ?? '').trim().slice(0, max);
const relationships = new Set(['buyer','supplier','prospect','customer','vendor','other']);
function relationship(value: unknown) { const key = clean(value, 32).toLowerCase(); return relationships.has(key) ? key : 'other'; }
function dto(row: any) {
  // No CRM enrichment, entity IDs, or other organization records.
  const fields = Object.fromEntries(FIELDS.split(',').map(key => [key,row[key]]));
  return { ...fields, links: [], candidates: [] };
}
function hasCrmIntent(body: any) { return !!(body.link || body.unlink || body.leadId || body.isPrimary === true); }
function contactValues(body: any, partial: boolean) {
  const fields: Record<string, [string,number]> = { firstName:['first_name',120],lastName:['last_name',120],company:['company',200],jobTitle:['job_title',160],department:['department',120],contactRole:['contact_role',120],phone:['phone',80],whatsappNumber:['whatsapp_number',80] };
  const values: Record<string, any> = {};
  for (const [key,[column,max]] of Object.entries(fields)) {
    if (!partial || body[key] !== undefined) values[column] = clean(body[key],max) || (column === 'first_name' || column === 'last_name' ? '' : null);
  }
  if (!partial || body.email !== undefined) values.email = normalizeIdentityEmail(body.email) || null;
  if (!partial || body.relationshipType !== undefined) values.relationship_type = relationship(body.relationshipType);
  if (partial && typeof body.archived === 'boolean') values.archived_at = body.archived ? new Date().toISOString() : null;
  return values;
}
function invalid(row: any) { return !(row.first_name || row.last_name || row.company) || !(row.email || row.phone || row.whatsapp_number); }
function duplicate(error: any) { return error?.code === '23505'; }

export async function standalonePeopleGet(request: Request) {
  const ctx = await standaloneCommunicationsAccess(request);
  if ('error' in ctx) return ctx.error;
  const {db,organizationId,userId} = ctx.access;
  const params = new URL(request.url).searchParams;
  if (params.get('lead')) return privateJson({error:'CRM contact filters are not available in SETU Mail.'},400);
  const q = clean(params.get('q'),120).toLowerCase();
  const {data,error} = await db.from('mail_personal_contacts').select(FIELDS).eq('organization_id',organizationId).eq('created_by',userId).is('archived_at',null).order('last_name',{ascending:true}).order('first_name',{ascending:true}).limit(500);
  if (error) return privateJson({error:'Unable to load People.'},503);
  const contacts=(data??[]).filter((row:any)=>matchesPlatformSearch(q,[row.first_name,row.last_name,row.company,row.job_title,row.department,row.contact_role,row.email,row.relationship_type],[row.phone,row.whatsapp_number])).map(dto);
  return privateJson({ contacts, autonomousLeadCreation:false });
}

export async function standalonePeoplePost(request: Request) {
  const ctx=await standaloneCommunicationsAccess(request);
  if ('error'in ctx) return ctx.error;
  const {db,organizationId,userId}=ctx.access;
  const body=await request.json().catch(()=>({}));
  if (hasCrmIntent(body)) return privateJson({error:'CRM relationships are not available in SETU Mail.'},400);
  const values=contactValues(body,false);
  if (invalid(values)) return privateJson({error:'Add a name or company and an email or phone number.'},400);
  const {data,error}=await db.from('mail_personal_contacts').insert({...values,organization_id:organizationId,created_by:userId}).select(FIELDS).single();
  if (error || !data) return privateJson({error:duplicate(error)?'A contact with this email already exists.':'Unable to create Contact.'},duplicate(error)?409:503);
  return privateJson({contact:dto(data),leadCreated:false},201);
}

export async function standalonePeoplePatch(request: Request, id: string) {
  const ctx=await standaloneCommunicationsAccess(request);
  if ('error'in ctx) return ctx.error;
  const {db,organizationId,userId}=ctx.access;
  const body=await request.json().catch(()=>({}));
  if(hasCrmIntent(body))return privateJson({error:'CRM relationships are not available in SETU Mail.'},400);
  const {data:existing,error:readError}=await db.from('mail_personal_contacts').select(FIELDS).eq('organization_id',organizationId).eq('created_by',userId).eq('id',id).maybeSingle();
  if(readError)return privateJson({error:'Unable to verify contact.'},503);
  if(!existing)return privateJson({error:'Contact not found.'},404);
  const values=contactValues(body,true);
  if(!Object.keys(values).length||invalid({...existing,...values}))return privateJson({error:'Add a name or company and an email or phone number.'},400);
  const {data,error}=await db.from('mail_personal_contacts').update(values).eq('organization_id',organizationId).eq('created_by',userId).eq('id',id).select(FIELDS).maybeSingle();
  if(error||!data)return privateJson({error:duplicate(error)?'A contact with this email already exists.':'Unable to update Contact.'},duplicate(error)?409:error?503:404);
  return privateJson({contact:dto(data),leadCreated:false});
}

export async function standalonePeopleArchive(request: Request, id: string) {
  const ctx=await standaloneCommunicationsAccess(request);
  if ('error'in ctx) return ctx.error;
  const {db,organizationId,userId}=ctx.access;
  const {data,error}=await db.from('mail_personal_contacts').update({archived_at:new Date().toISOString()}).eq('organization_id',organizationId).eq('created_by',userId).eq('id',id).select('id').maybeSingle();
  if(error||!data)return privateJson({error:'Unable to archive Contact.'},error?503:404);
  return privateJson({ok:true,archived:true});
}
