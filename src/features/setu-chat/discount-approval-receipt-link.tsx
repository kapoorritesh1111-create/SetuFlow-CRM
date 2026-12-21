'use client';

import { requestSetuChatApproval } from '@/lib/chat/open-approval';

export function DiscountApprovalReceiptLink({ cardId, href }: { cardId: string; href: string }) {
  return <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center font-semibold underline"
    onClick={event => {
      if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      if (requestSetuChatApproval(cardId)) event.preventDefault();
    }}>Open private approval conversation</a>;
}
