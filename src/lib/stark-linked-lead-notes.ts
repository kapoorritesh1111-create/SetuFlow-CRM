export type LinkedLeadNote = { id: string; message: string; occurred_at: string; actor_user_id?: string | null };

export function mergeLeadNotes(notes: readonly LinkedLeadNote[], imported: readonly LinkedLeadNote[]) {
  // Legacy conversion copied the note without a source ID. Match one existing
  // copy per original using the exact recorded instant and text, not text alone.
  const exact = (n: LinkedLeadNote) => JSON.stringify([Date.parse(n.occurred_at) || n.occurred_at, n.message.trim()]);
  const copies = new Map<string, number>();
  notes.forEach(n => copies.set(exact(n), (copies.get(exact(n)) ?? 0) + 1));
  return [...notes, ...imported.filter(n => {
    const key = exact(n);
    const count = copies.get(key) ?? 0;
    if (count) { copies.set(key, count - 1); return false; }
    return true;
  })].sort((a,b) => Date.parse(b.occurred_at) - Date.parse(a.occurred_at));
}

/** Conversion used to copy private notes into the system summary as well.
 * Keep that source data untouched, but hide exact summaries of visible notes.
 */
export function hideRepeatedInboundNoteSummaries(source: string | null, visible: readonly LinkedLeadNote[]) {
  const lines = (source ?? '').split('\n');
  const summaries = new Set(visible.map(n => n.message.trim()).filter(t => t && !t.includes('\n')));
  const result: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i] !== 'Inbound notes:') { result.push(lines[i]); continue; }
    const remaining: string[] = [];
    while (lines[i + 1]?.startsWith('• ')) {
      const line = lines[++i];
      if (!summaries.has(line.slice(2).trim())) remaining.push(line);
    }
    if (remaining.length) result.push('Inbound notes:',...remaining);
  }
  return result.join('\n').trim();
}
