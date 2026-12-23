import {createRemoteJWKSet,jwtVerify} from 'npm:jose@6.3.1';
import * as sdk from 'npm:livekit-server-sdk@2.20.2';
import {createClient} from 'npm:@supabase/supabase-js@2.105.1';
import {createSprint54GuestGateway} from './gateway-core.mjs';
import {createPrivateTranscriptLiveKit} from './transcript-provider.mjs';
import {externalGuestLiveKit,externalGuestOrganizerLiveKit} from '../../../src/lib/workspace/meet-recovery/external-guest-livekit.ts';
import {createSupabaseTranscriptDrive} from '../../../src/lib/workspace/transcript/supabase-transcript-files.mjs';

// Replaced only by a reviewed build using exact approved deployment metadata.
// No bearer, provider key, share ticket, password or app secret belongs here.
const b=Object.freeze(__SETU_CRM_BINDING__);
const supabaseOrigin='https://sjzfzloggabsmcuxktnl.supabase.co';
const issuer='https://oidc.vercel.com/ritesh-kapoors-projects-96baac81';
const audience='https://vercel.com/ritesh-kapoors-projects-96baac81';
const team='team_FUuclvXHj0efPiI9SQJvY1nK';
const env={LIVEKIT_URL:Deno.env.get('LIVEKIT_URL'),LIVEKIT_API_KEY:Deno.env.get('LIVEKIT_API_KEY'),LIVEKIT_API_SECRET:Deno.env.get('LIVEKIT_API_SECRET')};
if(Deno.env.get('SUPABASE_URL')!==supabaseOrigin||env.LIVEKIT_URL?.replace(/\/$/,'')!==b.providerOrigin||
   !env.LIVEKIT_API_KEY||!env.LIVEKIT_API_SECRET||!Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'))throw Error('Exact pilot configuration unavailable');
const provider=createPrivateTranscriptLiveKit({env,sdk});
if(!provider)throw Error('Preview transcript provider unavailable');
const lk={providerOrigin:b.providerOrigin,key:env.LIVEKIT_API_KEY,secret:env.LIVEKIT_API_SECRET};
const guest=externalGuestLiveKit(lk),host=externalGuestOrganizerLiveKit(lk);
const rooms=new sdk.RoomServiceClient(b.providerOrigin.replace('wss:','https:'),lk.key,lk.secret,{requestTimeout:4});
const dispatch=new sdk.AgentDispatchClient(b.providerOrigin.replace('wss:','https:'),lk.key,lk.secret,{requestTimeout:4});
const admin=createClient(supabaseOrigin,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'),{auth:{autoRefreshToken:false,persistSession:false}});
const drive=createSupabaseTranscriptDrive({admin,gate:{protectedPreview:true,organizationId:b.organizationId,ownerId:b.ownerId}});
if(!drive)throw Error('Private transcript storage unavailable');
const rpc=async(name,args)=>{
   const {data,error}=await admin.rpc(name,args);
   if(error)throw Error('Pilot state unavailable');return data;
};
let keys=null;
async function verifyWorkload(token){
 try{
   if(!keys){
      const r=await fetch(issuer+'/.well-known/openid-configuration',{redirect:'error',signal:AbortSignal.timeout(3500)});
      const cfg=r.ok?await r.json():null,keyUrl=new URL(cfg?.jwks_uri??'');
      if(cfg?.issuer!==issuer||keyUrl.origin!=='https://oidc.vercel.com'||keyUrl.username||keyUrl.password||keyUrl.search||keyUrl.hash)return null;
      keys=createRemoteJWKSet(keyUrl,{timeoutDuration:3500,cooldownDuration:30000});
   }
   const {payload:p}=await jwtVerify(token,keys,{algorithms:['RS256'],issuer,audience,requiredClaims:['iss','aud','exp','iat','nbf','sub']});
   if(p.owner_id!==team||typeof p.iat!=='number'||p.iat>Math.floor(Date.now()/1000)+5||Date.now()>=b.until)return null;
   if(p.deployment_id===b.workspaceDeployment&&p.project_id===b.workspaceProject&&p.project==='setu-flow-crm'&&p.environment==='preview'&&p.custom_environment_id===undefined&&
      p.sub==='owner:ritesh-kapoors-projects-96baac81:project:setu-flow-crm:environment:preview')return 'organizer';
   if(p.deployment_id===b.guestDeployment&&p.project_id==='prj_btTU8MGEhRoFZ7aQRDR7uA4JyraY'&&p.project==='setu-meet-guest'&&
      p.environment===b.guestEnvironment&&p.custom_environment_id===b.guestCustomEnvironmentId&&
      p.sub==='owner:ritesh-kapoors-projects-96baac81:project:setu-meet-guest:environment:'+b.guestEnvironment)return 'guest';
   return null;
 }catch{return null;}
}
Deno.serve(createSprint54GuestGateway({binding:b,verifyWorkload,rpc,provider,drive,secret:lk.secret,
 media:{hostSign:host.sign,guestSign:guest.sign,remove:guest.remove,close:host.close,
   async roomSid(name){const found=await rooms.listRooms([name]);return found.length===1&&found[0]?.name===name?found[0].sid:null;}},
 async submit(roomName,agentName,metadata){
    if(b.transcriptEnabled!==true||b.workerSlotPurpose!=='build-default-preview-v1'||agentName!=='setu-transcribe-preview'||
      !/^setu-xcv-[a-f0-9]{40}$/.test(roomName))throw Error('Dispatch not approved');
    // Existing worker explicitly uses free provider default slot with Preview-only purpose.
    return dispatch.createDispatch(roomName,agentName,{metadata});
 }}));
