'use client';

import React, { useEffect, useState, type FormEvent } from 'react';
import { Bookmark, Link2, Trash2 } from 'lucide-react';
import { workspaceFieldSurfaceClass, workspaceInsetClass, workspaceSecondaryButtonClass } from '@/components/ui/workspace-surfaces';
import { PACKAGING_COMPARISONS, PACKAGING_DATE_PRESETS } from '@/lib/reporting/packaging-dates';
import { PACKAGING_REPORT_QUERY_KEYS } from '@/lib/reporting/packaging-request';
import { PACKAGING_KPI_KEYS } from '@/lib/reporting/packaging-kpis';

const allowedRoutes = new Set(['/dashboard', '/dashboard/analytics', '/reports', '/mobile/owner']);
const presetValues = new Set<string>(PACKAGING_DATE_PRESETS);
const comparisonValues = new Set<string>(PACKAGING_COMPARISONS);
const metricValues = new Set<string>(PACKAGING_KPI_KEYS);
const sectionValues = new Set(['commercial', 'pipeline', 'operations', 'evidence']);
const evidenceValues = new Set(['inquiries', 'leads', 'quotes']);
const bookmarkKeys = [...PACKAGING_REPORT_QUERY_KEYS, 'biMetric', 'biSection', 'biEvidence'] as const;
const localOrigin = 'https://setuflow-bookmarks.invalid';
const maxSavedViews = 12;
const maxNameLength = 48;

export type PackagingViewBookmark = { name: string; href: string };

