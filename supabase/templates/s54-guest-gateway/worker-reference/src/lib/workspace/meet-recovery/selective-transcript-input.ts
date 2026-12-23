type Role='organizer'|'guest';
type Attempt={roomSid:string;id:string;startedMs:number;endedMs:number|null};
type Mic={roomSid:string;participantSid:string;trackSid:string;connectionEpoch:string;role:Role;source:string;connected:boolean};
type Authority={roomSid:string;attemptId:string;participantSid:string;trackSid:string;connectionEpoch:string;
  role:Role;allowedSinceMs:number;noticeVersion?:string|null;acknowledgedAtMs?:number|null};
type Grant=Readonly<{
  roomSid:string;attemptId:string;participantSid:string;trackSid:string;connectionEpoch:string;role:Role;
  allowedSinceMs:number;noticeVersion:string|null;acknowledgedAtMs:number|null;
}>;
const identifier=(value:unknown)=>typeof value==='string'&&/^[A-Za-z0-9_-]{1,180}$/.test(value);
const safeTime=(value:unknown):value is number=>typeof value==='number'&&Number.isSafeInteger(value)&&value>0;

export function authorizeMicrophone(attempt:Attempt,mic:Mic,authority:Authority):Grant|null{
  if(!attempt||!mic||!authority||attempt.endedMs!==null||mic.connected!==true||mic.source!=='microphone'||
    ![attempt.roomSid,attempt.id,mic.participantSid,mic.trackSid,mic.connectionEpoch].every(identifier)||
    !safeTime(attempt.startedMs)||!safeTime(authority.allowedSinceMs)||authority.allowedSinceMs<attempt.startedMs||
    attempt.roomSid!==mic.roomSid||mic.roomSid!==authority.roomSid||attempt.id!==authority.attemptId||
    mic.participantSid!==authority.participantSid||mic.trackSid!==authority.trackSid||mic.connectionEpoch!==authority.connectionEpoch||
    (mic.role!=='organizer'&&mic.role!=='guest')||mic.role!==authority.role||
    (mic.role==='guest'&&(!identifier(authority.noticeVersion)||authority.acknowledgedAtMs!==authority.allowedSinceMs)))return null;
  return Object.freeze({roomSid:attempt.roomSid,attemptId:attempt.id,participantSid:mic.participantSid,trackSid:mic.trackSid,
    connectionEpoch:mic.connectionEpoch,role:mic.role,allowedSinceMs:authority.allowedSinceMs,
    noticeVersion:authority.noticeVersion??null,acknowledgedAtMs:authority.acknowledgedAtMs??null});
}

export function forwardAuthorizedFrame(attempt:Attempt,mic:Mic,authority:Authority,prior:Grant,
  interval:{fromMs:number;throughMs:number},pcm:Int16Array,send:(frame:Int16Array)=>void):boolean{
  const current=authorizeMicrophone(attempt,mic,authority);
  if(!current||!prior||!(pcm instanceof Int16Array)||pcm.length!==320||!interval||
    !safeTime(interval.fromMs)||!safeTime(interval.throughMs)||interval.throughMs-interval.fromMs!==20||
    interval.fromMs<current.allowedSinceMs||
    (Object.keys(current) as Array<keyof Grant>).some(key=>current[key]!==prior[key]))return false;
  send(pcm);
  return true;
}
