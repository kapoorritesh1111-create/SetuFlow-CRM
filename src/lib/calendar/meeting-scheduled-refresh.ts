export const CALENDAR_MEETING_SCHEDULED='setu-calendar-meeting-scheduled';
export type ScheduledMeetingFocus={eventId:string;startsAt:string;endsAt:string};

export function readScheduledMeetingFocus(value:unknown):ScheduledMeetingFocus|null{
  if(!value||typeof value!=='object')return null;
  const focus=value as Partial<ScheduledMeetingFocus>;
  if(typeof focus.eventId!=='string'||!/^\w[\w-]{0,127}$/.test(focus.eventId)||typeof focus.startsAt!=='string'||typeof focus.endsAt!=='string')return null;
  const start=Date.parse(focus.startsAt),end=Date.parse(focus.endsAt);
  return Number.isFinite(start)&&Number.isFinite(end)&&end>start?focus as ScheduledMeetingFocus:null;
}

export function focusedCalendarUrl(focus:ScheduledMeetingFocus){
  const from=new Date(Date.parse(focus.startsAt)-60000),to=new Date(Date.parse(focus.endsAt)+60000);
  return '/api/calendar?'+new URLSearchParams({from:from.toISOString(),to:to.toISOString()}).toString();
}

/** The main calendar response is bounded. If a newly scheduled event is
 * outside it, make one narrow read of that event's confirmed time range.
 * Never schedule/send again, fabricate events, or add unrelated rows. */
export async function ensureScheduledMeetingVisible<T extends {id:string}>(events:T[],focus:ScheduledMeetingFocus,fetcher:typeof fetch=fetch):Promise<T[]>{
  if(events.some(event=>event.id===focus.eventId))return events;
  const response=await fetcher(focusedCalendarUrl(focus),{cache:'no-store'});
  if(!response.ok)return events;
  const result=await response.json();
  const event=Array.isArray(result.events)?result.events.find((item:T)=>item?.id===focus.eventId):null;
  return event?[...events,event]:events;
}
