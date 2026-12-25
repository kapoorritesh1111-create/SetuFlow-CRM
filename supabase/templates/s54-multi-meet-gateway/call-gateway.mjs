import {createHash,randomBytes} from 'node:crypto';
import {Buffer} from 'node:buffer';
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const proof=/^[A-Za-z0-9_-]{43}$/;
const hash=x=>createHash('sha256').update(x).digest('hex');
const shape=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const headers={'Cache-Control':'private,no-store','X-Robots-Tag':'noindex','X-Content-Type-Options':'nosniff'};
const hidden=()=>new Response(null,{status:404,headers});
const response=data=>data===null||data===undefined?hidden():Response.json(data,{headers});
async function read(req,limit=4096){const r=req.body?.getReader();if(!r)return null;try{let n=0,c=[];for(;;){const {value,done}=await r.read();if(done)break;n+=value.byteLength;if(n>limit){await r.cancel();return null;}c.push(value);}return JSON.parse(new TextDecoder('utf8',{fatal:true}).decode(Buffer.concat(c)));}catch{return null;}finally{r.releaseLock();}}
const secret=()=>randomBytes(32).toString('base64url');
export function multiMeetCallGateway({rpc,verifyWorkload,provider,transcript,enabled=()=>false,now=Date.now}){
 const host=(b,op,data={})=>rpc('setu_workspace_meet_host_v3',{ev:b.eventId,org:b.organizationId,actor:b.ownerId,op,data});
 const guest=(b,op,data={})=>rpc('setu_workspace_meet_guest_v3',{ev:b.eventId,op,proof:hash(b.proof),data});
 const scope=(eventId,r)=>({...r,eventId});
 return async req=>{
  try{
   if(!enabled()||req.method!=='POST'||req.headers.get('origin')||new URL(req.url).search||req.headers.get('content-type')!=='application/json')return hidden();
   const token=req.headers.get('authorization')?.match(/^Bearer (\S+)$/)?.[1];
   if(new URL(req.url).pathname.endsWith('/crm-transcript-worker'))return response(transcript&&token?await transcript.worker(token,req.headers.get('x-setu-worker-operation'),await read(req,132000)):null);
   const role=token&&await verifyWorkload(token);
   if(!['host','guest'].includes(role))return hidden();
   const b=await read(req);
   if(role==='host'&&shape(b,['eventId','organizationId','ownerId','operation','input'])&&[b.eventId,b.organizationId,b.ownerId].every(x=>uuid.test(x))){
    if(!['open','status','invite','admit','revoke','join','close','transcript_start','transcript_status','transcript_stop','transcript_input'].includes(b.operation))return hidden();
    if(b.operation==='open'&&(shape(b.input,[])||shape(b.input,['name'])))return response(await host(b,'open',{name:b.input.name??'Organizer'}));
    // Transcript result is independent of call admission and expiry, but
   // only this exact authenticated organizer may read its own attempt.
   if(transcript&&b.operation==='transcript_status'&&shape(b.input,['attemptId']))
     return response(await transcript.status({eventId:b.eventId,organizationId:b.organizationId,ownerId:b.ownerId},b.input.attemptId));
   const r=await host(b,'status');if(!r||r.ownerId!==b.ownerId||r.organizationId!==b.organizationId||r.eventId!==b.eventId)return hidden();
    if(b.operation==='status'&&shape(b.input,[]))return response(r);
    if(r.phase!=='open')return hidden();
    if(b.operation==='invite'&&shape(b.input,['attendeeId'])&&uuid.test(b.input.attendeeId)){
      const invitation=secret();const x=await host(b,'invite',{attendeeId:b.input.attendeeId,inviteHash:hash(invitation)});
      // Trusted backend uses this once to make the invitation link; no raw value in DB.
      return response(x?{guestId:x.guestId,invitation}:null);
    }
    if(now()<r.opensAt||now()>=r.endsAt)return hidden();
    if(transcript&&b.operation==='transcript_start'&&shape(b.input,[]))return response(await transcript.start(scope(b.eventId,r)));
    if(transcript&&b.operation==='transcript_stop'&&shape(b.input,['attemptId']))return response(await transcript.stop(scope(b.eventId,r),b.input.attemptId));
    if(transcript&&b.operation==='transcript_input'&&shape(b.input,['attemptId','op','data']))return response(await transcript.input(scope(b.eventId,r),b.ownerId,b.input.attemptId,b.input.op,b.input.data));
    if(b.operation==='join'&&shape(b.input,['name'])){
      const grant=await provider.hostToken(scope(b.eventId,r),b.input.name);
      const fresh=await host(b,'status');
      if(!grant||fresh?.phase!=='open'||fresh.revision!==r.revision)return hidden();
      return response(grant);
    }
    if(['admit','revoke'].includes(b.operation)&&shape(b.input,['guestId'])&&uuid.test(b.input.guestId)){
      const accepted=await host(b,b.operation,b.input);
      if(accepted!==true)return hidden();
      // Existing provider participants are removed, not merely app-token revoked.
      if(b.operation==='revoke')return response({revoked:true,mediaRemoved:await provider.remove(scope(b.eventId,r),b.input.guestId).catch(()=>false)});
      return response({admitted:true});
    }
    if(b.operation==='close'&&shape(b.input,[])){
      const closed=await host(b,'close');if(closed!==true)return hidden();
      return response({closed:true,mediaClosed:await provider.close(scope(b.eventId,r)).catch(()=>false)});
    }
    return hidden();
   }
   if(role==='guest'&&shape(b,['eventId','proof','operation','input'])&&uuid.test(b.eventId)&&proof.test(b.proof)){
    if(b.operation==='redeem'&&shape(b.input,['name'])&&typeof b.input.name==='string'&&b.input.name.trim()&&b.input.name.length<=64&&!/[\p{C}\p{Zl}\p{Zp}]/u.test(b.input.name)){
     const session=secret(),r=await guest(b,'redeem',{sessionHash:hash(session),name:b.input.name.trim()});
     return response(r?{guestId:r.guestId,phase:r.phase,session}:null);
    }
    if(!['status','join','ack','transcript_input'].includes(b.operation))return hidden();
    const r=await guest(b,'status');if(!r)return hidden();
    async function minimal(x){
      const shown=x.phase==='admitted'&&transcript&&x.transcriptPhase==='capturing'?
        await transcript.input(scope(b.eventId,x),x.guestId,x.attemptId,'status',{}).catch(()=>null):null;
      return {guestId:x.guestId,phase:x.phase,attemptId:x.attemptId,transcriptPhase:x.transcriptPhase,
        noticeRequired:!!shown&&!shown.acknowledged,noticeConnectionEpoch:shown?.connectionEpoch??null};
    }
    if(b.operation==='status'&&shape(b.input,[]))return response(await minimal(r));
    if(r.phase!=='admitted')return hidden();
    if(transcript&&b.operation==='transcript_input'&&shape(b.input,['attemptId','op','data'])&&b.input.attemptId===r.attemptId)return response(await transcript.input(scope(b.eventId,r),r.guestId,r.attemptId,b.input.op,b.input.data));
    // Existing wire label 'ack' records a delivered notice, never approval.
    if(transcript&&b.operation==='ack'&&shape(b.input,['attemptId','connectionEpoch','noticeVersion'])&&
       b.input.attemptId===r.attemptId&&r.transcriptPhase==='capturing'&&uuid.test(b.input.connectionEpoch)&&b.input.noticeVersion==='transcription-notice-v1'){
      const x=await transcript.noticeDelivered(scope(b.eventId,r),r.guestId,r.attemptId,b.input.connectionEpoch,
         observed=>guest(b,'ack',{...b.input,...observed}));
      return response(x?await minimal(x):null);
    }
    if(b.operation==='join'&&shape(b.input,[])){
      const granted=await provider.guestToken(scope(b.eventId,r),r.guestId,r.name);
      const fresh=await guest(b,'status');
      if(!granted||fresh?.phase!=='admitted'||fresh?.guestId!==r.guestId||fresh.revision!==r.revision)return hidden();
      return response(granted);
    }
   }
   return hidden();
  }catch{return hidden();}
 };
}
