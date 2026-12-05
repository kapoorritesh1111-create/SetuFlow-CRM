/** S52-PBI-012: separate the two follow-up workflows and use typed evidence. */
export type PackagingFollowup = {
  id: string;
  organization_id: string;
  scheduled_at: string | null;
  completed_at: string | null;
  status: string | null;
};
export function summarizePackagingFollowups(
  rows: readonly PackagingFollowup[] | null,
  organizationId: string,
  period: { startUtc: string | null; endUtc: string },
  nowUtc: string,
) {
  if (rows === null) return null;
  const floor = period.startUtc === null ? -Infinity : Date.parse(period.startUtc);
  const ceiling = Date.parse(period.endUtc);
  const now = Date.parse(nowUtc);
  if (!organizationId || !Number.isFinite(now) || !(floor <= ceiling)) throw new Error('Invalid follow-up reporting bounds.');
  const summary = { overdueNow: 0, upcomingNow: 0, completedInPeriod: 0, terminalWithoutDate: 0, unknownStatus: 0 };
  const unique = new Map<string, PackagingFollowup | null>();
  for (const row of rows) {
    if (!row.id || row.organization_id !== organizationId) continue;
    if (!unique.has(row.id)) unique.set(row.id, row);
    else if (JSON.stringify(unique.get(row.id)) !== JSON.stringify(row)) unique.set(row.id, null);
  }
  for (const row of unique.values()) {
    if (!row) { summary.unknownStatus++; continue; }
    const status = row.status?.trim().toLowerCase() ?? '';
    const due = row.scheduled_at === null ? NaN : Date.parse(row.scheduled_at);
    const done = row.completed_at === null ? NaN : Date.parse(row.completed_at);
    if (status === 'completed' || status === 'done') {
      if (done >= floor && done < ceiling && done <= now) summary.completedInPeriod++;
      if (!Number.isFinite(done)) summary.terminalWithoutDate++;
    } else if (['pending','open','scheduled','overdue'].includes(status)) {
      if (!Number.isFinite(due)) summary.unknownStatus++;
      else if (due < now) summary.overdueNow++;
      else summary.upcomingNow++;
    } else if (!['cancelled','canceled','dismissed','skipped','transferred'].includes(status)) {
      summary.unknownStatus++;
    }
  }
  return summary;
}
