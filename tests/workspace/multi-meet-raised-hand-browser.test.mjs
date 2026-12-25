import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {existsSync,readFileSync,mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {build} from 'esbuild';
import {chromium} from 'playwright';

const executable=process.env.SETU_TEST_CHROMIUM||(existsSync(chromium.executablePath())?chromium.executablePath():'/tmp/chromium');
const event='6f189b1b-2ef0-4c90-99c0-46e6c4171f33',invite='a'.repeat(43);
const screenshotDir=process.env.SETU_TEST_MEET_HAND_SCREENSHOTS;
// Two independent browser contexts run the real shared component, media
// adapter, LiveKit transport and room-activity state. Only the provider Room
// and private capture service are simulated. No real email or media network.
test('two-browser raised hands: reliable room activity, live remote tile badge, mobile button, roster, summary, toast and independent lowering', {skip:!existsSync(executable)},async()=>{
 const bundle=await build({stdin:{contents:`
 import React from 'react';import {createRoot} from 'react-dom/client';
 import {MultiMeetRoom} from './src/components/workspace/multi-meet-room';
 const role=location.pathname==='/guest'?'guest':'host';
 createRoot(document.getElementById('root')).render(<MultiMeetRoom eventId="${event}" role={role} title="Raised hand rehearsal" name={role==='host'?'Organizer QA':'Guest QA'} providerOrigin="wss://fixture.livekit.cloud" endsAt={Date.now()+180000} transcriptionEnabled={false}/>);
 `,resolveDir:process.cwd(),loader:'tsx'},bundle:true,platform:'browser',jsx:'automatic',write:false,tsconfig:'tsconfig.json',plugins:[{name:'local-provider-room',setup(b){
   b.onResolve({filter:/external-guest-media$/},()=>({path:'room',namespace:'fixture'}));
   b.onLoad({filter:/^room$/,namespace:'fixture'},()=>({loader:'js',resolveDir:process.cwd(),contents:`
 import {externalGuestMedia as real} from './src/lib/workspace/meet-recovery/external-guest-media.ts';
 import {RoomEvent,Track} from 'livekit-client';
 const actor=location.pathname==='/guest'?'guest':'host';
 const rpc=async(action,input={})=>{const r=await fetch('/fixture-rtc',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({actor,action,...input})});if(!r.ok)throw Error('Fixture provider rejected');return r.json();};
 const makeCamera=()=>({kind:Track.Kind.Video,source:Track.Source.Camera,isMuted:false,attach(){const el=document.createElement('video');el.poster='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400"><rect width="100%" height="100%" fill="#354c62"/><circle cx="320" cy="150" r="65" fill="#bce4d7"/><path d="M180 400c10-220 270-220 280 0" fill="#83b4b7"/></svg>');return el;},detach(el){el.remove();}});
 class FixtureRoom {
   constructor(){this.listeners=new Map();this.remoteParticipants=new Map();this.tracks=new Map();this.activeSpeakers=[];this.canPlaybackAudio=true;this.closed=false;this.localCamera=null;
    const local={identity:actor,name:actor==='host'?'Organizer QA':'Guest QA',isCameraEnabled:false,isMicrophoneEnabled:false,isScreenShareEnabled:false,
      getTrackPublication:source=>source===Track.Source.Camera&&this.localCamera?{track:this.localCamera,source}:undefined,
      setCameraEnabled:async enabled=>{this.localCamera=enabled?makeCamera():null;local.isCameraEnabled=enabled;await rpc('camera',{enabled});return this.localCamera?{track:this.localCamera,source:Track.Source.Camera}:null;},
      unpublishTrack:async()=>{this.localCamera=null;local.isCameraEnabled=false;await rpc('camera',{enabled:false});},
      setMicrophoneEnabled:async enabled=>{local.isMicrophoneEnabled=enabled;},
      setScreenShareEnabled:async enabled=>{local.isScreenShareEnabled=enabled;},
      publishData:async(bytes,options)=>rpc('data',{bytes:Array.from(bytes),topic:options.topic,reliable:options.reliable,destinationIdentities:options.destinationIdentities??null})};
    this.localParticipant=local;
   }
   on(event,cb){if(!this.listeners.has(event))this.listeners.set(event,new Set());this.listeners.get(event).add(cb);return this;}
   off(event,cb){this.listeners.get(event)?.delete(cb);return this;}
   emit(event,...args){for(const cb of this.listeners.get(event)??[])cb(...args);}
   apply(snapshot){
    if(this.closed)return;const remote=snapshot.people.filter(p=>p.id!==actor);const ids=new Set(remote.map(p=>p.id));
    for(const [id,p] of this.remoteParticipants)if(!ids.has(id)){this.remoteParticipants.delete(id);this.tracks.delete(id);this.emit(RoomEvent.ParticipantDisconnected,p);}
    for(const member of remote){let p=this.remoteParticipants.get(member.id);
      if(!p){p={identity:member.id,name:member.name,isCameraEnabled:false,isMicrophoneEnabled:false,isScreenShareEnabled:false};this.remoteParticipants.set(member.id,p);this.emit(RoomEvent.ParticipantConnected,p);}
      if(member.camera&&!this.tracks.has(member.id)){p.isCameraEnabled=true;const track=makeCamera();this.tracks.set(member.id,track);this.emit(RoomEvent.TrackSubscribed,track,{},p);}
      else if(!member.camera&&this.tracks.has(member.id)){p.isCameraEnabled=false;const track=this.tracks.get(member.id);this.tracks.delete(member.id);this.emit(RoomEvent.TrackUnsubscribed,track,{},p);}
    }
    for(const item of snapshot.messages){const p=this.remoteParticipants.get(item.sender);if(p)this.emit(RoomEvent.DataReceived,new Uint8Array(item.bytes),p,undefined,item.topic);}
   }
   async connect(){this.apply(await rpc('connect'));let polling=false;this.timer=setInterval(async()=>{if(polling||this.closed)return;polling=true;try{this.apply(await rpc('poll'));}catch{}finally{polling=false;}},80);window.__handFixture=this;}
   async disconnect(){if(this.closed)return;this.closed=true;clearInterval(this.timer);await rpc('leave').catch(()=>{});this.emit(RoomEvent.Disconnected);}
   async switchActiveDevice(){return true;} async startAudio(){}
 }
 export function externalGuestMedia(options){return real({...options,roomForTest:()=>new FixtureRoom()});}
 `}));
 }}]});
 const members=new Map(),packets=[];let guestPhase=null,closed=false;
 const server=createServer(async(req,res)=>{
  if(req.url==='/fixture.css'){res.setHeader('Content-Type','text/css');res.end(readFileSync('src/app/design-tokens.css','utf8')+'html,body{margin:0;width:100%;height:100%;}');return;}
  if(req.url==='/bundle.js'){res.setHeader('Content-Type','application/javascript');res.end(bundle.outputFiles[0].text);return;}
  if(req.url==='/fixture-rtc'||req.url?.startsWith('/api/')){
   let body='';for await(const c of req)body+=c;const b=JSON.parse(body);let out=null;
   if(req.url==='/fixture-rtc'){
    if(!['host','guest'].includes(b.actor))throw Error('Unexpected fixture identity');
    if(b.action==='connect')members.set(b.actor,{id:b.actor,name:b.actor==='host'?'Organizer QA':'Guest QA',camera:false,messages:[]});
    if(b.action==='camera'&&members.has(b.actor))members.get(b.actor).camera=b.enabled;
    if(b.action==='leave')members.delete(b.actor);
    if(b.action==='data'&&members.has(b.actor)){
     assert.equal(b.topic,'setu.meet.room-activity.v1');assert.equal(b.reliable,true);
     const item=JSON.parse(Buffer.from(b.bytes).toString());assert.deepEqual(Object.keys(item).sort(),['kind','raised','sequence']);assert.equal(item.kind,'hand');assert.equal(typeof item.raised,'boolean');
     packets.push({sender:b.actor,...item});
     for(const [id,m] of members)if(id!==b.actor&&(!b.destinationIdentities||b.destinationIdentities.includes(id)))m.messages.push({sender:b.actor,bytes:b.bytes,topic:b.topic});
    }
    out={people:[...members.values()].map(({messages,...p})=>p),messages:['poll','connect'].includes(b.action)?members.get(b.actor)?.messages.splice(0)??[]:[]};
   }else if(req.url.includes('/workspace/')){
    if(['open','status'].includes(b.operation))out={phase:closed?'closed':'open',guests:guestPhase?[{guestId:'fixture-guest',name:'Guest QA',phase:guestPhase}]:[]};
    if(b.operation==='join')out={token:'aaa.host.ccc',providerOrigin:'wss://fixture.livekit.cloud'};
    if(b.operation==='admit'){guestPhase='admitted';out={admitted:true};}
    if(b.operation==='close'){closed=true;out={closed:true,mediaClosed:true};}
   }else{
    if(b.operation==='redeem'&&b.invite===invite){guestPhase='waiting';out={phase:guestPhase,guestId:'fixture-guest'};}
    if(b.operation==='status'&&guestPhase&&!closed)out={phase:guestPhase,guestId:'fixture-guest',transcriptPhase:'off'};
    if(b.operation==='join'&&guestPhase==='admitted')out={token:'aaa.guest.ccc',providerOrigin:'wss://fixture.livekit.cloud'};
    if(b.operation==='leave'){guestPhase=null;out={left:true};}
   }
   res.statusCode=out?200:404;res.setHeader('Content-Type','application/json');res.end(JSON.stringify(out??{}));return;
  }
  res.setHeader('Content-Type','text/html');res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><div id="root"></div><script src="/bundle.js"></script>');
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser;
 const shot=async(p,name)=>{if(screenshotDir){mkdirSync(screenshotDir,{recursive:true});await p.screenshot({path:join(screenshotDir,name+'.png')});}};
 const tile=(p,name)=>p.locator('[data-meet-tile="camera"]').filter({has:p.locator('[data-meet-name]').filter({hasText:name})});
 const badge=(p,name)=>tile(p,name).locator('[data-meet-hand]');
 const handSummary=p=>p.getByRole('status',{name:'Raised hands'});
 const fit=async p=>{const dims=await p.evaluate(()=>({w:document.documentElement.scrollWidth,width:innerWidth,h:document.documentElement.scrollHeight,height:innerHeight,button:document.querySelector('.meet-hand-action').getBoundingClientRect().width,end:document.querySelector('.meet-tools-main > button:last-child').getBoundingClientRect().bottom}));assert.ok(dims.w<=dims.width+1&&dims.h<=dims.height+1&&dims.end<=dims.height+1&&dims.button>=44,JSON.stringify(dims));};
 try{
  browser=await chromium.launch({executablePath:executable,args:['--no-sandbox','--disable-dev-shm-usage','--disable-background-timer-throttling','--disable-renderer-backgrounding']});
  const host=await browser.newContext({viewport:{width:1440,height:900}}),guest=await browser.newContext({viewport:{width:360,height:800},isMobile:true,hasTouch:true});
  const hp=await host.newPage(),gp=await guest.newPage();const errors=[];hp.on('pageerror',e=>errors.push(e.message));gp.on('pageerror',e=>errors.push(e.message));
  const origin='http://127.0.0.1:'+server.address().port;
  await hp.goto(origin+'/host');await hp.getByRole('button',{name:'Join meeting'}).click();try{await hp.getByRole('button',{name:'Raise hand'}).waitFor({timeout:8000});}catch(e){console.error('Fixture start failure',await hp.locator('body').innerText(),errors,[...members.keys()]);throw e;}
  await gp.goto(origin+'/guest#invite='+invite);await gp.getByRole('button',{name:'Join meeting'}).click();await gp.getByText('Waiting for the organizer to admit you.').waitFor();
  await hp.getByRole('button',{name:'Admit'}).click();await gp.getByRole('button',{name:'Raise hand'}).waitFor();
  await hp.getByRole('button',{name:'Participants (2)'}).waitFor();await gp.getByRole('button',{name:'Participants (2)'}).waitFor();
  await hp.getByRole('button',{name:'Camera on',exact:true}).click();await tile(gp,'Organizer QA').locator('video[data-meet-source=camera]').waitFor();
  await gp.evaluate(()=>document.documentElement.classList.add('dark'));
  await fit(gp);assert.equal(await gp.locator('.meet-tools-extra').isVisible(),false);
  await hp.getByRole('button',{name:'Raise hand'}).click();await hp.getByRole('button',{name:'Lower hand'}).waitFor();
  assert.equal(await hp.getByRole('button',{name:'Lower hand'}).getAttribute('aria-pressed'),'true');
  await badge(hp,'Organizer QA').waitFor();await badge(gp,'Organizer QA').waitFor();
  assert.equal(await tile(gp,'Organizer QA').getAttribute('data-meet-hand-raised'),'true');
  await handSummary(gp).getByText('Organizer QA',{exact:true}).waitFor();await gp.locator('.meet-hand-toast').getByText('Organizer QA raised a hand',{exact:false}).waitFor();
  await shot(gp,'mobile-remote-camera-hand-toast');await gp.locator('.meet-hand-toast').waitFor({state:'hidden'});assert.ok(await handSummary(gp).isVisible());
  // The guest is not using More; hand action is always visible on a phone.
  await gp.getByRole('button',{name:'Raise hand'}).click();await gp.getByRole('button',{name:'Lower hand'}).waitFor();await hp.bringToFront();
  await handSummary(hp).getByText('2 raised hands',{exact:true}).waitFor();await badge(hp,'Guest QA').waitFor();
  assert.equal(await tile(hp,'Guest QA').locator('video').count(),0);
  await gp.getByRole('button',{name:'Camera on',exact:true}).click();await tile(hp,'Guest QA').locator('video[data-meet-source=camera]').waitFor();await badge(hp,'Guest QA').waitFor();
  await shot(hp,'desktop-both-camera-hands');await shot(gp,'mobile-both-camera-hands');await fit(gp);
  // A forged actor-shaped object with an existing identity cannot mutate the
  // true sender's state; real transport requires the exact SDK participant.
  await hp.evaluate(async()=>{const room=window.__handFixture;const item=new TextEncoder().encode(JSON.stringify({kind:'hand',raised:false,sequence:999}));room.emit('dataReceived',item,{identity:'guest'},undefined,'setu.meet.room-activity.v1');});
  await hp.waitForTimeout(300);await handSummary(hp).getByText('2 raised hands').waitFor();
  await hp.getByRole('button',{name:'Hide camera tiles'}).click();assert.ok(await handSummary(hp).isVisible());assert.equal(await badge(hp,'Guest QA').isVisible(),false);
  await hp.getByRole('button',{name:'Participants (2)'}).click();const roster=hp.getByRole('list').filter({has:hp.getByText('Organizer QA (you)',{exact:true})});
  await roster.locator('li').filter({hasText:'Organizer QA'}).getByText('Hand raised').waitFor();await roster.locator('li').filter({hasText:'Guest QA'}).getByText('Hand raised').waitFor();
  await shot(hp,'desktop-raised-hands-roster-hidden-tiles');
  // Swap form factors before lowering, so both roles exercise the button on
  // desktop and phone as well as the initial host-desktop/guest-phone flow.
  await hp.setViewportSize({width:360,height:800});await gp.setViewportSize({width:1440,height:900});await fit(hp);await fit(gp);await shot(hp,'mobile-organizer-raised-hands');
  await hp.getByRole('button',{name:'Lower hand'}).click();await hp.getByRole('button',{name:'Raise hand'}).waitFor();
  await handSummary(gp).getByText('1 raised hand',{exact:true}).waitFor();await badge(gp,'Organizer QA').waitFor({state:'hidden'});assert.ok(await badge(gp,'Guest QA').isVisible());
  await gp.getByRole('button',{name:'Lower hand'}).click();await handSummary(hp).waitFor({state:'hidden'});await handSummary(gp).waitFor({state:'hidden'});
  assert.equal(packets.filter(p=>p.sender==='host'&&p.raised).length,1);assert.equal(packets.filter(p=>p.sender==='guest'&&p.raised).length,1);
  assert.ok(packets.some(p=>p.sender==='host'&&!p.raised));assert.ok(packets.some(p=>p.sender==='guest'&&!p.raised));
  await gp.getByRole('button',{name:'Raise hand'}).click();await handSummary(hp).getByText('Guest QA').waitFor();await gp.getByRole('button',{name:'Leave'}).click();
  await handSummary(hp).waitFor({state:'hidden'});await hp.getByRole('button',{name:'Participants (1)'}).waitFor();
  await hp.getByRole('button',{name:'End meeting'}).click();assert.deepEqual(errors,[]);
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
});
