import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import vm from 'node:vm';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const ts = require('typescript');
const esbuild = require('esbuild');

function loadTs(file) {
  const module = { exports: {} };
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText, { module, exports: module.exports, require });
  return module.exports;
}
const entry = `
import React from 'react'; import { createRoot } from 'react-dom/client';
import { MobileSetuMailWorkspace } from './src/features/mail/components/mobile-setu-mail-workspace';
import { SetuMailWorkspace } from './src/features/mail/components/setu-mail-workspace';
import { WorkspaceDriveLibrary } from './src/features/mail/components/workspace-drive-library';
import { PrivateMeetings } from './src/features/mail/components/private-meetings';
import mailPremium from './src/app/(app)/mail/mail-premium.module.css';
import { MobileCalendarWorkspace } from './src/features/calendar/components/mobile-calendar-workspace';
import { CalendarSettingsWorkspace } from './src/features/calendar/components/calendar-settings-workspace';
import { MobilePeopleWorkspace } from './src/features/contacts/components/mobile-people-workspace';
import { ContactsWorkspace } from './src/features/contacts/components/contacts-workspace';
import { MailProductShell } from './src/components/layout/mail-product-shell';
import { setThemePreference } from './src/lib/theme';
window.setFixtureTheme = setThemePreference;
const view = new URLSearchParams(location.search).get('view');
const mailOnly=new URLSearchParams(location.search).get('mailonly')==='1';
const driveEnabled=new URLSearchParams(location.search).get('drive')==='1';
const props = { userName:'Fixture User', userEmail:'sales@example.test', organizationName:'Fixture' };
const content = view==='mail-desktop' ? <div className={mailPremium.setuMailPremium}><SetuMailWorkspace {...props}/></div> : view==='drive' ? <div className="bg-surface-1 text-content-primary"><h1 className="text-content-primary">My workspace</h1><WorkspaceDriveLibrary canOwn sharingEnabled meetings={<PrivateMeetings production/>}/></div> : view==='settings' ? <CalendarSettingsWorkspace mailOnly={mailOnly}/> : view==='calendar' ? <MobileCalendarWorkspace mailOnly={mailOnly}/> : view==='people' ? <MobilePeopleWorkspace mailOnly={mailOnly}/> : view==='contacts-desktop' ? <ContactsWorkspace mailOnly={mailOnly}/> : <MobileSetuMailWorkspace {...props}/>;
createRoot(document.getElementById('root')).render(<MailProductShell mailOnly={mailOnly} driveEnabled={driveEnabled} profileName="Fixture User" profileEmail="sales@example.test" organizationName="Fixture" organizationId="org-test" userId="user-test">{content}</MailProductShell>);
`;
function fixtureApi() {
  const BOX='22222222-2222-4222-8222-222222222222';
  const msg={id:'11111111-1111-4111-8111-111111111111',thread_id:null,from_address:'buyer@example.test',to_addresses:['sales@example.test'],cc_addresses:[],bcc_addresses:[],subject:'Theme test',text_body:'Please review the updated quote.',created_at:new Date().toISOString(),is_read:false,is_starred:false,status:'received',folder:'inbox',direction:'inbound'};
  const counts={inbox:1,sent:0,drafts:0,starred:0,archive:0,junk:0,trash:0};
  const event={id:'33333333-3333-4333-8333-333333333333',title:'Design review',starts_at:new Date().toISOString(),ends_at:new Date(Date.now()+3600000).toISOString(),timezone:'America/New_York',meeting_provider:'none',calendar_attendees:[],calendar_reminders:[]};
  window.fetch=async (input,init={})=>{
    const url=new URL(input,location.origin);let data={};
    if(url.pathname==='/api/mail')data={mailbox:{id:BOX,address:'sales@example.test'},messages:[msg],attachments:[],signature:null,counts,providerReady:true,inboundReady:true};
    else if(url.pathname==='/api/mail/messages/'+msg.id)data={message:{...msg,html_body:'<p style="color:#111111">Authored message</p>'},attachments:[{id:'file-1',message_id:msg.id,filename:'sample.pdf',size_bytes:1024}]};
    else if(url.pathname==='/api/workspace/drive/meeting-transcripts-v3'){const body=JSON.parse(init.body||'{}');data=body.action==='list'?[{id:'transcript-1',createdAt:new Date().toISOString()}]:body.action==='reopen'?{id:'transcript-1',lines:[{speaker:'Example',text:'Synthetic transcript'}]}:{draft:{summary:'Synthetic Guru summary',highlights:['Synthetic highlight']}};}
    else if(url.pathname==='/api/workspace/drive/library')data={files:[{id:'file-1',filename:'sample.pdf',size_bytes:1024,folder_id:null,created_at:new Date().toISOString()}],folders:[{id:'folder-1',name:'Sample folder'}],quota:{used_bytes:1024,reserved_bytes:0,limit_bytes:1000000000},hasMore:false,sharedOrganizationPool:true};
    else if(url.pathname.startsWith('/api/mail/intelligence/'))data={intents:[],peerAddress:'buyer@example.test',crmMatch:null};
    else if(url.pathname==='/api/mail/search')data={messages:[msg],attachments:[],nextCursor:null};
    else if(url.pathname==='/api/mail/organizer')data={mailboxId:BOX,folders:[{id:'folder-1',name:'Sample folder',unreadCount:0}],rules:[],canManage:true,canMove:true};
    else if(url.pathname==='/api/mail/active-mailbox')data={activeMailboxId:BOX,crmEnabled:true,unreadMailCount:1,mailboxes:[{id:BOX,address:'sales@example.test',can_read:true,can_send:true,can_manage:true,is_primary:true}]};
    else if(url.pathname==='/api/calendar')data={events:[event]};
    else if(url.pathname==='/api/calendar/availability')data={availability:[1,2,3,4,5].map(weekday=>({weekday,start_time:'09:00',end_time:'17:00',is_active:true,timezone:'America/New_York'}))};
    else if(url.pathname==='/api/calendar/preferences')data={preferences:{timezone:'America/New_York',defaultReminderMinutes:15,defaultReminderChannels:['in_app']},communications:{enabled:true,canManage:true}};
    else if(url.pathname==='/api/calendar/zoom')data={configured:false,connected:false};
    else if(url.pathname==='/api/contacts'){
      const contacts=[
        {id:'person-1',first_name:'Alex',last_name:'Morgan',email:'alex@example.test',relationship_type:'buyer',company:'Example Imports',links:[],candidates:[]},
        {id:'person-2',first_name:'Jordan',last_name:'Patel',email:'jordan@example.test',relationship_type:'buyer',company:'Sample Exports',links:[],candidates:[]},
      ];
      const query=(url.searchParams.get('q')??'').toLowerCase();
      data={contacts:contacts.filter(person=>`${person.first_name} ${person.last_name} ${person.company}`.toLowerCase().includes(query))};
    }
    return Response.json(data);
  };
  const chain={update(){return this;},eq(){return this;},in(){return this;},then(resolve,reject){return Promise.resolve({data:[],error:null}).then(resolve,reject);}};
  window.fixtureDb={auth:{onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}})},from:()=>chain,rpc:async()=>({data:{items:[],unreadCount:0,timezone:'America/New_York'},error:null})};
}

