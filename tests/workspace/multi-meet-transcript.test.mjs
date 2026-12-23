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
 const jobs=new Map(),objects=new Map(),published=new Map(),scopeByEvent=new Map(),notices=new Map(),subscriptions=new Map(),listeners=new Map(), pubByEvent=new Map(),guestTrack=new Map();
 const rpc=async(name,a)=>{
  let vals=[a.ev];
  if(name.includes('_guest_'))vals.push(a.op,a.proof,JSON.stringify(a.data));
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
 const callProvider={derive:s=>({name:'setu-ext-'+s.organizationId+'-'+s.eventId+'-'+s.revision}),
  observe:async(s,p)=>({callSid:'PA_'+hash(p).slice(0,30),unmuted:p===s.ownerId||p==='guest-'+guestTrack.get(s.eventId)?.id})};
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
 await db.exec(readFileSync('supabase/templates/s54_multi_meet_candidate.sql','utf8'));
 for(let j=0;j<2;j++){
  const e=randomUUID(),o=randomUUID(),u=randomUUID();
  await db.query("insert into calendar_events values($1,$2,$3,'confirmed','custom','{\"setu_meet_v3\":true}',false,true,now()-interval '1 minute',now()+interval '1 hour')",[e,o,u]);
  await db.query("insert into organization_members values($1,$2,true)",[o,u]);
  await db.query("insert into org_module_grants values($1,'setu_mail',true)",[o]);
  await db.query("insert into organization_member_product_access values($1,$2,true)",[o,u]);const mb=randomUUID();
  await db.query("insert into mail_mailboxes values($1,$2,'active')",[mb,o]);await db.query("insert into mail_mailbox_access values($1,$2,$3,true)",[mb,o,u]);
  const s={eventId:e,organizationId:o,ownerId:u,speakingGuest:j===1};scopeByEvent.set(e,s);
  await host(s,'open');
  const invites=[];
  for(let i=0;i<4;i++){
    const id=randomUUID();await db.query('insert into calendar_attendees values($1,$2,$3,$4)',[id,e,o,'guest'+i+'@example.invalid']);
    invites.push(await host(s,'invite',{attendeeId:id}));
  }
  s.invites=invites;s.attempt=(await host(s,'transcript_start')).attemptId;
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
  const done=await handleCrmV3TranscriptJob({job,stage:'production',slotPurpose:'multi-meet-v3-verified',providerOrigin:origin,
    fetcher:async(_,req)=>gateway(new Request(url+'/crm-transcript-worker',req)),openMedia:async()=>media,
    openRecognition:()=>{let spoke=false;return {push:f=>{spoke||=f.some(x=>x!==0);},finish:async()=>spoke?[{text:'Synthetic next steps',startMs:0,endMs:20}]:[],abort(){}};},
    wait:async()=>{
     if(++loops===1){
      const act=(op,data={})=>host(s,'transcript_input',{attemptId:s.attempt,op,data});
      const notice=await act('status');assert.equal(notice.acknowledged,true);notices.set(s.eventId,notice);
      const data={connectionEpoch:notice.connectionEpoch,noticeVersion:notice.noticeVersion};
      const lease=await act('lease',data);assert.ok(lease?.publisher.token);pubByEvent.set(s.eventId,lease.publicationName);
      published.set(s.eventId,true);assert.equal((await act('bind',{...data,publicationName:lease.publicationName,trackSid:'TR_cap'+s.eventId.replaceAll('-','')})).bound,true);
      const renewal=await act('renew',{...data,publicationName:lease.publicationName,trackSid:'TR_cap'+s.eventId.replaceAll('-','')});assert.ok(renewal.expiresAt>Date.now());
      // Four late guests, none speaks. Acknowledgements do not hold host speech.
      for(const inv of s.invites){
       const r=await guest(s,inv.invitation,'redeem',{name:'Guest'});
       await host(s,'admit',{guestId:r.guestId});
       assert.equal((await guest(s,r.session,'status')).noticeRequired,true);
       assert.equal((await guest(s,r.session,'ack',{attemptId:s.attempt,noticeVersion:'transcription-notice-v1'})).noticeRequired,false);
       const n=await guest(s,r.session,'transcript_input',{attemptId:s.attempt,op:'status',data:{}});
       assert.equal(n.acknowledged,true);
       const inputData={connectionEpoch:n.connectionEpoch,noticeVersion:n.noticeVersion};
       if(s.speakingGuest&&!guestTrack.has(s.eventId)){
        guestTrack.set(s.eventId,{id:r.guestId,connectionEpoch:n.connectionEpoch,published:false});
        const gl=await guest(s,r.session,'transcript_input',{attemptId:s.attempt,op:'lease',data:inputData});
        assert.ok(gl?.publisher.token);Object.assign(guestTrack.get(s.eventId),{publicationName:gl.publicationName,published:true});
        assert.equal((await guest(s,r.session,'transcript_input',{attemptId:s.attempt,op:'bind',data:{...inputData,publicationName:gl.publicationName,trackSid:'TR_guestcap'+s.eventId.replaceAll('-','')}})).bound,true);
       }else assert.equal(await guest(s,r.session,'transcript_input',{attemptId:s.attempt,op:'lease',data:inputData}),null);
      }
     }else if(loops===2){
      assert.equal(handlers.size,s.speakingGuest?2:1);for(const fn of handlers.values())fn({pcm:new Int16Array(320).fill(5),sampleRate:16000,channels:1,samplesPerChannel:320});
      const current=media.list();published.set(s.eventId,false);if(guestTrack.has(s.eventId))guestTrack.get(s.eventId).published=false;for(const p of current)listeners.get(s.eventId)?.({type:'publication-ended',input:p});
     }else{assert.equal(handlers.size,0);assert.equal((await host(s,'transcript_stop',{attemptId:s.attempt})).phase,'stopping');}
     await new Promise(r=>setTimeout(r,25));
    }});
  assert.equal(done,true);
  const row=[...objects.values()].find(x=>x.organizationId===s.organizationId);assert.ok(row);
  const drive=await driveFor(s.organizationId,s.ownerId),actor={organizationId:s.organizationId,userId:s.ownerId,guest:false};
  const reopened=await drive.reopen(actor,row.objectId);assert.equal(reopened.body.lines[0].text,'Synthetic next steps');assert.deepEqual(reopened.body.lines.map(x=>x.speaker).sort(),s.speakingGuest?['Guest','Organizer']:['Organizer']);
  assert.equal(await drive.reopen({...actor,guest:true},row.objectId),null);
  const guru=createTranscriptGuru({drive,getProvider:()=>({name:'synthetic',configured:()=>true,invoke:async()=>({ok:true,data:{summary:'Synthetic summary',highlights:['Next steps'],evidence:[1]}})}),providerApproved:async()=>true});
  assert.equal((await guru(actor,row.objectId,'summary')).sent,false);
 }
 assert.equal(objects.size,2);
 }finally{await db.close();}
});
