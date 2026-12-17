import { AgentDispatchClient } from 'livekit-server-sdk';

const v4='[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}';
const attemptPattern=new RegExp('^'+v4+'$');
const inputRoom=/^setu-xcv-[a-f0-9]{40}$/;
const participantRoom=/^RM_[A-Za-z0-9]{5,80}$/;
const dispatchId=/^AD_[A-Za-z0-9]{5,80}$/;
const stagingDeployment='staging';
const providerOrigin=/^wss:\/\/[a-z0-9][a-z0-9-]*\.livekit\.cloud$/;
const agent='setu-transcribe-preview';

type Claim=Readonly<{
  attemptId:string;roomName:string;roomSid:string;expiresAt:number;epoch:number;
}>;
type DispatchPorts={
  // Server off-switch and spend window gate, bound to the approved Preview
  // pair. The implementation must never treat a client request as a grant.
  eligible:(claim:Claim)=>Promise<boolean>;
  // A durable compare-and-set scoped to attempt + epoch + roomSid. No retry
  // after submission timeout; let the worker claim or the reservation expire.
  reserveOnce:(claim:Claim)=>Promise<boolean>;
  observedRoomSid:(name:string)=>Promise<string|null>;
  submit:(roomName:string,agentName:string, metadata:string)=>Promise<{id:string;room:string;agentName:string}>;
  confirm:(claim:Claim,providerId:string)=>Promise<boolean>;
};

export function createPreviewTranscriptDispatcher(ports:DispatchPorts,clock=Date.now){
  return async (claim:Claim):Promise<'disabled'|'pending'|'queued'>=>{
    try{
      const now=clock();
      if(!attemptPattern.test(claim.attemptId)||!inputRoom.test(claim.roomName)||!participantRoom.test(claim.roomSid)||
         !Number.isSafeInteger(claim.epoch)||claim.epoch<1||!Number.isSafeInteger(claim.expiresAt)||claim.expiresAt<=now||
         claim.expiresAt-now>90_000||!await ports.eligible(claim)||
         await ports.observedRoomSid(claim.roomName)!==claim.roomSid)return 'disabled';
      if(!await ports.reserveOnce(claim))return 'pending';
      if(clock()>=claim.expiresAt||!await ports.eligible(claim)||
         await ports.observedRoomSid(claim.roomName)!==claim.roomSid)return 'pending';
      const metadata=JSON.stringify({attemptId:claim.attemptId,roomSid:claim.roomSid,epoch:claim.epoch,expiresAt:claim.expiresAt});
      const r=await ports.submit(claim.roomName,agent,metadata);
      if(!dispatchId.test(r?.id)||r.room!==claim.roomName||r.agentName!==agent)return 'pending';
      return await ports.confirm(claim,r.id)?'queued':'pending';
    }catch{return 'pending';}
  };
}

// Adapter is not mounted until the exact existing provider project, agent
// deployment and per-attempt DB reservation are authorized and verified.
export function liveKitPreviewDispatch({origin,key,secret,deployment}:{origin:string;key:string;secret:string;deployment:string}){
  if(!providerOrigin.test(origin)||!key||secret.length<20||deployment!==stagingDeployment)return null;
  const client=new AgentDispatchClient(origin.replace(/^wss:/,'https:'),key,secret);
  return async (roomName:string,agentName:string,metadata:string)=>{
    if(!inputRoom.test(roomName)||agentName!==agent||metadata.length>300)throw new Error('Invalid preview dispatch scope.');
    return client.createDispatch(roomName,agentName,{metadata,deployment});
  };
}
