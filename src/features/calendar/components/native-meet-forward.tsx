'use client';
import {useState} from 'react';
export function NativeMeetForward({eventId,onSent}:{eventId:string;onSent?:()=>void}){
 const [open,setOpen]=useState(false),[email,setEmail]=useState(''),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
 async function send(){if(busy||!email.trim())return;setBusy(true);setMessage('');
  try{const r=await fetch('/api/workspace/calendar/meet-v3',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({operation:'forward',eventId,email:email.trim()})});const b=await r.json().catch(()=>({}));if(!r.ok)throw Error(b.error||'Attendee invitation unavailable.');
   if(b.invitation?.status==='accepted'){setMessage('Invitation sent.');setEmail('');onSent?.();}else setMessage('Attendee added, but delivery was not confirmed. Do not send a duplicate meeting.');}
  catch(e){setMessage(e instanceof Error?e.message:'Invitation could not be confirmed.');}finally{setBusy(false);}
 }
 return <div className="space-y-2"><button type="button" className="rounded-lg border border-line bg-surface-2 px-3 py-2 text-sm font-semibold text-content-primary" onClick={()=>setOpen(!open)} aria-expanded={open}>Forward invitation</button>{open?<div className="flex flex-wrap items-center gap-2"><label className="sr-only" htmlFor={'forward-'+eventId}>Attendee email</label><input id={'forward-'+eventId} type="email" value={email} onChange={e=>setEmail(e.target.value)} placeholder="Attendee email address" className="min-w-0 flex-1 rounded-lg border p-2 text-sm"/><button type="button" disabled={busy||!email.trim()} onClick={()=>void send()} className="rounded-lg bg-brand-800 px-3 py-2 text-sm font-semibold text-white disabled:opacity-40">{busy?'Sending…':'Send invitation'}</button></div>:null}{message?<p role="status" className="text-xs">{message}</p>:null}</div>;
}
