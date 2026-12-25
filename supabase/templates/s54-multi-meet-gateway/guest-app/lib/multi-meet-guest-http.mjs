const uid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const proof=/^[A-Za-z0-9_-]{43}$/;
const headers={'Cache-Control':'private,no-store','X-Robots-Tag':'noindex','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'};
const hide=()=>new Response(null,{status:404,headers});
// Exact legacy and branded authorities share the deployment, not cookies.
const nativeGuestOrigins=new Set(['https://meet.setuflowcrm.com','https://setu-meet-guest.vercel.app']);
const acceptsGuestOrigin=(configured,requested)=>Boolean(configured)&&
  (requested===configured||nativeGuestOrigins.has(configured)&&nativeGuestOrigins.has(requested));
const cookieName=id=>'__Secure-setu-meet-'+id;
const shape=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const parseCookie=(req,name)=>{const matches=(req.headers.get('cookie')??'').split(';').map(x=>x.trim()).filter(x=>x.startsWith(name+'='));return matches.length===1?matches[0].slice(name.length+1):null;};
async function body(req){const r=req.body?.getReader();if(!r)return null;try{let n=0,c=[];for(;;){const {value,done}=await r.read();if(done)break;n+=value.length;if(n>2048){await r.cancel();return null;}c.push(value);}return JSON.parse(new TextDecoder('utf8',{fatal:true}).decode(Buffer.concat(c)));}catch{return null;}finally{r.releaseLock();}}
/** Same-origin guest backend only. The invitation is delivered in URL fragment,
 * explicitly redeemed from browser body, then exchanged for event-scoped
 * Secure/HttpOnly/SameSite cookie. No proof in URL, logs, or returned JSON. */
export function multiMeetGuestHttp({env,gateway}){
 return async(req,eventId)=>{
  try{
   const url=new URL(req.url), origin=env.SETU_WORKSPACE_MEET_GUEST_ORIGIN;
   if(env.VERCEL_ENV!=='production'||env.SETU_WORKSPACE_MEET_GUEST_ENABLED!=='true'||!uid.test(eventId)||
     !acceptsGuestOrigin(origin,url.origin)||url.protocol!=='https:'||req.method!=='POST'||url.search||
     req.headers.get('origin')!==url.origin||req.headers.get('sec-fetch-site')!=='same-origin'||req.headers.get('content-type')!=='application/json')return hide();
   const b=await body(req);if(!b||typeof b.operation!=='string')return hide();
   const name=cookieName(eventId),session=parseCookie(req,name);
   if(b.operation==='redeem'&&shape(b,['operation','invite','name'])&&proof.test(b.invite)&&typeof b.name==='string'&&b.name.trim()&&b.name.length<=64){
    const r=await gateway(req,{eventId,proof:b.invite,operation:'redeem',input:{name:b.name.trim()}});
    if(!r||!proof.test(r.session)||!uid.test(r.guestId)||r.phase!=='waiting')return hide();
    return Response.json({guestId:r.guestId,phase:r.phase},{headers:{...headers,'Set-Cookie':name+'='+r.session+'; Path=/api/meet/'+eventId+'; Max-Age=14400; Secure; HttpOnly; SameSite=Strict'}});
   }
   if(!proof.test(session??''))return hide();
   if(b.operation==='leave'&&shape(b,['operation'])){
     // local leave never assigns authority to a different account.
     return Response.json({left:true},{headers:{...headers,'Set-Cookie':name+'=; Path=/api/meet/'+eventId+'; Max-Age=0; Secure; HttpOnly; SameSite=Strict'}});
   }
   if(!['status','join','ack','transcript_input'].includes(b.operation)||!shape(b,['operation','input'])||!b.input||typeof b.input!=='object'||Array.isArray(b.input))return hide();
   const r=await gateway(req,{eventId,proof:session,operation:b.operation,input:b.input});
   if(!r)return hide();
   return Response.json(r,{headers});
  }catch{return hide();}
 }
}
