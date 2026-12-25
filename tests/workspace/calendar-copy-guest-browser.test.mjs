import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {existsSync,readFileSync} from 'node:fs';
import {build} from 'esbuild';
import {chromium} from 'playwright';
const executable=process.env.SETU_TEST_CHROMIUM||(existsSync(chromium.executablePath())?chromium.executablePath():'/tmp/chromium');
test('organizer private copy action, native email alternative and manual clipboard fallback on mobile, guest never sees Share',{skip:!existsSync(executable)},async()=>{
 const event='8a9e0841-f90a-4a5d-8bba-a1f986720641',link='https://meet.setuflowcrm.com/join/'+event+'#invite='+'A'.repeat(43);
 const requests=[];
 const bundle=await build({stdin:{contents:`
 import React from 'react';import{createRoot}from'react-dom/client';
 import{MultiMeetRoom}from'./src/components/workspace/multi-meet-room';
 createRoot(document.getElementById('root')).render(<MultiMeetRoom eventId="${event}" role={location.pathname.startsWith('/join/')?'guest':'host'} providerOrigin="wss://synthetic.livekit.cloud" endsAt={Date.now()+600000} name="Host" transcriptionEnabled={false}/>);
 `,resolveDir:process.cwd(),loader:'tsx'},bundle:true,platform:'browser',jsx:'automatic',write:false,tsconfig:'tsconfig.json',
 plugins:[{name:'local-fixture-media-only',setup(b){
  b.onResolve({filter:/external-guest-media$/},()=>({path:'media',namespace:'fixture'}));
  b.onResolve({filter:/multi-meet-capture-port$/},()=>({path:'capture',namespace:'fixture'}));
  b.onLoad({filter:/.*/,namespace:'fixture'},({path})=>({loader:'js',contents:path==='media'?`
    export function externalGuestMedia({onParticipants}){return{subscribeAudioBlocked(){return()=>{}},async enableSound(){},async join(){onParticipants([{id:'local',name:'You',local:true,camera:false,speaking:false}]);return()=>onParticipants([])},async setSource(){return true},async sendActivity(){return true}}}
  `:`export function multiMeetCapturePort(){return{microphone(){},async update(){},finish(){},stop(){}}}`}));
 }}]});
 const server=createServer(async(req,res)=>{
  if(req.url==='/bundle.js'){res.setHeader('content-type','application/javascript');res.end(bundle.outputFiles[0].text);return;}
  if(req.url==='/fixture.css'){res.setHeader('content-type','text/css');res.end(readFileSync('src/app/design-tokens.css','utf8'));return;}
  if(req.url?.startsWith('/api/')){
   let body='';for await(const c of req)body+=c;
   const b=JSON.parse(body);let result=null;
   if(req.url==='/api/workspace/calendar/meet-v3'){
    requests.push(b);result=b.operation==='copy_invitation'?{invitation:{status:'ready',joinUrl:link,expiresAt:Date.now()+600000}}:b.operation==='forward'?{invitation:{status:'accepted'}}:null;
   }else if(req.url.includes('/workspace/')){if(['open','status'].includes(b.operation))result={phase:'open',guests:[]};}
   res.statusCode=result?200:404;res.setHeader('content-type','application/json');res.end(result?JSON.stringify(result):'{}');return;
  }
  res.setHeader('content-type','text/html');res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><div id="root"></div><script src="/bundle.js"></script>');
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 let browser;
 try{
  browser=await chromium.launch({executablePath:executable,args:['--no-sandbox','--disable-dev-shm-usage']});
  const base='http://127.0.0.1:'+server.address().port;
  for(const mobile of [false,true]){
   const context=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1280,height:800},isMobile:mobile,hasTouch:mobile});
   await context.addInitScript(({mobile})=>Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async value=>{if(mobile)throw Error('Clipboard blocked');window.__copied=value;}}}),{mobile});
   const p=await context.newPage();await p.goto(base+'/meet/event/'+event);
   await p.getByRole('button',{name:'Share meeting'}).click();
   await p.getByLabel('Attendee email address').fill('guest@example.invalid');
   await p.getByRole('button',{name:'Copy guest link',exact:true}).click();
   const field=p.getByLabel('Private guest link');await field.waitFor();assert.equal(await field.inputValue(),link);
   await p.getByText(mobile?'Copy the link from the field below':'Guest link copied.',{exact:false}).waitFor();
   if(!mobile)assert.equal(await p.evaluate(()=>window.__copied),link);
   const count=requests.length;await p.getByRole('button',{name:'Copy link again'}).click();assert.equal(requests.length,count);
   await p.getByLabel('Attendee email address').fill('emailguest@example.invalid');
   await p.getByRole('button',{name:'Send invitation by email'}).click();
   await p.getByText('Invitation accepted for delivery.',{exact:false}).waitFor();assert.equal(await field.count(),0);
   await p.goto(base+'/join/'+event);assert.equal(await p.getByRole('button',{name:'Share meeting'}).count(),0);await context.close();
  }
  assert.deepEqual(requests.map(x=>x.operation),['copy_invitation','forward','copy_invitation','forward']);
  assert.ok(requests.every(x=>x.eventId===event&&Object.keys(x).length===3));
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
});
