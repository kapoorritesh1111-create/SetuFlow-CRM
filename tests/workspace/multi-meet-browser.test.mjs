import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {existsSync,readFileSync} from 'node:fs';
import postcss from 'postcss';
import tailwind from 'tailwindcss';
import {build} from 'esbuild';
import {chromium} from 'playwright';
const executable=process.env.SETU_TEST_CHROMIUM||(existsSync(chromium.executablePath())?chromium.executablePath():existsSync('/tmp/chromium')?'/tmp/chromium':'/usr/lib/chromium/chromium');
test('visible organizer and fresh guest browser: schedule, lobby, admit, transcript notice, stop/leave', {skip:!existsSync(executable)},async()=>{
 const event='8a9e0841-f90a-4a5d-8bba-a1f986720641',guest='86ce0685-928b-4c41-a9c3-879a995b7359',attempt='abcfc79a-25c3-426f-8aa6-87e296d22302',invite='a'.repeat(43);
 const epoch='c2b9a8d4-3531-4f7e-bc4e-f6090947f197';
 let hostJoined=false,guestJoined=false,guestPhase=null,notice=false,noticeReports=0,transcript='off',closed=false;
 const style=await postcss([tailwind('./tailwind.config.ts')]).process(readFileSync('src/app/design-tokens.css','utf8')+'\n@tailwind utilities;',{from:undefined});
 async function contrast(locator){
  return locator.evaluate(n=>{
   const rgb=c=>c.match(/[0-9.]+/g).slice(0,3).map(s=>Number(s)/255).map(s=>s<=0.04045?s/12.92:((s+0.055)/1.055)**2.4);
   const luminance=c=>rgb(c).reduce((sum,c,i)=>sum+c*[0.2126,0.7152,0.0722][i],0);
   let bg=n;while(bg&&getComputedStyle(bg).backgroundColor==='rgba(0, 0, 0, 0)')bg=bg.parentElement;
   const fg=luminance(getComputedStyle(n).color),back=luminance(getComputedStyle(bg).backgroundColor);
   return (Math.max(fg,back)+0.05)/(Math.min(fg,back)+0.05);
  });
 }
 const bundle=await build({stdin:{contents:`
 import React from 'react';import{createRoot}from'react-dom/client';
 import{MultiMeetRoom}from'./src/components/workspace/multi-meet-room';
 import{MultiMeetScheduler}from'./src/features/calendar/components/multi-meet-scheduler';
 const role=location.pathname.startsWith('/join/')?'guest':'host';
 if(role==='guest'){
  const original=window.fetch;
  window.fetch=function(path,init){
   if(init?.body&&JSON.parse(init.body).operation==='ack'){
    const visible=!!document.querySelector('[aria-label="Transcription notice"]')?.getClientRects().length&&document.visibilityState==='visible';
    init.headers={'x-test-notice-visible':String(visible),...init.headers};
   }
   return original(path,init);
  };
 }
 createRoot(document.getElementById('root')).render(location.pathname==='/calendar'?<MultiMeetScheduler/>:<MultiMeetRoom eventId="${event}" role={role} providerOrigin="wss://synthetic.livekit.cloud" endsAt={Date.now()+100000} name="Host" transcriptionEnabled={true}/>);
 `,resolveDir:process.cwd(),loader:'tsx'},bundle:true,platform:'browser',jsx:'automatic',write:false,tsconfig:'tsconfig.json',
 plugins:[{name:'local-fixture-media-only',setup(b){
  b.onResolve({filter:/external-guest-media$/},()=>({path:'media',namespace:'fixture'}));
  b.onResolve({filter:/multi-meet-capture-port$/},()=>({path:'capture',namespace:'fixture'}));
  b.onLoad({filter:/.*/,namespace:'fixture'},({path})=>({loader:'js',contents:path==='media'?`
    export function externalGuestMedia({onParticipants,onActivity}){let a={raised:[],reactions:[],messages:[]};return{subscribeAudioBlocked(){return()=>{}},async enableSound(){},async join(){onParticipants([{id:'local',name:'You',local:true,camera:false,speaking:false}]);return()=>onParticipants([])},async setSource(){return true},async sendActivity(p){if(p.kind==='hand')a={...a,raised:p.raised?['local']:[]};if(p.kind==='chat')a={...a,messages:[{id:'1',name:'You',text:p.text,local:true}]};if(p.kind==='reaction')a={...a,reactions:[{id:'2',name:'You',reaction:p.reaction,until:Date.now()+2000}]};onActivity(a);return true}}}
  `:`export function multiMeetCapturePort(){return{microphone(){},async update(){},finish(){},stop(){}}}`}));
 }}]});
 const server=createServer(async(req,res)=>{
   if(req.url==='/fixture.css'){res.setHeader('content-type','text/css');res.end(style.css);return;}
   if(req.url==='/bundle.js'){res.setHeader('content-type','application/javascript');res.end(bundle.outputFiles[0].text);return;}
   if(req.url==='/api/calendar/preferences'){res.setHeader('content-type','application/json');res.end(JSON.stringify({preferences:{timezone:'UTC'}}));return;}
   if(req.url?.startsWith('/api/')){
    let body='';for await(const c of req)body+=c;
    const b=JSON.parse(body),host=req.url.includes('/workspace/');
    let result=null;
    if(req.url.includes('calendar/meet-v3')){
     assert.equal(b.guests.length,1);result={event:{meeting_url:'/meet/event/'+event},invitation:{status:'accepted'}};
    }else if(host){
     if(['status','open'].includes(b.operation))result={phase:closed?'closed':'open',guests:guestPhase?[{guestId:guest,name:'Guest',phase:guestPhase}]:[]};
     if(b.operation==='join'){hostJoined=true;result={token:'synthetic',providerOrigin:'wss://synthetic.livekit.cloud'};}
     if(b.operation==='admit'){guestPhase='admitted';result={admitted:true};}
     if(b.operation==='transcript_start'){transcript='capturing';notice=true;result={attemptId:attempt,phase:'awaiting'};}
     if(b.operation==='transcript_status')result={attemptId:attempt,phase:transcript};
     if(b.operation==='transcript_stop'){transcript='saved';result={phase:'stopping'};}
     if(b.operation==='close'){closed=true;result={closed:true,mediaClosed:true};}
    }else{
     if(b.operation==='redeem'&&b.invite===invite){guestPhase='waiting';result={guestId:guest,phase:'waiting'};}
     if(b.operation==='status'&&guestPhase&&!closed)result={guestId:guest,phase:guestPhase,attemptId:transcript==='capturing'?attempt:null,noticeRequired:guestJoined&&notice,noticeConnectionEpoch:guestJoined?epoch:null,transcriptPhase:transcript};
     if(b.operation==='join'&&guestPhase==='admitted'){guestJoined=true;result={token:'synthetic',providerOrigin:'wss://synthetic.livekit.cloud'};}
     if(b.operation==='ack'){
      assert(guestJoined);assert.equal(req.headers['x-test-notice-visible'],'true');
      assert.deepEqual(b.input,{attemptId:attempt,connectionEpoch:epoch,noticeVersion:'transcription-notice-v1'});
      noticeReports++;notice=false;result={guestId:guest,phase:'admitted',attemptId:attempt,noticeConnectionEpoch:epoch,noticeRequired:false,transcriptPhase:'capturing'};
     }
     if(b.operation==='leave'){result={left:true};guestPhase=null;}
    }
    res.statusCode=result?200:404;res.setHeader('content-type','application/json');res.end(result?JSON.stringify(result):'{}');return;
   }
   res.setHeader('content-type','text/html');res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><div id="root"></div><script src="/bundle.js"></script>');
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 let browser;
 try{
  browser=await chromium.launch({executablePath:executable,args:['--no-sandbox','--disable-dev-shm-usage']});
  const url='http://127.0.0.1:'+server.address().port;
  // Desktop host and independent mobile browser profile; no shared cookies.
  const owner=await browser.newContext({viewport:{width:1280,height:800}}),outside=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  const hp=await owner.newPage(),gp=await outside.newPage();
  await hp.goto(url+'/calendar');await hp.getByRole('button',{name:'Meet now'}).click();
  await hp.getByLabel('Meeting title').fill('QA test call');await hp.getByLabel('Attendee 1 email').fill('guest@example.invalid');
  await hp.getByRole('button',{name:'Save meeting and send invitations'}).click();
  await hp.getByRole('link',{name:'Open meeting in new tab'}).waitFor();
  await hp.goto(url+'/meet/event/'+event);await hp.getByRole('button',{name:'Join meeting'}).click();assert.equal(hostJoined,true);
  await gp.goto(url+'/join/'+event+'#invite='+invite);
  await gp.getByLabel('Your name').fill('Guest');assert.ok(!gp.url().includes(invite));
  await gp.getByRole('button',{name:'Join meeting'}).click();
  await gp.getByText('Waiting for the organizer to admit you.').waitFor();
  assert.equal(await gp.getByRole('button',{name:'Join meeting'}).count(),0);
  // Start while the one guest is neither admitted nor connected. No approval.
  await hp.getByRole('button',{name:'Start transcript'}).click();
  await hp.getByText('Transcribing live',{exact:true}).waitFor();assert.match(await hp.locator('#meet-transcript-diagnostic').textContent(),/capturing ·/);
  assert.equal(noticeReports,0);
  assert.equal(await gp.getByRole('heading',{name:'This meeting is being transcribed'}).count(),0);
  const ackResponse=gp.waitForResponse(r=>r.url().includes('/api/meet/')&&r.ok()&&r.request().postDataJSON()?.operation==='ack');
  await hp.getByRole('button',{name:'Admit'}).click();
  const heading=gp.getByRole('heading',{name:'This meeting is being transcribed'});
  await heading.waitFor();
  // Joining is automatic; no separate acknowledgment or Join button.
  assert.equal(await gp.getByRole('button',{name:'Join meeting'}).count(),0);
  assert.equal(await gp.getByRole('button',{name:'OK, understood'}).count(),0);
  for(const dark of [false,true]){
   await gp.evaluate(on=>document.documentElement.classList.toggle('dark',on),dark);
   await hp.evaluate(on=>document.documentElement.classList.toggle('dark',on),dark);
   assert.ok(await contrast(heading)>=4.5);
   assert.ok(await contrast(hp.getByRole('button',{name:'Stop transcript'}))>=4.5);
  }
  await gp.bringToFront();await ackResponse;
  assert.equal(noticeReports,1);await heading.waitFor();
  await gp.getByText('To keep your speech out',{exact:false}).waitFor();
  await hp.getByRole('button',{name:'Raise hand'}).click();
  await hp.getByRole('button',{name:'Lower hand'}).waitFor();
  await hp.getByRole('button',{name:'React clap'}).click();
  await hp.getByText('You 👏').waitFor();
  await gp.getByRole('button',{name:'Chat',exact:true}).click();
  await gp.getByLabel('Chat message').fill('Test from guest');
  await gp.getByRole('button',{name:'Send',exact:true}).click();
  await gp.getByText('Test from guest',{exact:true}).waitFor();
  assert.equal(noticeReports,1);
  await hp.getByRole('button',{name:'Stop transcript'}).click();
  await hp.getByText('Transcript saved',{exact:true}).waitFor();assert.match(await hp.locator('#meet-transcript-diagnostic').textContent(),/saved ·/);
  await gp.getByRole('button',{name:'Leave',exact:true}).click();await gp.getByText('Meeting ended').waitFor();
  await hp.getByRole('button',{name:'End meeting'}).click();await hp.getByText('Meeting ended').waitFor();
  assert.equal(closed,true);
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
});
