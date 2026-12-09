/* Local fixture: real launcher and unread store, synthetic chat data. */
const { build } = require('esbuild');
const { chromium, devices, expect } = require('@playwright/test');
const assert = require('node:assert/strict');
const path = require('node:path');
const http = require('node:http');

(async () => {
  const cwd = path.resolve(__dirname, '../..');
  const bundle = await build({
    absWorkingDir: cwd, bundle: true, jsx: 'automatic', write: false, outdir: 'dist', define: { 'process.env.NODE_ENV': '"production"' },
    stdin: { sourcefile:'chat-fixture.tsx',loader:'tsx',resolveDir:cwd,contents:`
      import { createRoot } from 'react-dom/client';
      import { CrmChatFab } from './src/components/chat/crm-chat-fab-safe';
      import { useChatUnread } from './src/components/notifications/chat-unread-state';
      function Fixture() {
        const count = useChatUnread('fixture-org','fixture-user');
        return <><a data-testid="bell" aria-label={count ? 'Notifications, '+count+' unread' : 'Notifications'} href="?chat=open">Bell</a><CrmChatFab organizationId="fixture-org" currentUserId="fixture-user" currentUserName="Test account" standalone /></>;
      }
      createRoot(document.getElementById('app')!).render(<Fixture />);` },
    plugins:[{name:'fixture',setup(p){
      p.onResolve({filter:/\/chat-thread$/},()=>({path:'thread',namespace:'fixture'}));
      p.onLoad({filter:/.*/,namespace:'fixture'},()=>({loader:'tsx',resolveDir:cwd,contents:'export function ChatThread({conversationId}: {conversationId:string}) { return <p data-testid="thread">{conversationId}</p> }'}));
    }}],
  });
  const requests=[];
  let unread=3;
  const server=http.createServer((req,res)=>{
    const url=new URL(req.url,'http://127.0.0.1');
    if (url.pathname.startsWith('/api/')) {
      requests.push({path:url.pathname,method:req.method});
      res.setHeader('Content-Type','application/json');
      if (url.pathname.endsWith('/conversations')) return res.end(JSON.stringify({conversations:[
        {id:'general-thread',channel_key:'general',conversation_type:'channel',unread_count:unread},
        {id:'approved-thread',title:'Test follow-up',conversation_type:'dm',unread_count:0},
      ]}));
      return res.end('{}');
    }
    if (/\.(?:js|css)$/.test(url.pathname)) {
      const asset=bundle.outputFiles.find(x=>x.path.endsWith(url.pathname.endsWith('.js')?'.js':'.css'));
      res.setHeader('Content-Type', url.pathname.endsWith('.js')?'text/javascript':'text/css');
      return res.end(asset.text);
    }
    const create = url.pathname === '/leads';
    const quick = url.pathname === '/legacy';
    const compose = url.pathname === '/inbound-chat';
    return res.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><body style="margin:0;min-height:2400px"><div data-mobile-shell="${quick?'legacy':'canonical'}"><div id="app"></div></div><div data-testid="tabs" style="position:fixed;bottom:0;height:86px;width:100%;z-index:520"></div>${create?'<button data-mobile-create-bar style="position:fixed;bottom:86px;height:62px;width:100%;z-index:450">+ Create lead</button>':''}${quick?'<a aria-label="Quick Lead" href="/leads" style="position:fixed;bottom:84px;right:16px;height:54px;width:54px;z-index:300">+</a>':''}${compose?'<div data-inbound-pane="chat"></div>':''}<script src="/fixture.js"></script>`);
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base='http://127.0.0.1:'+server.address().port;
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE_PATH,headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--disable-gpu']});
  try {
    for(const name of ['iPhone 13','Pixel 7']) {
      const cx=await browser.newContext(devices[name]);const page=await cx.newPage();
      const launcher=page.getByRole('button',{name:'Chat, 3 unread'});
      for(const [route,below] of [['/mobile','[data-testid="tabs"]'],['/leads','[data-mobile-create-bar]'],['/legacy','[aria-label="Quick Lead"]']]) {
        await page.goto(base+route); await expect(launcher).toBeVisible();
        const [l,b]=await Promise.all([launcher.boundingBox(),page.locator(below).boundingBox()]);
        assert(l.y+l.height<=b.y-6, name+' overlap on '+route);
        assert(l.width>=44&&l.height>=44, 'minimum touch target');
        await expect(page.getByRole('link',{name:'Notifications, 3 unread'})).toBeVisible();
      }
      assert(!requests.some(r=>r.method==='POST'), 'passive home does not provision channels or write presence');
      await page.evaluate(()=>scrollTo(0,500));
      await expect(launcher).toHaveAttribute('data-chat-tucked','true');
      assert.equal(Math.round((await launcher.boundingBox()).width),44);
      await expect(launcher.getByText('3',{exact:true})).toBeVisible();
      await page.evaluate(()=>scrollTo(0,300));
      await expect(launcher).not.toHaveAttribute('data-chat-tucked','true');
      await launcher.click(); await expect(page.getByRole('button',{name:'unread',exact:true})).toBeVisible();
      await page.getByRole('button',{name:'Close chat',exact:true}).click();
      await expect(launcher).toBeFocused();
      await page.goto(base+'/mobile?chat=open');
      await expect(page.getByRole('button',{name:'unread',exact:true})).toBeVisible();
      await page.goto(base+'/mobile?chat=open&conversation_id=approved-thread');
      await expect(page.getByTestId('thread')).toHaveText('approved-thread');
      await page.goto(base+'/mobile?chat=open&conversation_id=not-in-membership');
      await expect(page.getByRole('button',{name:'unread',exact:true})).toBeVisible();
      await expect(page.getByText('not-in-membership',{exact:true})).toHaveCount(0);
      unread=0;
      await page.goto(base+'/inbound-chat');
      await expect(page.getByRole('button',{name:'Chat',exact:true})).toHaveCount(0);
      await expect(page.getByRole('link',{name:'Notifications',exact:true})).toBeVisible();
      unread=3; requests.length=0;
      await cx.close();
      console.log('PASS '+name+': compact launcher, no overlap, tuck/restore, shared unread, and exact authorized deep links.');
    }
    const desktop=await browser.newPage({viewport:{width:1440,height:900}});
    await desktop.goto(base+'/leads');
    const button=desktop.getByRole('button',{name:'Chat, 3 unread'});
    await expect(button).toBeVisible();
    assert.equal(Math.round((await button.boundingBox()).x),56);
    console.log('PASS desktop: existing lower-left launcher placement.');
  } finally { await browser.close(); server.close(); }
})().catch(error=>{console.error(error); process.exit(1)});
