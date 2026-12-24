import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {existsSync} from 'node:fs';
import {build} from 'esbuild';
import {chromium} from 'playwright';
const executable=process.env.SETU_TEST_CHROMIUM||(existsSync(chromium.executablePath())?chromium.executablePath():existsSync('/tmp/chromium')?'/tmp/chromium':'/usr/lib/chromium/chromium');

test('Calendar settings, desktop selected-zone current line and slot, mobile display and native scheduling use saved personal zone', {skip:!existsSync(executable)}, async()=>{
 const bundle=await build({stdin:{contents:`
 import React from 'react';import{createRoot}from'react-dom/client';
 import{CalendarBatchOneWorkspace}from'./src/features/calendar/components/calendar-batch1-workspace';
 import{MobileCalendarWorkspace}from'./src/features/calendar/components/mobile-calendar-workspace';
 import{CalendarSettingsWorkspace}from'./src/features/calendar/components/calendar-settings-workspace';
 import{MultiMeetScheduler}from'./src/features/calendar/components/multi-meet-scheduler';
 const timed={id:'existing',title:'Existing UTC event',starts_at:'2026-12-27T06:00:00Z',ends_at:'2026-12-27T06:30:00Z',timezone:'UTC',meeting_provider:'none',visibility:'private',calendar_attendees:[],calendar_reminders:[]};
 const allDay={id:'all-day',title:'All day source date',starts_at:'2026-12-27T05:00:00Z',ends_at:'2026-12-28T05:00:00Z',timezone:'America/New_York',is_all_day:true,meeting_provider:'none',visibility:'private'};
 const zone=()=>localStorage.getItem('calendar-zone')||'America/New_York';
 const prefs=()=>({timezone:zone(),defaultReminderMinutes:15,defaultReminderChannels:['in_app']});
 window.requests=[];window.fetch=async(url,opt={})=>{
   if(opt.method==='PUT'){const body=JSON.parse(opt.body);window.requests.push({url,body});if(url.includes('preferences'))localStorage.setItem('calendar-zone',body.timezone);return Response.json({ok:true,preferences:prefs(),availability:[]});}
   if(opt.method==='POST'){const body=JSON.parse(opt.body);window.requests.push({url,body});return Response.json({event:{meeting_url:'/meet/event/8a9e0841-f90a-4a5d-8bba-a1f986720641'},invitation:{status:'not_needed'}});}
   return Response.json(url.includes('availability')?{availability:[]}:url.includes('preferences')?{preferences:prefs(),communications:{enabled:true}}:{events:[timed,allDay],preferences:prefs()});
 };
 createRoot(document.getElementById('root')).render(location.pathname==='/settings'?<CalendarSettingsWorkspace mailOnly/>:location.pathname==='/mobile'?<MobileCalendarWorkspace mailOnly nativeMeetAvailable/>:location.pathname==='/scheduler'?<MultiMeetScheduler/>:<CalendarBatchOneWorkspace mailOnly nativeMeetAvailable userName="Test"/>);
 `,resolveDir:process.cwd(),loader:'tsx'},bundle:true,jsx:'automatic',write:false,outdir:'/tmp/calendar-timezone-fixture-dist',platform:'browser',define:{'process.env':JSON.stringify({NODE_ENV:'production'})},plugins:[{name:'fixture-boundaries',setup(b){b.onResolve({filter:/^(next\/(navigation|link)|@\/lib\/supabase\/client)$/},a=>({path:a.path,namespace:'fixture'}));b.onLoad({filter:/.*/,namespace:'fixture'},a=>({loader:'js',resolveDir:process.cwd(),contents:a.path==='next/link'?"import React from 'react';export default function Link(props){return React.createElement('a',props,props.children);}":a.path==='next/navigation'?"import {useMemo} from 'react';export const usePathname=()=>location.pathname;export const useSearchParams=()=>useMemo(()=>new URLSearchParams(location.search),[]);export const useRouter=()=>({push(){},refresh(){}});":"export const createClient=()=>({})"}));}}]});
 const js=bundle.outputFiles.find(f=>f.path.endsWith('.js')).text;
 const css=bundle.outputFiles.find(f=>f.path.endsWith('.css'))?.text??'';
 const server=createServer((req,res)=>{if(req.url==='/bundle.js'){res.setHeader('content-type','application/javascript');res.end(js);}else if(req.url==='/bundle.css'){res.setHeader('content-type','text/css');res.end(css);}else{res.setHeader('content-type','text/html');res.end('<!doctype html><html><head><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/bundle.css"><style>html,body,#root{height:100%;margin:0}.flex{display:flex}.flex-col{flex-direction:column}.flex-1{flex:1}.grid{display:grid}.h-full{height:100%}.min-h-0{min-height:0}.min-w-0{min-width:0}.overflow-auto{overflow:auto}.absolute{position:absolute}.relative{position:relative}.fixed{position:fixed}.inset-0{inset:0}.inset-x-0{left:0;right:0}.h-px{height:1px}.h-0\\.5{height:2px}.hidden{display:none}[aria-label="Create calendar event"]{bottom:82px;right:20px;width:56px;height:56px;z-index:410}@media(min-width:1280px){.xl\\:flex{display:flex}.xl\\:hidden{display:none}}</style></head><body><div id="root"></div><script src="/bundle.js"></script></body></html>');}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser;
 try{
  browser=await chromium.launch({executablePath:executable,args:['--no-sandbox','--disable-dev-shm-usage']});
  const url='http://127.0.0.1:'+server.address().port;
  const context=await browser.newContext({viewport:{width:1440,height:900},timezoneId:'America/New_York',locale:'en-US'});
  const p=await context.newPage();p.on("dialog",d=>d.accept());await p.clock.install({time:new Date('2026-12-26T22:37:00Z')});
  // Simulate older Safari WebViews where showPicker/datalist/support values differ.
  await p.addInitScript(()=>{Intl.supportedValuesOf=undefined});
  await p.goto(url+'/settings');
  const select=p.getByRole('combobox',{name:'Calendar time zone',exact:true});
  await select.waitFor();assert.ok(await select.locator('option').count()>300);
  await select.selectOption('Asia/Tbilisi');
  await p.getByText('Saved · Calendar now uses Asia/Tbilisi.',{exact:true}).waitFor();
  assert.ok(await p.getByRole('button',{name:'Save settings',exact:true}).isVisible());
  assert.equal(await p.evaluate(()=>localStorage.getItem('calendar-zone')),'Asia/Tbilisi');
  assert.deepEqual(await p.evaluate(()=>window.requests.map(r=>[r.url,r.body.timezone])),[['/api/calendar/preferences','Asia/Tbilisi']]);
  await p.reload();await p.getByRole('combobox',{name:'Calendar time zone',exact:true}).waitFor();assert.equal(await p.getByRole('combobox',{name:'Calendar time zone',exact:true}).inputValue(),'Asia/Tbilisi');
  await p.goto(url+'/desktop');
  const marker=p.locator('[data-calendar-current-time]');
  await marker.waitFor();
  assert.match(await p.locator('header time').innerText(),/Now 2:37 AM/);
  assert.equal(await marker.count(),1);
  assert.match(await marker.getAttribute('style'),/136\.06|136\.0/);
  await p.clock.fastForward(60000);
  assert.match(await p.locator('header time').innerText(),/Now 2:38 AM/);
  // Sunday in Tbilisi despite Saturday browser date; nonworking day visible.
  await p.getByRole('button',{name:'Create event Sunday 11:00 AM'}).click({force:true});
  assert.equal(await p.locator('input[type=datetime-local]').first().inputValue(),'2026-12-27T11:00');
  await p.getByPlaceholder('New event').fill('Zone slot test');
  await p.getByRole('button',{name:'Save',exact:true}).click();
  await p.waitForFunction(()=>window.requests.length===1);
  assert.equal(await p.evaluate(()=>window.requests[0].body.timezone),'Asia/Tbilisi');
  assert.equal(await p.evaluate(()=>window.requests[0].body.localStartsAt),'2026-12-27T11:00');
  // Existing event opens in its original timezone, not the display timezone.
  await p.getByRole('button',{name:/Existing UTC event/}).click({force:true});
  assert.equal(await p.locator('input[type=datetime-local]').first().inputValue(),'2026-12-27T06:00');
  assert.match(await p.getByText(/Your time:/).innerText(),/10:00 AM/);
  await p.goto(url+'/mobile');await p.setViewportSize({width:390,height:844});
  await p.getByText('Existing UTC event',{exact:true}).last().waitFor();
  assert.match(await p.locator('header time').innerText(),/Now 2:3[78] AM/);
  assert.match(await p.getByText('Existing UTC event',{exact:true}).last().locator('xpath=ancestor::article').innerText(),/10:00 AM/);
  await p.getByRole('button',{name:'Create calendar event'}).click({timeout:5000});
  await p.getByLabel('Title').waitFor();
  assert.match(await p.locator('input[type=datetime-local]').first().inputValue(),/^2026-12-27T03:00/);
  await p.getByLabel('Title').fill('Mobile selected zone');
  await p.getByRole('button',{name:'Create event',exact:true}).click();
  await p.waitForFunction(()=>window.requests.length===1);
  assert.equal(await p.evaluate(()=>window.requests[0].body.timezone),'Asia/Tbilisi');
  await p.goto(url+'/scheduler');
  await p.getByRole('button',{name:'Schedule SETU meeting'}).click();
  await p.getByText('Calendar time zone: Asia/Tbilisi').waitFor();
  assert.equal(await p.getByLabel('Meeting date').inputValue(),'2026-12-27');
  assert.equal(await p.getByLabel('Start time').inputValue(),'02:45');
  assert.equal(await p.getByLabel('Duration').inputValue(),'30');
  await p.getByLabel('Meeting title').fill('Scheduler zone test');
  await p.getByRole('button',{name:'Save meeting and send invitations'}).click();
  await p.waitForFunction(()=>window.requests.length===1);
  assert.equal(await p.evaluate(()=>window.requests[0].body.timezone),'Asia/Tbilisi');
 }finally{await browser?.close();server.close();}
});
