'use client';
import {useRef,useState,type FormEvent} from 'react';
import {dateTimeLocalValue} from '@/lib/calendar/recurrence';
import {safeCalendarTimeZone} from '@/lib/calendar/display-timezone';
const field='w-full rounded-ctl border border-line bg-surface-1 px-3 py-2 text-sm text-content-primary';
export function MultiMeetScheduler(){
 const [open,setOpen]=useState(false),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[start,setStart]=useState(''),[end,setEnd]=useState(''),[path,setPath]=useState(''),[instant,setInstant]=useState(false);
 const [timezone,setTimezone]=useState(''),[loadingZone,setLoadingZone]=useState(false);
 const zoneRequest=useRef(0);
 async function openScheduler(nowMeeting:boolean){
  const request=++zoneRequest.current;setInstant(nowMeeting);setPath('');setOpen(true);setTimezone('');setLoadingZone(true);setMessage('');
  try{
   const response=await fetch('/api/calendar/preferences',{cache:'no-store',credentials:'same-origin'});
   const result=await response.json();
   if(!response.ok)throw Error(result.error||'Unable to load Calendar time zone.');
   if(request!==zoneRequest.current)return;
   const zone=safeCalendarTimeZone(result.preferences?.timezone,Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC');
   const now=new Date();setTimezone(zone);setStart(dateTimeLocalValue(now,zone));setEnd(dateTimeLocalValue(new Date(now.getTime()+30*60_000),zone));
  }catch(err){if(request===zoneRequest.current)setMessage(err instanceof Error?err.message:'Unable to load Calendar time zone. Open scheduling again.');}
  finally{if(request===zoneRequest.current)setLoadingZone(false);}
 }
 async function schedule(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(busy||loadingZone||!timezone)return;setBusy(true);setMessage('');
  const data=new FormData(e.currentTarget);
  try{
   const r=await fetch('/api/workspace/calendar/meet-v3',{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({title:String(data.get('title')??''),guests:['guest1','guest2','guest3','guest4'].map(k=>String(data.get(k)??'').trim()).filter(Boolean),timezone,localStartsAt:instant?dateTimeLocalValue(new Date(),timezone):start,localEndsAt:instant?dateTimeLocalValue(new Date(Date.now()+30*60_000),timezone):end})});
   const x=await r.json().catch(()=>null);
   if(!r.ok||!(/^\/meet\/event\/[a-f0-9-]{36}$/).test(x?.event?.meeting_url))throw Error(x?.error??'The meeting was not confirmed.');
   setPath(x.event.meeting_url);
   setMessage(x.invitation.status==='accepted'?'Meeting saved and guest invitations accepted by mail service.':x.invitation.status==='not_needed'?'Meeting saved.':x.invitation.status==='not_confirmed'?'Meeting saved. Some invitations may not have been delivered.':'Meeting saved, but guest invitations were not sent.');
  }catch(err){setMessage(err instanceof Error?err.message:'Meeting unavailable.');}finally{setBusy(false);}
 }
 return <section aria-label="SETU Meet scheduling" className="border-b border-line p-3">
  <div className="flex flex-wrap gap-2"><button className="rounded-ctl border px-3 py-2 text-sm font-semibold" onClick={()=>void openScheduler(true)}>Meet now</button><button aria-expanded={open} className="rounded-ctl border px-3 py-2 text-sm font-semibold" onClick={()=>{if(open&&!instant){zoneRequest.current++;setOpen(false);setLoadingZone(false);}else void openScheduler(false);}}>Schedule SETU meeting</button></div>
  {open&&<div className="mt-3 max-w-lg space-y-3">
   {loadingZone?<p role="status" className="text-sm">Loading Calendar time zone…</p>:path?<a href={path} target="_blank" rel="noopener noreferrer" className="font-semibold text-content-accent">Open meeting in new tab</a>:timezone?<form onSubmit={schedule} className="space-y-3">
    <p className="text-xs font-semibold text-content-muted">Calendar time zone: {timezone}</p>
    <label className="block text-sm">Meeting title<input name="title" maxLength={128} required className={field}/></label>
    <fieldset><legend className="text-sm font-medium">Guests (up to four, optional)</legend>
     {[1,2,3,4].map(n=><input key={n} name={'guest'+n} type="email" className={field+' mt-1'} aria-label={'Guest '+n+' email'} placeholder={'Guest '+n+' email'}/>)}
    </fieldset>
    <div className="grid gap-2 sm:grid-cols-2">
     <label className="block text-sm">Starts<input type="datetime-local" required className={field} value={start} disabled={instant} onChange={e=>setStart(e.target.value)}/></label>
     <label className="block text-sm">Ends<input type="datetime-local" required className={field} value={end} disabled={instant} onChange={e=>setEnd(e.target.value)}/></label>
    </div>
    <button disabled={busy} className="rounded-ctl bg-brand-800 px-3 py-2 text-white text-sm font-semibold">{busy?'Saving…':'Save meeting and send invitations'}</button>
   </form>:<button onClick={()=>void openScheduler(instant)} className="rounded-ctl border px-3 py-2 text-sm font-semibold">Retry time zone</button>}
   {message&&<p role="status" className="text-sm">{message}</p>}
  </div>}
 </section>;
}
