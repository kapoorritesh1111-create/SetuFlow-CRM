'use client';

import { useEffect, useRef, useState } from 'react';

type PrivateFile = { id: string; createdAt: string };
type Transcript = { id: string; lines: { speaker: string; text: string; startMs?:number; endMs?:number }[] };
type Draft = { draft: { summary: string; highlights: string[] } };

async function request<T>(payload: object, signal: AbortSignal, production=false): Promise<T> {
  const response = await fetch(production?'/api/workspace/drive/meeting-transcripts-v3':'/api/workspace/drive/meeting-transcripts', {
    method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload), cache: 'no-store', signal,
  });
  if (!response.ok) throw new Error('Private transcript access is unavailable.');
  return response.json();
}

const timestamp=(ms:number|undefined)=>Number.isFinite(ms)?new Date(ms!).toISOString().slice(11,19):'';
const actionClass = 'rounded-ctl border border-line px-3 py-2 text-sm font-medium text-content-primary disabled:opacity-60';

export function PrivateMeetings({production=false}:{production?:boolean}={}) {
  const [files, setFiles] = useState<PrivateFile[] | null>(null);
  const [selected, setSelected] = useState<Transcript | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const latest = useRef<AbortController | null>(null);

  useEffect(() => {
    const initial = new AbortController();
    request<PrivateFile[]>({ action: 'list', offset: 0 }, initial.signal,production)
      .then(value => { if (!initial.signal.aborted) setFiles(value); })
      .catch(() => { if (!initial.signal.aborted) setMessage('Could not load private transcripts.'); });
    return () => { initial.abort(); latest.current?.abort(); };
  }, [production]);

  async function run(file: string, mode?: 'summary' | 'analysis') {
    latest.current?.abort();
    const current = new AbortController();
    latest.current = current;
    setBusy(true);
    setMessage(null);
    setDraft(null);
    if (!mode) setSelected(null);
    try {
      if (mode) {
        const value = await request<Draft>({ action: 'guru-draft', objectId: file, mode }, current.signal,production);
        if (!current.signal.aborted) setDraft(value);
      } else {
        const value = await request<Transcript>({ action: 'reopen', objectId: file }, current.signal,production);
        if (!current.signal.aborted) setSelected(value);
      }
    } catch {
      if (!current.signal.aborted) {
        setSelected(null);
        setMessage(mode ? 'A Guru draft is unavailable for this meeting.' : 'This transcript could not be opened.');
      }
    } finally {
      if (!current.signal.aborted) setBusy(false);
    }
  }

  return (
    <section className="space-y-4 rounded-panel border border-line bg-surface-1 p-4" aria-label="Private transcripts">
      {message && <p role="status" className="text-sm text-content-secondary">{message}</p>}
      {files === null && !message && <p role="status">Loading private transcripts…</p>}
      {files?.length === 0 && <p>No saved transcripts yet.</p>}
      {!!files?.length && (
        <ul className="space-y-2">
          {files.map((file, index) => (
            <li key={file.id}>
              <button type="button" className={actionClass} onClick={() => void run(file.id)}>
                {new Date(file.createdAt).toLocaleString()} · Transcript {index + 1}
              </button>
            </li>
          ))}
        </ul>
      )}
      {busy && <p role="status">Working…</p>}
      {selected && (
        <article className="space-y-3 border-t border-line pt-4">
          <h2 className="font-semibold">Transcript</h2>
          <ul className="space-y-2">{selected.lines.map((line, index) => (
            <li key={index} className="break-words text-sm">{Number.isFinite(line.startMs)&&<span className="mr-2 text-content-secondary">{timestamp(line.startMs)} </span>}<strong>{line.speaker}:</strong> {line.text}</li>
          ))}</ul>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={actionClass} disabled={busy} onClick={() => void run(selected.id, 'summary')}>Draft Guru summary</button>
            <button type="button" className={actionClass} disabled={busy} onClick={() => void run(selected.id, 'analysis')}>Draft Guru analysis</button>
          </div>
          {draft && <section className="space-y-2">
            <h3 className="font-semibold">Guru draft · review before sharing</h3>
            <p className="break-words text-sm">{draft.draft.summary}</p>
            {draft.draft.highlights.length > 0 && <ul className="list-disc space-y-1 pl-5 text-sm">{draft.draft.highlights.map((item, index) => <li className="break-words" key={index}>{item}</li>)}</ul>}
          </section>}
        </article>
      )}
    </section>
  );
}
