import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {build} from 'esbuild';
async function bundled(path){
 const r=await build({entryPoints:[path],bundle:true,format:'esm',platform:'node',write:false,external:['livekit-server-sdk']});
 const source=r.outputFiles[0].text.replaceAll('"livekit-server-sdk"',JSON.stringify(import.meta.resolve('livekit-server-sdk')));
 return import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
}
const {createSprint54GuestGateway}=await bundled('supabase/templates/s54-guest-gateway/gateway-core.mjs');
const {handleCrmPreviewTranscriptJob}=await bundled('supabase/templates/s54-guest-gateway/worker-reference/crm-preview-agent-job.mjs');
import {createTranscriptDrive,createTranscriptGuru} from '../../src/lib/workspace/transcript/drive-guru.mjs';
import {createTranscriptOwnerRoute} from '../../src/lib/workspace/transcript/transcript-owner-http.mjs';

const uuid=n=>'8a9e0841-f90a-4a5d-8bba-'+String(n).padStart(12,'0');
const eventId=uuid(1),organizationId=uuid(2),ownerId=uuid(3),attemptId=uuid(4),rehearsalId=uuid(5),guestId=uuid(6),driveId=uuid(7);
const name='setu-xcv-'+'a'.repeat(40),roomSid='RM_private1234',providerOrigin='wss://synthetic.livekit.cloud';
const normalRoom='setu-ext-'+organizationId+'-'+eventId+'-1',endpoint='https://fixture.test/functions/v1/setu-workspace-guest-pilot-state';
const hash=x=>createHash('sha256').update(x).digest('hex');
function fixture(guestMode='silent'){
 let reservation=null,attempt=null,hostInput=null,guestAck=null,admission='waiting',job=null,nextId=100,
  published=false,guestPublished=false,noticeEpoch,guestNoticeEpoch,captureIdentity,guestCaptureIdentity,guestTrack=null,listener=null,privateObject=null,sent=0;
 let now=Date.now,providerCalls=0;
 const jobs=[],subscriptions=[],recognitions=[];
 const room={eventId,organizationId,ownerId,revision:1,opensAt:now()-1000,endsAt:now()+180000,open:true,mediaClosed:false,
   providerOrigin,externalGuestLimit:1,allowScreenShare:false};
 const binding={eventId,organizationId,ownerId,attemptId,rehearsalId,revision:1,epoch:1,providerOrigin,until:room.endsAt,
   workspaceProject:'prj_j3kkTnBcjXKyLLEw9IEMXBfVzfFG',workspaceOrigin:'https://workspace.vercel.app',workspaceDeployment:'dpl_abcdefghijklmnop',
   workspaceCommit:'a'.repeat(40),guestOrigin:'https://guest.vercel.app',guestDeployment:'dpl_1234567890abcdef',guestCommit:'b'.repeat(40),transcriptEnabled:true};
 const actor={organizationId,userId:ownerId,guest:false};
 const drive=createTranscriptDrive({ownerEntitled:async(org,owner)=>org===organizationId&&owner===ownerId,files:{
   async putPrivateIfAbsent(value){if(!privateObject)privateObject={...value,objectId:driveId};return {objectId:driveId};},
   async readPrivate({organizationId:org,organizerId:owner,objectId}){return org===organizationId&&owner===ownerId&&objectId===driveId?privateObject:null;}
 }});
 const rpc=async(fn,args)=>{
   if(fn==='setu_workspace_guest_calendar_v1'){
     assert.equal(args.event_id,eventId);
     if(args.operation==='room')return room;
     if(args.operation==='list')return [{id:guestId,name:'Guest',status:admission,expiresAt:room.endsAt}];
     if(args.operation==='status')return {id:guestId,name:'Guest',status:admission,expiresAt:room.endsAt};
     if(args.operation==='decide'){admission='admitted';return true;}
     if(args.operation==='publish_join'){sent++;return true;}
     return null;
   }
   if(fn==='setu_workspace_transcript_dispatch_v2'){
     const {op}=args;
     if(op==='lookup')return reservation?{...reservation,attemptPhase:attempt?.phase,stopRevision:attempt?.stopRev,driveId:attempt?.driveId}:null;
     if(op==='reserve_start'&&!reservation){
       reservation={phase:'starting',expiresAt:args.expires};return true;
     }
     if(op==='attach_room'&&reservation.phase==='starting'){reservation={...reservation,phase:'room_ready',roomName:args.roomname,roomSid:args.roomsid};return true;}
     if(op==='reserve_dispatch'&&reservation.phase==='room_ready'){reservation.phase='submitting';return true;}
     if(op==='confirm_dispatch'&&reservation.phase==='submitting'){reservation.phase='queued';return true;}
     if(op==='claim_worker'&&reservation.phase==='queued'){reservation.phase='claimed';reservation.providerRun=args.runid;attempt.providerRun=args.runid;return true;}
     if(op==='worker_ready'&&reservation.phase==='claimed'&&args.runid===reservation.providerRun){reservation.phase='ready';return true;}
     return null;
   }
   if(fn==='setu_workspace_transcript_state_v1'){
     const {op,data}=args;
     if(op==='start'&&!attempt){attempt={phase:'capturing',startedMs:now(),endsMs:data.providerEndsMs,rev:1};return true;}
     if(op==='host_status')return attempt?{phase:attempt.phase,expiresAt:attempt.endsMs,driveId:attempt.driveId}:null;
     if(op==='request_stop'&&attempt.phase==='capturing'){attempt.phase='stopping';attempt.stopRev=++attempt.rev;return true;}
     if(op==='read'&&data.run===attempt.providerRun)return {attempt:attemptId,roomSid,run:attempt.providerRun,rev:attempt.rev,phase:attempt.phase,startedMs:attempt.startedMs,stopRev:attempt.stopRev,inputs:guestTrack?[guestTrack]:[]};
     if(op==='guest_status')return {admission:guestId,phase:'capturing',expiresAt:attempt.endsMs,providerEndsAt:attempt.endsMs,roomName:name,roomSid,acknowledged:!!guestAck};
     if(op==='ack'){guestAck=now();attempt.rev++;return {ackedMs:guestAck};}
     if(op==='lease'&&guestAck){guestTrack={admission:guestId,displayName:'Guest',epoch:data.epoch,notice:data.notice,ackedMs:guestAck,callSid:data.callSid,publicationName:data.publicationName};return {publicationName:data.publicationName,expiresAt:now()+18000};}
     if(op==='bind'&&guestTrack){Object.assign(guestTrack,{privateSid:data.privateSid,trackSid:data.trackSid,boundMs:now()});attempt.rev++;return true;}
     return null;
   }
   if(fn==='setu_workspace_transcript_host_input_v2'){
     const {op,data}=args;
     if(op==='status'){if(!hostInput){hostInput={epoch:data.epoch,notice:data.notice,ackedMs:now(),callSid:data.callSid};attempt.rev++;}
        return {phase:attempt.phase,acknowledged:true,roomSid,roomName:name,expiresAt:attempt.endsMs,providerEndsAt:attempt.endsMs};}
     if(op==='lease'){hostInput.publicationName=data.publicationName;return {publicationName:data.publicationName,expiresAt:now()+18000};}
     if(op==='bind'){Object.assign(hostInput,{privateSid:data.privateSid,trackSid:data.trackSid,boundMs:now()});attempt.rev++;return {bound:true,expiresAt:attempt.endsMs};}
     if(op==='worker_read')return hostInput?.trackSid?hostInput:null;
     if(op==='mute'){hostInput=null;attempt.rev++;return true;}
     return null;
   }
   if(fn==='setu_workspace_transcript_finalize_v2'){
     assert.equal(args.runid,attempt.providerRun);assert.equal(args.stoprevision,attempt.stopRev);
     if(args.op==='stopped'&&attempt.phase==='stopping'){attempt.phase='stopped';return true;}
     if(args.op==='reserve'&&attempt.phase==='stopped'){attempt.phase='reserved';attempt.sha256=args.digest;}
     if(args.op==='finish'&&attempt.phase==='reserved'&&args.digest===attempt.sha256){attempt.phase='saved';attempt.driveId=args.driveid;return true;}
     if(['read','reserve'].includes(args.op))return {organizationId,organizerId:ownerId,meetingId:eventId,roomId:roomSid,attemptId,providerRun:attempt.providerRun,
       stopRevision:attempt.stopRev,phase:attempt.phase,finishUntil:attempt.endsMs+30000,sha256:attempt.sha256,objectId:attempt.driveId};
     return null;
   }
   throw Error('unrecognized RPC '+fn);
 };
 const provider={
   observeCallMicrophone:async(_,identity)=>({callSid:identity===ownerId?'PA_host123':'PA_guest123',unmuted:identity===ownerId||guestMode==='speaking'}),
   startAuthorized:async()=>{providerCalls++;return {name,sid:roomSid};},issueSubscriber:async()=>({providerOrigin,token:'synthetic-worker-token'}),
   issuePublisher:async()=>({providerOrigin,token:'synthetic.publisher.token'}),closeAuthorized:async()=>true,
   observePublisher:async(_,ref,sess)=>{
     if(sess.callIdentity==='guest-'+guestId&&guestPublished&&guestTrack){
       guestCaptureIdentity='setu-caption-'+hash(JSON.stringify([rehearsalId,attemptId,sess.callIdentity,sess.callParticipantSid,sess.connectionEpoch])).slice(0,35);
       return {roomSid,identity:guestCaptureIdentity,participantSid:'PA_guestcapture',tracks:[{sid:'TR_guestcapture',name:guestTrack.publicationName}]};
     }
     if(!published||sess.callIdentity!==ownerId)return null;
     captureIdentity='setu-caption-'+hash(JSON.stringify([rehearsalId,attemptId,ownerId,sess.callParticipantSid,sess.connectionEpoch])).slice(0,35);
     return {roomSid,identity:captureIdentity,participantSid:'PA_capture1',tracks:[{sid:'TR_capture1',name:hostInput.publicationName}]};
   },
 };
 const gateway=createSprint54GuestGateway({binding,verifyWorkload:async token=>token==='host'?'organizer':token==='guest'?'guest':null,rpc,provider,drive,
   secret:'fixture-key-not-a-secret-at-all',now,newId:()=>uuid(nextId++),
   media:{hostSign:async()=> 'host.valid.token',guestSign:async()=> 'guest.valid.token',remove:async()=>{},close:async()=>{},roomSid:async n=>n===name?roomSid:null},
   submit:async(room,agentName,metadata)=>{jobs.push(metadata);job={agentName,roomSid,metadata};return {id:'AD_synthetic',room,agentName};}});
 const action=async(role,operation,input={})=>{const res=await gateway(new Request(endpoint,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+role},
   body:JSON.stringify({eventId,operation,input})}));return res.ok?res.json():null;};
 const host=async(op,input={})=>action('host',op,input);
 const guest=async(op,input={})=>action('guest',op,input);
 const handlers=new Map();
 const workerMedia={
   roomSid,verifiedPublicationIdentity:true,list:()=>[...(published&&captureIdentity?[{identity:captureIdentity,participantSid:'PA_capture1',trackSid:'TR_capture1',publicationName:hostInput.publicationName,
    source:'microphone',connected:true}]:[]),...(guestPublished&&guestCaptureIdentity&&guestTrack?[{identity:guestCaptureIdentity,participantSid:'PA_guestcapture',trackSid:'TR_guestcapture',publicationName:guestTrack.publicationName,source:'microphone',connected:true}]:[])],observe:fn=>{listener=fn;return()=>{listener=null;};},
   close:async()=>{},subscribe(input,fn){subscriptions.push(input.identity);handlers.set(input.identity,fn);return()=>handlers.delete(input.identity);}
 };
 let loops=0;
 const run=()=>handleCrmPreviewTranscriptJob({job,stage:'production',slotPurpose:'build-default-preview-v1',providerOrigin,
   fetcher:async(_,req)=>gateway(new Request(endpoint+'/crm-transcript-worker',req)),
   openMedia:async()=>workerMedia,openRecognition:()=>{
    let spoken=false;recognitions.push('host');
    return {push(frame){spoken||=frame.some(x=>x!==0)},async finish(){return spoken?[{text:'Synthetic organizer next steps',startMs:0,endMs:20}]:[]},abort(){}};
   },wait:async()=>{
      if(++loops===1){
        assert.equal((await host('transcript_host_status')).phase,'capturing');
        const notice=await host('transcript_host_input_status');noticeEpoch=notice.connectionEpoch;
        const auth={attemptId,connectionEpoch:noticeEpoch,noticeVersion:'transcription-notice-v1'};
        const lease=await host('transcript_host_input_lease',auth);assert(lease?.publisher.token);
        published=true;
        assert.equal((await host('transcript_host_input_bind',{...auth,publicationName:lease.publicationName,trackSid:'TR_capture1'})).bound,true);
        const guestNotice=await guest('transcript_status',{proofHash:'a'.repeat(64)});
        assert.equal(guestNotice.acknowledged,false);guestNoticeEpoch=guestNotice.connectionEpoch;
        const guestAuth={proofHash:'a'.repeat(64),attemptId,connectionEpoch:guestNoticeEpoch,noticeVersion:'transcription-notice-v1'};
        if(guestMode!=='pending')assert.equal(await guest('transcript_ack',guestAuth),true);
        const gl=await guest('transcript_lease',guestAuth);
        if(guestMode==='speaking'){
          assert(gl?.publisher.token);guestPublished=true;
          assert.equal(await guest('transcript_bind',{...guestAuth,publicationName:gl.publicationName,trackSid:'TR_guestcapture'}),true);
        }else assert.equal(gl,null);
      }else if(loops===2){
        for(const fn of handlers.values())fn({pcm:new Int16Array(320).fill(5),sampleRate:16000,channels:1,samplesPerChannel:320});
        assert.equal(handlers.size,guestMode==='speaking'?2:1,'only acknowledged unmuted inputs can publish');
        const current=workerMedia.list();published=false;guestPublished=false;
        for(const input of current)listener?.({type:'publication-ended',input});
        // One worker poll lands after the publisher stopped but before the
        // durable Stop request; no new audio may flow, prior text must survive.
      }else{
        assert.equal(handlers.size,0);
        assert.deepEqual(await host('transcript_host_stop'),{phase:'stopping'});
      }
      await new Promise(r=>setTimeout(r,25));
   }});
 return {host,guest,run,jobs,subscriptions,recognitions,stored:()=>privateObject,providerCalls:()=>providerCalls,sent:()=>sent,
   ownerRead:async(guest=false,mode='reopen')=>{
     const guru=createTranscriptGuru({drive,getProvider:()=>({name:'synthetic',configured:()=>true,invoke:async()=>({ok:true,data:{summary:'Synthetic notes',highlights:['Next steps'],evidence:[1]}})}),providerApproved:async()=>true});
     const route=createTranscriptOwnerRoute({loadOwner:async()=>({...actor,guest}),drive,guru,expectedOrigin:'https://workspace.vercel.app'});
     const body={action:mode==='reopen'?'reopen':'guru-draft',objectId:driveId,...(mode!=='reopen'?{mode}: {})};
     return route(new Request('https://workspace.vercel.app/api/workspace/drive/meeting-transcripts',{method:'POST',headers:{'Content-Type':'application/json',origin:'https://workspace.vercel.app','sec-fetch-site':'same-origin'},body:JSON.stringify(body)}));
   }};
}

