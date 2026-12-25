import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, existsSync} from 'node:fs';
import {createServer} from 'node:http';
import {build} from 'esbuild';
import {chromium,devices} from 'playwright';
import {expect} from '@playwright/test';
import postcss from 'postcss';
import tailwind from 'tailwindcss';

const executable=process.env.SETU_TEST_CHROMIUM || (existsSync('/tmp/chromium') ? '/tmp/chromium' : chromium.executablePath());
const fixtureMarkup = '<meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/bundle.css"><div id="root"></div><script src="/bundle.js"></script>';
const entry=`
import {createRoot} from 'react-dom/client';
import {CalendarBatchOneWorkspace} from './src/features/calendar/components/calendar-batch1-workspace';
import {MobileCalendarWorkspace} from './src/features/calendar/components/mobile-calendar-workspace';
import {MultiMeetScheduler} from './src/features/calendar/components/multi-meet-scheduler';
import themeStyles from './src/components/layout/communication-theme.module.css';
const preferences={timezone:'Asia/Tbilisi',defaultReminderMinutes:15,defaultReminderChannels:['in_app']};
const event={id:'existing-1',title:'Earlier stored event',starts_at:'2026-12-25T09:00:00Z',ends_at:'2026-12-25T09:10:00Z',timezone:'Asia/Tbilisi',meeting_provider:'none',visibility:'private',calendar_attendees:[{email:'existing@example.test',attendee_type:'required',rsvp_status:'accepted'}],calendar_reminders:[]};
window.requests=[];
window.fetch=async(url,options={})=>{
 if(options.method==='POST'||options.method==='PATCH'){
   window.requests.push({url,body:JSON.parse(options.body)});
   return Response.json({event:{meeting_url:'/meet/event/8a9e0841-f90a-4a5d-8bba-a1f986720641'},invitation:{status:'accepted'}});
 }
 if(url.includes('/recipient-suggestions')) {
   return Response.json({suggestions:[{email:'friend@example.test', name:'Friend Contact',company:'Synthetic',source:'contact'}]});
 }
 return Response.json(url.includes('availability')?{availability:[]}:url.includes('preferences')?{preferences,communications:{enabled:true}}:{events:[event],preferences});
};
const params=new URLSearchParams(location.search);
if(params.has('dark')) document.documentElement.classList.add('dark');
createRoot(document.getElementById('root')).render(location.pathname==='/scheduler' ? <MultiMeetScheduler/> : location.pathname==='/mobile'
 ? <MobileCalendarWorkspace userName="Fixture" mailOnly nativeMeetAvailable/>
 : <div className={themeStyles.calendarDesktop} style={{height:'100%'}}><CalendarBatchOneWorkspace mailOnly nativeMeetAvailable userName="Fixture"/></div>);
`;

