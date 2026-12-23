import {jwtVerify,createRemoteJWKSet} from 'npm:jose@6.3.1';
import * as sdk from 'npm:livekit-server-sdk@2.20.2';
import {createClient} from 'npm:@supabase/supabase-js@2.105.1';
import {multiMeetCallProvider} from './call-provider.mjs';
import {multiTranscriptControl} from './transcript-gateway.mjs';
import {createPrivateTranscriptLiveKit} from '../s54-guest-gateway/transcript-provider.mjs';
import {createSupabaseTranscriptDrive} from '../../../src/lib/workspace/transcript/supabase-transcript-files.mjs';
import {multiMeetCallGateway} from './call-gateway.mjs';
const base='https://sjzfzloggabsmcuxktnl.supabase.co';
const issuer='https://oidc.vercel.com/ritesh-kapoors-projects-96baac81';
const audience='https://vercel.com/ritesh-kapoors-projects-96baac81';
const project='prj_j3kkTnBcjXKyLLEw9IEMXBfVzfFG';
const guestProject='prj_btTU8MGEhRoFZ7aQRDR7uA4JyraY';
const team='team_FUuclvXHj0efPiI9SQJvY1nK';
const env=Object.fromEntries(['LIVEKIT_URL','LIVEKIT_API_KEY','LIVEKIT_API_SECRET'].map(k=>[k,Deno.env.get(k)]));
if(Deno.env.get('SUPABASE_URL')!==base||!Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'))throw new Error('Invalid storage binding');
const admin=createClient(base,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'),{auth:{persistSession:false,autoRefreshToken:false}});
const provider=multiMeetCallProvider({env,sdk});
if(!provider)throw new Error('Invalid LiveKit binding');
let keys;
const verifyWorkload=async token=>{
 try{
   if(!keys){
     const r=await fetch(issuer+'/.well-known/openid-configuration',{redirect:'error',signal:AbortSignal.timeout(3500)});
     const c=r.ok?await r.json():null,k=new URL(c?.jwks_uri??'');
     if(c?.issuer!==issuer||k.origin!=='https://oidc.vercel.com'||k.search||k.hash||k.username||k.password)return null;
     keys=createRemoteJWKSet(k,{timeoutDuration:3500,cooldownDuration:30000});
   }
   const {payload:p}=await jwtVerify(token,keys,{issuer,audience,algorithms:['RS256'],requiredClaims:['iss','aud','exp','iat','nbf','sub']});
   if(p.owner_id!==team||p.environment!=='production'||p.custom_environment_id!==undefined)return null;
   // Pin approved individual deployments while the first real broad release is verified.
   if(!/^dpl_[A-Za-z0-9]{15,40}$/.test(p.deployment_id??''))return null;
   if(p.project_id===project&&p.project==='setu-flow-crm'&&p.deployment_id===Deno.env.get('SETU_WORKSPACE_MEET_CRM_DEPLOYMENT_ID')&&p.sub==='owner:ritesh-kapoors-projects-96baac81:project:setu-flow-crm:environment:production')return 'host';
   if(p.project_id===guestProject&&p.project==='setu-meet-guest'&&p.deployment_id===Deno.env.get('SETU_WORKSPACE_MEET_GUEST_DEPLOYMENT_ID')&&p.sub==='owner:ritesh-kapoors-projects-96baac81:project:setu-meet-guest:environment:production')return 'guest';
   return null;
 }catch{return null;}
};
const rpc=async(name,args)=>{const {data,error}=await admin.rpc(name,args);if(error)throw Error('Meeting state unavailable');return data;};
const capture=createPrivateTranscriptLiveKit({env,sdk,authorizedMode:'multi-meet-v3'});
const dispatch=new sdk.AgentDispatchClient(env.LIVEKIT_URL.replace('wss:','https:'),env.LIVEKIT_API_KEY,env.LIVEKIT_API_SECRET,{requestTimeout:4});
const verified=()=>Deno.env.get('SETU_WORKSPACE_TRANSCRIBE_V3_ENABLED')==='true'&&Deno.env.get('SETU_WORKSPACE_TRANSCRIBE_V3_WORKER_VERIFIED')==='true'&&Deno.env.get('SETU_WORKSPACE_DRIVE_MULTIUSER_ENABLED')==='true';
const transcript=capture?multiTranscriptControl({rpc,provider:capture,callProvider:provider,secret:env.LIVEKIT_API_SECRET,enabled:verified,
  submit:(roomName,name,metadata)=>dispatch.createDispatch(roomName,name,{metadata}),
  driveFor:async(organizationId,ownerId)=>verified()?createSupabaseTranscriptDrive({admin,gate:{productionMeetVerified:true,organizationId,ownerId}}):null,
}):null;
Deno.serve(multiMeetCallGateway({rpc,provider,transcript,verifyWorkload,enabled:()=>Deno.env.get('SETU_WORKSPACE_MEET_ROOMS_ENABLED')==='true'&&Deno.env.get('SETU_WORKSPACE_MEET_PROVIDER_VERIFIED')==='true'}));
