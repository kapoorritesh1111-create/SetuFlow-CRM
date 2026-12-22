'use client';

import { useMemo, useRef, useState } from 'react';
import { preparePackagingQuoteCustomerShare, sendPackagingQuoteCustomerPackage } from '@/features/packaging/server/customer-review-actions';

function digits(value:string){ return String(value||'').replace(/\D/g,''); }

export default function PackagingQuoteShareControls({
  leadId,quoteId,quoteNumber,email,whatsapp,existingUrl,versionBound=false,
}:{leadId:string;quoteId:string;quoteNumber:string;email?:string|null;whatsapp?:string|null;existingUrl?:string|null;versionBound?:boolean}){
  const [pending,setPending]=useState(false);
  const inFlight=useRef(false);
  const [url,setUrl]=useState(versionBound ? '' : existingUrl??'');
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const [warning,setWarning]=useState('');
  const phone=useMemo(()=>digits(String(whatsapp??'')),[whatsapp]);

  async function run(action:()=>Promise<void>){
    if(inFlight.current)return;
    inFlight.current=true;
    setPending(true);setError('');setNotice('');setWarning('');
    try{await action();}
    catch{setError('The quote action could not be confirmed. Please check before trying again.');}
    finally{inFlight.current=false;setPending(false);}
  }

  async function ensureLink(){
    if(!versionBound&&url)return {reviewUrl:url,testOnly:false,pdfUrl:undefined};
    // The active editor can change between clicks; always resolve Stark links
    // against the current package instead of forwarding a cached legacy URL.
    if(versionBound)setUrl('');
    const response=await preparePackagingQuoteCustomerShare({leadId,quoteId});
    if(!response.ok){
      setError(response.error);
      return null;
    }
    setUrl(response.reviewUrl);
    return {reviewUrl:response.reviewUrl,testOnly:response.testOnly===true,pdfUrl:response.pdfUrl};
  }

  function copy(){
    void run(async()=>{
      const share=await ensureLink();
      if(!share)return;
      try{await navigator.clipboard.writeText(share.reviewUrl);setNotice('Customer link copied.');}
      catch{setNotice('Select and copy the customer link below.');}
    });
  }

  function downloadPdf(){
    void run(async()=>{
      const share=await ensureLink();
      if(!share)return;
      if(!share.pdfUrl){setError('The approved PDF is not available.');return;}
      const anchor=document.createElement('a');
      anchor.href=share.pdfUrl;
      anchor.download='';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
    });
  }

  function openShare(destination:'review'|'whatsapp'){
    if(inFlight.current)return;
    // Open on the user gesture to avoid popup blocking after quote preparation.
    const tab=window.open('about:blank','_blank');
    if(tab)tab.opener=null;
    void run(async()=>{
      let navigated=false;
      try{
        const share=await ensureLink();
        if(!share)return;
        const message=encodeURIComponent(`${share.testOnly?'TEST: ':''}Stark Packmate quote ${quoteNumber} is ready for review: ${share.reviewUrl}`);
        // Preview opens a TEST message draft without a live customer number.
        const recipient=share.testOnly?'':phone;
        const href=destination==='review'?share.reviewUrl:`https://wa.me/${recipient}?text=${message}`;
        if(tab){tab.location.replace(href);navigated=true;}
        else{setNotice(destination==='review'?'Open the customer link below.':`WhatsApp draft ready: ${href}`);}
      }finally{if(tab&&!navigated)tab.close();}
    });
  }

  function emailFromSetu(){
    void run(async()=>{
      if(!versionBound){
        // Preserve legacy preparation semantics for non-Stark quotes.
        const prepared=await preparePackagingQuoteCustomerShare({leadId,quoteId});
        if(!prepared.ok){setError(prepared.error??'Customer quote link could not be prepared.');return;}
        setUrl(String(prepared.reviewUrl??''));
      }else{setUrl('');}
      const response=await sendPackagingQuoteCustomerPackage({leadId,quoteId});
      if(!response.ok){setError(response.error);return;}
      setUrl(response.reviewUrl);
      setNotice(`Quote email accepted by the provider for ${response.email}.`);
      setWarning(response.warning??'');
    });
  }

  return <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <div className="text-sm font-black text-slate-950">Share customer quote</div>
        <p className="mt-1 text-xs font-semibold text-slate-500">{versionBound ? 'Download the customer PDF for the scannable Setu approval link. The draft PDF is for internal review only.' : 'Email is optional. Copy or share the secure link by WhatsApp, or email the quote from Setu.'}</p>
      </div>
      {url?<span className="rounded-full bg-emerald-100 px-3 py-1 text-[10px] font-black text-emerald-700">Customer link ready</span>:null}
    </div>
    <div className="mt-4 flex flex-wrap gap-2">
      <button type="button" disabled={pending} onClick={()=>openShare('review')} className="rounded-xl bg-slate-950 px-4 py-2.5 text-sm font-black text-white disabled:opacity-50">{pending&&!url?'Preparing…':'Open Customer View'}</button>
      <button type="button" disabled={pending} onClick={copy} className="rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-black text-slate-700 disabled:opacity-50">Copy Link</button>
      <button type="button" disabled={pending} onClick={()=>openShare('whatsapp')} className="rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-2.5 text-sm font-black text-emerald-800 disabled:opacity-50">WhatsApp</button>
      {versionBound?<button type="button" disabled={pending} onClick={downloadPdf} className="rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 disabled:opacity-50">Download customer PDF with approval QR</button>:null}
      {email?<button type="button" disabled={pending} onClick={emailFromSetu} className="rounded-xl border border-blue-300 bg-blue-50 px-4 py-2.5 text-sm font-black text-blue-700 disabled:opacity-50">Email from Setu</button>:null}
    </div>
    {url?<a href={url} target="_blank" rel="noopener noreferrer" className="mt-3 block break-all rounded-xl border border-slate-200 bg-white px-3 py-2 text-[11px] font-semibold text-slate-500 underline">{url}</a>:null}
    {notice?<div className="mt-3 text-xs font-black text-emerald-700">{notice}</div>:null}
    {warning?<div role="status" className="mt-3 text-xs font-semibold text-amber-700">{warning}</div>:null}
    {error?<div role="alert" className="mt-3 text-xs font-black text-rose-700">{error}</div>:null}
  </div>;
}
