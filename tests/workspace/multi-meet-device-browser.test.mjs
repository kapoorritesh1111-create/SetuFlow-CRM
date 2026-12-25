import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {existsSync,readFileSync,mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {build} from 'esbuild';
import {chromium} from 'playwright';

const executable=process.env.SETU_TEST_CHROMIUM||(existsSync(chromium.executablePath())?chromium.executablePath():'/tmp/chromium');
const screenshotDir=process.env.SETU_TEST_MEET_DEVICE_SCREENSHOTS;
test('visible host Transcribe + device settings: no passive capture, exact local mic/camera tests, speaker fallback, transcript lock, mobile guest', {skip:!existsSync(executable)},async()=>{
 const event='c22e02ea-1111-4111-8111-111111111111',invite='a'.repeat(43);
 const bundle=await build({stdin:{contents:`
 import React from 'react';import {createRoot} from 'react-dom/client';
 import {MultiMeetRoom} from './src/components/workspace/multi-meet-room';
 const role=location.pathname==='/guest'?'guest':'host';
 createRoot(document.getElementById('root')).render(<MultiMeetRoom eventId="${event}" role={role} title="Device rehearsal" name={role==='guest'?'Guest':'Organizer'} providerOrigin="wss://fixture.livekit.cloud" endsAt={Date.now()+180000} transcriptionEnabled={!location.search.includes('off')}/>);
 `,resolveDir:process.cwd(),loader:'tsx'},bundle:true,platform:'browser',jsx:'automatic',write:false,tsconfig:'tsconfig.json',
 plugins:[{name:'local-media-room',setup(b){
   b.onResolve({filter:/external-guest-media$/},()=>({path:'media',namespace:'fixture'}));
   b.onResolve({filter:/multi-meet-capture-port$/},()=>({path:'capture',namespace:'fixture'}));
   b.onLoad({filter:/.*/,namespace:'fixture'},({path})=>({loader:'js',contents:path==='capture'?`export function multiMeetCapturePort(){return{microphone(){},update(){},finish(){},stop(){}}}`:`
 export function externalGuestMedia({onParticipants,onConnectionPhase}){
  let local={id:'local',name:'Organizer',local:true,camera:false,microphone:false,speaking:false,presenting:false};let devices={},effect='none',audioListener;
  let blocked=location.search.includes('blocked');
  return {async join(){window.__deviceLog.joins++;onConnectionPhase?.('connected');window.__connectionPhase=(phase)=>onConnectionPhase?.(phase);onParticipants([local]);return ()=>{onParticipants([]);onConnectionPhase?.('disconnected');};},
   async selectDevice(kind,id){window.__deviceLog.selections.push([kind,id]);devices[kind]=id;return true},
   subscribeAudioBlocked(cb){audioListener=cb;cb(blocked);return ()=>{}},async enableSound(){window.__deviceLog.audioEnables++;blocked=false;audioListener?.(false);},
   async setCameraEffect(mode){window.__deviceLog.effects.push(mode);effect=mode;return true},
   disconnect(){window.__deviceLog.disconnects++;},
   async setSource(kind,enabled){window.__deviceLog.calls.push([kind,enabled,devices[kind==='microphone'?'audioinput':'videoinput']||'']);window.__deviceLog.sourceEffects.push([kind,enabled,effect]);local={...local,[kind]:enabled};onParticipants([local]);return true},
   async sendActivity(){return true}
  }
 }
 `}));
 }}]});
 let phase='off',guestPhase=null,denyGuestJoin=false;const requests=[];
 const server=createServer(async(req,res)=>{
  if(req.url==='/fixture.css'){res.setHeader('Content-Type','text/css');res.end(readFileSync('src/app/design-tokens.css','utf8')+'html,body{margin:0;width:100%;height:100%;}');return;}
  if(req.url==='/bundle.js'){res.setHeader('Content-Type','application/javascript');res.end(bundle.outputFiles[0].text);return;}
  if(req.url?.startsWith('/api/')){
   let body='';for await(const c of req)body+=c;const b=JSON.parse(body);requests.push(b);let out=null;
   if(req.url.includes('/workspace/')){
    if(['open','status'].includes(b.operation))out={phase:'open',guests:guestPhase?[{guestId:'guest1',name:'Guest',phase:guestPhase}]:[]};
    if(b.operation==='join')out={token:'fixture',providerOrigin:'wss://fixture.livekit.cloud'};
    if(b.operation==='admit'){guestPhase='admitted';out={admitted:true};}
    if(b.operation==='transcript_start'){phase='capturing';out={attemptId:'attempt1'};}
    if(b.operation==='transcript_status')out={attemptId:'attempt1',phase};
    if(b.operation==='transcript_stop'){phase='saved';out={phase:'stopping'};}
    if(b.operation==='close')out={closed:true,mediaClosed:true};
   }else{
    if(b.operation==='redeem'&&b.invite===invite){guestPhase='waiting';out={phase:guestPhase,guestId:'guest1'};}
    if(b.operation==='status'&&guestPhase)out={phase:guestPhase,guestId:'guest1',attemptId:phase==='capturing'?'attempt1':null,transcriptPhase:phase,noticeRequired:false,noticeConnectionEpoch:'epoch1'};
    if(b.operation==='join'&&guestPhase==='admitted'){if(!denyGuestJoin)out={token:'fixture',providerOrigin:'wss://fixture.livekit.cloud'};else denyGuestJoin=false;}
    if(b.operation==='leave')out={left:true};
   }
   res.statusCode=out?200:404;res.setHeader('Content-Type','application/json');res.end(JSON.stringify(out??{}));return;
  }
  res.setHeader('Content-Type','text/html');res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><div id="root"></div><script src="/bundle.js"></script>');
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser;
 const addDevices=async(context,unsupported=false,blurSupport=false)=>context.addInitScript(({unsupported,blurSupport})=>{
   window.__deviceLog={acquire:[],stops:[],selections:[],calls:[],joins:0,sinks:[],plays:0,connects:[],sourceEffects:[],effects:[],audioEnables:0,disconnects:0};
   const media=navigator.mediaDevices,native=media.getUserMedia.bind(media);
   media.getSupportedConstraints=()=>({backgroundBlur:blurSupport});
   media.enumerateDevices=async()=>[
    {kind:'audioinput',deviceId:'micB',label:'USB microphone'},
    {kind:'audioinput',deviceId:'micC',label:'Headset microphone'},
    {kind:'videoinput',deviceId:'camB',label:'USB camera'},
    {kind:'audiooutput',deviceId:'speakerB',label:'USB speaker'}
   ];
   media.getUserMedia=async c=>{
    window.__deviceLog.acquire.push(c);
    const stream=await native({audio:!!c.audio,video:!!c.video});
    for(const track of stream.getTracks()){
     const kind=track.kind==='audio'?'audio':'video',id=c[kind]?.deviceId?.exact||'fixture-default';
     const original=track.getSettings.bind(track),stop=track.stop.bind(track);
     track.getSettings=()=>({...original(),deviceId:id,...(kind==='video'&&blurSupport?{backgroundBlur:!!c[kind]?.backgroundBlur?.exact}:{})});
     track.stop=()=>{window.__deviceLog.stops.push(id);stop();};
    }
    return stream;
   };
   if(unsupported){Object.defineProperty(HTMLMediaElement.prototype,'setSinkId',{value:undefined,configurable:true});}
   else{
    Object.defineProperty(HTMLMediaElement.prototype,'setSinkId',{value:async function(id){this.__fixtureSink=id;window.__deviceLog.sinks.push(id);},configurable:true});
    Object.defineProperty(HTMLMediaElement.prototype,'sinkId',{get(){return this.__fixtureSink||'';},configurable:true});
   }
   const play=HTMLMediaElement.prototype.play;
   HTMLMediaElement.prototype.play=function(){if(this.tagName==='AUDIO'){window.__deviceLog.plays++;return Promise.resolve();}return play.call(this);};
   const connect=AudioNode.prototype.connect;AudioNode.prototype.connect=function(destination,...a){window.__deviceLog.connects.push(destination.constructor.name);return connect.call(this,destination,...a);};
  },{unsupported,blurSupport});
 const screenshot=async(p,name)=>{if(screenshotDir){mkdirSync(screenshotDir,{recursive:true});await p.screenshot({path:join(screenshotDir,name+'.png')});}};
 const logs=p=>p.evaluate(()=>window.__deviceLog);
 try{
  browser=await chromium.launch({executablePath:executable,args:['--no-sandbox','--disable-dev-shm-usage','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--autoplay-policy=no-user-gesture-required']});
  const origin='http://127.0.0.1:'+server.address().port;
  const host=await browser.newContext({viewport:{width:1440,height:900},permissions:['microphone','camera']});
  const guest=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  await addDevices(host);await addDevices(guest,true);
  const hp=await host.newPage(),gp=await guest.newPage();
  const errors=[];hp.on('pageerror',e=>errors.push(e.message));gp.on('pageerror',e=>errors.push(e.message));
  await hp.goto(origin+'/host');await hp.getByRole('button',{name:'Join meeting'}).waitFor();
  assert.equal(await hp.getByRole('button',{name:'Start transcript'}).count(),0);assert.equal(await hp.getByRole('timer').count(),0);assert.deepEqual((await logs(hp)).acquire,[]);
  await hp.getByRole('button',{name:'Audio and video settings'}).click();
  const mic=hp.getByRole('combobox',{name:'Microphone',exact:true}),camera=hp.getByRole('combobox',{name:'Camera',exact:true}),speaker=hp.getByRole('combobox',{name:'Speaker',exact:true});
  await mic.selectOption('micB');await camera.selectOption('camB');await speaker.selectOption('speakerB');
  assert.deepEqual((await logs(hp)).acquire,[]);assert.equal((await logs(hp)).plays,0);assert.deepEqual((await logs(hp)).selections,[['audioinput','micB'],['videoinput','camB'],['audiooutput','speakerB']]);
  await screenshot(hp,'desktop-prejoin-devices');
  await hp.getByRole('button',{name:'Test microphone'}).click();
  await hp.getByRole('progressbar',{name:'Local microphone level'}).waitFor();
  assert.deepEqual((await logs(hp)).acquire[0],{audio:{deviceId:{exact:'micB'}},video:false});
  assert.ok(!(await logs(hp)).connects.includes('AudioDestinationNode'));
  await hp.getByRole('button',{name:'Stop microphone test'}).click();await hp.waitForFunction(()=>window.__deviceLog.stops.includes('micB'));
  await hp.getByRole('button',{name:'Test camera'}).click();await hp.getByRole('button',{name:'Stop camera test'}).waitFor();
  assert.deepEqual((await logs(hp)).acquire.at(-1),{audio:false,video:{deviceId:{exact:'camB'}}});
  await hp.getByRole('button',{name:'Test speaker'}).click();await hp.getByText('Test sound started.',{exact:false}).waitFor();
  assert.ok((await logs(hp)).sinks.includes('speakerB'));assert.equal((await logs(hp)).plays,1);
  await hp.getByRole('button',{name:'Join meeting'}).click();await hp.getByRole('button',{name:'Unmute'}).waitFor();
  assert.ok((await logs(hp)).stops.includes('camB'));assert.equal((await logs(hp)).calls.length,0);
  assert.ok(await hp.getByRole('button',{name:'Start transcript'}).isEnabled());
  assert.equal(await hp.locator('header').getByRole('button',{name:'Start transcript'}).count(),0);
  assert.equal(await hp.locator('footer').getByRole('button',{name:'Start transcript'}).count(),1);
  const timer=hp.getByRole('timer',{name:'Time in this call'});await timer.waitFor();assert.match(await timer.textContent(),/^00:0[0-1]$/);
  await hp.waitForFunction(()=>document.querySelector('[role=timer]')?.textContent!=='00:00');
  const beforeReconnect=await timer.textContent();await hp.evaluate(()=>window.__connectionPhase('reconnecting'));await hp.getByText('Reconnecting ·',{exact:false}).waitFor();
  await hp.waitForFunction(before=>document.querySelector('[role=timer]')?.textContent!==before,beforeReconnect);
  await hp.evaluate(()=>window.__connectionPhase('connected'));await hp.getByText('In meeting ·',{exact:false}).waitFor();
  await hp.getByRole('button',{name:'Unmute'}).click();await hp.getByRole('button',{name:'Mute',exact:true}).waitFor();
  assert.deepEqual((await logs(hp)).calls[0],['microphone',true,'micB']);
  await hp.getByRole('button',{name:'Start transcript'}).click();await hp.getByText('Transcribing live',{exact:true}).waitFor();
  assert.ok(await hp.getByRole('combobox',{name:'Microphone',exact:true}).isDisabled());
  await hp.getByText('Microphone switching and testing are locked',{exact:false}).waitFor();
  assert.ok(await hp.getByRole('combobox',{name:'Camera',exact:true}).isEnabled());
  await hp.evaluate(()=>document.documentElement.classList.add('dark'));await screenshot(hp,'desktop-in-call-dark-devices');
  await hp.setViewportSize({width:360,height:800});
  const mobileHost=await hp.evaluate(()=>({w:document.documentElement.scrollWidth,viewport:window.innerWidth,end:document.querySelector('.meet-tools-main > button:last-child').getBoundingClientRect().bottom,h:window.innerHeight,transcribe:document.querySelector('.meet-transcribe-action').getBoundingClientRect().width}));
  assert.ok(mobileHost.w<=mobileHost.viewport+1&&mobileHost.end<=mobileHost.h+1&&mobileHost.transcribe>=44,JSON.stringify(mobileHost));
  await screenshot(hp,'mobile-host-unified-controls-dark');
  await hp.getByRole('button',{name:'Close panel'}).click();await screenshot(hp,'mobile-host-live-gallery-dark');
  await hp.getByRole('button',{name:'Audio and video settings'}).click();await hp.setViewportSize({width:1440,height:900});
  await gp.goto(origin+'/guest#invite='+invite);
  assert.equal(await gp.getByRole('button',{name:'Start transcript'}).count(),0);
  await gp.getByRole('button',{name:'Audio and video settings'}).click();
  assert.ok(await gp.getByRole('combobox',{name:'Speaker',exact:true}).isDisabled());
  await gp.getByText('Direct speaker selection is not supported in this browser.',{exact:false}).waitFor();
  assert.deepEqual((await logs(gp)).acquire,[]);
  await gp.getByLabel('Your name').fill('Guest');await gp.getByRole('button',{name:'Join meeting'}).click();
  await gp.getByText('Waiting for the organizer to admit you.').waitFor();assert.equal(await gp.getByRole('timer').count(),0);
  await hp.getByRole('button',{name:'Admit'}).click();
  await gp.getByRole('button',{name:'Leave',exact:true}).waitFor();
  const guestTimer=gp.getByRole('timer',{name:'Time in this call'});assert.match(await guestTimer.textContent(),/^00:0[0-2]$/);
  await gp.getByRole('heading',{name:'This meeting is being transcribed'}).waitFor();
  assert.ok(await gp.getByRole('combobox',{name:'Microphone',exact:true}).isDisabled());
  assert.equal(await gp.getByRole('button',{name:'Start transcript'}).count(),0);
  await gp.evaluate(()=>document.documentElement.classList.add('dark'));await screenshot(gp,'mobile-guest-device-settings');
  const fit=await gp.evaluate(()=>({w:document.documentElement.scrollWidth,viewport:window.innerWidth,end:document.querySelector('.meet-tools-main > button:last-child').getBoundingClientRect().bottom,h:window.innerHeight}));
  assert.ok(fit.w<=fit.viewport+1&&fit.end<=fit.h+1,JSON.stringify(fit));
  await hp.getByRole('button',{name:'Stop transcript'}).click();await hp.getByText('Transcript saved',{exact:true}).waitFor();
  await hp.getByRole('combobox',{name:'Microphone',exact:true}).selectOption('micC');
  assert.deepEqual((await logs(hp)).selections.at(-1),['audioinput','micC']);
  assert.ok(!JSON.stringify(requests).includes('micC')&&!JSON.stringify(requests).includes('micB')&&!JSON.stringify(requests).includes('speakerB'));
  await gp.evaluate(()=>window.__connectionPhase('disconnected'));await gp.getByText('Connection lost ·',{exact:false}).waitFor();
  await gp.waitForTimeout(100);const frozen=await guestTimer.textContent();await gp.waitForTimeout(1300);assert.equal(await guestTimer.textContent(),frozen);
  await gp.getByRole('button',{name:'Leave',exact:true}).click();
  await gp.getByText('Meeting ended.',{exact:true}).waitFor();assert.equal(await gp.getByRole('timer').textContent(),frozen);
  await hp.getByRole('button',{name:'End meeting'}).click();
  const disabled=await host.newPage();await disabled.goto(origin+'/host?off');await disabled.getByRole('button',{name:'Join meeting'}).click();await disabled.getByRole('button',{name:'Unmute'}).waitFor();
  assert.ok(await disabled.getByRole('button',{name:'Start transcript'}).isDisabled());
  await disabled.getByText('Unavailable for this meeting',{exact:true}).waitFor();
  // A bare Calendar URL without a verified browser session can never join.
  guestPhase=null;const fresh=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});await addDevices(fresh,false,true);
  const noCookie=await fresh.newPage();await noCookie.goto(origin+'/guest');
  await noCookie.getByText('Open the original invitation from your email in this browser.',{exact:false}).waitFor();
  assert.equal(await noCookie.getByRole('button',{name:'Join meeting'}).count(),0);assert.equal((await logs(noCookie)).joins,0);await noCookie.close();

  // A single click in a fresh independent mobile session: explicit native
  // blur, camera preview and mic intent, no source published during lobby.
  const one=await fresh.newPage();one.on('pageerror',e=>errors.push(e.message));await one.goto(origin+'/guest?blocked#invite='+invite);
  await one.getByLabel('Your name').fill('One click guest');
  assert.equal((await logs(one)).acquire.length,0);
  await one.getByRole('combobox',{name:'Camera effect'}).selectOption('blur');
  await one.getByRole('button',{name:'Join with microphone on'}).click();
  await one.getByRole('button',{name:'Join with camera on'}).click();await one.getByRole('button',{name:'Join with camera off'}).waitFor();
  assert.deepEqual((await logs(one)).effects,['blur']);
  assert.equal((await logs(one)).acquire.at(-1).video.backgroundBlur.exact,true);
  await screenshot(one,'one-click-mobile-preview-blur');
  await one.getByRole('button',{name:'Join meeting'}).click();
  await one.getByText('Waiting for the organizer to admit you.').waitFor();await one.waitForTimeout(1400);
  assert.equal((await logs(one)).joins,0);assert.deepEqual((await logs(one)).calls,[]);assert.ok((await logs(one)).stops.length>0);
  assert.equal(await one.getByRole('button',{name:'Join meeting'}).count(),0);
  await screenshot(one,'one-click-mobile-waiting');
  guestPhase='admitted';await one.bringToFront();await one.getByRole('button',{name:'Leave',exact:true}).waitFor();
  await one.getByRole('button',{name:'Mute',exact:true}).waitFor();await one.getByRole('button',{name:'Camera off',exact:true}).waitFor();
  assert.equal((await logs(one)).joins,1);assert.deepEqual((await logs(one)).sourceEffects,[['microphone',true,'blur'],['camera',true,'blur']]);
  assert.equal(await one.getByRole('button',{name:'Join meeting'}).count(),0);
  await one.getByRole('button',{name:'Enable sound'}).click();assert.equal((await logs(one)).audioEnables,1);
  assert.equal(await one.getByRole('button',{name:'Enable sound'}).count(),0);
  await one.getByRole('button',{name:'Leave',exact:true}).click();await one.close();

  // Admission can arrive after user pauses locally; only a new explicit
  // Join re-arms it. A denied provider grant never causes an automatic loop.
  guestPhase=null;const retry=await fresh.newPage();await retry.goto(origin+'/guest#invite='+invite);
  await retry.getByLabel('Your name').fill('Retry guest');await retry.getByRole('button',{name:'Join meeting'}).click();
  await retry.getByRole('button',{name:'Stop waiting'}).click();guestPhase='admitted';await retry.waitForTimeout(1500);
  assert.equal((await logs(retry)).joins,0);assert.deepEqual((await logs(retry)).calls,[]);
  denyGuestJoin=true;await retry.getByRole('button',{name:'Join meeting'}).click();
  await retry.getByText('Unable to join the meeting.',{exact:false}).waitFor();await retry.waitForTimeout(1500);
  assert.equal((await logs(retry)).joins,0);
  await retry.getByRole('button',{name:'Join meeting'}).click();await retry.getByRole('button',{name:'Leave',exact:true}).waitFor();
  assert.equal((await logs(retry)).joins,1);assert.deepEqual((await logs(retry)).calls,[]);await retry.close();
  // Even a restored admitted cookie on a refreshed page is not an instruction
  // to join or acquire any hardware until the visitor clicks Join.
  const restored=await fresh.newPage();await restored.goto(origin+'/guest');await restored.getByRole('button',{name:'Join meeting'}).waitFor();
  await restored.waitForTimeout(1500);assert.equal((await logs(restored)).joins,0);assert.deepEqual((await logs(restored)).acquire,[]);
  await restored.getByRole('button',{name:'Join meeting'}).click();await restored.getByRole('button',{name:'Leave',exact:true}).waitFor();
  assert.equal((await logs(restored)).joins,1);assert.deepEqual((await logs(restored)).calls,[]);await restored.close();
  assert.deepEqual(errors,[]);
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
});
