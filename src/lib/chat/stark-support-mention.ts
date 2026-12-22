import type { ChatAdmin } from './api-helpers';

const STARK_ORG = 'b97913cb-3b95-4247-8ced-ffdc0d392d2a';
const CHANNELS = new Set(['general', 'sales', 'orders']);
export const STARK_SUPPORT_CHAT_ACCOUNTS = [
  'a4328a92-6b99-4168-80e1-c4d995d24259', // Support
  '180afa12-6ff6-4e16-b8d1-04b13e508970', // Ritesh
];

export function offersStarkSupportGroup(organizationId: string, conversation: {
  conversation_type?: string | null;
  channel_key?: string | null;
  entity_type?: string | null;
  archived_at?: string | null;
} | null | undefined) {
  return organizationId === STARK_ORG && conversation?.conversation_type === 'channel'
    && !conversation.entity_type && !conversation.archived_at && CHANNELS.has(conversation.channel_key ?? '');
}

export async function resolveStarkSupportRecipients(admin: ChatAdmin, organizationId: string, actorId: string, participants: readonly { user_id: string | null }[]) {
  if (organizationId !== STARK_ORG) return null;
  const { data, error } = await admin.from('organization_members').select('user_id')
    .eq('organization_id', organizationId).eq('is_active', true).eq('is_internal_support', true)
    .in('user_id', STARK_SUPPORT_CHAT_ACCOUNTS);
  if (error || !data) return null;
  const active = new Set(data.map(({ user_id }) => user_id));
  const visible = new Set([actorId, ...participants.map(({ user_id }) => user_id)]);
  if (!STARK_SUPPORT_CHAT_ACCOUNTS.every((id) => active.has(id) && visible.has(id))) return null;
  return STARK_SUPPORT_CHAT_ACCOUNTS.filter((id) => id !== actorId);
}
