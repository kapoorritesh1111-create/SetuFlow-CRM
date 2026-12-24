import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {existsSync} from 'node:fs';
import {build} from 'esbuild';
import {chromium} from 'playwright';
const executable=process.env.SETU_TEST_CHROMIUM||(existsSync(chromium.executablePath())?chromium.executablePath():existsSync('/tmp/chromium')?'/tmp/chromium':'/usr/lib/chromium/chromium');
test('native meeting toggle defaults on in actual desktop and mobile calendar editors', {skip:!existsSync(executable)},async()=>{
 const bundle=await build({stdin:{contents:`
 import React from 'react';import{createRoot}from'react-dom/client';
 import{CalendarBatchOneWorkspace}from'./src/features/calendar/components/calendar-batch1-workspace';
 import{MobileCalendarWorkspace}from'./src/features/calendar/components/mobile-calendar-workspace';
 const existing=new URLSearchParams(location.search).get('eventId');const existingEvent=existing?{id:existing,title:'Existing native meeting',starts_at:new Date(Date.now()+7200000).toISOString(),ends_at:new Date(Date.now()+10800000).toISOString(),timezone:'UTC',ics_sequence:3,meeting_provider:'custom',meeting_url:'/meet/event/'+existing,meeting_metadata:{setu_meet_v3:true},visibility:'private',calendar_attendees:[],calendar_reminders:[]}:null; window.requests=[];window.fetch=async(url,opt={})=>{if(opt.method==='POST'){window.requests.push({url,body:JSON.parse(opt.body)});return Response.json({event:{meeting_url:'/meet/event/8a9e0841-f90a-4a5d-8bba-a1f986720641'},invitation:{status:JSON.parse(opt.body).operation==='forward'?'accepted':'not_needed'}});}return Response.json(url.includes('availability')?{availability:[]}:{events:existingEvent?[existingEvent]:[],preferences:{timezone:'UTC',defaultReminderMinutes:15,defaultReminderChannels:['in_app']}});};
 createRoot(document.getElementById('root')).render(location.pathname==='/mobile'?<MobileCalendarWorkspace mailOnly nativeMeetAvailable/>:<CalendarBatchOneWorkspace mailOnly nativeMeetAvailable userName="Test"/>);
 `,resolveDir:process.cwd(),loader:'tsx'},bundle:true,jsx:'automatic',write:false,outdir:'/tmp/nativecalendar-fixture-dist',platform:'browser',define:{'process.env':JSON.stringify({NODE_ENV:'production'})},plugins:[{name:'fixture-boundaries',setup(b){b.onResolve({filter:/^(next\/(navigation|link)|@\/lib\/supabase\/client)$/},a=>({path:a.path,namespace:'fixture'}));b.onLoad({filter:/.*/,namespace:'fixture'},a=>({loader:'js',resolveDir:process.cwd(),contents:a.path==='next/link'?"import React from 'react';export default function Link(props){return React.createElement('a',props,props.children);}":a.path==='next/navigation'?"import {useMemo} from 'react';export const usePathname=()=>location.pathname;export const useSearchParams=()=>useMemo(()=>new URLSearchParams(location.search),[]);export const useRouter=()=>({push(){},refresh(){}});":"export const createClient=()=>({})"}));}}]});
 const js=bundle.outputFiles.find(f=>f.path.endsWith('.js')).text;
 const server=createServer((req,res)=>{if(req.url==='/bundle.js'){res.setHeader('content-type','application/javascript');res.end(js);}else{res.setHeader('content-type','text/html');res.end('<!doctype html><div id="root"></div><script src="/bundle.js"></script>');}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser;
 try{browser=await chromium.launch({executablePath:executable,args:['--no-sandbox','--disable-dev-shm-usage']});for(const mobile of [false,true]){const p=await browser.newPage({viewport:mobile?{width:390,height:844}:{width:1440,height:900},timezoneId:'UTC'});await p.goto('http://127.0.0.1:'+server.address().port+(mobile?'/mobile':'/desktop'));await (mobile?p.getByRole('button',{name:'Create calendar event'}):p.getByRole('button',{name:'New event',exact:true})).click();const toggle=p.getByRole('switch',{name:'SETU Meet'});assert.equal(await toggle.isChecked(),true);await toggle.uncheck();assert.equal(await toggle.isChecked(),false);await toggle.check();assert.equal(await toggle.isChecked(),true);await (mobile?p.getByLabel('Title'):p.getByPlaceholder('New event')).fill('Native test meeting');await (mobile?p.getByRole('button',{name:'Create event',exact:true}):p.getByRole('button',{name:'Save',exact:true})).click();await p.waitForFunction(()=>window.requests.length===1);const [req]=await p.evaluate(()=>window.requests);assert.equal(req.url,'/api/workspace/calendar/meet-v3');assert.equal(req.body.title,'Native test meeting');assert.equal(req.body.reminderMinutes,15);await p.close();}
 for(const mobile of [false,true]){
  const id='8a9e0841-f90a-4a5d-8bba-a1f986720641';const p=await browser.newPage({viewport:mobile?{width:390,height:844}:{width:1440,height:900},timezoneId:'UTC'});
  await p.goto('http://127.0.0.1:'+server.address().port+(mobile?'/mobile':'/desktop')+'?eventId='+id);
  await p.getByRole('link',{name:/Join SETU Meet/}).first().waitFor();
  await p.getByRole('button',{name:'Forward invitation'}).click();
  await p.getByPlaceholder('Attendee email address').fill('forwarded@example.invalid');
  await p.getByRole('button',{name:'Send invitation'}).click();await p.getByText('Invitation sent.').waitFor();
  if(mobile)await p.getByRole('button',{name:'Edit event'}).click();
  await (mobile?p.getByLabel('Title'):p.getByPlaceholder('New event')).fill('Edited native meeting');
  await (mobile?p.getByRole('button',{name:'Save changes'}):p.getByRole('button',{name:'Save',exact:true})).click();
  await p.waitForFunction(()=>window.requests.length===2);const [forward,edit]=await p.evaluate(()=>window.requests);
  assert.equal(forward.body.operation,'forward');assert.equal(forward.body.eventId,id);assert.equal(edit.body.operation,'edit');assert.equal(edit.body.eventId,id);assert.equal(edit.body.expectedSequence,3);assert.equal(edit.body.title,'Edited native meeting');await p.close();
 }}
 finally{await browser?.close();server.close();}
});
