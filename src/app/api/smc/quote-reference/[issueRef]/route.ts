import { createHash, randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createServiceRoleClient } from '@/lib/supabase/service-role';
import { ANCHOR_ISSUE, INTERNAL_ORG, MAX_BYTES, issueAllowed, readReference, selectedInternalOrg } from './reference-input';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const BUCKET = 'smc-s52-quote-reference';
const TABLE = 'smc_s52_quote_reference';
const COOKIE = 'setuflow_active_organization_id';
const FILE_NAME = 'Stark-Packmate-Approved-Quote-Layout.png';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PRIVATE_HEADERS = {
  'Cache-Control': 'private, no-store, max-age=0',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
};

type Role = { name?: string; organization_id?: string | null };
type Params = { params: { issueRef: string } };
type Service = NonNullable<ReturnType<typeof createServiceRoleClient>>;

function reply(status: number, error: string) {
  return NextResponse.json({ error }, { status, headers: PRIVATE_HEADERS });
}

async function requireInternalAdmin(request: NextRequest) {
  const authClient = await createClient();
  const { data: { user }, error: userError } = await authClient.auth.getUser();
  if (userError || !user) return { response: reply(401, 'Sign in to SETU Mission Control.') };
  if (!selectedInternalOrg(request.cookies.get(COOKIE)?.value, user.id)) {
    return { response: reply(403, 'An active SETU admin workspace is required.') };
  }
  const db = createServiceRoleClient();
  if (!db) return { response: reply(503, 'The private reference is temporarily unavailable.') };

  const { data: member, error: memberError } = await db.from('organization_members')
    .select('id').eq('organization_id', INTERNAL_ORG).eq('user_id', user.id)
    .eq('is_active', true).eq('is_internal_support', false).maybeSingle();
  if (memberError || !member?.id) return { response: reply(403, 'An active SETU admin workspace is required.') };

  const { data: grants, error: grantsError } = await db.from('user_roles')
    .select('roles(name,organization_id)').eq('organization_member_id', member.id);
  const hasAdminRole = !grantsError && (grants ?? []).some(({ roles }) => {
    const role = roles as Role | Role[] | null;
    return (Array.isArray(role) ? role : [role]).some((entry) =>
      (entry?.name === 'owner' || entry?.name === 'admin')
      && (entry.organization_id === null || entry.organization_id === INTERNAL_ORG));
  });
  if (!hasAdminRole) return { response: reply(403, 'An active SETU admin workspace is required.') };
  return { db, userId: user.id };
}

async function referenceIssueId(db: Service, issueRef: string) {
  const refs = issueRef === ANCHOR_ISSUE ? [ANCHOR_ISSUE] : [ANCHOR_ISSUE, issueRef];
  const { data, error } = await db.from('sprint_issues').select('id,issue_ref')
    .eq('organization_id', INTERNAL_ORG).eq('sprint_number', 52).in('issue_ref', refs);
  if (error || !data || data.length !== refs.length) return null;
  if (refs.some((ref) => data.filter((row) => row.issue_ref === ref).length !== 1)) return null;
  const id = data.find((row) => row.issue_ref === ANCHOR_ISSUE)?.id;
  return typeof id === 'string' && UUID_RE.test(id) ? id : null;
}

function objectPath(issueId: string, objectId: string) {
  return `${INTERNAL_ORG}/${issueId}/${objectId}.png`;
}
function digest(bytes: Buffer) {
  return createHash('sha256').update(bytes).digest('hex');
}

async function readMetadata(db: Service, issueId: string) {
  return db.from(TABLE)
    .select('object_id,size_bytes,sha256').eq('issue_id', issueId)
    .eq('organization_id', INTERNAL_ORG).eq('issue_ref', ANCHOR_ISSUE).maybeSingle();
}

// The drawer checks access and presence without downloading or exposing the asset.
export async function HEAD(request: NextRequest, { params }: Params) {
  try {
    const access = await requireInternalAdmin(request);
    if (access.response) return new NextResponse(null, { status: access.response.status, headers: PRIVATE_HEADERS });
    if (!issueAllowed(params.issueRef)) return new NextResponse(null, { status: 404, headers: PRIVATE_HEADERS });
    const issueId = await referenceIssueId(access.db, params.issueRef);
    if (!issueId) return new NextResponse(null, { status: 404, headers: PRIVATE_HEADERS });
    const { data, error } = await readMetadata(access.db, issueId);
    return new NextResponse(null, { status: error ? 503 : data ? 204 : 404, headers: PRIVATE_HEADERS });
  } catch {
    return new NextResponse(null, { status: 503, headers: PRIVATE_HEADERS });
  }
}

