import {verifiedCrmGuestBinding} from './crm-guest-binding';
import {externalGuestAdmission,externalGuestCleanupRoom,externalGuestMediaRoom} from './external-guest-admission';
import {externalGuestHttp} from './external-guest-http';
import {mayEndWithTranscript,organizerState} from './external-guest-organizer-state';

type Session={userId:string;organizationId:string;displayName:string;workspaceOrigin:string;providerOrigin:string;expiresAt:number};
type Binding={eventId:string;guestOrigin:string;ownerId:string;organizationId:string;
  workspaceOrigin:string;providerOrigin:string;expiresAt:number};
const requiredOrigin=/^https:\/\/setu-meet-guest-[a-z0-9]{4,32}(?:-ritesh-kapoors-projects-96baac81)?\.vercel\.app$/;
const id=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const deny=()=>new Response(null,{status:404,headers:{'Cache-Control':'private, no-store'}});
// The JWT arriving via the fixed signed gateway is not an authorization
// input for this server. Reconcile its scope before returning it to a browser.
function validHostGrant(token:string,room:string,owner:string,now:number){
  try{
    const claims=JSON.parse(Buffer.from(token.split('.')[1]??'','base64url').toString('utf8'));
    const permissions=claims?.video, sec=Math.floor(now/1000);
    return claims?.sub===owner&&permissions?.room===room&&permissions.roomJoin===true&&
      permissions.canPublish===true&&permissions.canSubscribe===true&&permissions.canPublishData===false&&
      !permissions.roomAdmin&&!permissions.roomRecord&&!permissions.roomCreate&&!permissions.ingressAdmin&&
      Number.isSafeInteger(claims.exp)&&claims.exp>sec&&claims.exp<=sec+120;
  }catch{return false;}
}

export function crmTranscriptEnabled(env:NodeJS.ProcessEnv){
  return env.VERCEL_ENV==='preview'&&env.SETU_CRM_TRANSCRIPT_PROVIDER_READY==='1';
}

export async function handleExternalMeetingOrganizer(req:Request,exact:Binding,opts:{
  verify:()=>Promise<Session|null>;now?:()=>number;
}){
  try{
    const now=opts.now??Date.now;
    if(![exact.eventId,exact.organizationId,exact.ownerId].every(v=>id.test(v))||
      !requiredOrigin.test(exact.guestOrigin)||new URL(req.url).origin!==exact.workspaceOrigin||
      !Number.isSafeInteger(exact.expiresAt)||now()>=exact.expiresAt||
      req.headers.get('origin')!==exact.workspaceOrigin)return deny();
    async function actor(){
      const a=await opts.verify();
      if(!a||a.userId!==exact.ownerId||a.organizationId!==exact.organizationId||a.workspaceOrigin!==exact.workspaceOrigin||
        a.providerOrigin!==exact.providerOrigin||a.expiresAt<exact.expiresAt||now()>=exact.expiresAt)return null;
      const candidate=a.displayName.normalize('NFC').trim();
      return {...a,displayName:candidate&&candidate.length<=64&&!/[\p{C}@]/u.test(candidate)?candidate:'Organizer',activeMember:true};
    }
    if(!await actor())return deny();
    const state=organizerState(req.headers.get('x-vercel-oidc-token')??'',exact.eventId);
    async function room(){
      const r=await state.room();
      return r&&verifiedCrmGuestBinding(r,exact,process.env)&&r.ownerId===exact.ownerId&&r.organizationId===exact.organizationId&&r.eventId===exact.eventId&&
        r.providerOrigin===exact.providerOrigin&&r.endsAt===exact.expiresAt&&r.externalGuestLimit===1&&!r.allowScreenShare?r:null;
    }
    // Off by default; existing staging transcript operations cannot activate CRM.
    const transcriptPilot=crmTranscriptEnabled(process.env);
    const admission=externalGuestAdmission({store:state.store,loadRoom:room,provider:{
      async sign(){throw Error('The organizer endpoint never signs a guest grant');},
      async remove(mediaRoom,identity){
        const [a,r]=await Promise.all([actor(),room()]);
        const guestId=identity.startsWith('guest-')?identity.slice(6):'';
        if(!a||!r||externalGuestMediaRoom(r,now())!==mediaRoom||!id.test(guestId)||
          !await state.disconnectGuestMedia(guestId))throw Error('Guest disconnect was not verified');
      },
    },now});
    const endpoints=externalGuestHttp({admission,hostOrigin:exact.workspaceOrigin,guestOrigin:exact.guestOrigin,eventId:exact.eventId,
      verifiedHost:actor,now,transcriptControl:transcriptPilot?async(operation)=>{
        const [a,r]=await Promise.all([actor(),room()]);if(!a||!r)return null;
        return state.transcript(operation);
      }:undefined,transcriptInput:transcriptPilot?async(operation,input)=>{
        const [a,r]=await Promise.all([actor(),room()]);if(!a||!r||!externalGuestMediaRoom(r,now()))return null;
        return state.hostTranscriptInput(operation,input);
      }:undefined,async publishGuestGrant(verified,guestId){
        const [a,r,guests]=await Promise.all([actor(),room(),admission.list(verified)]);
        const guest=guests?.find(g=>g.id===guestId&&g.status==='admitted');
        if(!a||!r||!guest)return false;
        if(!externalGuestMediaRoom(r,now()))return false;
        return state.issueGuestMedia(guest.id);
      },async organizerConnection(){
        const [a,r]=await Promise.all([actor(),room()]);if(!a||!r)return null;
        const mediaRoom=externalGuestMediaRoom(r,now());
        if(!mediaRoom)return null;
        const credential=await state.issueHostMedia(a.displayName);
        const [fresh,current]=await Promise.all([actor(),room()]);
        if(!fresh||fresh.displayName!==a.displayName||!current||
          externalGuestMediaRoom(current,now())!==mediaRoom||credential?.url!==exact.providerOrigin||
          !validHostGrant(credential.token,mediaRoom,a.userId,now()))return null;
        return credential;
      },
      async finishRoom(){
        const [a,r]=await Promise.all([actor(),room()]);if(!a||!r)return null;
        const mediaRoom=externalGuestCleanupRoom(r);if(!mediaRoom)return null;
        if(transcriptPilot&&r.open&&!mayEndWithTranscript(await state.transcript('status')))return null;
        const closed=await state.close();
        if(!closed?.closed)return null;
        if(closed.mediaClosed)return {closed:true,disconnectPending:false};
        try{const disconnected=await state.disconnectRoomMedia();return {closed:true,disconnectPending:!disconnected||!await state.confirmClosed()};}
        catch{return {closed:true,disconnectPending:true};}
      }});
    return endpoints.host(req);
  }catch{return deny();}
}
