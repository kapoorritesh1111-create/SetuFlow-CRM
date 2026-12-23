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
export async function runSelectivePreview({providerOrigin,call,openMedia,openRecognition,wait,now=Date.now,inputPolicy=SELECTIVE_INPUT_POLICY}){
  if(typeof openMedia!=='function')return false;
  let claim=null,media=null,inputs=null,abandoned=false,completed=false,bound=false;
  try{
    const fresh=inputPolicy==='fresh-publication-v1';
    const freshOutputWait=fresh?8000:5000;
    const expires=now()+60_000;
    while(!claim&&now()<expires){
      claim=await bounded(()=>call({action:'claim-selective-input',inputPolicy},true),2500);
      if(!claim)await bounded(()=>wait(700),900);
    }
    if(!validSelectiveClaim(claim,now())||claim.inputPolicy!==inputPolicy||claim.providerOrigin!==providerOrigin||
      typeof claim.token!=='string'||claim.token.length<10||claim.token.length>8192)return false;
    bound=true;
    const connection=Promise.resolve().then(()=>openMedia(claim));
    void connection.then(m=>{if(abandoned)return m?.close();}).catch(()=>{});
    try{media=await bounded(()=>connection,8000);}catch(error){abandoned=true;throw error;}
    if(!mediaSupports(claim,media)||media.roomSid!==claim.roomSid)return false;
    const head={run:claim.providerRun,attemptId:claim.attemptId,epoch:claim.epoch,inputPolicy};
    if(await bounded(()=>call({action:'selective-input-started',...head}),1000)!==true)return false;
    inputs=createSelectiveInputs(claim,{media,now,openRecognition,
      readAuthority:()=>bounded(()=>call({action:'read-selective-input',...head}),500)});
    if(!inputs)return false;
    while(now()<claim.expiresAt){
      const phase=await inputs.sync();
      if(phase==='stopping'){
        const stopRevision=inputs.stopRevision();
        const doc=await bounded(()=>inputs.finish(),freshOutputWait);
        if(!doc||!Number.isSafeInteger(stopRevision))return false;
        if(await bounded(()=>call({action:'selective-input-stopped',...head,stopRevision}),fresh?2500:1000)!==true)return false;
        completed=await bounded(()=>call({action:'finish-selective-input',...head,stopRevision,document:doc}),fresh?18000:1000)===true;
        return completed;
      }
      if(phase!=='capturing')return false;
      await bounded(()=>wait(150),300);
    }
    return false;
  }catch{return false;}
  finally{
    if(inputs)await bounded(()=>inputs.close(),1000).catch(()=>{});
    if(media)await bounded(()=>media.close(),1000).catch(()=>{});
    if(!completed&&bound)await bounded(()=>{
      return call({action:'discard-selective-input',run:claim.providerRun,attemptId:claim.attemptId,
        epoch:claim.epoch,inputPolicy});
    },1000).catch(()=>{});
  }
}
