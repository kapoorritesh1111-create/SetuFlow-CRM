import type { InteraktFetchFilters, NormalizedInteraktContact } from '@/features/integrations/interakt/types';

export const orgId = 'b97913cb-3b95-4247-8ced-ffdc0d392d2a';
export const intakeId = '1afc2ce2-bcd2-45ae-a76a-ab4437599a0a';
const exactContactId = '9939271c-7e1f-4684-a8c2-ca60995b5503';

type LookupResult = 'owner-present' | 'owner-name-only' | 'owner-not-returned' | 'contact-not-returned' | 'incomplete' | 'not-pending' | 'unavailable';
type StagedContact = {
  id: string; external_contact_id: string | null; source_created_at: string | null;
  interakt_assignee_name: string | null; setu_assigned_name: string | null;
  setu_assigned_email: string | null; setu_assignment_origin: string | null;
};
type Lookup = (filters: InteraktFetchFilters) => Promise<{contacts: Pick<NormalizedInteraktContact, 'externalContactId' | 'traits'>[]; hasNextPage: boolean}>;

function ownerEvidence(traits: Record<string, unknown>): LookupResult {
  const field = traits.chat_assignee;
  if (!field || typeof field !== 'object' || Array.isArray(field)) return 'owner-not-returned';
  const actor = field as Record<string, unknown>;
  const email = actor.email;
  if (typeof email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return 'owner-present';
  if ([actor.first_name, actor.last_name, actor.name].some(v => typeof v === 'string' && v.trim())) return 'owner-name-only';
  return 'owner-not-returned';
}

export async function runOneContactLookup(row: StagedContact | null, fetchContacts: Lookup): Promise<LookupResult> {
  if (!row || row.id !== intakeId || row.external_contact_id !== exactContactId
      || row.interakt_assignee_name || row.setu_assigned_name || row.setu_assigned_email || row.setu_assignment_origin) return 'not-pending';
  const ts = row.source_created_at ? Date.parse(row.source_created_at) : NaN;
  if (!Number.isFinite(ts)) return 'unavailable';
  const createdAfter = new Date(ts - 30_000).toISOString();
  const createdBefore = new Date(ts + 30_000).toISOString();
  const limit = 25;
  try {
    // In each bounded page, ignore every unrelated contact.
    const matches: LookupResult[] = [];
    for (let page = 0; page < 2; page++) {
      const result = await fetchContacts({createdAfter, createdBefore, limit, offset: page * limit});
      for (const contact of result.contacts) {
        if (contact.externalContactId === exactContactId) matches.push(ownerEvidence(contact.traits));
      }
      if (!result.hasNextPage && result.contacts.length < limit) {
        if (matches.length !== 1) return matches.length ? 'incomplete' : 'contact-not-returned';
        return matches[0];
      }
      if (result.contacts.length === 0 && result.hasNextPage) return 'incomplete';
    }
    return 'incomplete';
  } catch {
    // Never return or log provider payloads, credentials, errors or unrelated contacts.
    return 'unavailable';
  }
}

export function authorizeOneLookup(w: {
  organization: { id: string } | null;
  user: { id: string } | null;
  membership: {organization_id: string; user_id: string; is_active: boolean | null; is_internal_support?: boolean | null} | null;
  currentRoles: readonly string[];
}, verifySupport: (id: string) => Promise<boolean>): Promise<boolean> {
  const m = w.membership;
  if (w.organization?.id !== orgId || !w.user || !m || m.organization_id !== orgId || m.user_id !== w.user.id || m.is_active !== true) return Promise.resolve(false);
  if (m.is_internal_support === true) return verifySupport(w.user.id).catch(() => false);
  return Promise.resolve(w.currentRoles.some(r => ['owner','admin'].includes(r.toLowerCase())));
}
