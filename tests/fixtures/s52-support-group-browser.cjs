// Run from the repository root: CHROMIUM_EXECUTABLE_PATH=/path/to/chromium node tests/fixtures/s52-support-group-browser.cjs
// Real Chat React components, isolated API/storage and browser only.
const assert=require('node:assert/strict'),{build}=require('esbuild'),{chromium,devices,expect}=require('@playwright/test');
const org='00000000-0000-4000-8000-000000000001',sales='00000000-0000-4000-8000-000000000002',support='00000000-0000-4000-8000-000000000003';
const ritesh='00000000-0000-4000-8000-000000000004';
const members=[{id:sales,name:'Sales Fixture',role:'sales'},{id:support,name:'Support',role:'support'},{id:ritesh,name:'Ritesh',role:'support'}],base='https://chat-fixture.invalid';
(async()=>{
const fixture=await build({bundle:true,define:{"process.env.NEXT_PUBLIC_WEB_PUSH_PUBLIC_KEY":JSON.stringify("")},write:false,jsx:'automatic',format:'iife',loader:{'.css':'empty'},stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
import React from 'react'; import {createRoot} from 'react-dom/client'; import {CrmChatFab} from './src/components/chat/crm-chat-fab-safe'; import {InAppNotificationCenter} from './src/components/notifications/notification-center-live';
const id=new URLSearchParams(location.search).get('actor') || sessionStorage.getItem('fixtureActor'); if(id) sessionStorage.setItem('fixtureActor',id); const members=${JSON.stringify(members)};
createRoot(document.querySelector('#app')).render(<><InAppNotificationCenter organizationId="${org}" userId={id||''} showDerived={false} variant="inline" /><CrmChatFab organizationId="${org}" currentUserId={id||''} currentUserName={members.find(m=>m.id===id)?.name||''} orgMembers={members} /></>);
`},plugins:[{name:'local-api-isolation',setup(p){p.onResolve({filter:/\.css$/},()=>({path:'chat-css',namespace:'fixture'}));p.onLoad({filter:/chat-css/,namespace:'fixture'},()=>({contents:'export default {}'}));p.onResolve({filter:/^@\/lib\/supabase\/client$/},()=>({path:'mock-supabase',namespace:'fixture'}));p.onLoad({filter:/mock-supabase/,namespace:'fixture'},()=>({contents:`export const createClient=()=>({from(table){const chain={select(){return chain},eq(){return chain},order(){return chain},is(){return chain},update(){return chain},limit(){const q=new URLSearchParams(location.search);const actor=q.get('actor');return Promise.resolve({data:table==='chat_notifications'&&q.has('fixture_notice')&&['00000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000004'].includes(actor)?[{id:'00000000-0000-4000-8000-000000001234',conversation_id:q.get('fixture_notice'),type:'mention',read:false,created_at:'2026-12-08T12:00:00Z'}]:[]})}};return chain}}); export const createBrowserClient=()=>({channel:()=>({on(){return this},subscribe(){return this},send(){return Promise.resolve()}}),removeChannel:async()=>{}})`}));}}]});
const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE_PATH,args:['--no-sandbox','--disable-dev-shm-usage','--disable-gpu','--disable-software-rasterizer']});
try {
for (const [name,profile] of [['Desktop',{viewport:{width:1280,height:800}}],['iPhone 13',devices['iPhone 13']],['Pixel 7',devices['Pixel 7']]]) {
  const conv='00000000-0000-4000-8000-000000000005'; const rows=[],posts=[],reads=[],consoleErrors=[]; let failNextReply=true;
  async function setup(actor) {
    const ctx=await b.newContext(profile);
    await ctx.route('**/*',async r=>{
      const u=new URL(r.request().url());if(u.origin!==base)return r.abort();
      const q=u.searchParams,m=r.request().method(),j=(value)=>r.fulfill({json:value});
      if(u.pathname==='/bundle.js')return r.fulfill({body:fixture.outputFiles[0].text,contentType:'application/javascript'});
      if(u.pathname==='/dashboard')return r.fulfill({body:'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><div id="app"></div><script src=/bundle.js></script>',contentType:'text/html'});
      if(u.pathname==='/notices')return r.fulfill({body:'<!doctype html><a href="/dashboard?mode=all&chat=open&conversation_id='+conv+'&actor='+actor+'">Open synthetic Support mention</a>',contentType:'text/html'});
      if(u.pathname==='/api/chat/conversations')return j({conversations:[{id:conv,conversation_type:'channel',channel_key:'sales',unread_count:actor===support&&rows.length?1:0}]});
      if(u.pathname==='/api/chat/context')return j({members});
      if(u.pathname==='/api/chat/messages'){
        if(m==='POST'){
          const p=r.request().postDataJSON();posts.push(p);
          if(p.parent_message_id&&failNextReply){failNextReply=false;return r.fulfill({status:503,json:{error:'Could not send this reply. Try again.'}});}
          const row={...p,id:'00000000-0000-4000-8000-'+String(900+rows.length).padStart(12,'0'),sender_id:actor,created_at:new Date().toISOString()};rows.push(row);return j({message:row});
        }
        reads.push({actor,conversation:q.get('conversation_id'),parent:q.get('parent_message_id')});
        const parent=q.get('parent_message_id');
        return j({conversation_id:conv,organization_id:org,conversation_type:'channel',support_group_available:true,participants:members.map(x=>({user_id:x.id,last_read_at:null})),messages:rows.filter(x=>!parent||x.parent_message_id===parent).map(x=>({...x,reply_count:rows.filter(y=>y.parent_message_id===x.id).length}))});
      }
      if(u.pathname==='/api/chat/prefs')return j({prefs:[]});
      if(u.pathname==='/api/chat/presence')return j({presence:{}});
      if(u.pathname==='/api/chat/reactions')return j({reactions:[]});
      if(u.pathname==='/api/chat/read-state')return j({ok:true});
      return r.abort();
    });
    const tab=await ctx.newPage();tab.on('pageerror',e=>consoleErrors.push(e.message));return {ctx,tab};
  }
  const a=await setup(sales),t=a.tab,composer=t.getByPlaceholder('Message... type @ to mention');
  await t.goto(base+'/dashboard?mode=all&chat=open&conversation_id='+conv+'&actor='+sales);
  await expect(composer).toBeVisible({timeout:7000}).catch(async e=>{console.log(consoleErrors);console.log((await t.locator("body").innerText()).slice(0,500));throw e;});
  await composer.fill('@Supp');
  const option=t.getByRole('button',{name:'@Support group',exact:true});await expect(option).toBeVisible();
  if(profile.hasTouch) await option.tap(); else await option.click();
  await expect(composer).toHaveValue('@Support ');
  await composer.press('End');await composer.pressSequentially('Please verify the sample.');
  await t.getByRole('button',{name:'Send',exact:true}).click();
  await expect(t.getByText(/Please verify the sample/)).toBeVisible();
  assert.deepEqual(posts[0].mentions,[]);assert.equal(posts[0].mention_support,true);assert.equal(posts[0].conversation_id,conv);
  const second=await setup(ritesh);
  await second.tab.goto(base+'/dashboard?fixture_notice='+conv+'&actor='+ritesh);
  await second.tab.getByRole('button',{name:'Open notifications'}).click();
  await second.tab.getByRole('link',{name:/You were mentioned in Chat/}).click();
  await expect(second.tab.getByText(/Please verify the sample/)).toBeVisible({timeout:7000});
  await second.ctx.close();
  const recipient=await setup(support),p=recipient.tab,pc=p.getByPlaceholder('Message... type @ to mention');
  await p.goto(base+'/dashboard?fixture_notice='+conv+'&actor='+support);
  await p.getByRole('button',{name:'Open notifications'}).click();
  await expect(p.getByRole('tab',{name:/Chat/})).toBeVisible();
  const alert=p.getByRole('link',{name:/You were mentioned in Chat/});
  await expect(alert).toHaveAttribute('href','/dashboard?mode=all&chat=open&conversation_id='+conv);
  await alert.click();
  const question=p.getByText(/Please verify the sample/);await expect(question).toBeVisible({timeout:7000});
  if(profile.hasTouch) await question.tap(); else await question.hover();
  const reply=p.getByRole('button',{name:profile.hasTouch?'Reply':'↩',exact:true});
  await expect(reply).toBeVisible({timeout:2500});
  if(profile.hasTouch) await reply.tap({timeout:2500}); else await reply.click();
  await expect(p.getByText(/Replying to/)).toBeVisible({timeout:2000});
  await pc.fill('@Rite');
  const individual=p.getByRole('button',{name:/Ritesh/}).last();
  if(profile.hasTouch) await individual.tap(); else await individual.click();
  await pc.press('End');
  await pc.pressSequentially('Sample verified. Reply retained.');
  const sendReply=p.getByRole('button',{name:'Send',exact:true});
  await sendReply.click();
  await expect(p.getByText('Could not send this reply. Try again.',{exact:true})).toBeVisible();
  await expect(p.getByText(/Replying to/)).toBeVisible();
  await expect(pc).toHaveValue('@Ritesh Sample verified. Reply retained.');
  assert.equal(rows.length,1,'the rejected request did not store a message');
  await sendReply.click();
  await expect(pc).toHaveValue('');
  await expect(p.getByText(/Sample verified. Reply retained/)).toBeVisible();
  assert.deepEqual(posts[1],posts[2],'the reply, mention, and content must survive a retry');
  assert.deepEqual(posts[2].mentions,[ritesh]);
  assert.equal(posts[2].parent_message_id,rows[0].id);
  assert.equal(rows.length,2,'the accepted retry stored one message');
  await t.reload();await expect(t.getByText(/Sample verified. Reply retained/)).toBeVisible();
  await t.getByRole('button',{name:'1 reply',exact:true}).click();
  await expect(t.getByText(/Sample verified. Reply retained/)).toBeVisible();
  assert.ok(reads.some(x=>x.actor===sales&&x.parent===rows[0].id));assert.deepEqual(consoleErrors,[]);
  await a.ctx.close();await recipient.ctx.close();
  console.log('PASS '+name+': real @Support group picker and both recipients, real notification bell and generated Chat link; failed reply retry preserves the thread and individual mention, and survives reload. API/realtime synthetic.');
}
} finally {await b.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
