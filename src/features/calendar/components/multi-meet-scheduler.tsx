'use client';
import {useMemo,useRef,useState,type FormEvent} from 'react';
import {dateTimeLocalValue} from '@/lib/calendar/recurrence';
import {nativeMeetingTimeError} from '@/lib/calendar/event-editor';
import {formatCalendarTime,safeCalendarTimeZone} from '@/lib/calendar/display-timezone';
import {MEETING_DURATIONS,MEETING_START_OPTIONS,nextMeetingSlot,resolveMeetingTime} from '@/lib/calendar/meeting-time-picker';
import {CALENDAR_MEETING_SCHEDULED,readScheduledMeetingFocus} from '@/lib/calendar/meeting-scheduled-refresh';
import {useCalendarNow} from './use-calendar-now';

const field='w-full rounded-ctl border border-line bg-surface-1 px-3 py-2 text-sm text-content-primary';
const durationLabel=(minutes:number)=>minutes<60?`${minutes} minutes`:`${Math.floor(minutes/60)} ${minutes<120?'hour':'hours'}${minutes%60?` ${minutes%60} minutes`:''}`;

export function MultiMeetScheduler(){
 const [open,setOpen]=useState(false),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[date,setDate]=useState(''),[clock,setClock]=useState(''),[duration,setDuration]=useState(30),[path,setPath]=useState(''),[instant,setInstant]=useState(false);
 const [timezone,setTimezone]=useState(''),[loadingZone,setLoadingZone]=useState(false);
 const zoneRequest=useRef(0);
 const submitting=useRef(false);
 const now=useCalendarNow();
 const localStart=timezone?(instant?dateTimeLocalValue(now,timezone):`${date}T${clock}`):'';
 const preview=useMemo(()=>timezone&&localStart?resolveMeetingTime(localStart,duration,timezone):null,[timezone,localStart,duration]);

 async function openScheduler(nowMeeting:boolean){
  if(submitting.current)return;
  const request=++zoneRequest.current;setInstant(nowMeeting);setPath('');setOpen(true);setTimezone('');setLoadingZone(true);setMessage('');setDuration(30);
  try{
   const response=await fetch('/api/calendar/preferences',{cache:'no-store',credentials:'same-origin'});
   const result=await response.json();
   if(!response.ok)throw Error(result.error||'Unable to load Calendar time zone.');
   if(request!==zoneRequest.current)return;
   const zone=safeCalendarTimeZone(result.preferences?.timezoneConfigured===false?null:result.preferences?.timezone,Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC');
   const start=nextMeetingSlot(new Date(),zone);
   setTimezone(zone);setDate(start.slice(0,10));setClock(start.slice(11,16));
  }catch(err){if(request===zoneRequest.current)setMessage(err instanceof Error?err.message:'Unable to load Calendar time zone. Open scheduling again.');}
  finally{if(request===zoneRequest.current)setLoadingZone(false);}
 }
 async function schedule(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(submitting.current||loadingZone||!timezone)return;
  const range=resolveMeetingTime(instant?dateTimeLocalValue(new Date(),timezone):`${date}T${clock}`,duration,timezone);
  if(!range){setMessage('This time is skipped or repeated when clocks change. Choose another time.');return;}
  const timeError=nativeMeetingTimeError(range.start,range.end,{now:Date.now(),timezone});
  if(timeError){setMessage(timeError);return;}
  submitting.current=true;setBusy(true);setMessage('');
  const data=new FormData(e.currentTarget);
  try{
   const r=await fetch('/api/workspace/calendar/meet-v3',{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({title:String(data.get('title')??''),guests:['attendee1','attendee2','attendee3','attendee4'].map(k=>String(data.get(k)??'').trim()).filter(Boolean),timezone,localStartsAt:range.localStartsAt,localEndsAt:range.localEndsAt})});
   const x=await r.json().catch(()=>null);
   if(!r.ok||!(/^\/meet\/event\/[a-f0-9-]{36}$/).test(x?.event?.meeting_url))throw Error(x?.error??'The meeting was not confirmed.');
   setPath(x.event.meeting_url);
   const status=x.invitation?.status;
   setMessage(status==='accepted'?'Meeting saved and attendee invitations accepted by mail service.':status==='not_needed'?'Meeting saved.':status==='not_confirmed'?'Meeting saved. Some invitations may not have been delivered.':'Meeting saved, but attendee invitations were not sent.');
   const focus=readScheduledMeetingFocus({eventId:x.event.id??x.event.meeting_url.split('/').at(-1),startsAt:x.event.starts_at??range.start.toISOString(),endsAt:x.event.ends_at??range.end.toISOString()});
   if(focus)window.dispatchEvent(new CustomEvent(CALENDAR_MEETING_SCHEDULED,{detail:focus}));
  }catch(err){setMessage(err instanceof Error?err.message:'Meeting unavailable.');}finally{submitting.current=false;setBusy(false);}
 }
 return <section aria-label="SETU Meet scheduling" className="border-b border-line bg-surface-1 px-3 py-2 text-content-primary">
  <div className="flex flex-wrap gap-2"><button disabled={busy} className="rounded-ctl bg-brand-800 px-3 py-2 text-sm font-semibold text-white" onClick={()=>void openScheduler(true)}>Meet now</button><button disabled={busy} aria-expanded={open} className="rounded-ctl border border-line bg-surface-2 px-3 py-2 text-sm font-semibold text-content-primary" onClick={()=>{if(open&&!instant){zoneRequest.current++;setOpen(false);setLoadingZone(false);}else void openScheduler(false);}}>Schedule SETU meeting</button></div>
  {open&&<div className="fixed inset-0 z-[600] grid place-items-center bg-slate-950/50 p-3" role="presentation"><div role="dialog" aria-modal="true" aria-label={instant?'Meet now':'Schedule SETU meeting'} className="w-full max-w-lg max-h-[90dvh] overflow-y-auto rounded-2xl border border-line bg-surface-1 p-4 text-content-primary shadow-xl"><div className="mb-3 flex items-center justify-between"><h2 className="text-lg font-bold">{instant?'Meet now':'Schedule SETU meeting'}</h2><button type="button" aria-label="Close scheduler" disabled={busy} onClick={()=>{zoneRequest.current++;setOpen(false);setLoadingZone(false);}} className="rounded-lg border border-line px-3 py-2">Close</button></div><div className="space-y-3">
   {loadingZone?<p role="status" className="text-sm">Loading Calendar time zone…</p>:path?<a href={path} target="_blank" rel="noopener noreferrer" className="font-semibold text-content-accent">Open meeting in new tab</a>:timezone?<form onSubmit={schedule} className="space-y-3">
    <p className="text-xs font-semibold text-content-muted">Calendar time zone: {timezone}</p>
    <label className="block text-sm">Meeting title<input name="title" maxLength={128} required className={field}/></label>
    <fieldset><legend className="text-sm font-medium">Attendees (up to four, optional)</legend><p className="mb-1 text-xs text-content-muted">Add colleagues or external attendees by email.</p>
     {[1,2,3,4].map(n=><input key={n} name={'attendee'+n} type="email" className={field+' mt-1'} aria-label={'Attendee '+n+' email'} placeholder={'Attendee '+n+' email'}/>)}
    </fieldset>
    {instant?<p className="text-sm font-semibold">Starts when you save</p>:<div className="grid gap-2 sm:grid-cols-2">
     <label className="block text-sm">Date<input aria-label="Meeting date" type="date" required min={dateTimeLocalValue(now,timezone).slice(0,10)} className={field} value={date} onChange={e=>setDate(e.target.value)}/></label>
     <label className="block text-sm">Start time<select aria-label="Start time" required className={field} value={clock} onChange={e=>setClock(e.target.value)}>{MEETING_START_OPTIONS.map(option=><option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
    </div>}
    <label className="block text-sm">Duration<select aria-label="Duration" className={field} value={duration} onChange={e=>setDuration(Number(e.target.value))}>{MEETING_DURATIONS.map(minutes=><option key={minutes} value={minutes}>{durationLabel(minutes)}</option>)}</select></label>
    {preview?<p data-testid="meeting-end-preview" className="rounded-ctl bg-surface-2 p-2 text-sm font-semibold">{instant?'Estimated end':'Ends'}: {new Intl.DateTimeFormat(undefined,{weekday:'short',month:'short',day:'numeric',timeZone:timezone}).format(preview.end)} at {formatCalendarTime(preview.end,timezone)} · {timezone}</p>:<p role="alert" className="text-sm text-danger-fg">Choose a valid date and time. Repeated or skipped times when clocks change are not available.</p>}
    <button disabled={busy||!preview} className="rounded-ctl bg-brand-800 px-3 py-2 text-white text-sm font-semibold disabled:opacity-50">{busy?'Saving…':'Save meeting and send invitations'}</button>
   </form>:<button onClick={()=>void openScheduler(instant)} className="rounded-ctl border px-3 py-2 text-sm font-semibold">Retry time zone</button>}
   {message&&<p role="status" className="text-sm">{message}</p>}
  </div></div></div>}
 </section>;
}
