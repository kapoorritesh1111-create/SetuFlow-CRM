import {createPreviewTranscriptDispatcher} from './crm-transcript-dispatch';
import {previewDispatchCapabilities,type PreviewDispatchCapability} from './managed-transcript-capability';

const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const room=/^setu-xcv-[a-f0-9]{40}$/;
const sid=/^RM_[A-Za-z0-9]{3,96}$/;
type Scope = Omit<PreviewDispatchCapability,'roomName'|'roomSid'> & {ownerId:string;roomRevision:number};
type Claim = PreviewDispatchCapability & Pick<Scope,'ownerId'|'roomRevision'>;
type Room={name:string;sid:string};
type Op='reserve_start'|'attach_room'|'reserve_dispatch'|'confirm_dispatch'|'claim_worker'|'worker_ready'|'cancel'|'status'|'lookup';
type Rpc=(args:{ev:string;org:string;actor:string;att:string;revision:number;ep:number;expires:number;
  op:Op;roomname:string|null;roomsid:string|null;dispatchid:string|null;runid:string|null})=>Promise<unknown>;
function scopeValid(s:Scope,now:number){
  return [s.eventId,s.organizationId,s.ownerId,s.attemptId].every(x=>uuid.test(x))&&
    Number.isSafeInteger(s.roomRevision)&&s.roomRevision>0&&Number.isSafeInteger(s.epoch)&&s.epoch>0&&
    Number.isSafeInteger(s.expiresAt)&&s.expiresAt-now>=5_000&&s.expiresAt-now<=90_000;
}
function publicClaim(x:Claim):PreviewDispatchCapability{
  const {eventId,organizationId,attemptId,epoch,expiresAt,roomName,roomSid}=x;
  return {eventId,organizationId,attemptId,epoch,expiresAt,roomName,roomSid};
}
/** Maps only trusted signed preview context to the service-only CAS candidate.
 * Browser requests never choose an actor, attempt, room or worker run. */
export function previewDispatchStore(rpc:Rpc){
  return (scope:Scope,op:Op,value:{room?:Room;dispatchId?:string;runId?:string}={})=>rpc({
    ev:scope.eventId,org:scope.organizationId,actor:scope.ownerId,att:scope.attemptId,
    revision:scope.roomRevision,ep:scope.epoch,expires:scope.expiresAt,op,
    roomname:value.room?.name??null,roomsid:value.room?.sid??null,
    dispatchid:value.dispatchId??null,runid:value.runId??null,
  });
}
type Store=ReturnType<typeof previewDispatchStore>;
type StartPorts={
  store:Store;
  /** Recheck live gate, exact preview pair, room state, authorization and worker marker. */
  eligible:(scope:Scope)=>Promise<boolean>;
  createAuthorizedRoom:(scope:Scope)=>Promise<Room|null>;
  observedRoomSid:(roomName:string)=>Promise<string|null>;
  /** Persist existing transcript attempt for this exact bound room. */
  materializeAttempt:(claim:Claim)=>Promise<boolean>;
  submit:(roomName:string,agentName:string,metadata:string)=>Promise<{id:string;room:string;agentName:string}>;
  secret:string;
};
/** Server gateway adapter. A single durable CAS precedes all provider work.
 * Ambiguous replies are pending, never an automatic retry. The caller must
 * keep transcript capture off/awaiting until a worker claims successfully. */
export function createManagedPreviewTranscriptStart(ports:StartPorts,clock=Date.now){
  const capability=previewDispatchCapabilities(ports.secret,clock);
  return async(scope:Scope):Promise<'disabled'|'pending'|'queued'>=>{
    if(!capability||!scopeValid(scope,clock()))return 'disabled';
    try{
      if(!await ports.eligible(scope))return 'disabled';
      if(await ports.store(scope,'reserve_start')!==true)return 'pending';
      if(!scopeValid(scope,clock())||!await ports.eligible(scope))return 'pending';
      const r=await ports.createAuthorizedRoom(scope);
      if(!r||!room.test(r.name)||!sid.test(r.sid)||await ports.observedRoomSid(r.name)!==r.sid)return 'pending';
      if(await ports.store(scope,'attach_room',{room:r})!==true)return 'pending';
      const claim={...scope,roomName:r.name,roomSid:r.sid};
      if(!scopeValid(scope,clock())||!await ports.eligible(scope)||
        await ports.materializeAttempt(claim)!==true)return 'pending';
      const dispatcher=createPreviewTranscriptDispatcher({
        eligible:async()=>scopeValid(scope,clock())&&await ports.eligible(scope),
        observedRoomSid:ports.observedRoomSid,
        reserveOnce:async()=>await ports.store(scope,'reserve_dispatch',{room:r})===true,
        capability:()=>capability.issue(publicClaim(claim)),
        submit:ports.submit,
        confirm:async(_,providerId)=>await ports.store(scope,'confirm_dispatch',{room:r,dispatchId:providerId})===true,
      },clock);
      return dispatcher(publicClaim(claim));
    }catch{return 'pending';}
  };
}
type WorkerPorts={
  store:Store;
  /** Resolve scope (owner & revision) from trusted gateway binding, not token/body. */
  binding:()=>Promise<Scope|null>;
  eligible:(scope:Scope)=>Promise<boolean>;
  observedRoomSid:(name:string)=>Promise<string|null>;
  newRun:()=>string;
  subscriber:(claim:Claim,runId:string)=>Promise<{providerOrigin:string;token:string}|null>;
  secret:string;
};
/** Exact worker callback's claim operation. It is safe to deny replay after
 * a lost response: this never opens a second provider stream. */
export function createManagedPreviewWorkerClaim(ports:WorkerPorts,clock=Date.now){
  const capabilities=previewDispatchCapabilities(ports.secret,clock);
  return async(token:unknown)=>{
    try{
      const c=capabilities?.verify(token);
      const binding=await ports.binding();
      if(!c||!binding||!scopeValid(binding,clock())||
        !(['eventId','organizationId','attemptId','epoch','expiresAt'] as const).every(k=>c[k]===binding[k])||
        !await ports.eligible(binding)||await ports.observedRoomSid(c.roomName)!==c.roomSid)return null;
      const runId=ports.newRun();
      if(!uuid.test(runId))return null;
      const r={name:c.roomName,sid:c.roomSid};
      if(await ports.store(binding,'claim_worker',{room:r,runId})!==true)return null;
      if(!await ports.eligible(binding)||await ports.observedRoomSid(c.roomName)!==c.roomSid)return null;
      const grant=await ports.subscriber({...c,ownerId:binding.ownerId,roomRevision:binding.roomRevision},runId);
      if(!grant||!/^wss:\/\/[a-z0-9][a-z0-9-]*\.livekit\.cloud$/.test(grant.providerOrigin)||
        typeof grant.token!=='string'||grant.token.length<10||grant.token.length>8192)return null;
      return {scope:{organizationId:c.organizationId,meetingId:c.eventId,roomId:c.roomSid},
        providerOrigin:grant.providerOrigin,token:grant.token,inputPolicy:'fresh-publication-v1',
        roomSid:c.roomSid,attemptId:c.attemptId,epoch:c.epoch,providerRun:runId,expiresAt:c.expiresAt,language:'en'};
    }catch{return null;}
  };
}
