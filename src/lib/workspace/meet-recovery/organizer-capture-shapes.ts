import {parseLiveKitConnection} from './livekit-transport';
export type NoticeBinding={attemptId:string;connectionEpoch:string;noticeVersion:string};
export type OrganizerTranscriptNotice=NoticeBinding&{acknowledged:boolean};
export type TranscriptLease=NoticeBinding&{publicationName:string;expiresAt:number;publisher:{
  providerOrigin:string;token:string;roomName:string;roomSid:string;expiresAt:number;
}};
export const sameNotice=(a:NoticeBinding|null,b:NoticeBinding|null)=>!!a&&!!b&&a.attemptId===b.attemptId&&
  a.connectionEpoch===b.connectionEpoch&&a.noticeVersion===b.noticeVersion;
const id=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
export function parseOrganizerNotice(raw:unknown):OrganizerTranscriptNotice|null{
  if(!raw||typeof raw!=='object')return null;
  const a=raw as Partial<OrganizerTranscriptNotice>;
  if(typeof a.attemptId!=='string'||!id.test(a.attemptId)||typeof a.connectionEpoch!=='string'||!id.test(a.connectionEpoch)||
     a.noticeVersion!=='transcription-notice-v1'||typeof a.acknowledged!=='boolean')return null;
  return {attemptId:a.attemptId,connectionEpoch:a.connectionEpoch,noticeVersion:a.noticeVersion,acknowledged:a.acknowledged};
}
export function parseOrganizerLease(raw:unknown,scope:NoticeBinding,origin:string,now=Date.now()):TranscriptLease|null{
  if(!raw||typeof raw!=='object')return null;
  const a=raw as Partial<TranscriptLease>,p=a.publisher;
  if(typeof a.attemptId!=='string'||typeof a.connectionEpoch!=='string'||typeof a.noticeVersion!=='string'||
     !sameNotice(a as NoticeBinding,scope)||typeof a.publicationName!=='string'||!/^setu-capture-[a-f0-9]{32}$/.test(a.publicationName)||
     typeof a.expiresAt!=='number'||!Number.isSafeInteger(a.expiresAt)||a.expiresAt<=now||a.expiresAt>now+20000||
     !p||typeof p.roomName!=='string'||!/^setu-xcv-[a-f0-9]{40}$/.test(p.roomName)||
     typeof p.roomSid!=='string'||!/^RM_[A-Za-z0-9]{3,96}$/.test(p.roomSid)||p.expiresAt!==a.expiresAt||
     !parseLiveKitConnection({url:p.providerOrigin,token:p.token},origin))return null;
  return {...scope,publicationName:a.publicationName,expiresAt:a.expiresAt,publisher:{
    providerOrigin:origin,token:p.token,roomName:p.roomName,roomSid:p.roomSid,expiresAt:p.expiresAt,
  }};
}
