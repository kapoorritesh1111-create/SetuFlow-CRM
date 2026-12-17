import type {HostTranscriptOperation,HostTranscriptState} from './external-guest-organizer-state';
import type {externalGuestAdmission} from './external-guest-admission';

export type HostInputOperation='status'|'lease'|'bind'|'mute';
type Admission=ReturnType<typeof externalGuestAdmission>;
type Host=Parameters<Admission['issue']>[0];
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const secret=/^[A-Za-z0-9_-]{43}$/;
const maxBody=640;
const invisible={
  'Cache-Control':'private, no-store',
  'Referrer-Policy':'no-referrer',
  'X-Robots-Tag':'noindex, nofollow',
  'X-Content-Type-Options':'nosniff',
};

function httpsOrigin(value:string){
  try{const url=new URL(value);return url.protocol==='https:'&&value===url.origin&&!url.port;}catch{return false;}
}
function targeted(request:Request,expectedOrigin:string,exactPath:string){
  const target=new URL(request.url);
  return request.method==='POST'&&target.origin===expectedOrigin&&target.pathname===exactPath&&
    !target.search&&!target.hash&&request.headers.get('origin')===expectedOrigin;
}
async function payload(request:Request):Promise<Record<string,unknown>|null>{
  const type=request.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  const length=request.headers.get('content-length');
  if(type!=='application/json'||!request.body||
    (length!==null&&(!/^\d{1,3}$/.test(length)||Number(length)>maxBody)))return null;
  const reader=request.body.getReader(),buffer=new Uint8Array(maxBody);
  let used=0;
  for(;;){
    const {done,value}=await reader.read();
    if(done)break;
    if(used+value.length>maxBody){await reader.cancel();return null;}
    buffer.set(value,used);used+=value.length;
  }
  if(length!==null&&Number(length)!==used)return null;
  try {
    const body:unknown=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(buffer.subarray(0,used)));
    return body&&typeof body==='object'&&!Array.isArray(body)?body as Record<string,unknown>:null;
  }catch{return null;}
}
const only=(body:Record<string,unknown>,keys:string)=>Object.keys(body).sort().join(',')===keys;
const hidden=()=>new Response(null,{status:404,headers:invisible});
const json=(value:unknown,extra:Record<string,string>={})=>Response.json(value,{headers:{...invisible,...extra}});

