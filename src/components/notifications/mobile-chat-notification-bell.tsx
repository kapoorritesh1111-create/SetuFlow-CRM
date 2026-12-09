'use client';

import Link from 'next/link';
import { SetuIcon } from '@/components/ui/setu-icon';
import { useChatUnread } from './chat-unread-state';

export function MobileChatNotificationBell({ organizationId, userId }: { organizationId: string; userId?: string }) {
  const unread = useChatUnread(organizationId, userId ?? '');
  return (
    <Link href={unread ? '/mobile/notifications?group=chat' : '/mobile/notifications'}
      prefetch={false}
      aria-label={unread ? `Open notifications, ${unread} unread Chat message${unread === 1 ? '' : 's'}` : 'Open notifications'}
      title="Notifications"
      className="relative grid h-11 w-11 shrink-0 place-items-center rounded-2xl border border-white/10 bg-white/10 text-white transition hover:bg-white/15 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white">
      <SetuIcon name="bell" className="h-5 w-5" />
      {unread > 0 ? <span aria-hidden="true" className="absolute -right-1 -top-1 grid min-h-5 min-w-5 place-items-center rounded-full bg-red-600 px-1 text-[10px] font-bold leading-none text-white ring-2 ring-slate-900">{unread > 99 ? '99+' : unread}</span> : null}
    </Link>
  );
}
