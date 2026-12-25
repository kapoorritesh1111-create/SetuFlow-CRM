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
 f.setTime(1700);f.setResponse(authority(2,1100,[]));assert.equal(await i.sync(),'paused-live');f.frame(99);
 assert.deepEqual(f.accepted,[1]);
 f.setTime(1800);f.setResponse(authority(1,1800));assert.equal(await i.sync(),null);f.frame(99);
 assert.equal(f.aborts(),1);assert.deepEqual(f.accepted,[1]);await i.close();
});
test('hidden denial pauses permanently unless a fresh strict allowlist is returned; bounded worker exhaustion does not save',async()=>{
 const f=fixture();let stateReads=0,finalized=0,abandoned=0,started=0,diagnostics=[],order=[];
 const ok=await runSelectivePreview({providerOrigin:claim.providerOrigin,inputPolicy:claim.inputPolicy,now:f.clock,openMedia:async()=>({...f.media,close:async()=>{order.push('rtc-close');}}),openRecognition:f.recognition,
   report:(stage,result)=>diagnostics.push([stage,result]),
   call:async ({action})=>{
     if(action==='claim-selective-input')return claim;
     if(action==='selective-input-started'){started++;return true;}
     if(action==='read-selective-input'){stateReads++;return stateReads===1?authority(1,f.clock()):null;}
     if(action==='discard-selective-input'){abandoned++;order.push('abandon');return true;}
     if(action==='finish-selective-input'){finalized++;return true;}
     return true;
   },
   wait:async()=>{if(stateReads===1)f.frame(1);else f.frame(99);f.setTime(f.clock()+1000);}});
 assert.equal(ok,false);assert.equal(started,1);assert.equal(finalized,0);assert.equal(abandoned,1);assert.deepEqual(order,['abandon','rtc-close']);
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

test('measured 688–1133ms server work does not consume freshly minted 450ms grant; >15s late but authentic responses preserve speech and stop finalizes',async()=>{
 const f=fixture();let reads=0,abandoned=0,finalized=null,order=[],events=[];
 const durations=[688,819,777,1133,802,924,830,910];
 const ok=await runSelectivePreview({providerOrigin:claim.providerOrigin,inputPolicy:claim.inputPolicy,now:f.clock,
   openMedia:async()=>({...f.media,close:async()=>{order.push('rtc-close');}}),
   openRecognition:()=>({push:x=>f.accepted.push(x[0]),abort(){},finish:async()=>[{text:'Synthetic first speech',startMs:0,endMs:20},{text:'Synthetic final speech',startMs:20,endMs:40}]}),
   report:(stage,result)=>events.push([stage,result]),
   call:async ({action,document})=>{
     if(action==='claim-selective-input')return claim;
     if(action==='selective-input-started')return true;
     if(action==='read-selective-input'){
       reads++;f.setTime(f.clock()+durations[(reads-1)%durations.length]); // server work BEFORE mint
       const phase=reads===25?'stopping':'capturing',issued=f.clock();
       f.setTime(issued+(reads>=2&&reads<=23?600:120)); // only actual post-mint delivery age matters
       return authority(phase==='stopping'?2:1,issued,[grant],phase);
     }
     if(action==='selective-input-stopped'){order.push('stopped');return true;}
     if(action==='finish-selective-input'){finalized=document;order.push('finalized');return true;}
     if(action==='discard-selective-input'){abandoned++;return true;}
     return true;
   },
   wait:async()=>{if(reads===1)f.frame(1);else if(reads>=2&&reads<=23)f.frame(99);else if(reads===24)f.frame(7);f.setTime(f.clock()+50);}});
 assert.equal(ok,true);assert.equal(reads,25);assert.equal(abandoned,0);
 assert.deepEqual(f.accepted,[1,7]);assert.deepEqual(order,['stopped','finalized','rtc-close']);
 assert.ok(finalized.lines[1].startMs-finalized.lines[0].endMs>15000);
 assert.ok(events.some(([stage,result])=>stage==='authority-expired'&&result==='retry'));
});

test('small future timestamp is liveness only, no media granted until clock-aligned fresh response',async()=>{
 const f=fixture(),i=createSelectiveInputs(claim,{media:f.media,readAuthority:f.read,openRecognition:f.recognition,now:f.clock});
 f.setResponse(authority(1,1250));assert.equal(await i.sync(),'paused-live');f.frame(99);
 f.setTime(1500);f.setResponse(authority(1,1400));assert.equal(await i.sync(),'capturing');f.frame(1);
 assert.deepEqual(f.accepted,[1]);await i.close();
});
