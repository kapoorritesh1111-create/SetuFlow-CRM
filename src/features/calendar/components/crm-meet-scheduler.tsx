'use client';

import { useState, type FormEvent } from 'react';

const field='w-full rounded-ctl border border-line bg-surface-1 px-3 py-2 text-sm text-content-primary';
type Outcome={ meetingPath:string; invitation:'accepted'|'not_sent'|'not_confirmed' };

export function CrmMeetScheduler(){
  const [open,setOpen]=useState(false);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  const [outcome,setOutcome]=useState<Outcome|null>(null);
  async function schedule(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(busy||outcome)return;
    const form=new FormData(e.currentTarget);
    setMessage('');setBusy(true);
    try{
      const response=await fetch('/api/workspace/calendar/meet',{method:'POST',credentials:'same-origin',cache:'no-store',
        headers:{'Content-Type':'application/json'},body:JSON.stringify({
          title:String(form.get('title')??''),guestEmail:String(form.get('guest')??''),
          timezone:Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC',
          localStartsAt:String(form.get('start')??''),localEndsAt:String(form.get('end')??''),
        })});
      const data=await response.json().catch(()=>null);
      const path=data?.event?.meeting_url, status=data?.invitation?.status;
      if(response.ok&&typeof path==='string'&&/^\/meet-pilot\/event\/[a-f0-9-]{36}$/.test(path)&&
         (status==='accepted'||status==='not_sent'||status==='not_confirmed')){
        setOutcome({meetingPath:path,invitation:status});
      }else setMessage(typeof data?.error==='string'?data.error:'The meeting was not confirmed. Check Calendar before trying again.');
    }catch{setMessage('The meeting was not confirmed. Check Calendar before trying again.');}
    finally{setBusy(false);}
  }
  return <section className="border-b border-line bg-surface-1 p-3" aria-label="SETU Meet scheduling">
    <button type="button" className="rounded-ctl border border-line px-3 py-2 text-sm font-semibold" aria-expanded={open}
      aria-controls="setu-meet-schedule" onClick={()=>setOpen(o=>!o)}>Schedule SETU meeting</button>
    <div id="setu-meet-schedule" hidden={!open} className="mt-3 max-w-lg space-y-3">
      {outcome?<div className="space-y-2">
        <p role="status">{outcome.invitation==='accepted'?'Meeting saved. The mail service accepted the guest invitation.':
          outcome.invitation==='not_sent'?'Meeting saved, but the guest invitation wasn’t sent.':
          'Meeting saved. Guest invitation delivery isn’t confirmed.'}</p>
        <a href={outcome.meetingPath} target="_blank" rel="noopener noreferrer" className="text-sm font-semibold text-content-accent">Open organizer meeting in a new tab</a>
      </div>:<form className="space-y-3" onSubmit={schedule}>
        <label className="block text-sm font-medium">Meeting title<input className={field} name="title" maxLength={128} required/></label>
        <label className="block text-sm font-medium">Outside guest email<input className={field} name="guest" type="email" required/></label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-sm font-medium">Starts (local time)<input className={field} name="start" type="datetime-local" required/></label>
          <label className="block text-sm font-medium">Ends (local time)<input className={field} name="end" type="datetime-local" required/></label>
        </div>
        {message&&<p role="status" className="text-sm text-content-secondary">{message}</p>}
        <button type="submit" disabled={busy} className="rounded-ctl bg-brand-800 px-3 py-2 text-sm font-semibold text-white disabled:opacity-60">
          {busy?'Saving meeting…':'Save and send guest invitation'}
        </button>
      </form>}
    </div>
  </section>;
}
