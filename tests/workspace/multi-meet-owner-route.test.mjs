import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {canonicalTranscript} from '../../src/lib/workspace/transcript/drive-guru.mjs';
import {makeMultiMeetOwnerPost} from '../../src/lib/workspace/transcript/multi-meet-owner-route.mjs';
test('production private transcript route exact owner and 30-minute document, review-only Guru; no old-preview widening',async()=>{
 const [org,owner,file,other]=Array.from({length:4},randomUUID);
 const doc={format:'setu-transcript-v1',language:'en',timing:'estimated',lines:[{speaker:'Host',text:'Synthetic notes',startMs:120000,endMs:120020}]};
 assert.equal(canonicalTranscript(doc),null);assert.ok(canonicalTranscript(doc,{maxEndMs:30*60_000}));
 const bytes=Buffer.from(JSON.stringify(doc)),row={id:file,meeting_id:randomUUID(),room_id:'RM_test',provider_run:randomUUID(),stop_revision:1,owner_user_id:owner,organization_id:org,status:'ready',size_bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};
 let active=true,userId=owner,guru=0;
 const env={VERCEL_ENV:'production',SETU_WORKSPACE_MEET_ROOMS_ENABLED:'true',SETU_WORKSPACE_MEET_PROVIDER_VERIFIED:'true',SETU_WORKSPACE_TRANSCRIBE_V3_ENABLED:'true',SETU_WORKSPACE_TRANSCRIBE_V3_WORKER_VERIFIED:'true',SETU_WORKSPACE_DRIVE_MULTIUSER_ENABLED:'true',SETU_WORKSPACE_TRANSCRIPT_GURU_PROVIDER:'fixture'};
 const port=makeMultiMeetOwnerPost({env,getCurrentWorkspace:async()=>({user:{id:userId},organization:{id:org},membership:{user_id:userId,organization_id:org,is_active:true}}),verifyPilotSession:async()=>true,
  createAdminSupabaseClient:()=>({
   from(){return {select(){return this;},eq(){return this;},maybeSingle:async()=>({data:{is_active:active,mail_enabled:active,enabled:active}})};},
   rpc:async(name,a)=>{
    if(name==='workspace_drive_ensure_owner_quota'||name==='workspace_drive_transcript_owner_ok')return {data:active};
    if(name==='workspace_drive_transcript_read')return {data:a.p_owner===owner&&a.p_org===org&&a.p_file===file?row:null};
    if(name==='workspace_drive_transcript_list')return {data:a.p_owner===owner&&a.p_org===org?[row]:[]};throw Error('unexpected');
   },
   storage:{from:()=>({download:path=>({asStream:async()=>({data:new ReadableStream({start(c){assert.equal(path,[org,owner,file].join('/'));c.enqueue(bytes);c.close();}})})})})}
  }),getAiProvider:()=>({name:'fixture',configured:()=>true,invoke:async()=>{guru++;return {ok:true,data:{summary:'Draft',highlights:[],evidence:[1]}};}})});
 const origin='https://mail.setuflowcrm.com',req=(payload,base=origin)=>new Request(base+'/api/workspace/drive/meeting-transcripts-v3',{method:'POST',headers:{origin:base,'sec-fetch-site':'same-origin','content-type':'application/json'},body:JSON.stringify(payload)});
 assert.equal((await port(req({action:'reopen',objectId:file}))).status,200);
 const draft=await port(req({action:'guru-draft',objectId:file,mode:'summary'}));assert.equal((await draft.json()).sent,false);assert.equal(guru,1);
 userId=other;assert.equal((await port(req({action:'reopen',objectId:file}))).status,404);userId=owner;
 active=false;assert.equal((await port(req({action:'guru-draft',objectId:file,mode:'summary'}))).status,404);assert.equal(guru,1);active=true;
 assert.equal((await port(req({action:'reopen',objectId:file},'https://evil.invalid'))).status,404);
 env.SETU_WORKSPACE_TRANSCRIBE_V3_WORKER_VERIFIED='false';assert.equal((await port(req({action:'reopen',objectId:file}))).status,404);
});
