const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const origins=new Set(['https://www.setuflowcrm.com','https://mail.setuflowcrm.com','https://mail.setugroups.com']);
const headers={'Cache-Control':'private, no-store','X-Robots-Tag':'noindex','X-Content-Type-Options':'nosniff'};
const hidden=()=>new Response(null,{status:404,headers});
export function productionMultiMeetEnabled(env,url){
 return env.VERCEL_ENV==='production'&&env.SETU_WORKSPACE_MEET_ROOMS_ENABLED==='true'&&
  env.SETU_WORKSPACE_MEET_PROVIDER_VERIFIED==='true'&&origins.has(url.origin);
}
export function multiMeetHostRoute({env,loadWorkspace,verifySession,rpc,gateway}){
 return async (req,eventId)=>{
  try{
   const url=new URL(req.url);
   if(!productionMultiMeetEnabled(env,url)||req.method!=='POST'||url.search||
      req.headers.get('origin')!==url.origin||req.headers.get('sec-fetch-site')!=='same-origin'||
      req.headers.get('content-type')!=='application/json'||!uuid.test(eventId))return hidden();
   const w=await loadWorkspace(),actor=w.user?.id,org=w.organization?.id,m=w.membership;
   if(!uuid.test(actor)||!uuid.test(org)||m?.user_id!==actor||m.organization_id!==org||m.is_active!==true||!await verifySession(actor))return hidden();
   const reader=req.body?.getReader();if(!reader)return hidden();
   let chunks=[],size=0;
   try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>1024){await reader.cancel();return hidden();}chunks.push(value);}}finally{reader.releaseLock();}
   const data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));
   // Until provider/guest integration and cleanup is independently verified,
   // only open/read room metadata is mounted. No join, invite, dispatch, or token.
   if(!data||!['open','status','join','admit','revoke','close','transcript_start','transcript_status','transcript_stop','transcript_input'].includes(data.operation))return hidden();
   let input=data.input??{};
   if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(data).some(k=>!['operation','input'].includes(k)))return hidden();
   if(!gateway&&(!['open','status'].includes(data.operation)||Object.keys(input).length))return hidden();
   if(!productionMultiMeetEnabled(env,url))return hidden();
   if(gateway&&['open','join'].includes(data.operation))input={name:String(w.profile?.full_name??'Organizer').slice(0,64)};
   const result=gateway?await gateway(req,{eventId,organizationId:org,ownerId:actor,operation:data.operation,input}):await rpc({ev:eventId,org,actor,op:data.operation,data:{}});
   return result?Response.json(result,{headers}):hidden();
  }catch{return hidden();}
 }
}
