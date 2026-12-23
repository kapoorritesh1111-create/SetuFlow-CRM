import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import {multiMeetGuestHttp} from '../../supabase/templates/s54-multi-meet-gateway/guest-app/lib/multi-meet-guest-http.mjs';
const token=()=>randomBytes(32).toString('base64url');
test('distinct fragment proofs exchange into event-scoped HttpOnly cookies, no credential in response or route URL',async()=>{
 const origin='https://meet.example.invalid',a=randomUUID(),b=randomUUID(),guest=randomUUID(),i1=token(),i2=token(),s1=token(),s2=token();
 let used=new Set(),seen=[];
 const handle=multiMeetGuestHttp({env:{VERCEL_ENV:'production',SETU_WORKSPACE_MEET_GUEST_ENABLED:'true',SETU_WORKSPACE_MEET_GUEST_ORIGIN:origin},
 gateway:async(req,x)=>{
  seen.push(x);
  assert.ok(!req.url.includes(i1)&&!req.url.includes(i2)&&!req.url.includes(s1)&&!req.url.includes(s2));
  if(x.operation==='redeem'&&x.proof===(x.eventId===a?i1:i2)&&!used.has(x.proof)){
   used.add(x.proof);return {guestId:guest,phase:'waiting',session:x.eventId===a?s1:s2};
  }
  return x.proof===(x.eventId===a?s1:s2)?{guestId:guest,phase:'admitted'}:null;
 }});
 const request=(event,body,cookie='',base=origin)=>new Request(base+'/api/meet/'+event,{method:'POST',headers:{origin:base,'sec-fetch-site':'same-origin','content-type':'application/json',cookie},body:JSON.stringify(body)});
 const post=(event,body,cookie='',base=origin)=>handle(request(event,body,cookie,base),event);
 const first=await post(a,{operation:'redeem',invite:i1,name:'A'}),second=await post(b,{operation:'redeem',invite:i2,name:'B'});
 for(const [r,event,secret] of [[first,a,s1],[second,b,s2]]){
   assert.equal(r.status,200);const cookie=r.headers.get('set-cookie');
   assert.ok(cookie.includes('Path=/api/meet/'+event)&&cookie.includes('Secure; HttpOnly; SameSite=Strict'));
   assert.ok(cookie.includes(secret));assert.deepEqual(await r.json(),{guestId:guest,phase:'waiting'});
 }
 const cookieA=first.headers.get('set-cookie').split(';')[0],cookieB=second.headers.get('set-cookie').split(';')[0];
 assert.notEqual(cookieA,cookieB);
 assert.equal((await post(a,{operation:'redeem',invite:i1,name:'A'})).status,404);
 assert.equal((await post(b,{operation:'status',input:{}},cookieA)).status,404);
 assert.equal((await post(b,{operation:'status',input:{}},cookieB)).status,200);
 assert.equal((await post(a,{operation:'status',input:{}},cookieA,'https://evil.invalid')).status,404);
 assert.equal((await post(a,{operation:'status',input:{}},cookieA+'; '+cookieA)).status,404);
 const leave=await post(a,{operation:'leave'},cookieA);assert.equal(leave.status,200);assert.ok(leave.headers.get('set-cookie').includes('Max-Age=0'));
 assert.equal(seen.length,4);
});
