import {createSelectiveInputs,SELECTIVE_INPUT_POLICY,validSelectiveClaim,mediaSupports} from './selective-input-v3.mjs';
const bounded=async(task,limit)=>{
  let timer;
  try{return await Promise.race([Promise.resolve().then(task),new Promise((_,reject)=>{
    timer=setTimeout(()=>reject(Error('Selective transcript operation expired')),limit);
  })]);}
  finally{clearTimeout(timer);}
};

/** Invoke via the ordinary worker CLI's explicit selective input mode. Ports
 * must be trusted local infrastructure. Production ports are not provisioned.
 * Denying readiness does not fall back to named capture or alter client media. */
export async function runSelectivePreview({providerOrigin,call,openMedia,openRecognition,wait,now=Date.now,inputPolicy=SELECTIVE_INPUT_POLICY,report=()=>{},onForwardedFrame=()=>{},onAuthority=()=>{}}){
  if(typeof openMedia!=='function')return false;
  let claim=null,media=null,inputs=null,abandoned=false,completed=false,bound=false;
  let stage='claim';const mark=(next,result='start')=>{stage=next;report(next,result);};
  try{
    const fresh=inputPolicy==='fresh-publication-v1';
    const freshOutputWait=fresh?8000:5000;
    mark('claim');
    claim=await bounded(()=>call({action:'claim-selective-input',inputPolicy},true),12000);
    if(!claim){report(stage,'failed');return false;}
    if(!validSelectiveClaim(claim,now())||claim.inputPolicy!==inputPolicy||claim.providerOrigin!==providerOrigin||
      typeof claim.token!=='string'||claim.token.length<10||claim.token.length>8192){report(stage,'failed');return false;}
    report(stage,'ok');mark('private-room-connect');
    bound=true;
    const connection=Promise.resolve().then(()=>openMedia(claim));
    void connection.then(m=>{if(abandoned)return m?.close();}).catch(()=>{});
    try{media=await bounded(()=>connection,15000);}catch(error){abandoned=true;throw error;}
    if(!mediaSupports(claim,media)||media.roomSid!==claim.roomSid){report(stage,'failed');return false;}
    report(stage,'ok');mark('ready');
    const head={run:claim.providerRun,attemptId:claim.attemptId,epoch:claim.epoch,inputPolicy};
    if(await bounded(()=>call({action:'selective-input-started',...head}),7500)!==true){report(stage,'failed');return false;}
    report(stage,'ok');mark('initial-authority');
    let firstAuthority=true,lastReachable=now();
    inputs=createSelectiveInputs(claim,{media,now,openRecognition,onForwardedFrame,onPause:reason=>report(reason,'retry'),
      readAuthority:async()=>{
        if(!firstAuthority)return bounded(()=>call({action:'read-selective-input',...head}),4200);
        // The worker has not subscribed to any publication yet. Retries may
        // wait for delivery, but never extend the authority's 450ms expiry.
        let lastResponse=null;
        for(let i=0;i<3;i++){
          let result;
          try{result=await bounded(()=>call({action:'read-selective-input',...head,initial:true}),4200);}catch{}
          const t=now();
          if(result?.invalid===true)return result;
          if(result)lastResponse=result;
          if(result?.issuedMs<=t&&result?.expiresMs>t&&t-result.issuedMs<=500){firstAuthority=false;report(stage,'ok');mark('capture-authority');return result;}
          if(result?.expiresMs<=t)report('authority-expired','retry');
          if(i<2){report(stage,'retry');await new Promise(r=>setTimeout(r,100));}
        }
        return lastResponse;
      }});
    if(!inputs){report(stage,'failed');return false;}
    while(now()<claim.expiresAt){
      const phase=await inputs.sync();
      if(phase==='stopping'){
        const stopRevision=inputs.stopRevision();
        const doc=await bounded(()=>inputs.finish(),freshOutputWait);
        if(!doc||!Number.isSafeInteger(stopRevision)){mark('no-speech','failed');return false;}
        mark('finalize');
        if(await bounded(()=>call({action:'selective-input-stopped',...head,stopRevision}),fresh?2500:1000)!==true)return false;
        completed=await bounded(()=>call({action:'finish-selective-input',...head,stopRevision,document:doc}),fresh?18000:1000)===true;
        report(stage,completed?'ok':'failed');if(completed)mark('complete','ok');return completed;
      }
      if(phase==='paused-live'&&fresh){
        // A structurally valid, exact signed response proves the active job
        // is still reachable even when its audio authority expired in flight.
        // It can never grant audio or finalize. Keep checking the same attempt.
        lastReachable=now();onAuthority('stale');report(stage,'retry');
      }else if(phase==='paused'&&fresh){
        report(stage,'retry');
        if(now()-lastReachable>=15000){report(stage,'failed');return false;}
      }else if(phase==='capturing'){lastReachable=now();onAuthority('fresh');}
      else {report(stage,'failed');return false;}
      await bounded(()=>wait(fresh?50:150),300);
    }
    return false;
  }catch{report(stage,'failed');return false;}
  finally{
    if(inputs)await bounded(()=>inputs.close(),1000).catch(()=>{});
    // Commit failure before disconnecting the dispatched RTC participant;
    // LiveKit may tear the job down as soon as that participant leaves.
    if(!completed&&bound)await bounded(()=>{
      return call({action:'discard-selective-input',run:claim.providerRun,attemptId:claim.attemptId,
        epoch:claim.epoch,inputPolicy});
    },2800).catch(()=>{});
    if(media)await bounded(()=>media.close(),1000).catch(()=>{});
  }
}