function dateValue(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

function allowedValue(key: (typeof bookmarkKeys)[number], value: string): boolean {
  if (key === 'biPeriod') return presetValues.has(value);
  if (key === 'biCompare') return comparisonValues.has(value);
  if (key === 'biMetric') return metricValues.has(value);
  if (key === 'biSection') return sectionValues.has(value);
  if (key === 'biEvidence') return evidenceValues.has(value);
  return dateValue(value);
}

/** Keep only a canonical same-origin app path and typed aggregate report controls. */
export function sanitizePackagingBookmarkHref(input: string, origin = localOrigin): string | null {
  if (typeof input !== 'string' || input.length === 0 || input.length > 1024 || /[\\\u0000-\u0020\u007f]/.test(input)) return null;
  if (!input.startsWith('/') && !/^https?:\/\//i.test(input)) return null;
  if (input.startsWith('//')) return null;
  let url: URL;
  try {
    const base = new URL(origin);
    if (base.protocol !== 'http:' && base.protocol !== 'https:') return null;
    url = new URL(input, base);
    if (url.origin !== base.origin || url.username || url.password || !allowedRoutes.has(url.pathname)) return null;
  } catch {
    return null;
  }
  const params = new URLSearchParams();
  for (const key of bookmarkKeys) {
    const values = url.searchParams.getAll(key);
    // Multiple values are ambiguous; never save a different value than was selected.
    if (values.length > 1 || (values[0] && !allowedValue(key, values[0]))) return null;
    if (values[0]) params.set(key, values[0]);
  }
  if (url.pathname === '/dashboard' || url.pathname === '/mobile/owner') params.delete('biSection');
  if (params.get('biSection') !== 'evidence') params.delete('biEvidence');
  const query = params.toString();
  return url.pathname + (query ? `?${query}` : '');
}

export function normalizePackagingBookmarkName(input: string): string | null {
  if (typeof input !== 'string' || /[\p{Cc}\p{Cf}]/u.test(input)) return null;
  const name = input.normalize('NFC').trim().replace(/\s+/gu, ' ');
  if (name.length === 0 || name.length > maxNameLength ||
      !/^[\p{L}\p{N}][\p{L}\p{M}\p{N} .&'’()–-]*$/u.test(name) ||
      /(?:\d[ .()-]*){7,}/u.test(name)) return null;
  return name;
}

export function parseStoredPackagingBookmarks(raw: string | null): PackagingViewBookmark[] {
  if (!raw || raw.length > 16_384) return [];
  try {
    const entries: unknown = JSON.parse(raw);
    if (!Array.isArray(entries)) return [];
    const seen = new Set<string>();
    const views: PackagingViewBookmark[] = [];
    for (const entry of entries) {
      if (!entry || typeof entry !== 'object' || typeof entry.name !== 'string' || typeof entry.href !== 'string') continue;
      // Storage entries are always relative, including when manually edited.
      if (!entry.href.startsWith('/')) continue;
      const name = normalizePackagingBookmarkName(entry.name);
      const href = sanitizePackagingBookmarkHref(entry.href);
      if (!name || !href || seen.has(name.toLowerCase())) continue;
      seen.add(name.toLowerCase());
      views.push({ name, href });
      if (views.length >= maxSavedViews) break;
    }
    return views;
  } catch {
    return [];
  }
}

export async function packagingViewStorageKey(ownerKey: string): Promise<string | null> {
  if (!ownerKey || ownerKey.length > 256 || !globalThis.crypto?.subtle) return null;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`packaging-saved-views:v1:${ownerKey}`));
  const hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
  return `setuflow.packaging.saved-views.v1:${hash}`;
}

type StorageState =
  | { owner: string; status: 'ready'; key: string; views: PackagingViewBookmark[] }
  | { owner: string; status: 'unavailable' };

const button = `${workspaceSecondaryButtonClass} inline-flex min-h-11 items-center justify-center gap-1.5 rounded-ctl px-3 text-small font-medium disabled:cursor-not-allowed disabled:opacity-60`;
const field = `${workspaceFieldSurfaceClass} min-h-11 rounded-ctl border px-3 text-small`;

export function PackagingViewBookmarks({ ownerKey, currentHref }: { ownerKey: string; currentHref: string }) {
  const [storage, setStorage] = useState<StorageState | null>(null);
  const [name, setName] = useState('');
  const [notice, setNotice] = useState('');
  const [shareHref, setShareHref] = useState('');

  useEffect(() => {
    let active = true;
    let key: string | null = null;
    const refresh = () => {
      if (!active || !key) return;
      try {
        setStorage({ owner: ownerKey, status: 'ready', key, views: parseStoredPackagingBookmarks(window.localStorage.getItem(key)) });
      } catch {
        setStorage({ owner: ownerKey, status: 'unavailable' });
      }
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === key || event.key === null) refresh();
    };
    setName('');
    setNotice('');
    setShareHref('');
    void packagingViewStorageKey(ownerKey)
      .then(resolved => {
        if (!active) return;
        key = resolved;
        if (key) { refresh(); window.addEventListener('storage', onStorage); }
        else setStorage({ owner: ownerKey, status: 'unavailable' });
      })
      .catch(() => { if (active) setStorage({ owner: ownerKey, status: 'unavailable' }); });
    return () => { active = false; window.removeEventListener('storage', onStorage); };
  }, [ownerKey]);

  // Do not briefly expose the previous account's views while the new scope loads.
  const state = storage?.owner === ownerKey ? storage : null;
  const current = state ? sanitizePackagingBookmarkHref(currentHref, window.location.origin) : null;
  const ready = state?.status === 'ready' ? state : null;
  if (!state || !current) return null;

  function modify(update: (views: PackagingViewBookmark[]) => PackagingViewBookmark[] | null) {
    if (!ready) return false;
    try {
      const actual = parseStoredPackagingBookmarks(window.localStorage.getItem(ready.key));
      const next = update(actual);
      if (!next) { setStorage({ ...ready, views: actual }); return false; }
      if (next.length) window.localStorage.setItem(ready.key, JSON.stringify(next));
      else window.localStorage.removeItem(ready.key);
      setStorage({ ...ready, views: next });
      return true;
    } catch {
      setNotice('This browser did not save the change.');
      return false;
    }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!current || !ready) return;
    const title = normalizePackagingBookmarkName(name);
    if (!title) { setNotice('Enter a short report name without contact information.'); return; }
    const saved = modify(views => {
      if (views.some(view => view.name.toLowerCase() === title.toLowerCase())) {
        setNotice('That name is already saved. Choose another name.'); return null;
      }
      if (views.length >= maxSavedViews) {
        setNotice('Remove a saved view before saving another.'); return null;
      }
      return [...views, { name: title, href: current }];
    });
    if (saved) { setName(''); setNotice('View saved on this device.'); }
  }

  function remove(title: string) {
    const selected = title.toLowerCase();
    if (modify(views => views.filter(view => view.name.toLowerCase() !== selected))) setNotice('Saved view removed.');
  }

  async function copy(href: string) {
    const safe = sanitizePackagingBookmarkHref(href, window.location.origin);
    if (!safe) return;
    const value = new URL(safe, window.location.origin).toString();
    try {
      await navigator.clipboard.writeText(value);
      setShareHref('');
      setNotice('Link copied. It does not grant access to the report.');
    } catch {
      setShareHref(value);
      setNotice('Clipboard unavailable. Copy the link from the field below.');
    }
  }

  return (
    <details className={`${workspaceInsetClass} px-3`}>
      <summary className="min-h-11 cursor-pointer rounded-ctl py-3 text-small font-semibold text-content-primary focus-visible:shadow-focus-ring focus-visible:outline-none">
        <Bookmark className="mr-1.5 inline h-4 w-4 text-brand-700" aria-hidden="true" /> Saved on this device
      </summary>
      <div className="space-y-3 pb-3">
        <p className="text-small text-content-secondary">Save a short label, date filters, and report section in this browser. Avoid customer or employee names. Links do not include report data or grant access.</p>
        {ready ? (
          <>
            <form onSubmit={save} className="flex flex-wrap items-end gap-2">
              <label className="grid min-w-0 flex-1 gap-1 text-small text-content-secondary">View name
                <input className={field} value={name} onChange={event => setName(event.target.value)} autoComplete="off" required maxLength={maxNameLength} placeholder="Weekly review" />
              </label>
              <button type="submit" className={button} disabled={ready.views.length >= maxSavedViews}>Save current view</button>
            </form>
            {ready.views.length >= maxSavedViews && <p className="text-small text-content-muted">{maxSavedViews} views saved. Remove one to save another.</p>}
            {ready.views.length > 0 ? (
              <ul className="divide-y divide-line border-t border-line" aria-label="Saved reporting views">
                {ready.views.map(view => (
                  <li key={view.name} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <a href={view.href} className="flex min-h-11 max-w-full items-center break-words rounded-ctl px-2 text-small font-semibold text-brand-700 focus-visible:shadow-focus-ring focus-visible:outline-none">
                      {view.name}<span className="sr-only"> (open saved view)</span>
                    </a>
                    <div className="flex gap-2">
                      <button type="button" className={button} aria-label={`Copy link for ${view.name}`} onClick={() => void copy(view.href)}><Link2 className="h-4 w-4" aria-hidden="true" />Copy</button>
                      <button type="button" className={button} aria-label={`Remove ${view.name}`} onClick={() => remove(view.name)}><Trash2 className="h-4 w-4" aria-hidden="true" />Remove</button>
                    </div>
                  </li>
                ))}
              </ul>
            ) : <p className="text-small text-content-muted">No saved views on this device.</p>}
          </>
        ) : <p className="text-small text-content-muted">This browser cannot save views. You can still copy the current link.</p>}
        <button type="button" className={button} onClick={() => void copy(current)}><Link2 className="h-4 w-4" aria-hidden="true" />Copy current filters</button>
        {shareHref && <label className="grid gap-1 text-small text-content-secondary">Report link<input className={field} readOnly value={shareHref} onFocus={event => event.currentTarget.select()} /></label>}
        <p role="status" className="text-small text-content-muted">{notice}</p>
      </div>
    </details>
  );
}
