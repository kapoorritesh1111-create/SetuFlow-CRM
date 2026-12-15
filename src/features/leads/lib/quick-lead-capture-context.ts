import type { LeadQuickCapturePrefill } from '@/features/leads/types/workspace';

type CaptureDrawer = { mode: 'quick' | 'full'; leadId: string | null };

export function getQuickLeadCaptureContext(
  capture: LeadQuickCapturePrefill | null,
  drawer: CaptureDrawer,
  leadType: '' | 'buyer' | 'supplier',
) {
  const prefill = drawer.mode === 'quick' && !drawer.leadId ? capture : null;
  const fastFieldMode = Boolean(prefill?.tradeEventId);

  return {
    prefill,
    fastFieldMode,
    // Use the captured event, not transient URL props, so the drawer is not
    // remounted with an empty form after the one-shot query is removed.
    drawerKey: JSON.stringify([prefill?.leadType ?? leadType, drawer.mode, drawer.leadId, prefill?.tradeEventId, prefill?.sourceLabel]),
  };
}

export function consumeQuickLeadLaunch(search: string): string | null {
  const params = new URLSearchParams(search);
  if (!params.has('quickLead') && !params.has('eventId')) return null;
  for (const key of ['quickLead', 'autoQuote', 'productId', 'sourceType', 'sourceLabel', 'eventId', 'dictate']) {
    params.delete(key);
  }
  return params.toString();
}
