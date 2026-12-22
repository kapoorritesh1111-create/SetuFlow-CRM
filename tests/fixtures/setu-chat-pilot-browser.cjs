/* Runs against synthetic local data: no provider, credentials or live writes. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { build } = require('esbuild');
const { chromium, devices, expect } = require('@playwright/test');
const ORG = 'b97913cb-3b95-4247-8ced-ffdc0d392d2a';
const USER = '21111111-1111-4111-8111-111111111111';
const TEAMMATE = '22222222-2222-4222-8222-222222222222';
const SALES = '33333333-3333-4333-8333-333333333333';
const AKSHAY = '44444444-4444-4444-8444-444444444444';
const APPROVAL = '66666666-6666-4666-8666-666666666666';
const STALE = '77777777-7777-4777-8777-777777777777';
const OUTSIDE = '55555555-5555-4555-8555-555555555555';
async function main() {
  const cwd = path.resolve(__dirname, '../..');
  const bundle = await build({ absWorkingDir: cwd, bundle: true, write: false, outdir:'dist', jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"', 'process.env.NEXT_PUBLIC_WEB_PUSH_PUBLIC_KEY': '""' },
    stdin: { resolveDir: cwd, loader:'tsx', contents:`
      import {createRoot} from 'react-dom/client';
      import {SetuChatInbox} from './src/features/setu-chat/inbox';
      createRoot(document.getElementById('root')!).render(<SetuChatInbox userName="Synthetic tester" userId="${USER}" approvalsEnabled={!location.search.includes('core=1')} pricingHelpEnabled={!location.search.includes('core=1')} pushEnabled={!location.search.includes('core=1') && !location.search.includes('noPush=1')} initialApproval={new URLSearchParams(location.search).get('approval') ?? undefined} initialConversation={new URLSearchParams(location.search).get('conversation') ?? undefined} />);
    ` },
    plugins: [{ name:'no-live-realtime', setup(plugin) {
      plugin.onResolve({ filter: /^@\/lib\/supabase\/client$/ }, () => ({ path:'fake-realtime', namespace:'fixture' }));
      plugin.onLoad({filter:/.*/, namespace:'fixture'}, ()=>({contents:'const ch = {on(){return this}, subscribe(){return this}, async send(){}}; export function createBrowserClient(){return {channel(){return ch},async removeChannel(){}}}'}));
    }}],
  });
  let posts = 0;
  const preferences = {};
  const approvals = new Map();
  let approveCalls = 0;
  function resetApprovals(){
    approvals.clear();
    for (const [id,no,stale] of [[APPROVAL,'QT-1042',false],[STALE,'QT-1043',true]]) {
      approvals.set(id,{id,quoteNumber:no,version:3,stale,unread:!stale,status:'pending',canDecide:!stale,
        postedAt:'2026-12-21T00:00:00Z',terms:'Test terms',validUntil:null,
        lines:[{product:'Synthetic pouch',quantity:5500,currency:'INR',unitPrice:5,discountPercent:7}]});
    }
  }
  const messages = [];
  const manifest = fs.readFileSync(path.join(cwd,'public/setu-chat/manifest.webmanifest'));
  const worker = fs.readFileSync(path.join(cwd,'public/setu-chat/sw.js'));
  const optionalCss = process.env.SETU_CHAT_FIXTURE_CSS ? fs.readFileSync(process.env.SETU_CHAT_FIXTURE_CSS) : '';
  const server = http.createServer(async (rq, rs) => {
    const u = new URL(rq.url,'http://local.test');
    const json = (x, status=200) => { rs.writeHead(status,{'Content-Type':'application/json'}); rs.end(JSON.stringify(x)); };
    if(u.pathname === '/app.js') {rs.setHeader('Content-Type','text/javascript');return rs.end(bundle.outputFiles.find(x=>x.path.endsWith('.js')).text);}
    if(u.pathname === '/app.css') {rs.setHeader('Content-Type','text/css');return rs.end(String(optionalCss)+bundle.outputFiles.find(x=>x.path.endsWith('.css')).text);}
    if(u.pathname.endsWith('/manifest.webmanifest')) {rs.setHeader('Content-Type','application/manifest+json');return rs.end(manifest);}
    if(u.pathname.endsWith('/sw.js')) {rs.setHeader('Content-Type','text/javascript');return rs.end(worker);}
    if(u.pathname === '/api/chat/context') return json({organization_id:ORG,user_id:USER,members:[{id:TEAMMATE,name:'Test Akshay',role:'member'},{id:OUTSIDE,name:'Inactive tester',role:'inactive'}]});
    if(u.pathname === '/api/chat/conversations') return json({organization_id:ORG,conversations:[{id:SALES,channel_key:'sales',conversation_type:'channel',unread_count:2,last_message_preview:'Test update'},{id:AKSHAY,title:'Test Akshay',conversation_type:'dm',unread_count:0}]});
    if(u.pathname === '/api/chat/prefs') {
      if(rq.method === 'POST') { let body=''; for await (const chunk of rq) body+=chunk;
        const {organization_id,conversation_id,...change}=JSON.parse(body);
        assert.equal(organization_id,ORG); assert.equal(conversation_id,AKSHAY);
        preferences[conversation_id]={...preferences[conversation_id], ...change};
        return json({ok:true});
      }
      return json({prefs:Object.entries(preferences).map(([conversation_id,change])=>({conversation_id,...change}))});
    }
    if(u.pathname === '/api/chat/dm') return json({conversation_id:AKSHAY},201);
    if(u.pathname === '/api/chat/messages') {
      const id=u.searchParams.get('conversation_id');
      if(rq.method==='POST') { let body=''; for await (const chunk of rq) body+=chunk; const {content,conversation_id}=JSON.parse(body);
        assert.equal(conversation_id,AKSHAY); posts++;
        const message={id:'msg-'+posts,content,sender_id:USER,sender_name:'Synthetic tester',created_at:new Date().toISOString()};
        messages.push(message); return json({message},201);
      }
      if(![AKSHAY,SALES].includes(id)) return json({error:'Forbidden'},403);
      return json({conversation_id:id,conversation_type:id===AKSHAY?'dm':'channel',messages:id===AKSHAY?messages:[],participants:[]});
    }
    if(u.pathname === '/api/setu-chat/pricing-help') {
      if(rq.method === 'POST') { let body=''; for await (const c of rq) body+=c;
        const question=JSON.parse(body).question;
        if(question==='What unit is roll form quoted in?') return json({kind:'approved_unit',unit:'roll_form_per_kg'});
        assert.match(question,/How do we quote rolls/);
        return json({kind:'routed',conversationId:AKSHAY,caseId:OUTSIDE},201);
      }
      return json({userId:USER,mode:'learning',isExpert:false,cases:[]});
    }
    if(u.pathname === '/api/setu-chat/discount-approvals') {
      if (rq.method === 'POST') { let data=''; for await (const c of rq) data += c;
        const {id,command} = JSON.parse(data);
        const card = approvals.get(id);
        if (!card) return json({},404);
        if (command === 'read') { card.unread = false; return json({ok:true}); }
        if (command !== 'approve' || !card.canDecide) return json({},409);
        approveCalls++; card.status='approved'; card.canDecide=false; return json({ok:true});
      }
      const id = u.searchParams.get('approval');
      return id ? approvals.has(id) ? json({card:approvals.get(id)}) : json({},404) : json({cards:[...approvals.values()]});
    }
    if(u.pathname.startsWith('/api/')) return json({});
    if(u.pathname === '/dashboard') return rs.end('<h1>CRM dashboard fixture</h1>');
    rs.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><link rel="manifest" href="/setu-chat/manifest.webmanifest"><div id="root"></div><script src="/app.js"></script>');
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE_PATH, headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
  try {
    const base='http://127.0.0.1:'+server.address().port;
    for (const name of ['iPhone 13','Pixel 7','Desktop Chrome']) {
      delete preferences[AKSHAY]; resetApprovals();
      const context = await browser.newContext(devices[name]);
      const page=await context.newPage();
      page.on("pageerror", error=>console.error("Browser runtime:",error.message));
      await page.goto(base+'/setu-chat/inbox');
      await expect(page.getByRole('heading',{name:'SETU Chat'})).toBeVisible();
      await expect(page.getByRole('button',{name:/Sales Test update/})).toBeVisible();
      await page.getByRole('button',{name:'Approvals',exact:true}).click();
      await expect(page.getByRole('button',{name:/Quote QT-1042 Needs your decision/})).toBeVisible();
      await expect(page.getByRole('button',{name:/Sales Test update/})).toHaveCount(0);
      await page.getByRole('button',{name:'Unread',exact:true}).click();
      await expect(page.getByRole('button',{name:/Test Akshay Open conversation/})).toHaveCount(0);
      await page.getByRole('button',{name:'Direct',exact:true}).click();
      await expect(page.getByRole('button',{name:/Test Akshay Open conversation/})).toBeVisible();
      await page.getByRole('textbox',{name:'Find a conversation'}).fill('no match');
      await expect(page.getByText('No conversations match.')).toBeVisible();
      await page.getByRole('button',{name:'New chat'}).click();
      await expect(page.getByRole('button',{name:'Inactive tester'})).toHaveCount(0);
      await page.getByRole('button',{name:'Test Akshay',exact:true}).click();
      await expect(page.getByRole('heading',{name:'Test Akshay',exact:true})).toBeVisible();
      for (const [control,field] of [['Favorite conversation','is_favorite'],['Mute conversation','is_muted']]) {
        const button=page.getByRole('button',{name:control});
        await button.click();
        await expect(button).toHaveAttribute('aria-pressed','true');
        assert.equal(preferences[AKSHAY][field],true);
      }
      const composer=page.locator('textarea').first();
      await composer.fill('Synthetic pricing question ('+name+')');
      await page.getByRole('button',{name:'Send',exact:true}).click();
      await expect(composer).toHaveValue('');
      await expect(page.locator('[id^=msg-msg-]').getByText('Synthetic pricing question ('+name+')',{exact:true})).toBeVisible();
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
      await page.getByRole('button',{name:'Activity',exact:true}).click();
      await expect(page.getByRole('button',{name:'Sales 2 unread',exact:true})).toBeVisible();
      await page.getByRole('button',{name:'You',exact:true}).click();
      await expect(page.getByRole('heading',{name:'Install SETU Chat'})).toBeVisible();
      await page.getByRole('button',{name:'Chats',exact:true}).click();
      await page.getByRole('button',{name:'Pricing Help',exact:true}).click();
      await expect(page.getByText('Other questions go privately to Akshay.',{exact:false})).toBeVisible();
      await page.getByRole('textbox',{name:'Ask a pricing question'}).fill('What unit is roll form quoted in?');
      await page.getByRole('button',{name:'Send pricing question',exact:true}).click();
      await expect(page.getByText('Guru · Approved guidance',{exact:true})).toBeVisible();
      await expect(page.getByText(/Quote roll form per kilogram/)).toBeVisible();
      await expect(page.getByText('Sent to Akshay',{exact:true})).toHaveCount(0);
      await page.getByRole('textbox',{name:'Ask a pricing question'}).fill('How do we quote rolls?');
      await page.getByRole('button',{name:'Send pricing question',exact:true}).click();
      await expect(page.getByText('Sent to Akshay',{exact:true}).first()).toBeVisible();
      await expect(page.getByRole('button',{name:/review for guru/i})).toHaveCount(0);
      await page.goto(base+'/setu-chat/inbox?conversation='+OUTSIDE);
      await expect(page.getByText('This conversation is not in your inbox.',{exact:false})).toBeVisible();
      await expect(page.locator('textarea')).toHaveCount(0);
      await page.goto(base+'/setu-chat/inbox?approval='+STALE);
      await expect(page.getByText('The current quote changed',{exact:false})).toBeVisible();
      await expect(page.getByRole('button',{name:'Approve discount'})).toHaveCount(0);
      await page.goto(base+'/setu-chat/inbox?approval='+OUTSIDE);
      await expect(page.getByText('This approval conversation is not available.',{exact:false})).toBeVisible();
      await page.goto(base+'/setu-chat/inbox?approval='+APPROVAL);
      await expect(page.getByText('QT-1042 · Version 3',{exact:true})).toBeVisible();
      await page.getByRole('button',{name:'Approve discount'}).click();
      await expect(page.getByText('Approved for this version',{exact:true})).toBeVisible();
      await expect(page.getByRole('button',{name:'Approve discount'})).toHaveCount(0);
      const info=await page.evaluate(async ()=>{const r=await navigator.serviceWorker.ready;return r.scope;});
      assert.ok(info.endsWith('/setu-chat/'));
      const newApiCalls=[];
      page.on('request',request=>{ if(request.url().includes('/api/setu-chat/')) newApiCalls.push(request.url()); });
      await page.goto(base+'/setu-chat/inbox?core=1');
      await expect(page.getByRole('button',{name:/Sales Test update/})).toBeVisible();
      await expect(page.getByRole('button',{name:'Pricing Help',exact:true})).toHaveCount(0);
      await expect(page.getByRole('button',{name:'Approvals',exact:true})).toHaveCount(0);
      await page.getByRole('button',{name:'You',exact:true}).click();
      await expect(page.getByRole('heading',{name:'Install SETU Chat'})).toBeVisible();
      assert.deepEqual(newApiCalls,[]);
      await page.goto(base+'/setu-chat/inbox?noPush=1');
      await expect(page.getByRole('button',{name:'Pricing Help',exact:true})).toBeVisible();
      await page.getByRole('button',{name:'You',exact:true}).click();
      await expect(page.getByText(/Checking alerts|Enable alerts|Device alerts|Home Screen to enable alerts|Turn off alerts|Allow SETU Chat notifications/)).toHaveCount(0);
      assert.equal(newApiCalls.some(url=>url.includes('/push-subscription')),false);
      const back = page.getByRole('link',{name:'Back to CRM'});
      await expect(back).toBeVisible();
      await expect(back).toHaveAttribute('href','/dashboard');
      await back.click();
      await expect(page).toHaveURL(base+'/dashboard');
      await expect(page.getByRole('heading',{name:'CRM dashboard fixture'})).toBeVisible();
      assert.equal(context.pages().length,1);
      await context.close();
      console.log('PASS '+name+': filters, local chat, expert entry, visible-conversation guard, scoped worker');
    }
    assert.equal(posts,3);
    assert.equal(approveCalls,3);
  } finally { await browser.close(); server.close(); }
}
main().catch(e=>{console.error(e); process.exit(1);});
