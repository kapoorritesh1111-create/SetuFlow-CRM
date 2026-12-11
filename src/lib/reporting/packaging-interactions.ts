import { recordedCustomerWhatsAppMessage, recordedInboundOperatorReply, type InboundActionMessage } from '@/features/integrations/interakt/actionable-queue';
import type { PackagingTrendBucket } from './packaging-trends';

export type LoggedCall = { id: string; organization_id: string; sent_at: string; disposition: string | null };
type Metric = 'received' | 'sent' | 'attempts' | 'connected' | 'unanswered';
export type InteractionTotals = Record<Metric, number | null>;
export type InteractionActivity = { totals: InteractionTotals; points: (InteractionTotals & { label: string })[] };

export function summarizeCustomerInteractions(
  organizationId: string,
  buckets: readonly PackagingTrendBucket[],
  incoming: readonly InboundActionMessage[] | null,
  outgoing: readonly InboundActionMessage[] | null,
  calls: readonly LoggedCall[] | null,
): InteractionActivity {
  const messages = (rows: readonly InboundActionMessage[] | null, pick: typeof recordedCustomerWhatsAppMessage) => {
    if (rows === null) return null;
    const unique = new Map<string, number>();
    for (const row of rows) {
      if (row.organization_id !== organizationId) continue;
      const event = pick(row);
      if (!event) continue;
      const time = Date.parse(event.at);
      unique.set(event.messageId, Math.min(time, unique.get(event.messageId) ?? time));
    }
    return [...unique.values()];
  };
  const scopedCalls = calls === null ? null : [...new Map(calls.filter(call => call.organization_id === organizationId)
    .map(call => [call.id, call] as const)).values()];
  const callTimes = (outcome?: string) => scopedCalls?.filter(call => outcome === undefined || call.disposition?.trim().toLowerCase() === outcome)
    .flatMap(call => {
      const time = Date.parse(call.sent_at);
      return Number.isFinite(time) ? [time] : [];
    }) ?? null;
  // The source stores one scoped row per provider ID and preserves the original
  // app send time even as delivery/read receipts arrive. Bucket that timestamp.
  const series = {
    received: messages(incoming, recordedCustomerWhatsAppMessage),
    sent: messages(outgoing, recordedInboundOperatorReply),
    attempts: callTimes(),
    connected: callTimes('connected'),
    unanswered: callTimes('no answer'),
  };
  const points = buckets.map(bucket => {
    const from = Date.parse(bucket.current.startUtc);
    const to = Date.parse(bucket.current.endUtc);
    const count = (times: number[] | null) => times?.filter(at => at >= from && at < to).length ?? null;
    return { label: bucket.label, received: count(series.received), sent: count(series.sent),
      attempts: count(series.attempts), connected: count(series.connected), unanswered: count(series.unanswered) };
  });
  const total = (key: Metric) => series[key] === null ? null : points.reduce((sum, point) => sum + (point[key] ?? 0), 0);
  return { points, totals: { received: total('received'), sent: total('sent'),
    attempts: total('attempts'), connected: total('connected'), unanswered: total('unanswered') } };
}