for(const guestMode of ['pending','silent','speaking'])test('actual gateway + worker: '+guestMode+' guest, late notice, host stop/close race, private save + owner Guru', async()=>{
 const f=fixture(guestMode);
 assert.equal(await f.guest('crm_host_grant',{displayName:'Guest'}),null);
 assert.equal(await f.host('crm_guest_grant',{id:guestId}),null);
 assert.deepEqual(await f.host('transcript_host_status'),{phase:'off'});
 assert.equal((await f.host('transcript_host_start')).phase,'awaiting');
 // Guest arrives and is admitted after organizer starts transcription.
 assert.equal(await f.host('decide',{scope:'fixture',id:guestId,next:'admitted'}),true);
 assert.equal(await f.host('crm_guest_grant',{id:guestId}),true);
 assert.equal(f.sent(),1);
 assert.equal((await f.host('transcript_host_start')).phase,'awaiting');
 assert.equal(f.providerCalls(),1);assert.equal(f.jobs.length,1);
 assert.equal(await f.host('transcript_host_input_status'),null);
 assert.equal(await f.run(),true);
 assert.equal(f.subscriptions.length,guestMode==='speaking'?2:1);assert.equal(f.recognitions.length,guestMode==='speaking'?2:1);
 assert.equal((await f.host('transcript_host_status')).phase,'saved');
 const doc=JSON.parse(f.stored().text);
 assert.deepEqual(doc.lines.map(x=>x.speaker).sort(),guestMode==='speaking'?['Guest','Organizer']:['Organizer']);assert.equal(doc.lines.find(x=>x.speaker==='Organizer').text,'Synthetic organizer next steps');
 assert.equal(f.stored().permission,'owner-only');assert.equal(f.stored().privateNamespace,true);
 assert.equal((await f.ownerRead(true)).status,404);
 const reopened=await f.ownerRead();assert.equal(reopened.status,200);assert.deepEqual((await reopened.json()).lines,doc.lines);
 const draft=await f.ownerRead(false,'summary');assert.equal(draft.status,200);assert.deepEqual(await draft.json(),
  {draft:{summary:'Synthetic notes',highlights:['Next steps'],evidence:[1]},requiresReview:true,sent:false});
});
