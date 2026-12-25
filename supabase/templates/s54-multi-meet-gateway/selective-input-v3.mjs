import {authorizeMicrophone,forwardAuthorizedFrame} from '../s54-guest-gateway/worker-reference/src/lib/workspace/meet-recovery/selective-transcript-input.ts';

export const SELECTIVE_INPUT_POLICY='selective-microphone-v1';
export const FRESH_PUBLICATION_POLICY='fresh-publication-v1';
const publicationName=x=>typeof x==='string'&&/^setu-capture-[A-Za-z0-9_-]{32,64}$/.test(x);
export const mediaSupports=(claim,media)=>claim?.inputPolicy===FRESH_PUBLICATION_POLICY?media?.verifiedPublicationIdentity===true:media?.verifiedCaptureIntervals===true;
const MAX_AUTH_AGE=500, FRAME_MS=20, MAX_TRACKS=5, MAX_FRAME_COUNT=30*60*50;
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,180}$/.test(x);
const positive=x=>Number.isSafeInteger(x)&&x>0;
const same=(a,b,keys)=>!!a&&!!b&&keys.every(k=>a[k]===b[k]);
const scopeFields=['organizationId','meetingId','roomId'];
const grantFields=['roomSid','attemptId','epoch','identity','admission','participantSid','trackSid','connectionEpoch','role'];
const inputFields=['identity','participantSid','trackSid','source'];
const tuple=g=>JSON.stringify([g.identity,g.participantSid,g.trackSid]);
const streamKey=g=>JSON.stringify(grantFields.map(k=>g[k]));
const cleanName=x=>typeof x==='string'&&x.trim()&&x.length<=100&&!x.includes('@')&&!/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(x);
const cleanText=x=>typeof x==='string'&&x.trim()&&x.length<=4000&&!/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(x);
const fromGrant=(g,connected=true)=>({roomSid:g.roomSid,participantSid:g.participantSid,trackSid:g.trackSid,
  connectionEpoch:g.connectionEpoch,role:g.role,source:'microphone',connected});

export function validSelectiveClaim(claim,now){
  return [SELECTIVE_INPUT_POLICY,FRESH_PUBLICATION_POLICY].includes(claim?.inputPolicy)&&scopeFields.every(k=>id(claim.scope?.[k]))&&
    id(claim.roomSid)&&id(claim.providerRun)&&id(claim.attemptId)&&positive(claim.epoch)&&
    positive(claim.expiresAt)&&claim.expiresAt>now&&claim.expiresAt-now<=30*60_000&&claim.language==='en';
}
function parseAuthority(claim,response,now){
  if(response?.inputPolicy!==claim.inputPolicy||!same(response.scope,claim.scope,scopeFields)||
    !same(response,claim,['roomSid','attemptId','epoch','providerRun','language'])||
    !positive(response.issuedMs)||!positive(response.expiresMs)||!positive(response.startedMs)||
    response.startedMs>response.issuedMs||response.issuedMs>now||now-response.issuedMs>MAX_AUTH_AGE||
    response.expiresMs<=now||response.expiresMs-response.issuedMs>MAX_AUTH_AGE||response.expiresMs>claim.expiresAt||
    !positive(response.revision)||!['capturing','stopping'].includes(response.phase)||!Array.isArray(response.grants)||
    response.grants.length>MAX_TRACKS)return null;
  const fresh=claim.inputPolicy===FRESH_PUBLICATION_POLICY;
  const roomSid=response.roomSid;
  const attempt={roomSid,id:response.attemptId,startedMs:response.startedMs,
    endedMs:response.phase==='stopping'?response.issuedMs:null};
  const grants=[];
  const seen=new Set();
  for(const g of response.grants){
    if(!g||!same(g,response,['roomSid','attemptId','epoch'])||
      !['organizer','guest'].includes(g.role)||
      ![g.identity,g.admission,g.participantSid,g.trackSid,g.connectionEpoch].every(id)||!cleanName(g.name)||
      (g.retainedOnly!==undefined&&g.retainedOnly!==true)||!positive(g.allowedSinceMs)||g.allowedSinceMs<response.startedMs||g.allowedSinceMs>response.issuedMs||
      (g.role==='guest'&&(!id(g.noticeVersion)||g.acknowledgedAtMs!==g.allowedSinceMs))||
      (fresh&&(!publicationName(g.publicationName)||!positive(g.boundAtMs)||g.boundAtMs<g.allowedSinceMs||g.boundAtMs>response.issuedMs)))return null;
    // A provider track, participant, identity, or admission can belong to only
    // one authorized input in a revision. No role/name comes from the browser.
    for(const key of ['identity','participantSid','trackSid','admission']){
      const tag=key+':'+g[key];
      if(seen.has(tag))return null;
      seen.add(tag);
    }
    const clean={...Object.fromEntries(grantFields.map(k=>[k,g[k]])),name:g.name.trim(),source:'microphone',
      ...(fresh?{publicationName:g.publicationName,boundAtMs:g.boundAtMs}:{}),allowedSinceMs:g.allowedSinceMs,noticeVersion:g.noticeVersion??null,acknowledgedAtMs:g.acknowledgedAtMs??null,...(g.retainedOnly?{retainedOnly:true}:{})};
    if(!authorizeMicrophone({...attempt,endedMs:null},fromGrant(clean),clean))return null;
    grants.push(clean);
  }
  const fingerprint=JSON.stringify([response.phase,response.startedMs,grants.sort((a,b)=>tuple(a).localeCompare(tuple(b)))]);
  return {attempt,grants,issued:response.issuedMs,expires:response.expiresMs,revision:response.revision,fingerprint,phase:response.phase,stopRevision:positive(response.stopRevision)?response.stopRevision:response.revision};
}

