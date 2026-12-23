import { NextResponse } from 'next/server';
import { getMailOnlyHost } from './mail-only-host';
import { MailAccessError, mailOrganizerContext } from './organizer-context';

/** The host policy is intentionally explicit; never infer scope from a query or client flag. */
export function isStandaloneCommunications(request: Request) {
  return Boolean(getMailOnlyHost(request.headers.get('host')));
}

export function privateJson(payload: unknown, status = 200) {
  return NextResponse.json(payload, { status, headers: { 'Cache-Control': 'private, no-store' } });
}

export async function standaloneCommunicationsAccess(request: Request, requireSend = false) {
  try {
    const access = await mailOrganizerContext(request);
    if (requireSend && !access.canSend) return { error: privateJson({ error: 'A sending mailbox is required to manage Calendar events.' }, 403) } as const;
    return { access } as const;
  } catch (error) {
    if (error instanceof MailAccessError) return { error: privateJson({ error: error.message }, error.status) } as const;
    return { error: privateJson({ error: 'Unable to verify Communications access.' }, 503) } as const;
  }
}