async function contrast(page, selector) {
  const colors=await page.$eval(selector, el=>{
    const rgb=v=>{const m=v.match(/[\d.]+/g);return m?m.slice(0,4).map(Number):[0,0,0,0];};
    const blend=(a,b)=>{const alpha=a[3]??1;return a.slice(0,3).map((v,i)=>v*alpha+b[i]*(1-alpha));};
    let bg=[255,255,255];const ancestors=[];for(let n=el;n;n=n.parentElement)ancestors.unshift(n);
    for(const n of ancestors){const v=getComputedStyle(n).backgroundColor;if(v.startsWith('rgb'))bg=blend(rgb(v),bg);}
    const color=blend(rgb(getComputedStyle(el).color),bg);return {color,bg};
  });
  const lum=value=>{const rgb=value.map(n=>n/255).map(n=>n<=0.04045?n/12.92:((n+0.055)/1.055)**2.4);return rgb[0]*.2126+rgb[1]*.7152+rgb[2]*.0722;};
  const a=lum(colors.color),b=lum(colors.bg),ratio=(Math.max(a,b)+.05)/(Math.min(a,b)+.05);
  assert.ok(ratio>=4.5, `${selector}: contrast ${ratio.toFixed(2)} (${JSON.stringify(colors)})`);
  return colors;
}

