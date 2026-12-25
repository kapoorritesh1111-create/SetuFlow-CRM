import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const base='supabase/templates/s54-multi-meet-gateway';
const bundle=async name=>import('data:text/javascript;base64,'+Buffer.from((await build({entryPoints:[base+'/'+name],bundle:true,format:'esm',platform:'node',write:false})).outputFiles[0].text).toString('base64'));
const {createSelectiveInputs}=await bundle('selective-input-v3.mjs');
const {runSelectivePreview}=await bundle('selective-entry-v3.mjs');
const claim={scope:{organizationId:'org',meetingId:'meeting',roomId:'event'},roomSid:'RM_test',attemptId:'attempt',epoch:1,providerRun:'workerrun',inputPolicy:'fresh-publication-v1',language:'en',expiresAt:60000,providerOrigin:'wss://synthetic.invalid',token:'synthetic-token'};
const grant={roomSid:claim.roomSid,attemptId:claim.attemptId,epoch:claim.epoch,identity:'participant',admission:'owner',participantSid:'PA_test',trackSid:'TR_test',connectionEpoch:'epoch1',role:'organizer',name:'Host',allowedSinceMs:100,boundAtMs:110,publicationName:'setu-capture-'+'a'.repeat(32)};
const authority=(revision,issuedMs,grants=[grant],phase='capturing')=>({...claim,revision,issuedMs,expiresMs:issuedMs+450,startedMs:100,grants,phase,...(phase==='stopping'?{stopRevision:revision}:{})});
function fixture(){
  let time=1000,fn=null,observe=null,response=authority(1,1000),aborts=0,accepted=[];
  const input={identity:grant.identity,participantSid:grant.participantSid,trackSid:grant.trackSid,publicationName:grant.publicationName,source:'microphone',connected:true};
  const media={roomSid:claim.roomSid,verifiedPublicationIdentity:true,list:()=>[input],subscribe(_x,cb){fn=cb;return ()=>{fn=null;};},observe(cb){observe=cb;return ()=>{observe=null;};},close:async()=>{}};
  const recognition=()=>({push:f=>accepted.push(f[0]),finish:async()=>accepted.length?[{text:'Synthetic',startMs:0,endMs:20}]:[],abort(){aborts++;}});
  const frame=(n)=>fn?.({pcm:new Int16Array(320).fill(n),sampleRate:16000,channels:1,samplesPerChannel:320});
  return {media,recognition,clock:()=>time,setTime:t=>time=t,setResponse:x=>response=x,read:async()=>response,accepted,frame,aborts:()=>aborts,observeEvent:e=>observe?.(e),input};
}
test('expired higher revision never grants capture or permits fresh older revision replay',async()=>{
 const f=fixture(),i=createSelectiveInputs(claim,{media:f.media,readAuthority:f.read,openRecognition:f.recognition,now:f.clock});
 assert.equal(await i.sync(),'capturing');f.frame(1);
 f.setTime(1700);f.setResponse(authority(2,1100,[]));assert.equal(await i.sync(),'paused');f.frame(99);
 assert.deepEqual(f.accepted,[1]);
 f.setTime(1800);f.setResponse(authority(1,1800));assert.equal(await i.sync(),null);f.frame(99);
 assert.equal(f.aborts(),1);assert.deepEqual(f.accepted,[1]);await i.close();
});
test('hidden denial pauses permanently unless a fresh strict allowlist is returned; bounded worker exhaustion does not save',async()=>{
 const f=fixture();let stateReads=0,finalized=0,abandoned=0,started=0,diagnostics=[];
 const ok=await runSelectivePreview({providerOrigin:claim.providerOrigin,inputPolicy:claim.inputPolicy,now:f.clock,openMedia:async()=>f.media,openRecognition:f.recognition,
   report:(stage,result)=>diagnostics.push([stage,result]),
   call:async ({action})=>{
     if(action==='claim-selective-input')return claim;
     if(action==='selective-input-started'){started++;return true;}
     if(action==='read-selective-input'){stateReads++;return stateReads===1?authority(1,f.clock()):null;}
     if(action==='discard-selective-input'){abandoned++;return true;}
     if(action==='finish-selective-input'){finalized++;return true;}
     return true;
   },
   wait:async()=>{if(stateReads===1)f.frame(1);else f.frame(99);f.setTime(f.clock()+1000);}});
 assert.equal(ok,false);assert.equal(started,1);assert.equal(finalized,0);assert.equal(abandoned,1);
 assert.ok(stateReads>=15&&stateReads<=17);assert.ok(f.clock()<=18000);
 assert.deepEqual(f.accepted,[1]);assert.equal(f.aborts(),1);
 assert.ok(diagnostics.some(([stage,result])=>stage==='capture-authority'&&result==='failed'));
});
test('fresh changed revision withdrawing the grant aborts prior recognition and never revives old tuple',async()=>{
 const f=fixture(),i=createSelectiveInputs(claim,{media:f.media,readAuthority:f.read,openRecognition:f.recognition,now:f.clock});
 assert.equal(await i.sync(),'capturing');f.frame(1);
 f.setTime(1600);f.setResponse(null);assert.equal(await i.sync(),'paused');f.frame(99);
 f.setTime(1700);f.setResponse(authority(2,1700,[]));assert.equal(await i.sync(),'capturing');assert.equal(f.aborts(),1);f.frame(99);
 f.setTime(1800);f.setResponse(authority(3,1800,[grant]));assert.equal(await i.sync(),'capturing');f.frame(99);
 assert.deepEqual(f.accepted,[1]);await i.close();
});
