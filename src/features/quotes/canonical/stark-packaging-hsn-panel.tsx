'use client';

import { useState } from 'react';
import type { FormEvent } from 'react';
import type { StarkHsnCandidate } from '@/lib/quotes/stark-item-identity';

type Row = { lineId:string; identityToken:string; label:string; itemCode:string; reusable:boolean; hsn:string|null; supportedHeading:string; candidates:StarkHsnCandidate[] };
type Result = { canApprove:boolean; available:boolean; searchUrl:string; lines:Row[] };

export default function StarkPackagingHsnPanel({quoteId}:{quoteId:string}) {
  const [data,setData] = useState<Result|null>(null);
  const [busy,setBusy] = useState(false);
  const [notice,setNotice] = useState('');
  const url = '/api/setu-guru/packaging-hsn/' + encodeURIComponent(quoteId);

  async function fetchResearch():Promise<Result> {
    const response = await fetch(url,{cache:'no-store'});
    const body = await response.json();
    if (!response.ok) throw new Error(body.error || 'Could not load packaging codes.');
    return body as Result;
  }
  async function research() {
    setBusy(true);setNotice('');
    try {setData(await fetchResearch());}
    catch(error) {setNotice(error instanceof Error ? error.message : 'Could not load packaging codes.');}
    finally {setBusy(false);}
  }
  async function approve(event:FormEvent<HTMLFormElement>,row:Row) {
    event.preventDefault();
    const f = new FormData(event.currentTarget);
    setBusy(true);setNotice('');
    try {
      const response = await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({lineId:row.lineId,itemCode:row.itemCode,identityToken:row.identityToken,hsn:f.get('hsn'),confirmed:f.get('verified')==='on'})});
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not approve HSN.');
      setData(await fetchResearch());
      setNotice('HSN saved. It will appear on the next PDF export or new issue, not on already-issued PDFs.');
    } catch(error) {setNotice(error instanceof Error ? error.message : 'Could not approve HSN.');}
    finally {setBusy(false);}
  }
  return <div className="mt-4 rounded-2xl border border-emerald-200 bg-emerald-50 p-4">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h3 className="font-bold text-slate-900">Setu Guru · Item codes &amp; HSN</h3>
        <p className="text-sm text-slate-700">Saved item codes take priority. Guru fills verified HSN matches automatically. If an HSN is missing, the quotation leaves that cell blank. Verify the code separately for tax invoicing where required.</p></div>
      <button type="button" onClick={()=>void research()} disabled={busy}
        className="rounded-xl bg-white px-3 py-2 text-sm font-bold text-emerald-800 border border-emerald-200 disabled:opacity-50">
        {busy ? 'Checking…' : data ? 'Refresh codes' : 'Find item codes & HSN'}
      </button>
    </div>
    <p role="status" className="mt-1 text-sm text-slate-800">{notice}</p>
    {data && <div className="mt-2 space-y-3">
      <a href={data.searchUrl} target="_blank" rel="noreferrer" className="text-sm underline text-emerald-900">Search the official GST HSN directory</a>
      {!data.lines.length && <p className="text-sm text-slate-700">Save a priced packaging line first.</p>}
      {!data.available && <p className="text-sm text-slate-700">The HSN review registry is unavailable. No new code can be approved right now.</p>}
      {data.lines.map(row=><article key={row.lineId} className="rounded-xl border border-emerald-100 bg-white px-3 py-2">
        <p className="font-bold text-slate-900">{row.label}</p>
        <p className="text-sm text-slate-700">Item code: <strong>{row.itemCode||'Add size'}</strong> · HSN: <strong>{row.hsn || (row.supportedHeading ? row.supportedHeading + ' (heading only)' : 'Unverified')}</strong></p>
        {!row.hsn && <>
          {!row.candidates.length && <p className="text-sm text-slate-600">No reliable match from the saved specifications. Check the material and form in the official directory.</p>}
          {row.candidates.map(c=><p key={c.heading} className="mt-1 text-sm text-slate-700">
            <a href={c.url} target="_blank" rel="noreferrer" className="font-bold underline">{c.heading}</a> · {c.basis}</p>)}
          {data.canApprove && <form onSubmit={e=>void approve(e,row)} className="mt-2 flex flex-wrap items-end gap-3">
            <label className="text-sm font-semibold">Verified HSN
              <input name="hsn" inputMode="numeric" required maxLength={12} className="ml-2 w-28 rounded border border-slate-300 px-2 py-1" /></label>
            <label className="text-sm"><input name="verified" type="checkbox" required /> I verified the full code for this product.</label>
            <button type="submit" disabled={busy} className="rounded-lg bg-emerald-700 px-2 py-1 text-sm font-bold text-white disabled:opacity-50">Approve code</button>
          </form>}
          {!data.canApprove && data.available && <p className="mt-1 text-sm text-slate-600">A Stark Packmate owner or admin can approve the code.</p>}
        </>}
      </article>)}
    </div>}
  </div>;
}
