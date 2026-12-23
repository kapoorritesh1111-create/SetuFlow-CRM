import {createHash} from 'node:crypto';
import {externalGuestCleanupRoom,externalGuestMediaRoom,type ExternalGuestMediaGrant,type ExternalGuestRoom} from './external-guest-admission';

const id=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const deployment=/^dpl_[A-Za-z0-9]{15,40}$/;
const sha=/^[a-f0-9]{40}$/;
const host=/^https:\/\/[a-z0-9][a-z0-9-]*\.vercel\.app$/;
const origin=/^wss:\/\/[a-z0-9][a-z0-9-]*\.livekit\.cloud$/;
const token=/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const keyShape=(x:Record<string,unknown>,fields:string[])=>Object.keys(x).length===fields.length&&fields.every(k=>Object.hasOwn(x,k));
const display=(x:unknown)=>typeof x==='string'&&x.trim()===x&&x.length>0&&x.length<=64&&!/[\p{C}\p{Zl}\p{Zp}@]/u.test(x);

export const crmGuestOrganizerOperations=['room','crm_host_grant','crm_guest_grant','crm_guest_disconnect','crm_room_disconnect'] as const;
type Binding = {
  eventId:string;organizationId:string;ownerId:string;revision:number;providerOrigin:string;until:number;
  workspaceProject:'prj_j3kkTnBcjXKyLLEw9IEMXBfVzfFG';workspaceOrigin:string;workspaceDeployment:string;workspaceCommit:string;
  guestOrigin:string;guestDeployment:string;guestCommit:string;
};
type PilotRoom=ExternalGuestRoom&{mediaClosed:boolean};
type Ports={
  // This adapter runs AFTER exact Vercel OIDC signature, project, deployment,
  // commit binding and operation role authorization by the private gateway.
  bound:()=>Promise<boolean>;
  db:(role:'organizer'|'guest',eventId:string,operation:string,input:Record<string,unknown>)=>Promise<unknown>;
  hostSign:(room:string,owner:string,display:string,ttlSeconds:number)=>Promise<string>;
  guestSign:(grant:ExternalGuestMediaGrant)=>Promise<string>;
  remove:(room:string,identity:string)=>Promise<void>;
  close:(room:string)=>Promise<void>;
};
export function crmGuestGatewayAdapter(binding:Binding,ports:Ports,now=Date.now){
  const b=binding;
  if(![b.eventId,b.organizationId,b.ownerId].every(v=>id.test(v))||!Number.isSafeInteger(b.revision)||b.revision<1||
    !origin.test(b.providerOrigin)||!Number.isSafeInteger(b.until)||!host.test(b.workspaceOrigin)||!host.test(b.guestOrigin)||
    b.workspaceProject!=='prj_j3kkTnBcjXKyLLEw9IEMXBfVzfFG'||b.workspaceOrigin===b.guestOrigin||
    !deployment.test(b.workspaceDeployment)||!deployment.test(b.guestDeployment)||b.workspaceDeployment===b.guestDeployment||
    !sha.test(b.workspaceCommit)||!sha.test(b.guestCommit))throw Error('Invalid protected CRM binding');
  function scope(r:PilotRoom){
    const name=externalGuestCleanupRoom(r);
    return name?createHash('sha256').update(JSON.stringify([name,r.ownerId,r.opensAt,r.endsAt,r.providerOrigin,r.allowScreenShare,r.externalGuestLimit])).digest('hex'):null;
  }
  async function current():Promise<PilotRoom|null>{
    if(now()>=b.until||!await ports.bound())return null;
    const r=await ports.db('organizer',b.eventId,'room',{}) as PilotRoom|null;
    if(!r||r.eventId!==b.eventId||r.organizationId!==b.organizationId||r.ownerId!==b.ownerId||r.revision!==b.revision||
      r.providerOrigin!==b.providerOrigin||r.allowScreenShare!==false||r.externalGuestLimit!==1||
      !Number.isSafeInteger(r.endsAt)||r.endsAt>b.until||typeof r.open!=='boolean'||typeof r.mediaClosed!=='boolean'||
      !externalGuestCleanupRoom(r)||!await ports.bound())return null;
    return r;
  }
  const same=(a:PilotRoom,b:PilotRoom|null)=>!!b&&scope(a)===scope(b)&&a.open===b.open&&a.mediaClosed===b.mediaClosed;
  async function guest(r:PilotRoom,guestId:string,status:'admitted'|'revoked'){
    const rows=await ports.db('organizer',b.eventId,'list',{scope:scope(r)});
    if(!Array.isArray(rows))return null;
    const found=rows.filter(x=>x?.id===guestId&&x.status===status&&display(x.name)&&Number.isSafeInteger(x.expiresAt)&&x.expiresAt>now());
    return found.length===1?found[0]:null;
  }
  return async(role:'organizer'|'guest',eventId:string,op:string,input:Record<string,unknown>)=>{
    try{
      if(role!=='organizer'||eventId!==b.eventId||!crmGuestOrganizerOperations.includes(op as typeof crmGuestOrganizerOperations[number])||
        !input||typeof input!=='object'||Array.isArray(input))return null;
      const r=await current();if(!r)return null;
      if(op==='room'&&keyShape(input,[]))return {...r,crmBinding:{workspaceProject:b.workspaceProject,workspaceOrigin:b.workspaceOrigin,
        workspaceDeployment:b.workspaceDeployment,workspaceCommit:b.workspaceCommit,guestOrigin:b.guestOrigin,
        guestDeployment:b.guestDeployment,guestCommit:b.guestCommit}};
      if(op==='crm_room_disconnect'&&keyShape(input,[])){
        if(r.open||r.mediaClosed)return r.mediaClosed===true;
        if(!same(r,await current()))return null;
        await ports.close(externalGuestCleanupRoom(r)!);
        return true;
      }
      const name=externalGuestMediaRoom(r,now());if(!name||r.mediaClosed)return null;
      if(op==='crm_host_grant'&&keyShape(input,['displayName'])&&display(input.displayName)){
        const ttl=Math.min(85,Math.floor((r.endsAt-now())/1000)-1);
        if(ttl<1)return null;
        const bearer=await ports.hostSign(name,r.ownerId,input.displayName as string,ttl);
        if(!token.test(bearer)||bearer.length>4096||!same(r,await current()))return null;
        return {url:r.providerOrigin,token:bearer};
      }
      if(!keyShape(input,['id'])||typeof input.id!=='string'||!id.test(input.id))return null;
      if(op==='crm_guest_disconnect'){
        if(!await guest(r,input.id,'revoked')||!same(r,await current()))return null;
        await ports.remove(name,'guest-'+input.id);return true;
      }
      if(op==='crm_guest_grant'){
        const g=await guest(r,input.id,'admitted');if(!g)return null;
        const issuedAt=now(),ttl=Math.min(85,Math.floor((Math.min(r.endsAt,g.expiresAt)-issuedAt)/1000)-1);
        if(ttl<1)return null;
        const bearer=await ports.guestSign({identity:'guest-'+input.id,room:name,name:g.name,ttlSeconds:ttl,allowScreenShare:false});
        if(!token.test(bearer)||bearer.length>4096||!same(r,await current()))return null;
        const fresh=await guest(r,input.id,'admitted');
        if(!fresh||fresh.expiresAt!==g.expiresAt||fresh.name!==g.name||now()>=issuedAt+ttl*1000)return null;
        return await ports.db('organizer',b.eventId,'publish_join',{id:g.id,token:bearer,expiresAt:issuedAt+ttl*1000})===true;
      }
      return null;
    }catch{return null;}
  };
}