test('mobile theme renders real communications components with readable light/dark native controls', {timeout:120000}, async t=>{
  const out=fs.mkdtempSync(path.join(os.tmpdir(),'setu-theme-'));
  const evidence=path.resolve('artifacts/communication-theme'); fs.mkdirSync(evidence,{recursive:true});
  const bundle=await esbuild.build({stdin:{contents:entry,resolveDir:process.cwd(),loader:'tsx'},bundle:true,jsx:'automatic',write:false,outdir:out,platform:'browser',format:'iife',define:{'process.env':JSON.stringify({NODE_ENV:'production'})},plugins:[{name:'fixture-boundaries',setup(build){
    build.onResolve({filter:/^(next\/(navigation|link)|@\/lib\/supabase\/client)$/},args=>({path:args.path,namespace:'fixture'}));
    build.onLoad({filter:/.*/,namespace:'fixture'},args=>({loader:'js',resolveDir:process.cwd(),contents:args.path==='next/link'?`import React from 'react';export default function Link(props){return React.createElement('a',props,props.children);}`:args.path==='next/navigation'?`import {useMemo} from 'react';export const usePathname=()=>location.pathname;export const useSearchParams=()=>useMemo(()=>new URLSearchParams(location.search),[]);export const useRouter=()=>({push:url=>location.assign(url),refresh(){}});`:`export const createClient=()=>window.fixtureDb;` }));
  }}]});
  const js=bundle.outputFiles.find(file=>file.path.endsWith('.js')).text;
  const moduleCss=bundle.outputFiles.filter(file=>file.path.endsWith('.css')).map(file=>file.text).join('\n');
  const config=loadTs('tailwind.config.ts').default;
  const css=(await require('postcss')([require('tailwindcss')(config)]).process('@tailwind base; @tailwind components; @tailwind utilities;',{from:undefined})).css;
  const init=loadTs('src/lib/theme.ts').THEME_INIT_SCRIPT;
  const server=http.createServer((req,res)=>{
    res.setHeader('Content-Type','text/html');
    res.end(`<html><head><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="theme-color" content="#193769"><style>${fs.readFileSync('src/app/design-tokens.css','utf8')}${css}${moduleCss}body{margin:0;font-family:Arial,sans-serif;background:var(--sf-bg-app);color:var(--sf-text-primary)}</style><script>localStorage.setItem('setuflow-theme','system');${init}</script></head><body><div id="root"></div><script>(${fixtureApi.toString()})();</script><script>${js.replace(/<\/script/gi,'<\\/script')}</script></body></html>`);
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin=`http://127.0.0.1:${server.address().port}`;
  const chromiumModule=require('@sparticuz/chromium'),chromium=chromiumModule.default??chromiumModule;
  const browser=await require('puppeteer-core').launch({args:chromium.args,executablePath:await chromium.executablePath(),headless:'shell',defaultViewport:{width:390,height:844,isMobile:true,hasTouch:true,deviceScaleFactor:1}});
  async function pageFor(route,view,viewport){const page=await browser.newPage();if(viewport)await page.setViewport(viewport);page.setDefaultTimeout(10000);page.on('pageerror',error=>console.error('Theme fixture error:',error.message));await page.emulateMediaFeatures([{name:'prefers-color-scheme',value:'dark'}]);await page.goto(`${origin}${route}?view=${view}`,{waitUntil:'networkidle0'});await page.screenshot({path:path.join(evidence,view+'-initial.png')});return page;}
  try{
    await t.test('dark inbox, search, folders and bottom tabs are readable and interactive',async()=>{
      const page=await pageFor('/mail','mail');
      try{
        await page.waitForSelector('[aria-label="Search mail"]');
        assert.equal(await page.evaluate(()=>getComputedStyle(document.documentElement).colorScheme),'dark');
        await contrast(page,'[aria-label="Search mail"]');
        await contrast(page,'nav[aria-label="SETU Mail mobile navigation"] a');
        await page.click('[aria-label="Search mail"]');await page.waitForSelector('[aria-label="Search entire mailbox"]');await contrast(page,'[aria-label="Search entire mailbox"]');
        await page.screenshot({path:path.join(evidence,'mail-dark.png')});
        await page.click('[aria-label="Open mail folders and accounts"]');await page.waitForSelector('dialog[open][aria-label="Mail folders"]');
        await contrast(page,'[aria-label="Open Inbox folder"]');await page.screenshot({path:path.join(evidence,'folders-dark.png')});
        await page.click('[aria-label="Close Mail folders"]');
        await page.emulateMediaFeatures([{name:'prefers-color-scheme',value:'light'}]);await page.waitForFunction(()=>!document.documentElement.classList.contains('dark'));
        await contrast(page,'[aria-label="Search mail"]');await page.screenshot({path:path.join(evidence,'mail-light.png')});
      }finally{await page.close();}
    });
    await t.test('working hours keep their values and contrast when the OS theme changes',async()=>{
      const page=await pageFor('/calendar/settings','settings');
      try{
        await page.waitForSelector('[aria-label="Monday start time"]');
        await contrast(page,'[aria-label="Monday start time"]');await contrast(page,'select[aria-label="Calendar time zone"]');
        assert.equal(await page.$eval('[aria-label="Monday start time"]',el=>el.value),'09:00');
        await page.screenshot({path:path.join(evidence,'calendar-settings-dark.png'),fullPage:true});
        await page.emulateMediaFeatures([{name:'prefers-color-scheme',value:'light'}]);await page.waitForFunction(()=>!document.documentElement.classList.contains('dark'));
        await contrast(page,'[aria-label="Monday start time"]');assert.equal(await page.$eval('[aria-label="Monday end time"]',el=>el.value),'17:00');
        await page.screenshot({path:path.join(evidence,'calendar-settings-light.png'),fullPage:true});
        await page.evaluate(()=>window.setFixtureTheme('light'));await page.emulateMediaFeatures([{name:'prefers-color-scheme',value:'dark'}]);
        assert.equal(await page.evaluate(()=>getComputedStyle(document.documentElement).colorScheme),'light');await contrast(page,'[aria-label="Monday start time"]');
      }finally{await page.close();}
    });
    await t.test('calendar and People keep Setu colors in device dark mode',async()=>{
      for(const [route,view,selector]of [['/calendar','calendar','[aria-label="Search calendar"]'],['/contacts','people','[aria-label="Search people"]']]){
        const page=await pageFor(route,view);try{await page.waitForSelector(selector);await contrast(page,selector);await page.screenshot({path:path.join(evidence,`${view}-dark.png`)});}finally{await page.close();}
      }
    });
    await t.test('standalone Mail shows Calendar and People on phone and desktop, never CRM',async()=>{
      const mobile=await pageFor('/calendar','calendar&mailonly=1');
      try {
        const nav='nav[aria-label="SETU Mail mobile navigation"]';
        await mobile.waitForSelector(nav+' a[href^="/calendar"]',{visible:true});
        assert.ok(await mobile.$(nav+' a[href^="/contacts"]'));
        assert.equal(await mobile.$(nav+' a[href^="/dashboard"]'),null);
        assert.equal(await mobile.$(nav+' a[href^="/mail/workspace/drive"]'),null);
        await mobile.screenshot({path:path.join(evidence,'standalone-calendar-mobile.png')});
      }finally{await mobile.close();}
      const desktop=await pageFor('/contacts','contacts-desktop&mailonly=1',{width:1440,height:900,isMobile:false,hasTouch:false,deviceScaleFactor:1});
      try {
        await desktop.waitForSelector('a[aria-label="Calendar"]',{visible:true});
        await desktop.waitForSelector('a[aria-label="People"]',{visible:true});
        assert.equal(await desktop.$('a[aria-label="Setu Flow CRM"]'),null);
        await desktop.waitForSelector('main a[href="/mail?compose=1&to=alex%40example.test"]');
        assert.ok(await desktop.$('main a[href="/calendar?compose=1&guest=alex%40example.test"]'));
        assert.equal(await desktop.evaluate(()=>Array.from(document.querySelectorAll('h2')).some(el=>el.textContent.includes('CRM relationships'))),false);
        await desktop.screenshot({path:path.join(evidence,'standalone-people-desktop.png')});
      }finally{await desktop.close();}
    });
    await t.test('approved Drive navigation is visible and only Drive is selected on its route',async()=>{
      const mobile=await pageFor('/mail/workspace/drive','mail&mailonly=1&drive=1');
      try{
        const nav='nav[aria-label="SETU Mail mobile navigation"]';
        await mobile.waitForSelector(nav+' a[href^="/mail/workspace/drive"]',{visible:true});
        assert.equal(await mobile.$$eval(nav+' a[aria-current="page"]', links=>links.length),1);
        assert.match(await mobile.$eval(nav+' a[aria-current="page"]', a=>a.getAttribute('href')),/^\/mail\/workspace\/drive/);
        assert.equal(await mobile.$(nav+' a[href^="/dashboard"]'),null);
      }finally{await mobile.close();}
      const desktop=await pageFor('/mail/workspace/drive','mail&mailonly=1&drive=1',{width:1440,height:900,isMobile:false,hasTouch:false,deviceScaleFactor:1});
      try{
        await desktop.waitForSelector('a[aria-label="Drive"]',{visible:true});
        assert.equal(await desktop.$eval('a[aria-label="Drive"]', a=>a.getAttribute('aria-current')),'page');
        assert.notEqual(await desktop.$eval('a[aria-label="Mail"]', a=>a.getAttribute('aria-current')),'page');
      }finally{await desktop.close();}
    });
    await t.test('desktop Contacts search updates the selected person and keeps both compose links',async()=>{
      const page=await pageFor('/contacts','contacts-desktop',{width:1440,height:900,isMobile:false,hasTouch:false,deviceScaleFactor:1});
      try{
        const search='input[aria-label="Search contacts"]';
        await page.waitForSelector(search,{visible:true});
        await page.waitForSelector('main a[href="/mail?compose=1&to=alex%40example.test"]');
        await page.type(search,'Sample Exports');
        await page.waitForSelector('main a[href="/mail?compose=1&to=jordan%40example.test"]');
        const link='main a[href="/calendar?compose=1&guest=jordan%40example.test&contact=person-2"]';
        assert.equal(await page.$eval(link,element=>element.textContent),'Meeting');
        assert.equal(await page.$('main a[href="/mail?compose=1&to=alex%40example.test"]'),null);
      }finally{await page.close();}
    });
    await t.test('desktop Mail shell, folders, list, message reader and composer are dark and readable; authored HTML stays a readable light document',async()=>{
      const page=await pageFor('/mail','mail-desktop&mailonly=1&drive=1',{width:1440,height:900,isMobile:false,hasTouch:false,deviceScaleFactor:1});
      try{
        const msg='[data-mail-message-id]';await page.waitForSelector(msg,{visible:true});
        for(const selector of ['main#app-content','a[aria-label="Mail"]','section[aria-label="Mail message list"] h2',msg,'aside h3','button[aria-label="Create folder"]']){
          const c=await contrast(page,selector);assert.ok(Math.max(...c.bg)<125,selector+JSON.stringify(c));
        }
        await page.screenshot({path:path.join(evidence,'desktop-mail-dark.png')});
        await page.click(msg);await page.waitForSelector('.mail-rich-reader',{visible:true});
        const authored=await contrast(page,'.mail-rich-reader p');assert.ok(Math.min(...authored.bg)>220,'Author HTML should be deliberately light');
        await contrast(page,'[aria-label="Message reader"] h1');
        await page.screenshot({path:path.join(evidence,'desktop-reader-dark.png')});
        await page.evaluate(()=>Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()==='Compose')?.click());
        await page.waitForSelector('[role="dialog"][aria-label="New message"]',{visible:true});
        await contrast(page,'[role="dialog"][aria-label="New message"]');await contrast(page,'[aria-label="Message"]');
        await page.screenshot({path:path.join(evidence,'desktop-compose-dark.png')});
        await page.emulateMediaFeatures([{name:'prefers-color-scheme',value:'light'}]);await page.waitForFunction(()=>!document.documentElement.classList.contains('dark'));
        const c=await contrast(page,'[role="dialog"][aria-label="New message"]');assert.ok(Math.min(...c.bg)>220);await contrast(page,'[aria-label="Message"]');
      }finally{await page.close();}
    });
    await t.test('People list, detail, new-contact field and empty state remain readable in dark and light',async()=>{
      const page=await pageFor('/contacts','contacts-desktop&mailonly=1',{width:1440,height:900,isMobile:false,hasTouch:false,deviceScaleFactor:1});
      try{
       const field='input[aria-label="Search contacts"]';await page.waitForSelector(field,{visible:true});await page.waitForSelector('#app-content h1',{visible:true});
       for(const s of [field,'#app-content h1','a[aria-label="People"]']){const c=await contrast(page,s);assert.ok(Math.max(...c.bg)<125);}
       await page.evaluate(()=>Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()==='New contact')?.click());await page.waitForSelector('input[type="email"]',{visible:true});await contrast(page,'input[type="email"]');await page.screenshot({path:path.join(evidence,'desktop-people-dialog-dark.png')});
       await page.evaluate(()=>Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()==='Cancel')?.click());await page.type(field,'No match');await page.waitForFunction(()=>document.querySelector('#app-content').innerText.includes('Select or create a contact.'));await page.screenshot({path:path.join(evidence,'desktop-people-empty-dark.png')});
       await page.emulateMediaFeatures([{name:'prefers-color-scheme',value:'light'}]);await page.waitForFunction(()=>!document.documentElement.classList.contains('dark'));const c=await contrast(page,field);assert.ok(Math.min(...c.bg)>220);
      }finally{await page.close();}
    });
    await t.test('Drive headings, folder/file names, storage, search and sharing dialog use matching surfaces and text',async()=>{
      for(const viewport of [{width:1440,height:900,isMobile:false,hasTouch:false,deviceScaleFactor:1},{width:390,height:844,isMobile:true,hasTouch:true,deviceScaleFactor:1}]){
        const page=await pageFor('/mail/workspace/drive','drive&mailonly=1&drive=1',viewport);try{
          await page.waitForSelector('[aria-label="Share folder Sample folder"]',{visible:true});
          for(const selector of ['#app-content h1','#app-content h2','[aria-label="Search files"]','nav[aria-label="Drive navigation"] button','[aria-label="Share folder Sample folder"]','progress']){if(selector==='progress')continue;const c=await contrast(page,selector);assert.ok(Math.max(...c.bg)<125);}
          // Text nodes inherit the workspace foreground, rather than the old fixed dark shell text.
          for(const label of ['Storage','Sample folder','sample.pdf']){
            const color=await page.evaluate(label=>{const el=Array.from(document.querySelectorAll('#app-content p,#app-content span')).find(e=>e.textContent===label);return el&&getComputedStyle(el).color;},label);assert.equal(color,'rgb(241, 245, 249)',label);}
          await page.screenshot({path:path.join(evidence,'drive-'+viewport.width+'-dark.png')});
          await page.click('[aria-label="Share folder Sample folder"]');await page.waitForSelector('input[type="email"]',{visible:true});await contrast(page,'input[type="email"]');await page.screenshot({path:path.join(evidence,'drive-share-'+viewport.width+'-dark.png')});
          await page.emulateMediaFeatures([{name:'prefers-color-scheme',value:'light'}]);await page.waitForFunction(()=>!document.documentElement.classList.contains('dark')); const c=await contrast(page,'input[type="email"]');assert.ok(Math.min(...c.bg)>220);
          await page.emulateMediaFeatures([{name:'prefers-color-scheme',value:'dark'}]);await page.waitForFunction(()=>document.documentElement.classList.contains('dark'));await page.evaluate(()=>Array.from(document.querySelectorAll('nav[aria-label="Drive navigation"] button')).find(b=>b.textContent.trim()==='Meetings')?.click());await page.waitForSelector('[aria-label="Private transcripts"] li button',{visible:true});await contrast(page,'[aria-label="Private transcripts"] li button');await page.click('[aria-label="Private transcripts"] li button');await page.waitForSelector('[aria-label="Private transcripts"] article',{visible:true});await contrast(page,'[aria-label="Private transcripts"] article li');await page.evaluate(()=>Array.from(document.querySelectorAll('[aria-label="Private transcripts"] button')).find(b=>b.textContent.trim()==='Draft Guru summary')?.click());await page.waitForFunction(()=>document.querySelector('[aria-label="Private transcripts"]').innerText.includes('Synthetic Guru summary'));await contrast(page,'[aria-label="Private transcripts"] article section p');
          await page.screenshot({path:path.join(evidence,'drive-meetings-'+viewport.width+'-dark.png')});
        }finally{await page.close();}
      }
    });
  }finally{await browser.close();await new Promise(resolve=>server.close(resolve));fs.rmSync(out,{recursive:true,force:true});}
});