export async function GET(request: NextRequest, { params }: Params) {
  try {
    const access = await requireInternalAdmin(request);
    if (access.response) return access.response;
    if (!issueAllowed(params.issueRef)) return reply(404, 'Private reference not found.');
    const issueId = await referenceIssueId(access.db, params.issueRef);
    if (!issueId) return reply(404, 'Private reference not found.');

    const { data: metadata, error } = await readMetadata(access.db, issueId);
    if (error) return reply(503, 'The private reference is temporarily unavailable.');
    if (!metadata || typeof metadata.object_id !== 'string' || !UUID_RE.test(metadata.object_id)) {
      return reply(404, 'Private reference not found.');
    }

    const { data: file, error: storageError } = await access.db.storage.from(BUCKET)
      .download(objectPath(issueId, metadata.object_id));
    if (storageError || !file || file.size > MAX_BYTES || file.size !== metadata.size_bytes) {
      return reply(503, 'The private reference is temporarily unavailable.');
    }
    const bytes = await file.arrayBuffer();
    if (digest(Buffer.from(bytes)) !== metadata.sha256) return reply(503, 'The private reference is temporarily unavailable.');
    return new NextResponse(bytes, { headers: {
      ...PRIVATE_HEADERS,
      'Content-Type': 'image/png',
      'Content-Length': String(bytes.byteLength),
      'Content-Disposition': `attachment; filename="${FILE_NAME}"`,
    } });
  } catch {
    return reply(503, 'The private reference is temporarily unavailable.');
  }
}

export async function POST(request: NextRequest, { params }: Params) {
  try {
    const access = await requireInternalAdmin(request);
    if (access.response) return access.response;
    if (!issueAllowed(params.issueRef, true)) return reply(404, 'Private reference not found.');
    // Only the actual application origin may submit an authenticated upload.
    if (request.headers.get('origin') !== request.nextUrl.origin) {
      return reply(403, 'Upload from the SETU Mission Control page.');
    }

    const issueId = await referenceIssueId(access.db, ANCHOR_ISSUE);
    if (!issueId) return reply(404, 'Private reference not found.');
    const { data: existing, error } = await access.db.from(TABLE)
      .select('issue_id').eq('issue_id', issueId).eq('organization_id', INTERNAL_ORG)
      .eq('issue_ref', ANCHOR_ISSUE).maybeSingle();
    if (error) return reply(503, 'Private attachment storage is temporarily unavailable.');
    if (existing) return reply(409, 'This issue already has its approved reference.');

    const input = await readReference(request);
    if ('status' in input) return reply(input.status, 'Upload a valid PNG no larger than 1 MB.');

    const objectId = randomUUID();
    const path = objectPath(issueId, objectId);
    const bucket = access.db.storage.from(BUCKET);
    const { error: storageError } = await bucket.upload(path, input.bytes, {
      contentType: 'image/png', cacheControl: '0', upsert: false,
    });
    if (storageError) return reply(503, 'Private attachment storage is temporarily unavailable.');

    const { error: insertError } = await access.db.from(TABLE).insert({
      issue_id: issueId, organization_id: INTERNAL_ORG, issue_ref: ANCHOR_ISSUE, object_id: objectId,
      size_bytes: input.bytes.length, sha256: digest(input.bytes), uploaded_by: access.userId,
    });
    if (insertError) {
      // A database constraint failure is a definitive loser. On an uncertain
      // transport result, retain only the private object rather than deleting
      // a file whose link might have committed.
      if (['23505', '23503', '23514'].includes(insertError.code)) {
        await bucket.remove([path]).catch(() => {});
      }
      return insertError.code === '23505'
        ? reply(409, 'This issue already has its approved reference.')
        : reply(503, 'The reference attachment could not be confirmed.');
    }
    return NextResponse.json({ attached: true }, { status: 201, headers: PRIVATE_HEADERS });
  } catch {
    return reply(503, 'The reference attachment could not be confirmed.');
  }
}
