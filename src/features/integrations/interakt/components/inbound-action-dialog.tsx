'use client';

import { useRef, useState, type ReactNode } from 'react';

export function InboundActionDialog({ label, children }: { label: string; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);

  return <>
    <button type="button" aria-haspopup="dialog" onClick={() => { setOpen(true); dialog.current?.showModal(); }}
      className="min-h-9 rounded-ctl border border-line px-3 py-1.5 text-small font-semibold text-content-primary hover:bg-surface-2">{label}</button>
    <dialog ref={dialog} aria-label={label} onClose={() => setOpen(false)}
      className="max-h-[85dvh] w-11/12 max-w-xl overflow-y-auto rounded-panel border border-line bg-surface p-4 text-content-primary shadow-lg backdrop:bg-slate-950/50">
      <header className="mb-4 flex items-center justify-between gap-3">
        <h3 className="text-section font-semibold">{label}</h3>
        <button type="button" onClick={() => dialog.current?.close()} className="rounded-ctl border border-line px-3 py-2 text-small font-semibold">Close</button>
      </header>
      {open ? children : null}
    </dialog>
  </>;
}
