'use client';

import { useEffect, useRef, type ReactNode } from 'react';

export function InboundThreadScroll({ conversationKey, messageCount, children }: { conversationKey: string; messageCount: number; children: ReactNode }) {
  const viewport = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const panel = viewport.current;
    if (panel) panel.scrollTop = panel.scrollHeight;
  }, [conversationKey, messageCount]);

  return <div ref={viewport} tabIndex={0} role="region" aria-label="Conversation messages"
    className="max-h-[21dvh] min-h-24 md:max-h-[min(40dvh,25rem)] space-y-2 overflow-y-auto rounded-card border border-line bg-surface-2 p-3">
    {children}
  </div>;
}
