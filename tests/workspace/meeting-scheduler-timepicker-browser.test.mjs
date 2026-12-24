import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {existsSync} from 'node:fs';
import {build} from 'esbuild';
import {chromium} from 'playwright';
const executable=process.env.SETU_TEST_CHROMIUM||(existsSync(chromium.executablePath())?chromium.executablePath():existsSync('/tmp/chromium')?'/tmp/chromium':'/usr/lib/chromium/chromium');

test('native scheduler easy picker sends 30-minute selected-zone event once and refreshes both calendar views after save', {skip:!existsSync(executable)},async()=>{
 const bundle=await build({stdin:{contents:`
  import React from 'react';import{createRoot}from'react-dom/client';
  import{CalendarBatchOneWorkspace}from'./src/features/calendar/components/calendar-batch1-workspace';
  import{MobileCalendarWorkspace}from'./src/features/calendar/components/mobile-calendar-workspace';
  import{MultiMeetScheduler}from'./src/features/calendar/components/multi-meet-scheduler';
  import{localDateTimeToUtc}from'./src/lib/calendar/recurrence';
  const id='8a9e0841-f90a-4a5d-8bba-a1f986720641';
  let event=null;window.posts=[];window.calendarReads=[];window.failSchedule=false;
  const preferences={timezone:'Asia/Tbilisi',defaultReminderMinutes:15,defaultReminderChannels:['in_app']};
  window.fetch=async(url,opt={})=>{
   if(opt.method==='POST'){
    const body=JSON.parse(opt.body);window.posts.push({url,body});
    if(window.failSchedule)return Response.json({error:'Calendar event not confirmed.'},{status:503});
    event={id,title:body.title,starts_at:localDateTimeToUtc(body.localStartsAt,body.timezone).toISOString(),ends_at:localDateTimeToUtc(body.localEndsAt,body.timezone).toISOString(),timezone:body.timezone,meeting_provider:'custom',meeting_url:'/meet/event/'+id,meeting_metadata:{setu_meet_v3:true},visibility:'private'};
    return Response.json({event,invitation:{status:'accepted'}},{status:201});
   }
   if(url.includes('preferences'))return Response.json({preferences,communications:{enabled:true}});
   if(url.includes('availability'))return Response.json({availability:[1,2,3,4,5].map(weekday=>({weekday,start_time:'09:00',end_time:'17:00',timezone:'Asia/Tbilisi',is_active:true}))});
   window.calendarReads.push(url);
   // Deliberately omit the saved meeting from the bounded default response.
   return Response.json({events:url.includes('?from=')&&event?[event]:[],preferences});
  };
  createRoot(document.getElementById('root')).render(<><MultiMeetScheduler/><div id="desktop" className="desktop"><CalendarBatchOneWorkspace mailOnly nativeMeetAvailable userName="Test"/></div><div id="mobile" className="mobile"><MobileCalendarWorkspace mailOnly nativeMeetAvailable/></div></>);
 `,resolveDir:process.cwd(),loader:'tsx'},bundle:true,jsx:'automatic',write:false,outdir:'/tmp/calendar-scheduler-picker-fixture',platform:'browser',define:{'process.env':JSON.stringify({NODE_ENV:'production'})},plugins:[{name:'fixture-boundaries',setup(b){b.onResolve({filter:/^(next\/(navigation|link)|@\/lib\/supabase\/client)$/},a=>({path:a.path,namespace:'fixture'}));b.onLoad({filter:/.*/,namespace:'fixture'},a=>({loader:'js',resolveDir:process.cwd(),contents:a.path==='next/link'?"import React from 'react';export default function Link(props){return React.createElement('a',props,props.children);}":a.path==='next/navigation'?"import {useMemo} from 'react';export const usePathname=()=>location.pathname;export const useSearchParams=()=>useMemo(()=>new URLSearchParams(location.search),[]);export const useRouter=()=>({push(){},refresh(){}});":"export const createClient=()=>({})"}));}}]});
 const js=bundle.outputFiles.find(f=>f.path.endsWith('.js')).text;
 const css=bundle.outputFiles.find(f=>f.path.endsWith('.css'))?.text??'';
 const server=createServer((req,res)=>{if(req.url==='/bundle.js'){res.setHeader('content-type','application/javascript');res.end(js);}else if(req.url==='/bundle.css'){res.setHeader('content-type','text/css');res.end(css);}else{res.setHeader('content-type','text/html');res.end('<!doctype html><html><head><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/bundle.css"><style>html,body,#root{height:100%;margin:0}.desktop{height:650px}.mobile{display:none}@media(max-width:767px){.desktop{display:none}.mobile{display:block}}.flex{display:flex}.flex-col{flex-direction:column}.flex-1{flex:1}.grid{display:grid}.h-full{height:100%}.min-h-0{min-height:0}.min-w-0{min-width:0}.overflow-auto{overflow:auto}.absolute{position:absolute}.relative{position:relative}.fixed{position:fixed}.inset-0{inset:0}.inset-x-0{left:0;right:0}.hidden{display:none}@media(min-width:1280px){.xl\\:flex{display:flex}.xl\\:hidden{display:none}}</style></head><body><div id="root"></div><script src="/bundle.js"></script></body></html>');}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser;
 try{
  browser=await chromium.launch({executablePath:executable,args:['--no-sandbox','--disable-dev-shm-usage']});
  const url='http://127.0.0.1:'+server.address().port;
  for(const mobile of [false,true]){
   const context=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1440,height:900},timezoneId:'America/New_York',locale:'en-US'});
   const p=await context.newPage();await p.clock.install({time:new Date('2026-12-26T22:37:00Z')});await p.goto(url);
   await p.waitForFunction(()=>window.calendarReads.length>=2);
   await p.getByRole('button',{name:'Schedule SETU meeting'}).click();
   await p.getByText('Calendar time zone: Asia/Tbilisi').waitFor();
   assert.equal(await p.getByLabel('Meeting date').inputValue(),'2026-12-27');
   assert.equal(await p.getByLabel('Start time').inputValue(),'02:45');
   assert.equal(await p.getByLabel('Duration').inputValue(),'30');
   assert.equal(await p.getByLabel('Start time').locator('option').count(),96);
   await p.getByLabel('Meeting title').fill('New scheduled meeting');
   await p.getByLabel('Attendee 1 email').fill('colleague@example.invalid');
   await p.getByLabel('Attendee 2 email').fill('external@example.invalid');
   await p.getByLabel('Meeting date').fill('2027-01-09');
   await p.getByLabel('Start time').selectOption('23:45');
   assert.match(await p.getByTestId('meeting-end-preview').innerText(),/Jan 10 at 12:15 AM/);
   await p.getByLabel('Duration').selectOption('60');
   assert.match(await p.getByTestId('meeting-end-preview').innerText(),/Jan 10 at 12:45 AM/);
   await p.getByLabel('Duration').selectOption('30');
   await p.getByRole('button',{name:'Save meeting and send invitations'}).click();
   await p.getByRole('link',{name:'Open meeting in new tab'}).waitFor();
   assert.equal(await p.evaluate(()=>window.posts.length),1);
   const body=await p.evaluate(()=>window.posts[0].body);
   assert.equal(body.timezone,'Asia/Tbilisi');assert.equal(body.localStartsAt,'2027-01-09T23:45');assert.equal(body.localEndsAt,'2027-01-10T00:15');
   assert.deepEqual(body.guests,['colleague@example.invalid','external@example.invalid']);
   const desktop=p.locator('#desktop'),phone=p.locator('#mobile');
   await (mobile?phone:desktop).locator('[data-calendar-event-id="8a9e0841-f90a-4a5d-8bba-a1f986720641"]').waitFor();
   assert.match(await (mobile?phone:desktop).locator('[data-calendar-event-id="8a9e0841-f90a-4a5d-8bba-a1f986720641"]').innerText(),/New scheduled meeting/);
   if(mobile)assert.match(await phone.locator('article[data-calendar-event-id]').innerText(),/11:45 PM/);
   else assert.match(await desktop.locator('header h1').innerText(),/January 9/);
   assert.equal(await p.evaluate(()=>window.calendarReads.filter(x=>x.includes('?from=')).length),2);
   // A failed second attempt must not navigate or issue an extra calendar refresh.
   const reads=await p.evaluate(()=>window.calendarReads.length);
   await p.evaluate(()=>window.failSchedule=true);
   await p.getByRole('button',{name:'Schedule SETU meeting'}).click(); // close previous result
   await p.getByRole('button',{name:'Schedule SETU meeting'}).click();
   await p.getByLabel('Meeting title').fill('Fail test');
   await p.getByRole('button',{name:'Save meeting and send invitations'}).click();
   await p.getByText('Calendar event not confirmed.').waitFor();
   assert.equal(await p.evaluate(()=>window.posts.length),2);
   assert.equal(await p.evaluate(()=>window.calendarReads.length),reads);
   assert.match(await (mobile?phone:desktop).locator('[data-calendar-event-id="8a9e0841-f90a-4a5d-8bba-a1f986720641"]').innerText(),/New scheduled meeting/);
   await context.close();
  }
 }finally{await browser?.close();server.close();}
});
