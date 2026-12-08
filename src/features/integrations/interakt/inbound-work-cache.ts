import 'server-only';
import { revalidatePath, revalidateTag } from 'next/cache';

/** The caller must resolve organization and role before choosing cached data. */
export function inboundWorkCacheTag(organizationId: string) {
  return 'stark-inbound-work:' + organizationId;
}

/** Keep the current inbox and every surface that counts that queue in sync after a Setu action. */
export function revalidateInboundWork(organizationId: string) {
  revalidateTag(inboundWorkCacheTag(organizationId));
  revalidatePath('/leads/inbound');
}
