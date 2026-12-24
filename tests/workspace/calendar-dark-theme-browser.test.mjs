import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import vm from 'node:vm';
import {build} from 'esbuild';
import {chromium} from 'playwright';
const require=createRequire(import.meta.url),ts=require('typescript');
const executable=process.env.SETU_TEST_CHROMIUM || (fs.existsSync(chromium.executablePath())?chromium.executablePath():fs.existsSync('/tmp/chromium')?'/tmp/chromium':'/usr/bin/chromium');
function loadTs(file){const module={exports:{}};vm.runInNewContext(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,{module,exports:module.exports,require});return module.exports;}
const entry=`import React from 'react';import{createRoot}from'react-dom/client';
import{CalendarBatchOneWorkspace}from'./src/features/calendar/components/calendar-batch1-workspace';
import{MobileCalendarWorkspace}from'./src/features/calendar/components/mobile-calendar-workspace';
import{MultiMeetScheduler}from'./src/features/calendar/components/multi-meet-scheduler';
import themeStyles from './src/components/layout/communication-theme.module.css';
import{setThemePreference}from'./src/lib/theme';window.setTheme=setThemePreference;
const prefs={timezone:'Asia/Tbilisi',defaultReminderMinutes:15,defaultReminderChannels:['in_app']};
const event={id:'test-event',title:'Design review',starts_at:new Date(Date.now()+30*60000).toISOString(),ends_at:new Date(Date.now()+90*60000).toISOString(),timezone:prefs.timezone,meeting_provider:'none',visibility:'private',calendar_attendees:[],calendar_reminders:[]};
window.requests=[];window.fetch=async(url,opt={})=>{
 if(opt.method==='POST'){window.requests.push({url,body:JSON.parse(opt.body)});return Response.json({event:{meeting_url:'/meet/event/8a9e0841-f90a-4a5d-8bba-a1f986720641'},invitation:{status:'not_needed'}});}
 return Response.json(url.includes('availability')?{availability:[1,2,3,4,5].map(weekday=>({weekday,start_time:'09:00',end_time:'17:00',is_active:true,timezone:prefs.timezone}))}:url.includes('preferences')?{preferences:prefs,communications:{enabled:true}}:{events:[event],preferences:prefs});};
createRoot(document.getElementById('root')).render(location.pathname==='/scheduler'?<div className={themeStyles.calendarScheduler}><MultiMeetScheduler/></div>:location.pathname==='/mobile'?<MobileCalendarWorkspace mailOnly nativeMeetAvailable/>:<div className={themeStyles.calendarDesktop} style={{height:'100%'}}><CalendarBatchOneWorkspace mailOnly nativeMeetAvailable userName="Fixture user"/></div>);`;
async function colors(locator){return locator.evaluate(el=>{const rgb=v=>{const m=v.match(/[\d.]+/g);return m?m.slice(0,4).map(Number):[0,0,0,0];};const blend=(a,b)=>{const alpha=a[3]??1;return a.slice(0,3).map((v,i)=>v*alpha+b[i]*(1-alpha));};let bg=[255,255,255];const ancestors=[];for(let n=el;n;n=n.parentElement)ancestors.unshift(n);for(const n of ancestors){const v=getComputedStyle(n).backgroundColor;if(v.startsWith('rgb'))bg=blend(rgb(v),bg);}const fg=blend(rgb(getComputedStyle(el).color),bg);const lum=v=>v.map(x=>x/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4).reduce((s,x,i)=>s+x*[.2126,.7152,.0722][i],0);return {bg,fg,ratio:(Math.max(lum(bg),lum(fg))+.05)/(Math.min(lum(bg),lum(fg))+.05)};});}
async function readable(locator,dark){const c=await colors(locator);assert.ok(c.ratio>=4.5,JSON.stringify(c));if(dark)assert.ok(Math.max(...c.bg)<125,`unexpected light panel ${JSON.stringify(c)}`);else assert.ok(Math.min(...c.bg)>195,`unexpected dark panel ${JSON.stringify(c)}`);}
test('desktop Calendar dark grid, full event composer and scheduler remain legible; light and mobile stay unchanged',{skip:!fs.existsSync(executable),timeout:120000},async()=>{
 const pageSource=fs.readFileSync('src/app/(app)/calendar/page.tsx','utf8');assert.match(pageSource,/themeStyles\.calendarDesktop/);assert.match(pageSource,/themeStyles\.calendarScheduler/);
 const out=fs.mkdtempSync(path.join(os.tmpdir(),'calendar-dark-fixture-'));
 const evidence=process.env.SETU_CALENDAR_THEME_EVIDENCE || out;
 fs.mkdirSync(evidence,{recursive:true});
 const bundle=await build({stdin:{contents:entry,resolveDir:process.cwd(),loader:'tsx'},bundle:true,jsx:'automatic',write:false,outdir:out,platform:'browser',define:{'process.env':JSON.stringify({NODE_ENV:'production'})},plugins:[{name:'fixture',setup(b){b.onResolve({filter:/^(next\/(navigation|link)|@\/lib\/supabase\/client)$/},a=>({path:a.path,namespace:'fixture'}));b.onLoad({filter:/.*/,namespace:'fixture'},a=>({loader:'js',resolveDir:process.cwd(),contents:a.path==='next/link'?"import React from 'react';export default function Link(props){return React.createElement('a',props,props.children);}":a.path==='next/navigation'?"import{useMemo}from'react';export const usePathname=()=>location.pathname;export const useSearchParams=()=>useMemo(()=>new URLSearchParams(location.search),[]);export const useRouter=()=>({push(){},refresh(){}});":"export const createClient=()=>({})"}));}}]});
 const js=bundle.outputFiles.find(f=>f.path.endsWith('.js')).text;
 const css=(await require('postcss')([require('tailwindcss')(loadTs('tailwind.config.ts').default)]).process('@tailwind base; @tailwind components; @tailwind utilities;',{from:undefined})).css;
 const modules=bundle.outputFiles.filter(f=>f.path.endsWith('.css')).map(f=>f.text).join('\n');
 const init=loadTs('src/lib/theme.ts').THEME_INIT_SCRIPT;
 const server=createServer((req,res)=>{res.setHeader('content-type','text/html');res.end(`<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>${fs.readFileSync('src/app/design-tokens.css','utf8')}${css}${modules}html,body,#root{height:100%;margin:0}body{background:var(--sf-bg-app);color:var(--sf-text-primary);font-family:Arial,sans-serif}</style><script>${init}</script></head><body><div id="root"></div><script>${js.replace(/<\/script/gi,'<\\/script')}</script></body></html>`);});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser;
 try{
  browser=await chromium.launch({executablePath:executable,args:['--no-sandbox','--disable-dev-shm-usage']});
  const origin='http://127.0.0.1:'+server.address().port;
  const p=await browser.newPage({viewport:{width:1440,height:950},colorScheme:'dark'});
  await p.goto(origin+'/desktop');await p.getByRole('button',{name:'New event',exact:true}).first().waitFor();
  await readable(p.getByRole('button',{name:'New event',exact:true}).first(),true);
  await readable(p.getByText('My calendars',{exact:true}),true);
  await readable(p.getByRole('button',{name:'Today',exact:true}),true);
  await p.screenshot({path:path.join(evidence,'calendar-grid-dark.png')});
  await p.getByRole('button',{name:'New event',exact:true}).first().click();
  const title=p.getByPlaceholder('New event',{exact:true});await title.waitFor();await title.fill('Design fixture');
  const assistant=p.getByRole('button',{name:'Scheduling assistant',exact:true});if(!await p.getByText('Availability and RSVP response',{exact:true}).isVisible())await assistant.click();
  for(const el of [title,p.getByLabel('Required attendees'),p.locator('input[type=datetime-local]').first(),p.getByPlaceholder('Add a location'),p.getByPlaceholder('Add an agenda, preparation notes or meeting details'),p.getByText('Availability and RSVP response'),p.getByText('You',{exact:true}),p.getByRole('button',{name:'Save',exact:true})])await readable(el,true);
  assert.equal(await p.locator('input[type=datetime-local]').first().evaluate(e=>getComputedStyle(e).colorScheme),'dark');
  assert.equal(await p.getByRole('switch',{name:'SETU Meet'}).isChecked(),true);
  await p.screenshot({path:path.join(evidence,'calendar-composer-dark.png')});
  await p.evaluate(()=>window.setTheme('light'));
  assert.equal(await title.inputValue(),'Design fixture');
  for(const el of [title,p.getByLabel('Required attendees'),p.getByText('You',{exact:true})])await readable(el,false);
  // Light appearance intentionally keeps its existing subdued slate-400 helper text.
  const lightHelper=await colors(p.getByText('Availability and RSVP response'));assert.deepEqual(lightHelper.bg,[255,255,255]);assert.deepEqual(lightHelper.fg,[148,163,184]);
  await p.screenshot({path:path.join(evidence,'calendar-composer-light.png')});
  await p.getByRole('button',{name:'Save',exact:true}).click();await p.waitForFunction(()=>window.requests.length===1);
  assert.equal(await p.evaluate(()=>window.requests[0].body.title),'Design fixture');
  await p.evaluate(()=>window.setTheme('dark'));await p.goto(origin+'/scheduler');await p.getByRole('button',{name:'Schedule SETU meeting'}).click();await p.getByLabel('Meeting title').fill('Scheduler fixture');await readable(p.getByLabel('Meeting title'),true);await readable(p.getByLabel('Meeting date'),true);await readable(p.getByLabel('Start time'),true);await readable(p.getByLabel('Duration'),true);await p.screenshot({path:path.join(evidence,'calendar-scheduler-dark.png')});
  const mobile=await browser.newPage({viewport:{width:390,height:844},colorScheme:'dark',isMobile:true,hasTouch:true});await mobile.goto(origin+'/mobile');await mobile.getByRole('button',{name:'Create calendar event'}).click();await mobile.getByLabel('Title').fill('Mobile fixture');await readable(mobile.getByLabel('Title'),true);await mobile.screenshot({path:path.join(evidence,'calendar-mobile-dark.png')});await mobile.evaluate(()=>window.setTheme('light'));await readable(mobile.getByLabel('Title'),false);assert.equal(await mobile.getByLabel('Title').inputValue(),'Mobile fixture');
 }finally{await browser?.close();server.close();fs.rmSync(out,{recursive:true,force:true});}
});