function runCleanup(fn){try{return Promise.resolve(fn()).catch(()=>{});}catch{return Promise.resolve();}}

/**
 * Worker-only input fan-in. readAuthority is an authenticated server-side
 * observation combining committed consent with the current provider roster.
 * media.list is the worker's independently observed LiveKit publication list.
 * media frames require provider-verified capture intervals, not delivery time.
 * No PCM queue, file, echo track, video, or alternative recognition pathway.
 */
export function createSelectiveInputs(claim,{media,readAuthority,openRecognition,now=Date.now,onPause=()=>{},onForwardedFrame=()=>{}}){
  if(!validSelectiveClaim(claim,now())||!mediaSupports(claim,media)||media.roomSid!==claim.roomSid||
    typeof readAuthority!=='function'||typeof openRecognition!=='function')return null;
  const fresh=claim.inputPolicy===FRESH_PUBLICATION_POLICY;
  const identityFields=fresh?[...inputFields,'publicationName']:inputFields;
  const authorizationFields=fresh?[...grantFields,'publicationName','boundAtMs']:grantFields;
  let active=null, revision=0, fingerprint='', issued=0, observedRevision=0, observedIssued=0, frozen=false, failed=false, paused=false, meetingStart=null, localClock=0;
  const tracks=new Map(), retired=new Set(), tupleBindings=new Map(), recognizers=new Map(), cleanups=new Set();
  const queueCleanup=fn=>{
    const pending=runCleanup(fn);
    cleanups.add(pending);
    void pending.finally(()=>cleanups.delete(pending));
  };
  function guardedNow(){
    const current=now();
    if(!positive(current)||current<localClock){invalidate();return null;}
    localClock=current;
    return current;
  }
  function revoke(trackId,keepRecognition=false){
    const entry=tracks.get(trackId);
    if(!entry)return;
    tracks.delete(trackId);
    if(entry.unsubscribe)queueCleanup(entry.unsubscribe);
    retired.add(trackId);
    if(!keepRecognition){
      const stream=recognizers.get(entry.key);
      if(stream){recognizers.delete(entry.key);try{stream.recognition.abort();}catch{/* continue other tracks */}}
    }
  }
  function invalidate(){
    if(failed)return;
    active=null;failed=true;frozen=true;
    for(const k of [...tracks.keys()])revoke(k);
    for(const x of recognizers.values())try{x.recognition.abort();}catch{/* continue other tracks */}
    recognizers.clear();
  }
  function revokeAllActive(){
    active=null;
    for(const k of [...tracks.keys()])revoke(k);
  }
  function pause(reason){
    if(!paused){
      paused=true;
      for(const entry of tracks.values())entry.gap=true;
      try{onPause(reason);}catch{/* diagnostic only */}
    }
    return 'paused';
  }
  function snapshotEligible(t){
    return !paused&&!frozen&&active?.phase==='capturing'&&t<active.expires&&t<claim.expiresAt;
  }
  function onFrame(entry,event){
    const t=guardedNow();
    if(t===null||!snapshotEligible(t)){
      if(!frozen&&active&&t!==null&&t>=active.expires){if(fresh)pause('authority-expired');else revokeAllActive();}
      return;
    }
    if(tracks.get(tuple(entry.g))!==entry)return;
    const current=active.grants.find(g=>same(g,entry.g,authorizationFields));
    let currentInput;
    try{currentInput=media.list().find(x=>same(x,entry.input,identityFields)&&x.connected);}
    catch{invalidate();return;}
    if(!current||current.retainedOnly||!currentInput){revoke(tuple(entry.g),!!current&&(current.retainedOnly||!currentInput));return;}
    const {fromMs,throughMs,pcm,sampleRate,channels,samplesPerChannel}=event??{};
    // A wall-clock timestamp synthesized on receipt is not trusted. The adapter
    // supplies these intervals; no source interval, no speech leaves the worker.
    if(!(pcm instanceof Int16Array)||pcm.length!==320||sampleRate!==16_000||channels!==1||samplesPerChannel!==320)return;
    if(!fresh&&(!positive(fromMs)||!positive(throughMs)||throughMs-fromMs!==FRAME_MS||throughMs>t||throughMs>=claim.expiresAt))return;
    try{
      const push=frame=>{
        let stream=recognizers.get(entry.key);
        if(!stream){
          // Silence is not a precondition for another participant. Do not start a
          // provider stream for digital silence. Once started, preserve intervening
          // silent frames so recognised speech timing stays consistent.
          if(!frame.some(sample=>sample!==0))return;
          stream={recognition:openRecognition(claim.language),name:current.name,grant:entry.g,intervals:[],positions:[{frameIndex:0,offsetMs:t}],frameCount:0,offsetMs:t};
          recognizers.set(entry.key,stream);
        }
        const spans=stream.intervals;
        // Map STT's compact input clock onto the actual estimated meeting
        // timeline. A paused interval never becomes fabricated silent PCM.
        if(fresh&&entry.gap&&stream.frameCount){
          const last=stream.positions.at(-1);
          const offsetMs=Math.max(t,last.offsetMs+(stream.frameCount-last.frameIndex)*FRAME_MS);
          stream.positions.push({frameIndex:stream.frameCount,offsetMs});
        }
        entry.gap=false;
        if(stream.frameCount>=MAX_FRAME_COUNT||(!fresh&&spans.length&&fromMs<spans.at(-1).throughMs))return;
        stream.recognition.push(frame);
        try{onForwardedFrame(frame.some(sample=>sample!==0));}catch{/* counter only */}
        // Presentation offset only: receiver arrival is not a consent or capture clock.
        if(!fresh)spans.push({fromMs,throughMs});
        stream.frameCount++;
      };
      if(fresh){
        if(t>=current.boundAtMs&&authorizeMicrophone(active.attempt,fromGrant(current),current))push(pcm);
      }else forwardAuthorizedFrame(active.attempt,fromGrant(current),current,entry.grant,{fromMs,throughMs},pcm,push);
    }catch{invalidate();}
  }
  function install(g,input){
    const trackId=tuple(g),key=streamKey(g)+(fresh?JSON.stringify([g.publicationName,g.boundAtMs]):'');
    const known=tupleBindings.get(trackId);
    if(retired.has(trackId)||known&&known!==key)return;
    tupleBindings.set(trackId,key);
    const grant=authorizeMicrophone(active.attempt,fromGrant(g),g);
    if(!grant)return;
    const entry={key,g,input,grant,unsubscribe:null};
    tracks.set(trackId,entry);
    try{
      const close=media.subscribe(input,event=>onFrame(entry,event));
      if(typeof close!=='function')throw Error('Transcript input missing subscription cleanup');
      if(tracks.get(trackId)===entry)entry.unsubscribe=close;
      else queueCleanup(close);
    }catch{invalidate();}
  }
  function reconcile(){
    const t=guardedNow();
    if(t===null||!snapshotEligible(t))return;
    let live;
    try{live=media.list().filter(p=>p.connected&&p.source==='microphone');}
    catch{invalidate();return;}
    for(const [k,entry] of tracks){
      const current=active.grants.find(g=>same(g,entry.g,authorizationFields)&&g.allowedSinceMs===entry.g.allowedSinceMs&&g.name===entry.g.name);
      if(!current||current.retainedOnly||!live.some(p=>same(p,entry.input,identityFields)))revoke(k,!!current);
    }
    for(const g of active.grants){
      const input=live.find(p=>same(p,g,identityFields));
      if(input&&!g.retainedOnly&&!tracks.has(tuple(g)))install(g,input);
    }
  }
  const off=media.observe(event=>{
    if(event?.type==='disconnect'||event?.type==='reconnect'||event?.type==='mismatch'){
      invalidate();
      return;
    }
    if(event?.type==='publication-ended'){
      for(const [key,entry] of tracks){
        if(same(event.input,entry.input,identityFields))revoke(key,!!active?.grants.some(g=>same(g,entry.g,authorizationFields)));
      }
    }
    reconcile();
  });

  async function sync(){
    if(frozen||failed)return null;
    let response;
    try{response=await readAuthority(claim);}catch{if(!fresh){invalidate();return null;}response=null;}
    // For the production fresh-publication policy, a transport interruption
    // pauses forwarding immediately. We keep draining/discarding RTC frames,
    // retaining only previously-authorized recognition until a fresh server
    // allowlist arrives. No buffered PCM and no stale grant can resume.
    if(fresh&&response==null){
      const t=guardedNow();
      if(t===null||t>=claim.expiresAt){invalidate();return null;}
      return pause('authority-unavailable');
    }
    const t=guardedNow();
    if(frozen||t===null||t>=claim.expiresAt){invalidate();return null;}
    const checked=parseAuthority(claim,response,t);
    // Validate a delayed envelope at its own issuance time only to distinguish
    // an expired but structurally authentic response from a malformed response.
    // It is never installed, never updates the accepted revision or grants,
    // and cannot authorize audio. Hard-reject old revisions or issuance.
    if(fresh&&!checked&&(response?.issuedMs<=t&&response?.expiresMs<=t||response?.issuedMs>t&&response.issuedMs-t<=1000)){
      const stale=parseAuthority(claim,response,response.issuedMs);
      if(stale&&stale.revision>=observedRevision&&stale.issued>=observedIssued&&
        (meetingStart===null||stale.attempt.startedMs===meetingStart)){
        observedRevision=stale.revision;observedIssued=stale.issued;
        pause(response.issuedMs>t?'authority-clock-skew':'authority-expired');return 'paused-live';
      }
    }
    const downgrade=checked&&active&&checked.phase===active.phase&&checked.attempt.startedMs===active.attempt.startedMs&&
      checked.grants.length===active.grants.length&&checked.grants.every(g=>{
        const old=active.grants.find(x=>tuple(x)===tuple(g));
        if(!old||old.retainedOnly&&!g.retainedOnly)return false;
        const {retainedOnly:_,...a}=old,{retainedOnly:__,...b}=g;
        return JSON.stringify(a)===JSON.stringify(b);
      });
    if(!checked||checked.revision<observedRevision||checked.issued<observedIssued||
      meetingStart!==null&&checked.attempt.startedMs!==meetingStart||
      checked.revision===revision&&fingerprint!==checked.fingerprint&&!downgrade){invalidate();return null;}
    meetingStart=checked.attempt.startedMs;
    active=checked;paused=false;revision=checked.revision;fingerprint=checked.fingerprint;issued=checked.issued;observedRevision=revision;observedIssued=issued;
    if(checked.phase==='stopping'){
      frozen=true;
      // A stop response is an explicit allowlist for final text retention, not
      // an authorization to keep every stream we previously had. If stop and
      // withdrawal were observed in one update, do not retain withdrawn input.
      for(const [key,entry] of tracks){
        const retain=checked.grants.some(g=>same(g,entry.g,authorizationFields)&&g.allowedSinceMs===entry.g.allowedSinceMs&&
          g.noticeVersion===entry.g.noticeVersion&&g.name===entry.g.name);
        revoke(key,retain);
      }
      for(const [key,stream] of recognizers){
        if(!checked.grants.some(g=>same(g,stream.grant,authorizationFields)&&g.allowedSinceMs===stream.grant.allowedSinceMs&&
          g.noticeVersion===stream.grant.noticeVersion&&g.name===stream.grant.name)){
          recognizers.delete(key);try{stream.recognition.abort();}catch{/* preserve other streams */}
        }
      }
      return checked.phase;
    }
    // A publisher ended locally before the Stop request reached the gateway.
    // Hold only previously-authorized speech while the durable grant remains
    // current. Any observed withdrawal still discards that source.
    for(const [key,stream] of recognizers){
      if(!checked.grants.some(g=>same(g,stream.grant,authorizationFields)&&g.allowedSinceMs===stream.grant.allowedSinceMs&&
        g.noticeVersion===stream.grant.noticeVersion&&g.name===stream.grant.name)){
        recognizers.delete(key);try{stream.recognition.abort();}catch{/* preserve other streams */}
      }
    }
    reconcile();
    return failed?null:checked.phase;
  }
  async function finish(){
    if(failed||active?.phase!=='stopping'||!frozen)return null;
    const lines=[];
    const begin=active.attempt.startedMs;
    try{
      await Promise.all([...cleanups]);
      for(const {recognition,name,intervals,positions,frameCount,offsetMs} of recognizers.values()){
        const rows=await recognition.finish();
        if(!Array.isArray(rows)||rows.length>1000)return null;
        for(const line of rows){
          const {text,startMs,endMs}=line??{};
          if(!cleanText(text)||!Number.isSafeInteger(startMs)||!Number.isSafeInteger(endMs)||startMs<0||
            endMs<=startMs||endMs>frameCount*FRAME_MS)continue;
          const left=fresh?null:intervals[Math.floor(startMs/FRAME_MS)],right=fresh?null:intervals[Math.ceil(endMs/FRAME_MS)-1];
          const estimate=(ms,rightBoundary=false)=>{
            const frame=Math.max(0,rightBoundary?Math.ceil(ms/FRAME_MS)-1:Math.floor(ms/FRAME_MS));
            const segment=positions.findLast(p=>p.frameIndex<=frame);
            return segment.offsetMs-begin+ms-segment.frameIndex*FRAME_MS;
          };
          const start=fresh?estimate(startMs):left.fromMs-begin+(startMs%FRAME_MS);
          const end=fresh?estimate(endMs,true):right.throughMs-begin-((FRAME_MS-endMs%FRAME_MS)%FRAME_MS);
          lines.push({speaker:name,startMs:start,endMs:end,text:text.trim()});
        }
      }
      lines.sort((a,b)=>a.startMs-b.startMs);
      return lines.length?{format:'setu-transcript-v1',language:claim.language,...(fresh?{timing:'estimated'}:{}),lines}:null;
    }catch{return null;}
    finally{await close();}
  }
  async function close(){
    invalidate();
    if(typeof off==='function')await runCleanup(off);
    await Promise.all([...cleanups]);
  }
  return {sync,finish,close,stopRevision:()=>active?.phase==='stopping'?active.stopRevision:null};
}
