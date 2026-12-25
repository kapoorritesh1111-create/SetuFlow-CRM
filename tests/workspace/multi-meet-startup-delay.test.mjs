import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomUUID,createHash} from 'node:crypto';
import {build} from 'esbuild';
import {multiTranscriptControl} from '../../supabase/templates/s54-multi-meet-gateway/transcript-gateway.mjs';
import {multiMeetCallGateway} from '../../supabase/templates/s54-multi-meet-gateway/call-gateway.mjs';
import {createTranscriptDrive,createTranscriptGuru} from '../../src/lib/workspace/transcript/drive-guru.mjs';
const {PGlite}=await import(process.env.SETU_TEST_PGLITE_MODULE || '@electric-sql/pglite').catch(()=>({PGlite:null}));
const {outputFiles}=await build({entryPoints:['supabase/templates/s54-multi-meet-gateway/crm-v3-agent-job.mjs'],bundle:true,format:'esm',platform:'node',write:false});
const {handleCrmV3TranscriptJob}=await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].text).toString('base64'));
const hash=x=>createHash('sha256').update(x).digest('hex');
test('multi-room actual SQL, gateway and managed worker: host-only and host+guest speech with late guests; independent rooms, Drive/Guru scope',{skip:!PGlite},async()=>{
 const db=new PGlite(), origin='wss://synthetic.livekit.cloud';
 const activeCall=new Map(),jobs=new Map(),objects=new Map(),published=new Map(),scopeByEvent=new Map(),notices=new Map(),subscriptions=new Map(),listeners=new Map(), pubByEvent=new Map(),guestTrack=new Map();
 const rpc=async(name,a)=>{
  let vals=[a.ev];
  if(name.includes('_guest_'))vals.push(a.op,a.proof,JSON.stringify(a.data));
  else if(name.includes('_transcript_result_'))vals.push(a.org,a.actor,a.att);
  else if(name.includes('_transcript_abandon_'))vals.push(a.org,a.actor,a.att,a.run,a.roomname,a.roomsid);
  else{vals.push(a.org,a.actor);if(name.includes('_worker_')||name.includes('_input_')) vals.push(a.att);if(name.includes('_input_'))vals.push(a.participant);vals.push(a.op,JSON.stringify(a.data));}
  return (await db.query('select public.'+name+'('+vals.map((_,i)=>'$'+(i+1)).join(',')+') as x',vals)).rows[0].x;
 };
 const provider={providerOrigin:origin,
  startAuthorized:async scope=>({name:'setu-xcv-'+hash(scope.attemptId).slice(0,40),sid:'RM_'+hash(scope.attemptId).slice(0,24)}),
  issueSubscriber:async()=>({providerOrigin:origin,token:'synthetic-subscriber-token'}),
  issuePublisher:async()=>({providerOrigin:origin,token:'synthetic-publisher-token'}),
  observePublisher:async(scope,ref,s)=>{
   const g=guestTrack.get(scope.meetingId);
   if(g?.published&&s.callIdentity==='guest-'+g.id)return {roomSid:ref.sid,identity:'setu-caption-'+hash(JSON.stringify([s.rehearsalId,s.attemptId,s.callIdentity,s.callParticipantSid,s.connectionEpoch])).slice(0,35),
      participantSid:'PA_guestcap'+scope.meetingId.replaceAll('-',''),tracks:[{sid:'TR_guestcap'+scope.meetingId.replaceAll('-',''),name:g.publicationName}]};
   return published.get(scope.meetingId)&&s.callIdentity===scopeByEvent.get(scope.meetingId).ownerId?{
    roomSid:ref.sid,identity:'setu-caption-'+hash(JSON.stringify([s.rehearsalId,s.attemptId,s.callIdentity,s.callParticipantSid,s.connectionEpoch])).slice(0,35),
    participantSid:'PA_cap'+scope.meetingId.replaceAll('-',''),tracks:[{sid:'TR_cap'+scope.meetingId.replaceAll('-',''),name:pubByEvent.get(scope.meetingId)}]
  }:null;},closeAuthorized:async()=>true};
 const callProvider={close:async()=>true,derive:s=>({name:'setu-ext-'+s.organizationId+'-'+s.eventId+'-'+s.revision}),
  observe:async(s,p)=>activeCall.get(s.eventId)?.get(p)??null,
  observeActive:async s=>activeCall.get(s.eventId)??null};
 const driveFor=async(org,owner)=>createTranscriptDrive({maxEndMs:30*60_000,ownerEntitled:async(o,u)=>o===org&&u===owner,files:{
  putPrivateIfAbsent:async x=>{const id=randomUUID();objects.set(id,{...x,objectId:id});return {objectId:id};},
  readPrivate:async x=>{const y=objects.get(x.objectId);return y?.organizationId===x.organizationId&&y.organizerId===x.organizerId?y:null;}
 }});
 const transcript=multiTranscriptControl({rpc,provider,callProvider,secret:'local-only-synthetic-worker-secret',enabled:()=>true,driveFor,
  submit:async(room,agentName,metadata)=>{const c=JSON.parse(Buffer.from(JSON.parse(metadata).capability.split('.')[0],'base64url'));jobs.set(c.eventId,{agentName,roomSid:c.roomSid,metadata});return {id:'AD_synthetic'};}});
 const gateway=multiMeetCallGateway({rpc,provider:callProvider,transcript,enabled:()=>true,verifyWorkload:async t=>t==='host-test'?'host':t==='guest-test'?'guest':null});
 const url='https://synthetic.invalid/setu-workspace-meet-v3';
 const wire=async(role,body)=>gateway(new Request(url,{method:'POST',headers:{authorization:'Bearer '+role+'-test','content-type':'application/json'},body:JSON.stringify(body)}));
 const host=async(s,operation,input={})=>{const x=await wire('host',{eventId:s.eventId,organizationId:s.organizationId,ownerId:s.ownerId,operation,input});return x.ok?x.json():null;};
 const guest=async(s,proof,operation,input={})=>{const x=await wire('guest',{eventId:s.eventId,proof,operation,input});return x.ok?x.json():null;};
 try{
 await db.exec(`create role anon;create role authenticated;create role service_role;
 create table public.calendar_events(id uuid primary key, organization_id uuid,owner_user_id uuid,status text,meeting_provider text,meeting_metadata jsonb,is_all_day bool,mail_private bool,starts_at timestamptz,ends_at timestamptz);
 create table public.calendar_attendees(id uuid primary key,event_id uuid,organization_id uuid,email text);
 create table public.organization_members(organization_id uuid,user_id uuid,is_active bool);
 create table public.mail_mailboxes(id uuid,organization_id uuid,status text);
 create table public.mail_mailbox_access(mailbox_id uuid,organization_id uuid,user_id uuid,can_read bool);
 create table public.org_module_grants(organization_id uuid,module_key text,enabled bool);
 create table public.organization_member_product_access(organization_id uuid,user_id uuid,mail_enabled bool);`);
 await db.exec(readFileSync('supabase/migrations/20261223185142_s54_multi_meet_private_prod.sql','utf8'));
 await db.exec(readFileSync('supabase/templates/s54_active_transcript_notice_candidate.sql','utf8'));
 await db.exec(readFileSync('supabase/templates/s54_transcript_terminal_status_candidate.sql','utf8'));
 for(const role of ['anon','authenticated']){
  const acl=(await db.query("select has_function_privilege($1,'public.setu_workspace_meet_guest_v3(uuid,text,text,jsonb)','execute') f, has_table_privilege($1,'workspace_meet_private.notice_receipts','select') t",[role])).rows[0];
  assert.deepEqual(acl,{f:false,t:false});
 }
 assert.equal((await gateway(new Request(url,{method:'POST',headers:{'content-type':'application/json'},body:'{}'}))).status,404);
 for(let j=0;j<2;j++){
  const e=randomUUID(),o=randomUUID(),u=randomUUID();
  await db.query("insert into calendar_events values($1,$2,$3,'confirmed','custom','{\"setu_meet_v3\":true}',false,true,now()-interval '1 minute',now()+interval '1 hour')",[e,o,u]);
  await db.query("insert into organization_members values($1,$2,true)",[o,u]);
  await db.query("insert into org_module_grants values($1,'setu_mail',true)",[o]);
  await db.query("insert into organization_member_product_access values($1,$2,true)",[o,u]);const mb=randomUUID();
  await db.query("insert into mail_mailboxes values($1,$2,'active')",[mb,o]);await db.query("insert into mail_mailbox_access values($1,$2,$3,true)",[mb,o,u]);
  const s={eventId:e,organizationId:o,ownerId:u,speakingGuest:j===1};scopeByEvent.set(e,s);activeCall.set(e,new Map([[u,{callSid:'PA_'+hash(u).slice(0,30),unmuted:true}]]));
  await host(s,'open');
  const invites=[];
  for(let i=0;i<4;i++){
    const id=randomUUID();await db.query('insert into calendar_attendees values($1,$2,$3,$4)',[id,e,o,'guest'+i+'@example.invalid']);
    invites.push(await host(s,'invite',{attendeeId:id}));
  }
  s.invites=invites;
  // Every invitee is absent. None can delay starting the transcript.
  s.attempt=(await host(s,'transcript_start')).attemptId;
 }
 assert.equal(jobs.size,2);
 for(const s of scopeByEvent.values()){
  const job=jobs.get(s.eventId);let loops=0;const handlers=new Map();
  const roomSid=job.roomSid;
  const media={roomSid,verifiedPublicationIdentity:true,list:()=>{
   const n=notices.get(s.eventId);const hostTrack=published.get(s.eventId)&&n?[{identity:'setu-caption-'+hash(JSON.stringify([s.eventId,s.attempt,s.ownerId,'PA_'+hash(s.ownerId).slice(0,30),n.connectionEpoch])).slice(0,35),
     participantSid:'PA_cap'+s.eventId.replaceAll('-',''),trackSid:'TR_cap'+s.eventId.replaceAll('-',''),publicationName:pubByEvent.get(s.eventId),source:'microphone',connected:true}]:[];
   const g=guestTrack.get(s.eventId);
   return g?.published?[...hostTrack,{identity:'setu-caption-'+hash(JSON.stringify([s.eventId,s.attempt,'guest-'+g.id,'PA_'+hash('guest-'+g.id).slice(0,30),g.connectionEpoch])).slice(0,35),
    participantSid:'PA_guestcap'+s.eventId.replaceAll('-',''),trackSid:'TR_guestcap'+s.eventId.replaceAll('-',''),publicationName:g.publicationName,source:'microphone',connected:true}]:hostTrack;
  },observe:fn=>{listeners.set(s.eventId,fn);return()=>listeners.delete(s.eventId);},subscribe(x,fn){handlers.set(x.identity,fn);return()=>handlers.delete(x.identity);},close:async()=>{}};
  let firstClaim=true,firstReady=true,firstState=true,claimNonce=null;
  const stageEvents=[];
  const delayed=!s.speakingGuest; // first scenario reproduces all three failure modes.
  const done=await handleCrmV3TranscriptJob({job,stage:'production',slotPurpose:'multi-meet-v3-verified',providerOrigin:origin,
    diagnostic:e=>stageEvents.push(e),
    fetcher:async(_,req)=>{
      const op=req.headers['X-Setu-Worker-Operation'],body=JSON.parse(req.body),request=new Request(url+'/crm-transcript-worker',req);
      const response=await gateway(request);
      if(delayed&&op==='claim'){
        if(firstClaim){
          firstClaim=false;claimNonce=body.runId;assert.equal(response.status,200);
          const saved=(await db.query("select worker_run from workspace_meet_private.attempts where event_id=$1 and attempt_id=$2",[s.eventId,s.attempt])).rows[0].worker_run;
          assert.equal(saved,claimNonce);
          // A different job cannot steal the already committed claim.
          const competitor=await transcript.worker(JSON.parse(job.metadata).capability,'claim',{runId:randomUUID()});assert.equal(competitor,null);
          // Simulate response loss after the actual CAS, before the worker receives its token.
          throw new Error('synthetic transport response lost');
        }
        assert.equal(body.runId,claimNonce);
      }
      if(delayed&&op==='ready'&&firstReady){firstReady=false;assert.equal(response.status,200);throw new Error('synthetic readiness response lost');}
      if(delayed&&op==='state'&&firstState){firstState=false;await new Promise(r=>setTimeout(r,650));}
      return response;
    },openMedia:async()=>{if(delayed)await new Promise(r=>setTimeout(r,9000));return media;},
    openRecognition:()=>{let spoke=false;return {push:f=>{spoke||=f.some(x=>x!==0);},finish:async()=>spoke?[{text:'Synthetic next steps',startMs:0,endMs:20}]:[],abort(){}};},
    wait:async()=>{try{
     if(++loops===1){
      const act=(op,data={})=>host(s,'transcript_input',{attemptId:s.attempt,op,data});
      const notice=await act('status');assert.equal(notice.acknowledged,true);notices.set(s.eventId,notice);
      const data={connectionEpoch:notice.connectionEpoch,noticeVersion:notice.noticeVersion};
      const lease=await act('lease',data);assert.ok(lease?.publisher.token);pubByEvent.set(s.eventId,lease.publicationName);
      published.set(s.eventId,true);assert.equal((await act('bind',{...data,publicationName:lease.publicationName,trackSid:'TR_cap'+s.eventId.replaceAll('-','')})).bound,true);
      const renewal=await act('renew',{...data,publicationName:lease.publicationName,trackSid:'TR_cap'+s.eventId.replaceAll('-','')});assert.ok(renewal.expiresAt>Date.now());
      if(s.speakingGuest){
       const r=await guest(s,s.invites[0].invitation,'redeem',{name:'Guest'});s.firstGuest=r;
       assert.equal((await guest(s,r.session,'status')).phase,'waiting');
       await host(s,'admit',{guestId:r.guestId});
       const gr=()=>guest(s,r.session,'status');
       const receipt=n=>({attemptId:s.attempt,noticeVersion:'transcription-notice-v1',connectionEpoch:n.connectionEpoch});
       const actGuest=(op,data={})=>guest(s,r.session,'transcript_input',{attemptId:s.attempt,op,data});
       assert.equal((await gr()).transcriptPhase,'capturing'); // late guest sees notice before Join.
       assert.equal((await gr()).noticeConnectionEpoch,null); // admitted is not connected.
       assert.equal(await guest(s,r.session,'ack',{...receipt({connectionEpoch:randomUUID()})}),null);
       const identity='guest-'+r.guestId,live={callSid:'PA_'+hash(identity).slice(0,30),unmuted:false};
       activeCall.get(s.eventId).set(identity,live);
       const n=await actGuest('status');s.initialNotice=n;
       assert.equal(n.acknowledged,false);assert.equal((await gr()).noticeRequired,true);
       const data={connectionEpoch:n.connectionEpoch,noticeVersion:n.noticeVersion};
       assert.equal(await actGuest('lease',data),null);
       assert.equal((await guest(s,r.session,'ack',receipt(n))).noticeRequired,false);
       assert.equal(await actGuest('lease',data),null); // informed, still muted.
       live.unmuted=true;
       guestTrack.set(s.eventId,{id:r.guestId,connectionEpoch:n.connectionEpoch,published:false});
       const gl=await actGuest('lease',data);
       assert.ok(gl?.publisher.token);Object.assign(guestTrack.get(s.eventId),{publicationName:gl.publicationName,published:true});
       assert.equal((await actGuest('bind',{...data,publicationName:gl.publicationName,trackSid:'TR_guestcap'+s.eventId.replaceAll('-','')})).bound,true);
       const invited=(await host(s,'status')).guests.filter(g=>g.phase==='invited');
       assert.equal(invited.length,3);
      }
     }else if(loops===2){
      assert.equal(handlers.size,s.speakingGuest?2:1);for(const fn of handlers.values())fn({pcm:new Int16Array(320).fill(5),sampleRate:16000,channels:1,samplesPerChannel:320});
      if(s.speakingGuest){
       const r=s.firstGuest,identity='guest-'+r.guestId,old=s.initialNotice;
       const cap=JSON.parse(job.metadata).capability;
       const run=(await db.query("select worker_run from workspace_meet_private.attempts where event_id=$1 and attempt_id=$2",[s.eventId,s.attempt])).rows[0].worker_run;
       const authority=()=>transcript.worker(cap,'state',{runId:run});
       activeCall.get(s.eventId).get(identity).unmuted=false;
       const stopGuest=(await authority()).grants.find(g=>g.admission===r.guestId);
       assert.equal(stopGuest.retainedOnly,true); // sidecar was deliberately left on.
       assert.ok((await authority()).grants.some(g=>g.role==='organizer'&&!g.retainedOnly));
       activeCall.get(s.eventId).delete(identity);
       assert.equal((await guest(s,r.session,'status')).noticeConnectionEpoch,null);
       const late=await guest(s,s.invites[1].invitation,'redeem',{name:'New guest'});
       await host(s,'admit',{guestId:late.guestId});
       activeCall.get(s.eventId).set('guest-'+late.guestId,{callSid:'PA_newlyjoined',unmuted:true});
       const notice=await guest(s,late.session,'status');assert.equal(notice.noticeRequired,true);
       const lateLease=()=>guest(s,late.session,'transcript_input',{attemptId:s.attempt,op:'lease',data:{connectionEpoch:notice.noticeConnectionEpoch,noticeVersion:'transcription-notice-v1'}});
       assert.equal(await lateLease(),null);
       assert.ok(!(await authority()).grants.some(g=>g.admission===late.guestId));
       assert.equal((await guest(s,late.session,'ack',{attemptId:s.attempt,noticeVersion:'transcription-notice-v1',connectionEpoch:notice.noticeConnectionEpoch})).noticeRequired,false);
       activeCall.get(s.eventId).set(identity,{callSid:'PA_rejoined',unmuted:true});
       const next=await guest(s,r.session,'status');
       assert.equal(next.noticeRequired,true);assert.notEqual(next.noticeConnectionEpoch,old.connectionEpoch);
       assert.equal(await guest(s,r.session,'ack',{attemptId:s.attempt,noticeVersion:'transcription-notice-v1',connectionEpoch:old.connectionEpoch}),null);
       assert.equal(await guest(s,r.session,'transcript_input',{attemptId:s.attempt,op:'lease',data:{connectionEpoch:next.noticeConnectionEpoch,noticeVersion:'transcription-notice-v1'}}),null);
      }
      const current=media.list();published.set(s.eventId,false);if(guestTrack.has(s.eventId))guestTrack.get(s.eventId).published=false;for(const p of current)listeners.get(s.eventId)?.({type:'publication-ended',input:p});
     }else{assert.equal(handlers.size,0);assert.equal((await host(s,'transcript_stop',{attemptId:s.attempt})).phase,'stopping');
       const currentRun=(await db.query("select worker_run from workspace_meet_private.attempts where event_id=$1 and attempt_id=$2",[s.eventId,s.attempt])).rows[0].worker_run;
       const cap=JSON.parse(job.metadata).capability;
       assert.equal(await transcript.worker(cap,'claim',{runId:currentRun}),null);
       assert.equal(await transcript.worker(cap,'ready',{runId:currentRun}),null);
     }
     await new Promise(r=>setTimeout(r,25));
    }catch(e){console.error("fixture in worker loop",loops,e);throw e;}}});
  assert.equal(done,true,`worker failed after ${loops} loops`);
  assert.ok(stageEvents.some(x=>x.stage==='complete'&&x.result==='ok'));
  if(delayed){
   assert.ok(stageEvents.some(x=>x.stage==='claim'&&x.result==='retry'));
   assert.ok(stageEvents.some(x=>x.stage==='initial-authority'&&x.result==='retry'));
   assert.ok(stageEvents.some(x=>x.stage==='private-room-connect'&&x.result==='ok'));
  }
  assert.ok(stageEvents.every(x=>Object.keys(x).length===2&&typeof x.stage==='string'&&typeof x.result==='string'));
  const row=[...objects.values()].find(x=>x.organizationId===s.organizationId);assert.ok(row);
  const drive=await driveFor(s.organizationId,s.ownerId),actor={organizationId:s.organizationId,userId:s.ownerId,guest:false};
  const reopened=await drive.reopen(actor,row.objectId);assert.equal(reopened.body.lines[0].text,'Synthetic next steps');assert.deepEqual(reopened.body.lines.map(x=>x.speaker).sort(),s.speakingGuest?['Guest','Organizer']:['Organizer']);
  assert.equal(await drive.reopen({...actor,guest:true},row.objectId),null);
  const guru=createTranscriptGuru({drive,getProvider:()=>({name:'synthetic',configured:()=>true,invoke:async()=>({ok:true,data:{summary:'Synthetic summary',highlights:['Next steps'],evidence:[1]}})}),providerApproved:async()=>true});
  assert.equal((await guru(actor,row.objectId,'summary')).sent,false);
  assert.equal((await host(s,'close')).closed,true);
  const afterClose=await host(s,'transcript_status',{attemptId:s.attempt});
  assert.equal(afterClose.phase,'saved');assert.equal(afterClose.driveId,row.objectId);
  await db.query("update calendar_events set ends_at=now()-interval '1 second' where id=$1",[s.eventId]);
  assert.equal((await host(s,'transcript_status',{attemptId:s.attempt})).phase,'saved');
  assert.equal(await host({...s,ownerId:randomUUID()},'transcript_status',{attemptId:s.attempt}),null);
  assert.equal(await host({...s,organizationId:randomUUID()},'transcript_status',{attemptId:s.attempt}),null);
  assert.equal(await host(s,'transcript_status',{attemptId:randomUUID()}),null);
 }
 assert.equal(objects.size,2);
 // A worker that exits after a valid claim but before that private RTC
 // connection must produce an honest terminal failure (no empty Drive file).
 const s0={eventId:randomUUID(),organizationId:randomUUID(),ownerId:randomUUID()};
 const {eventId:e0,organizationId:o0,ownerId:u0}=s0;
 await db.query("insert into calendar_events values($1,$2,$3,'confirmed','custom',jsonb_build_object('setu_meet_v3',true),false,true,now()-interval '1 minute',now()+interval '1 hour')",[e0,o0,u0]);
 await db.query("insert into organization_members values($1,$2,true)",[o0,u0]);
 await db.query("insert into org_module_grants values($1,'setu_mail',true)",[o0]);
 await db.query("insert into organization_member_product_access values($1,$2,true)",[o0,u0]);const m0=randomUUID();
 await db.query("insert into mail_mailboxes values($1,$2,'active')",[m0,o0]);await db.query("insert into mail_mailbox_access values($1,$2,$3,true)",[m0,o0,u0]);
 activeCall.set(e0,new Map([[u0,{callSid:'PA_'+hash(u0).slice(0,30),unmuted:true}]]));
 await host(s0,'open');
 const failedAttempt=(await host(s0,'transcript_start')).attemptId;
 const stages=[];
 assert.equal(await handleCrmV3TranscriptJob({job:jobs.get(e0),stage:'production',slotPurpose:'multi-meet-v3-verified',providerOrigin:origin,
  fetcher:async(_,req)=>gateway(new Request(url+'/crm-transcript-worker',req)),openMedia:async()=>{throw new Error('synthetic RTC failure');},
  openRecognition:()=>{throw new Error('must not recognize');},diagnostic:x=>stages.push(x)}),false);
 assert.ok(stages.some(x=>x.stage==='private-room-connect'&&x.result==='failed'));
 const failure=await host(s0,'transcript_status',{attemptId:failedAttempt});
 assert.equal(failure.phase,'failed');assert.equal(failure.driveId,null);assert.equal(failure.reason,'worker_not_ready');
 assert.equal(objects.size,2);
 // Lost response with no worker callback: exact owner status expires the
 // unready attempt and permits a fresh attempt, without recording anything.
 const orphan=(await host(s0,'transcript_start')).attemptId;
 const orphanJob=jobs.get(e0),orphanRun=randomUUID();
 assert.ok(await transcript.worker(JSON.parse(orphanJob.metadata).capability,'claim',{runId:orphanRun}));
 await db.query("update workspace_meet_private.attempts set started_at=now()-interval '61 seconds' where event_id=$1 and attempt_id=$2",[e0,orphan]);
 assert.equal((await host(s0,'transcript_status',{attemptId:orphan})).phase,'failed');
 assert.equal(await transcript.worker(JSON.parse(orphanJob.metadata).capability,'claim',{runId:orphanRun}),null);
 assert.equal(await transcript.worker(JSON.parse(orphanJob.metadata).capability,'ready',{runId:orphanRun}),null);
 assert.equal(objects.size,2);
 for(const role of ['anon','authenticated']){
   const result=(await db.query("select has_function_privilege($1,'public.setu_workspace_meet_transcript_result_v3(uuid,uuid,uuid,uuid)','execute') r,has_function_privilege($1,'public.setu_workspace_meet_transcript_abandon_v3(uuid,uuid,uuid,uuid,uuid,text,text)','execute') a",[role])).rows[0];
   assert.deepEqual(result,{r:false,a:false});
 }
 // A deployment rollback must not delete the durable notice evidence.
 const receiptCount=await db.query('select count(*)::int n from workspace_meet_private.notice_receipts');
 assert.equal(receiptCount.rows[0].n,2);
 await db.exec(readFileSync('supabase/templates/s54_active_transcript_notice_rollback.sql','utf8'));
 assert.equal((await db.query('select count(*)::int n from workspace_meet_private.notice_receipts')).rows[0].n,2);
 }finally{await db.close();}
});
