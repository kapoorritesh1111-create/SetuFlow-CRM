/* Local integration fixture: actual CRM shell router and Chat UI; synthetic auth/backend. */
const assert = require('node:assert/strict');
const path = require('node:path');
const http = require('node:http');
const { build } = require('esbuild');
const { chromium, devices, expect } = require('@playwright/test');

const org = 'b97913cb-3b95-4247-8ced-ffdc0d392d2a';
const user = '11111111-1111-4111-8111-111111111111';
const general = '22222222-2222-4222-8222-222222222222';
const akshay = '33333333-3333-4333-8333-333333333333';
const invisible = '44444444-4444-4444-8444-444444444444';
const approval = '55555555-5555-4555-8555-555555555555';
const anotherApproval = '66666666-6666-4666-8666-666666666666';

async function verify() {
  const cwd = path.resolve(__dirname, '../..');
  const bundle = await build({ absWorkingDir: cwd, jsx: 'automatic', bundle: true, write: false, outdir: 'dist',
    define: { 'process.env.NODE_ENV': '"production"' },
    stdin: { loader: 'tsx', resolveDir: cwd, contents: `
      import { createRoot } from 'react-dom/client';
      import { AuthenticatedShellRouter } from './src/components/layout/authenticated-shell-router';
      import { requestChatConversation } from './src/lib/chat/open-conversation';
      import { requestSetuChatApproval } from './src/lib/chat/open-approval';
      const pilot = !location.search.includes('old');
      createRoot(document.getElementById('app')).render(
        <AuthenticatedShellRouter chatPilot={pilot} chatApprovalPilot={pilot && !location.search.includes("noApprovals")} organizationId="${org}" userId="${user}">
          <input aria-label="Quote draft" />
          <button onClick={() => requestChatConversation("${akshay}")}>Ask Akshay</button>
          <button onClick={() => requestChatConversation("${invisible}")}>Unknown quote discussion</button>
          <button onClick={() => { document.body.dataset.handled = String(requestSetuChatApproval("${approval}")); }}>Open private approval</button>
          <button onClick={() => { document.body.dataset.handled = String(requestSetuChatApproval("${anotherApproval}")); }}>Open inaccessible approval</button>
          <button onClick={() => { document.body.dataset.handled = String(requestSetuChatApproval("invalid")); }}>Open malformed approval</button>
        </AuthenticatedShellRouter>
      );
    ` },
    plugins: [{ name: 'synthetic-shell', setup(p) {
      p.onResolve({filter:/^(?:\.\/app-shell|\.\/mail-product-shell|next\/navigation|@\/lib\/supabase\/client)$/}, a => ({path:a.path,namespace:'fixture'}));
      p.onLoad({filter:/.*/,namespace:'fixture'}, a => ({loader:'tsx',resolveDir:cwd,contents: ({
        './app-shell': 'export function AppShell({children}) { return <main data-testid="quote-editor" style={{minHeight:1500}}>{children}</main> }',
        './mail-product-shell': 'export function MailProductShell({children}) { return <main>{children}</main> }',
        'next/navigation': 'export function usePathname(){return location.pathname} export function useSearchParams(){return new URLSearchParams(location.search)}',
        '@/lib/supabase/client': 'const ch={on(){return this},subscribe(){return this},async send(){}}; export function createBrowserClient(){return {channel(){return ch},async removeChannel(){}}}',
      })[a.path] }));
    }}],
  });
  const messageCalls = [];
  const approvalCalls = [];
  const decisions = [];
  let approved = false;
  let messages = [];
  const server = http.createServer(async (req,res) => {
    const url = new URL(req.url,'http://127.0.0.1');
    const json=(obj,code=200)=>{res.writeHead(code,{'Content-Type':'application/json'});res.end(JSON.stringify(obj))};
    if(url.pathname === '/api/chat/context') return json({organization_id:org,user_id:user,user_name:'Synthetic Sales rep',members:[]});
    if(url.pathname === '/api/chat/conversations') return json({organization_id:org,conversations:[
      {id:general,channel_key:'general',conversation_type:'channel'},
      {id:akshay,title:'Test Akshay',conversation_type:'dm',unread_count:1},
    ]});
    if(url.pathname === '/api/setu-chat/discount-approvals'){
      if(req.method==='POST'){
        let body='';for await(const chunk of req) body+=chunk;
        const {id,command}=JSON.parse(body);
        decisions.push({id,command});
        assert.equal(id,approval);
        assert.equal(command,'approve');
        approved=true;
        return json({ ok:true });
      }
      const id=url.searchParams.get('approval');
      approvalCalls.push(id);
      if(id!==approval) return json({error:'Not found'},404);
      return json({ card:{id,quoteNumber:'SYN-Q-17',version:3,status:approved?'approved':'pending',
        unread:false,postedAt:'2026-12-21T19:00:00Z',canDecide:!approved,
        validUntil:'2027-01-15',terms:'Synthetic terms',stale:false,decidedAt:null,
        lines:[{product:'Synthetic packaging',quantity:5000,currency:'INR',unitPrice:7,discountPercent:7}] } });
    }
    if(url.pathname === '/api/chat/messages'){
      if(req.method==='POST'){
        let body='';for await(const chunk of req) body+=chunk;
        const payload=JSON.parse(body);
        assert.equal(payload.conversation_id,akshay);
        const message={id:'msg-'+messages.length,content:payload.content,sender_id:user,sender_name:'Synthetic Sales rep',created_at:new Date().toISOString()};
        messages.push(message);return json({message},201);
      }
      const id=url.searchParams.get('conversation_id');messageCalls.push(id);
      if(![general,akshay].includes(id)) return json({error:'Forbidden'},403);
      return json({conversation_id:id,conversation_type:id===akshay?'dm':'channel',messages:id===akshay?messages:[],participants:[]});
    }
    if(url.pathname.startsWith('/api/')) return json({});
    if(/\.(?:js|css)$/.test(url.pathname)){
      const asset=bundle.outputFiles.find(x=>x.path.endsWith(url.pathname.endsWith('.js')?'.js':'.css'));
      res.setHeader('Content-Type',url.pathname.endsWith('.js')?'text/javascript':'text/css');return res.end(asset.text);
    }
    res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><body style="margin:0"><div id="app"></div><script src="/app.js"></script>');
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE_PATH,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
  const base='http://127.0.0.1:'+server.address().port;
  const url=base+'/leads/test/quote';
  try {
    const desktop=await browser.newPage({viewport:{width:1440,height:900}});
    await desktop.goto(url);
    const editor=desktop.getByTestId('quote-editor');
    const draft=desktop.getByRole('textbox',{name:'Quote draft'});
    const ask=desktop.getByRole('button',{name:'Ask Akshay'});
    const before=await editor.boundingBox();
    await draft.fill('Original unsaved quotation');
    await ask.click();
    const dock=desktop.getByRole('region',{name:'Chat conversations'});
    await expect(dock).toBeVisible();
    const external=dock.getByRole('link',{name:'Open SETU Chat in a new tab'});
    await expect(external).toHaveAttribute('href','/setu-chat/inbox?conversation='+akshay);
    await expect(external).toHaveAttribute('target','_blank');
    await expect(draft).toHaveValue('Original unsaved quotation');
    const [panelBounds,editorBounds]=await Promise.all([dock.boundingBox(),editor.boundingBox()]);
    assert.ok(editorBounds.width<before.width);
    assert.ok(panelBounds.x>=editorBounds.x+editorBounds.width-1,'dock must not overlay editable workspace');
    assert.ok(panelBounds.x+panelBounds.width<=1441);
    await draft.fill('Edited while Chat is open');
    const composer=dock.locator('textarea').first();
    await composer.fill('Synthetic approval question');
    await dock.getByRole('button',{name:'Send',exact:true}).click();
    await expect(dock.getByText('Synthetic approval question',{exact:true})).toBeVisible();
    const close = dock.getByRole('button',{name:'Close chat'});
    await expect(close).toHaveText(/Close/);
    await close.click();
    await expect(dock).toHaveCount(0);
    await expect(desktop).toHaveURL(url);
    assert.equal(desktop.context().pages().length, 1, 'closing CRM Chat does not open another tab');
    await expect(ask).toBeFocused();
    await expect(draft).toHaveValue('Edited while Chat is open');
    const restored=await editor.boundingBox();
    assert.equal(restored.width,before.width);
    await desktop.getByRole('button',{name:'Unknown quote discussion'}).click();
    await expect(dock.getByText('Direct messages',{exact:true})).toBeVisible();
    await expect(dock.getByRole('link',{name:'Open SETU Chat in a new tab'})).toHaveCount(0);
    assert.ok(!messageCalls.includes(invisible),'unauthorized deep link never loads messages');
    await desktop.keyboard.press('Escape');
    const openApproval=desktop.getByRole('button',{name:'Open private approval'});
    await openApproval.click();
    await expect(desktop.locator('body')).toHaveAttribute('data-handled','true');
    await expect(dock.getByRole('heading',{name:'SYN-Q-17 · Version 3'})).toBeVisible();
    await expect(dock.getByRole('link',{name:'Open SETU Chat in a new tab'})).toHaveAttribute('href','/setu-chat/inbox?approval='+approval);
    await expect(dock.locator('textarea')).toHaveCount(0);
    await expect(draft).toHaveValue('Edited while Chat is open');
    await draft.fill('Edited while private approval is open');
    await dock.getByRole('button',{name:'Approve discount'}).click();
    await expect(dock.getByText('Approved for this version',{exact:true})).toBeVisible();
    assert.deepEqual(decisions,[{id:approval,command:'approve'}]);
    assert.ok(!messageCalls.includes(approval));
    await desktop.keyboard.press('Escape');
    await expect(openApproval).toBeFocused();
    await expect(draft).toHaveValue('Edited while private approval is open');
    await desktop.getByRole('button',{name:'Open inaccessible approval'}).click();
    await expect(dock.getByText('This approval conversation is not available.',{exact:false})).toBeVisible();
    await expect(dock.getByRole('heading',{name:'SYN-Q-17 · Version 3'})).toHaveCount(0);
    await expect(dock.getByRole('button',{name:'Approve discount'})).toHaveCount(0);
    await desktop.keyboard.press('Escape');
    const beforeMalformed=approvalCalls.length;
    await desktop.getByRole('button',{name:'Open malformed approval'}).click();
    await expect(desktop.locator('body')).toHaveAttribute('data-handled','false');
    await expect(dock).toHaveCount(0);
    assert.equal(approvalCalls.length,beforeMalformed);
    await desktop.goto(base+'/dashboard?noApprovals=1');
    await desktop.getByRole('button',{name:/^Chat(?:, .* unread)?$/}).click();
    await expect(dock).toBeVisible();
    await dock.getByRole('button',{name:'Close chat'}).click();
    await expect(dock).toHaveCount(0);
    await expect(desktop).toHaveURL(base+'/dashboard?noApprovals=1');
    await expect(desktop.getByRole('button',{name:/^Chat(?:, .* unread)?$/})).toBeFocused();
    await desktop.goto(url+'?noApprovals=1');
    await openApproval.click();
    await expect(desktop.locator('body')).toHaveAttribute('data-handled','false');
    await expect(dock).toHaveCount(0);
    for(const width of [768, 1024, 1280]){
      await desktop.setViewportSize({width,height:800});
      await desktop.goto(url);await ask.click();
      const [panel,quote]=await Promise.all([dock.boundingBox(),editor.boundingBox()]);
      assert.ok(panel.x>=quote.x+quote.width-1,width+' desktop quote overlap');
      assert.ok(panel.x+panel.width<=width+1,width+' desktop horizontal overflow');
    }
    await desktop.goto(url+'?old=1');
    await ask.click();
    await expect(desktop.getByRole('dialog',{name:'Chat conversations'})).toBeVisible();
    await expect(desktop.getByRole('link',{name:'Open SETU Chat in a new tab'})).toHaveCount(0);
    assert.equal((await editor.boundingBox()).width,1280);
    console.log('PASS desktop: 1440/1280/1024/768 panel reflow; draft kept editable, exact authorized thread, send, list and focus restore; pilot off retains overlay.');
    console.log('PASS approval dock: exact version, matching standalone link, retained editable CRM draft, no generic chat write, authoritative decision, missing card denied, malformed never requested and approval flag off.');
    for(const device of ['iPhone 13','Pixel 7']){
      const context=await browser.newContext(devices[device]);
      const page=await context.newPage();
      await page.goto(url);
      const mobileDraft=page.getByRole('textbox',{name:'Quote draft'});
      await mobileDraft.fill('Mobile unsaved quotation');
      await page.getByRole('button',{name:'Ask Akshay'}).click();
      const overlay=page.getByRole('dialog',{name:'Chat conversations'});
      await expect(overlay).toBeVisible();
      await expect(overlay.getByRole('link',{name:'Open SETU Chat in a new tab'})).toHaveAttribute('href','/setu-chat/inbox?conversation='+akshay);
      const mobileClose=overlay.getByRole('button',{name:'Close chat'});
      await expect(mobileClose).toHaveText(/Close/);
      await mobileClose.click();
      await expect(overlay).toHaveCount(0);
      await expect(page).toHaveURL(url);
      assert.equal(context.pages().length,1);
      await expect(mobileDraft).toHaveValue('Mobile unsaved quotation');
      await page.getByRole('button',{name:'Open private approval'}).click();
      await expect(overlay.getByRole('heading',{name:'SYN-Q-17 · Version 3'})).toBeVisible();
      await expect(overlay.getByRole('link',{name:'Open SETU Chat in a new tab'})).toHaveAttribute('href','/setu-chat/inbox?approval='+approval);
      await overlay.getByRole('button',{name:'Back to conversations'}).click();
      await expect(overlay.getByText('Direct messages',{exact:true})).toBeVisible();
      await overlay.getByRole('button',{name:'Close chat'}).click();
      await expect(mobileDraft).toHaveValue('Mobile unsaved quotation');
      await context.close();
      console.log('PASS '+device+': existing full-screen overlay, exact standalone link and retained draft.');
    }
  } finally { await browser.close();server.close(); }
}
verify().catch(error=>{console.error(error);process.exit(1)});
