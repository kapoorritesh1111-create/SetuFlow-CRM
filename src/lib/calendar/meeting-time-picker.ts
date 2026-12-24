import { dateTimeLocalValue, localDateTimeToUtc, wallClockParts } from './recurrence';

export const MEETING_DURATIONS = [15,30,45,60,90,120,180,240] as const;
export const MEETING_START_OPTIONS = Array.from({length:96},(_,index)=>{
  const hours=Math.floor(index/4),minutes=(index%4)*15;
  return { value:`${String(hours).padStart(2,'0')}:${String(minutes).padStart(2,'0')}`,
    // Format nominal clock values independently of the browser's time zone.
    label:new Intl.DateTimeFormat(undefined,{hour:'numeric',minute:'2-digit',timeZone:'UTC'}).format(new Date(Date.UTC(2000,0,1,hours,minutes))) };
});

function uniquelyResolved(local:string,zone:string) {
  const candidate=localDateTimeToUtc(local,zone);
  if(!candidate)return null;
  // The server accepts local wall times only. Do not silently choose the
  // wrong repeated-hour instant when the zone changes offset. Sample offsets
  // on either side of the selected date, then test alternative exact matches.
  const offsets=new Set<number>();
  for(let step=-36;step<=36;step+=6){
    const instant=new Date(candidate.getTime()+step*3600000);
    const p=wallClockParts(instant,zone);
    offsets.add(Date.UTC(p.year,p.month-1,p.day,p.hour,p.minute,p.second)-instant.getTime());
  }
  const nominal=Date.parse(local+'Z');
  const equivalents=[...offsets].map(offset=>new Date(nominal-offset)).filter(date=>dateTimeLocalValue(date,zone)===local);
  return equivalents.length===1&&equivalents[0].getTime()===candidate.getTime()?candidate:null;
}

type MeetingRange={start:Date;end:Date;localStartsAt:string;localEndsAt:string};
export function resolveMeetingTime(localStart:string,duration:number,timezone:string):MeetingRange|null{
  if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(localStart)||!MEETING_DURATIONS.some(value=>value===duration))return null;
  const start=uniquelyResolved(localStart,timezone);
  if(!start)return null;
  const end=new Date(start.getTime()+duration*60000);
  const localEnd=dateTimeLocalValue(end,timezone);
  const confirmedEnd=uniquelyResolved(localEnd,timezone);
  if(!confirmedEnd||+confirmedEnd!==+end)return null;
  return {start,end,localStartsAt:localStart,localEndsAt:localEnd};
}

export function nextMeetingSlot(now:Date,timezone:string){
  // Strictly next quarter hour in selected wall zone; advancing instants
  // skips spring gaps, then skip repeated-hour endpoints the API cannot
  // represent unambiguously.
  const p=wallClockParts(now,timezone);
  const first=new Date(now.getTime()+(15-p.minute%15)*60000);
  first.setUTCSeconds(0,0);
  for(let index=0;index<16;index++){
    const next=new Date(first.getTime()+index*15*60000);
    const local=dateTimeLocalValue(next,timezone);
    const range=resolveMeetingTime(local,30,timezone);
    if(range&&+range.start===+next&&+next>+now)return local;
  }
  return dateTimeLocalValue(first,timezone);
}
