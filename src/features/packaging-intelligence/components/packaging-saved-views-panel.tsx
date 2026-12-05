'use client';

import Link from 'next/link';
import React, { useState } from 'react';
import { createPackagingSavedView, deletePackagingSavedView, listPackagingSavedViews } from '@/lib/reporting/packaging-saved-view-actions';
import {
  PACKAGING_SAVED_VIEW_LABELS, type ListPackagingSavedViewsResult, type PackagingSavedViewLabel,
  type PackagingSavedViewVisibility,
} from '@/lib/reporting/packaging-saved-views';

export function PackagingSavedViewsPanel({ href }: { href: string }) {
  const [views, setViews] = useState<ListPackagingSavedViewsResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [labelKey, setLabelKey] = useState<PackagingSavedViewLabel>('weekly_review');
  const [visibility, setVisibility] = useState<PackagingSavedViewVisibility>('private');
  const refresh = async () => setViews(await listPackagingSavedViews());
  const perform = async (run: () => Promise<void>) => {
    setBusy(true);
    setNotice('');
    try { await run(); } catch { setNotice('Saved views are unavailable. Try again later.'); } finally { setBusy(false); }
  };
  return <details className="rounded-panel border border-line bg-surface p-4" onToggle={event => {
    if (event.currentTarget.open && !views && !busy) void perform(refresh);
  }}>
    <summary className="cursor-pointer text-body font-semibold">Saved reports</summary>
    <p className="mt-2 text-small text-content-secondary">Save the date range, provider, recorded status and section. Customer, employee, product and CRM stage identifiers are not saved.</p>
    {!views?.ok ? <p className="mt-2 text-small text-content-muted">{busy ? 'Loading saved reports…' : views ? 'Workspace saved reports are not available here yet.' : ''}</p> : <>
      <form className="mt-3 flex flex-wrap items-end gap-3" onSubmit={event => {
        event.preventDefault();
        void perform(async () => {
          const result = await createPackagingSavedView({ href, labelKey, visibility });
          setNotice(result.ok ? 'Report view saved.' : result.reason === 'duplicate' ? 'A view with this label is already saved for this audience.' : 'The view could not be saved.');
          if (result.ok) await refresh();
        });
      }}>
        <label className="grid gap-1 text-small">View name
          <select className="min-h-11 rounded-ctl border border-line px-2" value={labelKey} onChange={e => setLabelKey(e.target.value as PackagingSavedViewLabel)}>
            {Object.entries(PACKAGING_SAVED_VIEW_LABELS).map(([key, title]) => <option key={key} value={key}>{title}</option>)}
          </select>
        </label>
        {views.canShare ? <label className="grid gap-1 text-small">Visibility
          <select className="min-h-11 rounded-ctl border border-line px-2" value={visibility} onChange={e => setVisibility(e.target.value as PackagingSavedViewVisibility)}>
            <option value="private">Only me</option><option value="organization">Owners and admins in this workspace</option>
          </select>
        </label> : null}
        <button className="min-h-11 rounded-ctl bg-brand-700 px-3 text-small font-semibold text-white disabled:opacity-60" type="submit" disabled={busy}>Save report</button>
      </form>
      {views.views.length ? <ul className="mt-3 divide-y divide-line">{views.views.map(view => <li key={view.id} className="flex flex-wrap items-center gap-3 py-2 text-small">
        <Link className="font-semibold text-brand-700" href={view.href}>{view.title}</Link>
        <span className="text-content-secondary">{view.visibility === 'private' ? 'Private' : 'Shared'}</span>
        {view.canDelete ? <button type="button" disabled={busy} className="rounded-ctl px-2 py-1 font-semibold" aria-label={'Remove ' + view.title} onClick={() => {
          void perform(async () => {
            const result = await deletePackagingSavedView(view.id);
            setNotice(result.ok ? 'Saved view removed.' : 'The saved view could not be removed.');
            if (result.ok) await refresh();
          });
        }}>Remove</button> : null}
      </li>)}</ul> : <p className="mt-3 text-small text-content-muted">No workspace views saved yet.</p>}
    </>}
    {notice ? <p role="status" className="mt-2 text-small">{notice}</p> : null}
  </details>;
}