// Mount the host endpoint only after verified Workspace auth. Guest ingress remains separate.
export function externalGuestHttp({
  hostOrigin,guestOrigin,eventId,admission,verifiedHost,organizerConnection,finishRoom,guestConnection,publishGuestGrant,transcriptControl,transcriptInput,now,allowManualInvite=false,
}:{
  hostOrigin:string;guestOrigin:string;eventId:string;admission:Admission;
  verifiedHost:(request:Request)=>Promise<Host>;
  organizerConnection?:(request:Request)=>Promise<{url:string;token:string}|null>;
  finishRoom?:(request:Request)=>Promise<{closed:true;disconnectPending:boolean}|null>;
  guestConnection?:(proof:string)=>Promise<{url:string;token:string}|null>;
  publishGuestGrant?:(actor:Host,id:string)=>Promise<boolean>;
  transcriptControl?:(operation:HostTranscriptOperation)=>Promise<HostTranscriptState|null>;
  transcriptInput?:(operation:HostInputOperation,input:Record<string,unknown>)=>Promise<unknown>;
  now:()=>number;
  allowManualInvite?:boolean;
}){
  if(!httpsOrigin(hostOrigin)||!httpsOrigin(guestOrigin)||hostOrigin===guestOrigin||!uuid.test(eventId))
    throw Error('Guest ingress must use a distinct HTTPS origin and an exact event.');
  const hostPath='/api/workspace/meet-guest/'+eventId;
  const guestPath='/api/meet-guest/'+eventId;
  const cookie='__Host-setu-guest-'+eventId;
  function proofFor(request:Request){
    const values=(request.headers.get('cookie')??'').split(';')
      .map(part=>part.trim()).filter(part=>part.startsWith(cookie+'='));
    return values.length===1&&secret.test(values[0].slice(cookie.length+1))?values[0].slice(cookie.length+1):null;
  }
  return {
    async host(request:Request){
      try{
        if(!targeted(request,hostOrigin,hostPath))return hidden();
        const actor=await verifiedHost(request);if(!actor)return hidden();
        const body=await payload(request);if(!body)return hidden();
        if(body.action==='issue'&&only(body,'action')){
          if(!allowManualInvite)return hidden();
          const result=await admission.issue(actor);if(!result)return hidden();
          const link=new URL('/join/'+eventId,guestOrigin);
          link.hash='invite='+result.ticket; // Fragment is never sent in the initial page request.
          return json({link:link.href,expiresAt:result.expiresAt});
        }
        if(body.action==='list'&&only(body,'action')){
          const rows=await admission.list(actor);return rows?json({guests:rows}):hidden();
        }
        if(only(body,'action')&&body.action==='host-token'&&organizerConnection){
          const result=await organizerConnection(request);return result?json(result):hidden();
        }
        if(only(body,'action')&&body.action==='finish'&&finishRoom){
          const result=await finishRoom(request);return result?json(result):hidden();
        }
        if(only(body,'action')&&transcriptControl&&request.headers.get('sec-fetch-site')==='same-origin'){
          const verb=body.action==='transcript-status'?'status':body.action==='transcript-start'?'start':
            body.action==='transcript-stop'?'stop':null;
          if(verb){const result=await transcriptControl(verb);return result?json(result):hidden();}
        }
        if(typeof body.action==='string'&&body.action.startsWith('transcript-input-')){
          if(!transcriptInput||request.headers.get('sec-fetch-site')!=='same-origin')return hidden();
          const op=body.action.slice('transcript-input-'.length);
          const fields=op==='status'?'action':op==='bind'?'action,attemptId,connectionEpoch,noticeVersion,publicationName,trackSid':
            op==='lease'||op==='mute'?'action,attemptId,connectionEpoch,noticeVersion':null;
          if(!fields||!only(body,fields))return hidden();
          if(op!=='status'&&(!uuid.test(typeof body.attemptId==='string'?body.attemptId:'')||
             !uuid.test(typeof body.connectionEpoch==='string'?body.connectionEpoch:'')||body.noticeVersion!=='transcription-notice-v1'))return hidden();
          if(op==='bind'&&(!/^setu-capture-[0-9a-f]{32}$/.test(typeof body.publicationName==='string'?body.publicationName:'')||
             !/^TR_[A-Za-z0-9]{3,96}$/.test(typeof body.trackSid==='string'?body.trackSid:'')))return hidden();
          const {action:_,...input}=body;
          const result=await transcriptInput(op as HostInputOperation,input);
          return result?json(result):hidden();
        }
        if(!only(body,'action,guestId'))return hidden();
        if(typeof body.guestId!=='string'||!uuid.test(body.guestId))return hidden();
        if(body.action==='refresh-access'&&publishGuestGrant)return json({accessReady:await publishGuestGrant(actor,body.guestId)});
        const result=body.action==='admit'||body.action==='decline'
          ?await admission.transition(actor,body.guestId,body.action==='admit'?'admitted':'declined')
          :body.action==='revoke'?await admission.revoke(actor,body.guestId):null;
        if(result&&body.action==='admit'&&publishGuestGrant){
          let accessReady=false;try{accessReady=await publishGuestGrant(actor,body.guestId);}catch{/* retry from organizer */}
          return json({...result,accessReady});
        }
        return result?json(result):hidden();
      }catch{return hidden();}
    },
    async guest(request:Request){
      try{
        if(!targeted(request,guestOrigin,guestPath))return hidden();
        const body=await payload(request);if(!body)return hidden();
        if(body.action==='redeem'&&only(body,'action,invite,name')){
          const result=await admission.redeem(body.invite,body.name);if(!result)return hidden();
          const maxAge=Math.floor((result.expiresAt-now())/1000);
          if(maxAge<1)return hidden();
          return json({status:result.status},{
            'Set-Cookie':cookie+'='+result.proof+'; Max-Age='+maxAge+'; Path=/; Secure; HttpOnly; SameSite=Strict',
          });
        }
        if(!only(body,'action'))return hidden();
        const proof=proofFor(request);if(!proof)return hidden();
        const result=body.action==='status'?await admission.status(proof):
          body.action==='token'?(guestConnection?await guestConnection(proof):await admission.token(proof)):null;
        return result?json(result):hidden();
      }catch{return hidden();}
    },
  };
}
