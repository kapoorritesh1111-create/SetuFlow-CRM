import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {existsSync,readFileSync,mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {build} from 'esbuild';
import {chromium} from 'playwright';

const executable=process.env.SETU_TEST_CHROMIUM||(existsSync(chromium.executablePath())?chromium.executablePath():'/tmp/chromium');
const event='dc0f3ac6-d52d-487d-9c00-9ac704663f10';
const invite='a'.repeat(43);
const attempted=[];
const screenshotDir=process.env.SETU_TEST_MEET_SCREENSHOTS;
test('actual shared room mobile/desktop: private invite, presentation-first gallery, separate panels, controls and notice', {skip:!existsSync(executable)},async()=>{
 const bundle=await build({stdin:{contents:`
 import React from 'react';import {createRoot} from 'react-dom/client';
 import {MultiMeetRoom} from './src/components/workspace/multi-meet-room';
 const role=location.pathname.startsWith('/guest')?'guest':'host';
 createRoot(document.getElementById('root')).render(<MultiMeetRoom eventId="${event}" role={role} title="Weekly project review" name={role==='guest'?'Guest':'Jordan Lee'} providerOrigin="wss://fixture.livekit.cloud" endsAt={Date.now()+180000} transcriptionEnabled={true}/>);
 `,resolveDir:process.cwd(),loader:'tsx'},bundle:true,platform:'browser',jsx:'automatic',write:false,tsconfig:'tsconfig.json',
 plugins:[{name:'simulated-media',setup(b){
   b.onResolve({filter:/external-guest-media$/},()=>({path:'media',namespace:'fixture'}));
   b.onResolve({filter:/multi-meet-capture-port$/},()=>({path:'capture',namespace:'fixture'}));
   b.onLoad({filter:/.*/,namespace:'fixture'},({path})=>({loader:'js',contents:path==='capture'?`export function multiMeetCapturePort(){return{microphone(){},update(){},finish(){},stop(){}}}`:`
 export function externalGuestMedia({mounts,onParticipants,onActivity}){
   let people=[{id:'local',name:'Jordan Lee',local:true,microphone:false,camera:false,speaking:false,presenting:false},
     {id:'remote',name:'Alex Morgan',local:false,microphone:true,camera:false,speaking:true,presenting:false}];
   let activity={raised:[],reactions:[],messages:[]},screen=null;
   return {async join(){
      const refs=mounts();window.__mounts=refs;window.__sameMounts=()=>{const next=mounts();return refs.audioMount===next.audioMount&&refs.videoMount===next.videoMount&&refs.selfMount===next.selfMount;};
      window.__present=(enabled)=>{if(enabled){
       screen=document.createElement('video');screen.setAttribute('data-meet-source','presentation');screen.setAttribute('aria-label','Shared screen');
       const slide='<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="675"><rect fill="#f4f5f0" width="1200" height="675"/><rect fill="#176452" x="0" y="0" width="1200" height="84"/><text fill="white" font-family="Arial" font-size="26" x="48" y="54">Studio North  ·  Quarterly review</text><text fill="#13372e" font-family="Georgia" font-size="66" x="48" y="210">Where we stand.</text><text fill="#466d61" font-family="Arial" font-size="34" x="48" y="275">Delivery and milestones at a glance</text><rect fill="#dce8db" x="48" y="320" width="350" height="200"/><rect fill="#dce8db" x="425" y="320" width="350" height="200"/><rect fill="#dce8db" x="802" y="320" width="350" height="200"/><g fill="#1e4d3d" font-family="Arial" font-size="52" font-weight="bold"><text x="65" y="405">12</text><text x="442" y="405">4</text><text x="819" y="405">2</text></g><g fill="#1e4d3d" font-family="Arial" font-size="18"><text x="65" y="453">Milestones complete</text><text x="442" y="453">Active projects</text><text x="819" y="453">Decisions pending</text></g></svg>';
       screen.poster='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(slide);refs.videoMount.appendChild(screen);
      }else{screen?.remove();screen=null;}
      people=people.map(p=>!p.local?{...p,presenting:enabled}:p);onParticipants(people);};
      onParticipants(people);onActivity(activity);return ()=>{screen?.remove();onParticipants([])};
    },
    subscribeAudioBlocked(cb){cb(false);return ()=>{}},
    async enableSound(){},
    async setSource(source,enabled){people=people.map(p=>p.local?{...p,...(source==='microphone'?{microphone:enabled}:source==='camera'?{camera:enabled}:{presenting:enabled})}:p);onParticipants(people);return true},
    async sendActivity(p){if(p.kind==='chat')activity={...activity,messages:[...activity.messages,{id:'chat',name:'Jordan Lee',text:p.text}]};
      if(p.kind==='hand')activity={...activity,raised:p.raised?['local']:[]};
      if(p.kind==='reaction')activity={...activity,reactions:[{id:'emoji',name:'Jordan Lee',reaction:p.reaction,until:Date.now()+60000}]};
      onActivity(activity);return true}
   }
 }
 `}));
 }}]});
 let hostClosed=false,guestPhase=null,guestNotice=false,forwardMode='accepted',transcript='off';let ack=0;
 const server=createServer(async(req,res)=>{
  if(req.url==='/fixture.css'){res.setHeader('Content-Type','text/css');res.end(readFileSync('src/app/design-tokens.css','utf8')+'html,body{margin:0;width:100%;height:100%;}');return;}
  if(req.url==='/bundle.js'){res.setHeader('Content-Type','application/javascript');res.end(bundle.outputFiles[0].text);return;}
  if(req.url?.startsWith('/api/')){
   let body='';for await(const c of req)body+=c;const b=JSON.parse(body);let result=null;
   if(req.url==='/api/workspace/calendar/meet-v3'){
    attempted.push(b);
    assert.deepEqual(Object.keys(b).sort(),['email','eventId','operation']);
    assert.equal(b.eventId,event);assert.equal(b.operation,'forward');assert.match(b.email,/^fixture[^@]*@example.invalid$/);
    result={invitation:{status:forwardMode}};
   }else if(req.url===('/api/workspace/meet-rooms/'+event)){
    if(['open','status'].includes(b.operation))result={phase:hostClosed?'closed':'open',guests:guestPhase?[{guestId:'synthetic-guest',name:'Guest',phase:guestPhase}]:[]};
    if(b.operation==='join')result={token:'synthetic',providerOrigin:'wss://fixture.livekit.cloud'};
    if(b.operation==='admit'){guestPhase='admitted';result={admitted:true};}
    if(b.operation==='revoke'){guestPhase='revoked';result={revoked:true,mediaRemoved:true};}
    if(b.operation==='transcript_start'){transcript='capturing';guestNotice=true;result={attemptId:'synthetic-attempt',phase:'awaiting'};}
    if(b.operation==='transcript_status')result={attemptId:'synthetic-attempt',phase:transcript};
    if(b.operation==='transcript_stop'){transcript='saved';result={phase:'stopping'};}
    if(b.operation==='close'){hostClosed=true;result={closed:true,mediaClosed:true};}
   }else if(req.url===('/api/meet/'+event)){
    if(b.operation==='redeem'&&b.invite===invite){guestPhase='waiting';result={guestId:'synthetic-guest',phase:guestPhase};}
    if(b.operation==='status'&&guestPhase)result={guestId:'synthetic-guest',phase:guestPhase,transcriptPhase:transcript,attemptId:'synthetic-attempt',noticeRequired:guestNotice,noticeConnectionEpoch:'synthetic-epoch'};
    if(b.operation==='join'&&guestPhase==='admitted')result={token:'synthetic',providerOrigin:'wss://fixture.livekit.cloud'};
    if(b.operation==='ack'){guestNotice=false;ack++;result={guestId:'synthetic-guest',phase:'admitted',transcriptPhase:transcript,attemptId:'synthetic-attempt',noticeRequired:false,noticeConnectionEpoch:'synthetic-epoch'};}
    if(b.operation==='leave'){guestPhase=null;result={left:true};}
   }
   res.statusCode=result?200:404;res.setHeader('Content-Type','application/json');res.end(JSON.stringify(result??{}));return;
  }
  res.setHeader('Content-Type','text/html');res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><div id="root"></div><script src="/bundle.js"></script>');
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 let browser;
 const capture=async(page,file)=>{if(screenshotDir){mkdirSync(screenshotDir,{recursive:true});await page.screenshot({path:join(screenshotDir,file+'.png')});}};
 const fit=async page=>{const result=await page.evaluate(()=>({overflow:document.documentElement.scrollWidth>window.innerWidth+1,body:document.documentElement.scrollHeight,viewport:window.innerHeight,end:document.querySelector('.meet-tools-main button:last-child')?.getBoundingClientRect().bottom}));assert.equal(result.overflow,false);assert.ok(result.end<=result.viewport+1,JSON.stringify(result));assert.ok(result.body<=result.viewport+1,JSON.stringify(result));};
 try{
  browser=await chromium.launch({executablePath:executable,args:['--no-sandbox','--disable-dev-shm-usage']});
  const origin='http://127.0.0.1:'+server.address().port;
  const owner=await browser.newContext({viewport:{width:1440,height:900}}),outside=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  const hp=await owner.newPage(),gp=await outside.newPage();
  const errors=[];hp.on('pageerror',e=>errors.push(e.message));gp.on('pageerror',e=>errors.push(e.message));
  await hp.goto(origin+'/host');await hp.getByRole('button',{name:'Join meeting'}).waitFor();assert.equal(await hp.getByRole('timer').count(),0);
  await hp.getByRole('button',{name:'Share meeting'}).click();await hp.getByLabel('Attendee email address').waitFor();await capture(hp,'desktop-prejoin-share');
  await hp.getByRole('button',{name:'Share meeting'}).click();await capture(hp,'desktop-prejoin');
  await hp.getByRole('button',{name:'Join meeting'}).click();await hp.getByRole('button',{name:'Unmute'}).waitFor();
  await fit(hp);await capture(hp,'desktop-gallery');
  assert.equal(await hp.locator('header').getByRole('button',{name:'Share meeting'}).count(),0);
  assert.equal(await hp.locator('footer').getByRole('button',{name:'Share meeting'}).count(),1);
  assert.equal(await hp.locator('footer').getByRole('button',{name:'Start transcript'}).count(),1);
  await hp.getByRole('button',{name:'Share meeting'}).click();
  await hp.getByLabel('Attendee email address').fill('fixture@exampLe.invalid');
  await capture(hp,'desktop-share-invitation');
  await hp.getByLabel('Attendee email address').fill('fixture@example.invalid');
  await hp.getByRole('button',{name:'Send invitation'}).click();await hp.getByText('Invitation accepted for delivery.',{exact:false}).waitFor();
  assert.deepEqual(attempted,[{eventId:event,email:'fixture@example.invalid',operation:'forward'}]);assert.ok(!(await hp.locator('body').innerText()).includes('#invite='));assert.ok(!(await hp.locator('body').innerText()).includes('token='));
  assert.equal(await hp.getByLabel('Attendee email address').inputValue(),'');
  forwardMode='not_confirmed';await hp.getByLabel('Attendee email address').fill('fixture2@example.invalid');await hp.getByRole('button',{name:'Send invitation'}).click();
  await hp.getByText('Invitation delivery could not be confirmed.',{exact:false}).waitFor();assert.equal(attempted.length,2);
  await hp.getByRole('button',{name:'Close panel'}).click();
  await hp.evaluate(()=>window.__present(true));const stage=hp.locator('.meet-gallery');
  const screen=stage.locator('[data-meet-source="presentation"]');
  await screen.waitFor();const screenBounds=await screen.boundingBox(),camera=await stage.locator('[data-meet-tile="camera"]').first().boundingBox();
  assert.ok(screenBounds.x+screenBounds.width<=camera.x+2);assert.ok(screenBounds.width>700);await capture(hp,'desktop-presentation-tiles');
  await hp.getByRole('button',{name:'Hide camera tiles'}).click();
  assert.equal(await stage.locator('[data-meet-tile="camera"]').first().isVisible(),false);assert.ok(await screen.isVisible());
  await hp.getByRole('button',{name:'Participants (2)'}).click();assert.ok(await hp.getByRole('heading',{name:'Participants (2)'}).isVisible());
  assert.equal(await stage.locator('[data-meet-tile="camera"]').first().isVisible(),false);
  await hp.getByRole('button',{name:'Chat',exact:true}).click();await hp.getByLabel('Chat message').fill('Milestones look good.');await hp.getByRole('button',{name:'Send',exact:true}).click();
  await hp.getByText('Milestones look good.',{exact:true}).waitFor();assert.ok(await screen.isVisible());
  await capture(hp,'desktop-presentation-chat');
  await hp.evaluate(()=>document.documentElement.classList.add('dark'));await capture(hp,'desktop-presentation-dark');
  await hp.getByRole('button',{name:'Close panel'}).click();await hp.getByRole('button',{name:'Show camera tiles'}).click();assert.ok(await stage.locator('[data-meet-tile="camera"]').first().isVisible());assert.ok(await hp.evaluate(()=>window.__sameMounts()));
  await hp.getByRole('button',{name:'Unmute'}).click();await hp.getByRole('button',{name:'Mute',exact:true}).waitFor();
  await gp.goto(origin+'/guest#invite='+invite);
  await gp.getByLabel('Your name').fill('Guest');await capture(gp,'mobile-prejoin');
  assert.equal(await gp.getByRole('button',{name:'Share meeting'}).count(),0);assert.ok(!gp.url().includes(invite));
  await gp.getByRole('button',{name:'Join meeting'}).click();await gp.getByText('Waiting for the organizer to admit you.').waitFor();
  await hp.getByRole('button',{name:'Admit'}).click();await gp.getByRole('button',{name:'Unmute'}).waitFor();
  assert.equal(await gp.getByRole('button',{name:'Join meeting'}).count(),0);
  assert.equal(await gp.getByRole('button',{name:'Share meeting'}).count(),0);await fit(gp);
  await gp.evaluate(()=>window.__present(true));
  const mobileScreen=gp.locator('[data-meet-source="presentation"]');const mb=await mobileScreen.boundingBox(),cb=await gp.locator('.meet-gallery [data-meet-tile="camera"]').first().boundingBox();
  assert.ok(mb.y+mb.height<=cb.y+2);assert.ok(mb.height>180);await capture(gp,'mobile-presentation');
  await gp.getByRole('button',{name:'Hide camera tiles'}).click();assert.ok(await mobileScreen.isVisible());
  const expanded=await mobileScreen.boundingBox();assert.ok(expanded.height>mb.height);
  await gp.getByRole('button',{name:'More',exact:true}).click();await gp.getByRole('button',{name:'Raise hand',exact:true}).click();
  await gp.getByRole('button',{name:'Lower hand',exact:true}).waitFor();await gp.getByRole('button',{name:'React clap'}).click();
  await gp.getByText('Jordan Lee 👏',{exact:true}).waitFor();await fit(gp);await capture(gp,'mobile-interactions');
  await gp.getByRole('button',{name:'Chat',exact:true}).click();await gp.getByLabel('Chat message').fill('Mobile response');await gp.getByRole('button',{name:'Send',exact:true}).click();await gp.getByText('Mobile response',{exact:true}).waitFor();await fit(gp);
  assert.ok(await mobileScreen.isVisible());assert.ok(await gp.evaluate(()=>window.__sameMounts()));
  await hp.getByRole('button',{name:'Start transcript'}).click();
  const notice=gp.getByRole('heading',{name:'This meeting is being transcribed'});await notice.waitFor();
  await gp.bringToFront();await gp.waitForFunction(()=>document.querySelector('[aria-label="Transcription notice"]')?.getBoundingClientRect().bottom>0);
  await gp.evaluate(()=>document.documentElement.classList.add('dark'));await capture(gp,'mobile-dark-transcript-chat');
  const noticeBounds=await notice.boundingBox();assert.ok(noticeBounds.y>=0&&noticeBounds.y+noticeBounds.height<844);
  await fit(gp);
  await gp.getByRole('button',{name:'Leave',exact:true}).click();await gp.getByText('Meeting ended.',{exact:true}).waitFor();
  await hp.getByRole('button',{name:'Stop transcript'}).click();await hp.getByText('Transcript saved',{exact:true}).waitFor();
  await hp.getByRole('button',{name:'End meeting'}).click();await hp.getByText('Meeting ended.',{exact:true}).waitFor();
  assert.equal(hostClosed,true);assert.equal(errors.length,0,errors.join('\n'));
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
});