test('desktop and mobile Calendar keep committed attendees, validate pending text, and preserve saved event times', {skip:!existsSync(executable),timeout:120000}, async()=>{
  const built=await build({
    stdin:{contents:entry,resolveDir:process.cwd(),loader:'tsx'},bundle:true,jsx:'automatic',write:false,outdir:'/tmp/calendar-attendee-fixture-dist',platform:'browser',
    define:{'process.env':JSON.stringify({NODE_ENV:'production'})},
    plugins:[{name:'fixture',setup(b){
      b.onResolve({filter:/^(next\/(navigation|link)|@\/lib\/supabase\/client)$/},a=>({path:a.path,namespace:'fixture'}));
      b.onLoad({filter:/.*/,namespace:'fixture'},a=>({loader:'js',resolveDir:process.cwd(),contents:a.path==='next/link'?"import React from 'react';export default function Link(props){return React.createElement('a',props,props.children);}":a.path==='next/navigation'?"import{useMemo}from'react';export const usePathname=()=>location.pathname;export const useSearchParams=()=>useMemo(()=>new URLSearchParams(location.search),[]);export const useRouter=()=>({push(){},refresh(){}});":"export const createClient=()=>({})"}));
    }}],
  });
  const js=built.outputFiles.find(f=>f.path.endsWith('.js')).text;
  const tokens=readFileSync('src/app/design-tokens.css','utf8');
  const appCss=readFileSync('src/app/globals.css','utf8').replace("@import './design-tokens.css';",tokens);
  const {css}=await postcss([tailwind({config:'./tailwind.config.ts'})]).process(appCss,{from:'src/app/globals.css'});
  const stylesheet=css+(built.outputFiles.find(f=>f.path.endsWith('.css'))?.text??'')+'\nhtml,body,#root{height:100%;margin:0}';
  const server=createServer((req,res)=>{
    if(req.url==='/bundle.js'){res.setHeader('content-type','application/javascript');res.end(js);}
    else if(req.url==='/bundle.css'){res.setHeader('content-type','text/css');res.end(stylesheet);}
    else{res.setHeader('content-type','text/html');res.end('<!doctype html>'+fixtureMarkup);}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  let browser;
  try{
    browser=await chromium.launch({executablePath:executable,args:['--no-sandbox','--disable-dev-shm-usage']});
    const origin='http://127.0.0.1:'+server.address().port;
    for(const [device,config,small,dark] of [
      ['desktop light',{viewport:{width:1440,height:850}},false,false],['desktop dark',{viewport:{width:1280,height:820}},false,true],
      ['iPhone light',devices['iPhone 13'],true,false],['Pixel dark',devices['Pixel 7'],true,true],
    ]){
      const context=await browser.newContext({...config,timezoneId:'America/New_York'});
      const page=await context.newPage();
      const frontendErrors=[];page.on('pageerror',error=>frontendErrors.push(error.message));page.on('dialog',dialog=>dialog.accept());
      await page.clock.setFixedTime(new Date('2026-12-25T09:10:00Z'));
      await page.goto(origin+(small?'/mobile':'/desktop')+(dark?'?dark=1':''));
      await page.getByRole('button',{name:small?'Create calendar event':'New event',exact:true}).first().click();
      const start=page.locator('input[type=datetime-local]').first(), end=page.locator('input[type=datetime-local]').nth(1);
      await expect(start).toHaveValue('2026-12-25T13:30');
      await expect(end).toHaveValue('2026-12-25T14:00');
      const guests=page.getByRole('combobox',{name:'Required attendees'});
      const optional=page.getByRole('combobox',{name:'Optional attendees'});
      const save=page.getByRole('button',{name:small?'Create event':'Save',exact:true});
      await (small?page.getByLabel('Title',{exact:true}):page.getByPlaceholder('New event')).fill('Synthetic guests');
      await guests.fill('one@example.test');
      await guests.press('Enter');
      const requiredChips=page.getByRole('list',{name:'Required attendees added'});
      await expect(requiredChips.getByText('one@example.test')).toBeVisible();
      await guests.fill('two@example.test');
      await guests.press(',');
      await expect(requiredChips.getByText('two@example.test')).toBeVisible();
      await guests.fill('ONE@example.test');
      await page.getByRole('button',{name:'Add to required attendees'}).click();
      await expect(page.getByText('That email is already added.')).toBeVisible();
      await guests.fill('Friend');
      const suggested=page.getByRole('option',{name:/Friend Contact/});
      await suggested.waitFor();
      if(small) await suggested.tap(); else await suggested.click();
      await expect(requiredChips.getByText('one@example.test')).toBeVisible();
      await expect(requiredChips.getByText('friend@example.test')).toBeVisible();
      await page.getByRole('button',{name:'Remove two@example.test from required attendees'}).click();
      await expect(requiredChips.getByText('two@example.test')).toHaveCount(0);
      await optional.focus();
      await optional.evaluate(el=>{
        const data=new DataTransfer();data.setData('text/plain','optional@example.test; fourth@example.test\nnot-an-email');
        el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,cancelable:true,bubbles:true}));
      });
      const optionalChips=page.getByRole('list',{name:'Optional attendees added'});
      await expect(optionalChips.getByText('fourth@example.test')).toBeVisible();
      await expect(optional).toHaveValue('not-an-email');
      await save.click();
      await expect(page.getByRole('alert')).toContainText('Correct or clear');
      assert.equal(await page.evaluate(()=>window.requests.length),0);
      await optional.fill('fifth@example.test');
      await save.click();
      await expect(page.getByRole('alert')).toContainText('up to four guests');
      assert.equal(await page.evaluate(()=>window.requests.length),0);
      await page.getByRole('button',{name:'Remove fourth@example.test from optional attendees'}).click();
      await optional.fill('one@example.test');
      await save.click();
      await expect(page.getByRole('alert')).toContainText('both required and optional');
      await optional.fill('last@example.test');
      await start.fill('2026-12-25T12:59');
      await end.fill('2026-12-25T13:41');
      await save.click();
      await expect(page.getByRole('alert')).toContainText('current hour');
      assert.equal(await page.evaluate(()=>window.requests.length),0);
      await start.fill('2026-12-25T13:00');
      await end.fill('2026-12-25T13:41');
      const background=await requiredChips.locator('li').first().evaluate(node=>getComputedStyle(node).backgroundColor);
      assert.notEqual(background,'rgba(0, 0, 0, 0)');
      const rgb=background.match(/\d+/g)?.slice(0,3).map(Number)??[];
      assert.equal(rgb.length,3,background);
      assert.ok(dark?Math.max(...rgb)<130:Math.min(...rgb)>190,background);
      await save.click();
      await page.waitForFunction(()=>window.requests.length===1);
      const [request]=await page.evaluate(()=>window.requests);
      assert.equal(request.url,'/api/workspace/calendar/meet-v3');
      assert.equal(request.body.localStartsAt,'2026-12-25T13:00');
      assert.equal(request.body.localEndsAt,'2026-12-25T13:41');
      assert.deepEqual(request.body.guests,['one@example.test','friend@example.test','optional@example.test','last@example.test']);
      assert.deepEqual(request.body.optionalGuests,['optional@example.test','last@example.test']);
      if (small) {
        await page.getByText('Earlier stored event',{exact:true}).last().click();
        await page.getByRole('button',{name:'Edit event',exact:true}).click();
      } else {
        await page.getByRole('button',{name:/Earlier stored event/}).first().click();
      }
      await expect(start).toHaveValue('2026-12-25T13:00');
      await expect(end).toHaveValue('2026-12-25T13:10');
      await expect(page.getByRole('list',{name:'Required attendees added'}).getByText('existing@example.test')).toBeVisible();
      assert.deepEqual(frontendErrors,[]);
      await context.close();
      console.log('Passed Calendar attendee flow: '+device);
    }
    const page=await browser.newPage({viewport:{width:1200,height:850},timezoneId:'America/New_York'});
    await page.clock.setFixedTime(new Date('2026-12-25T09:10:00Z'));
    await page.goto(origin+'/scheduler');
    await page.getByRole('button',{name:'Schedule SETU meeting',exact:true}).click();
    await page.getByLabel('Meeting title').fill('Same-hour scheduler');
    await page.getByLabel('Start time').selectOption('12:45');
    await page.getByRole('button',{name:'Save meeting and send invitations'}).click();
    await expect(page.getByRole('status')).toContainText('current hour');
    assert.equal(await page.evaluate(()=>window.requests.length),0);
    await page.getByLabel('Start time').selectOption('13:00');
    await page.getByRole('button',{name:'Save meeting and send invitations'}).click();
    await page.waitForFunction(()=>window.requests.length===1);
    assert.equal(await page.evaluate(()=>window.requests[0].body.localStartsAt),'2026-12-25T13:00');
    await page.close();
    console.log('Passed same-local-hour dedicated SETU meeting scheduler');
  }finally{await browser?.close();server.close();}
});
