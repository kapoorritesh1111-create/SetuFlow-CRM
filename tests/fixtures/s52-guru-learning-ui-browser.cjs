/* Run: CHROMIUM_EXECUTABLE_PATH=/path/to/chromium node tests/fixtures/s52-guru-learning-ui-browser.cjs
   Runs the real desktop and mobile React components. All API replies are synthetic. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { build } = require('esbuild');
const postcss = require('postcss');
const tailwind = require('tailwindcss');
const { chromium, devices, expect } = require('@playwright/test');

const orgLesson = '9e0e0e75-49dd-4d53-9d26-5c589ecf74d1';
const caseId = 'ce0e0e75-49dd-4d53-9d26-5c589ecf74d2';
const conId = 'ae0e0e75-49dd-4d53-9d26-5c589ecf74d3';
const pathToFixture = path.resolve(__dirname, '../..');
const stub = `
export const useRouter=()=>({push(){},replace(){},refresh(){}});
export const useSearchParams=()=>new URLSearchParams();
export const usePathname=()=>'/quotes';
`;

async function run() {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 's52-guru-ui-'));
  const executablePath = process.env.CHROMIUM_EXECUTABLE_PATH;
  let browser;
  try {
    const tokens = fs.readFileSync(path.join(pathToFixture, 'src/app/design-tokens.css'), 'utf8');
    const globalCss = fs.readFileSync(path.join(pathToFixture, 'src/app/globals.css'), 'utf8').replace("@import './design-tokens.css';", tokens);
    const { css } = await postcss([tailwind({config: path.join(pathToFixture, 'tailwind.config.ts')})])
      .process(globalCss, {from: path.join(pathToFixture, 'src/app/globals.css')});
    const fixture = await build({
      absWorkingDir: pathToFixture, bundle: true, jsx: 'automatic', write: false, format: 'iife', outdir: temp,
      define: { 'process.env.NODE_ENV': '"production"' },
      stdin: { resolveDir: pathToFixture, loader: 'tsx', contents: `
        import React from 'react';
        import { createRoot } from 'react-dom/client';
        import { SetuGuruWidget } from './src/features/setu-guru/setu-guru-widget';
        import { CrmChatFab } from './src/components/chat/crm-chat-fab-safe';
        import MobileGuruPage from './src/app/(mobile)/mobile/guru/page';
        import { SetuGuruPageClient } from './src/app/(app)/setu-guru/setu-guru-page-client';
        const root = createRoot(document.getElementById('app'));
        const {small, entry, actor} = window as any;
        const chat = <CrmChatFab organizationId="demo-org" currentUserId="demo-sales" currentUserName="Sales user" standalone />;
        if (small) root.render(<><MobileGuruPage />{chat}</>);
        else root.render(<>{chat}{entry === 'direct' && <SetuGuruPageClient />}<SetuGuruWidget pathname={entry === 'direct' ? '/setu-guru' : entry === 'template' ? '/admin/packaging-templates' : entry === 'dashboard' ? '/dashboard' : '/quotes'} routeTitle="Workspace" roleLabel={actor.startsWith('owner') ? 'Owner' : 'Sales'} organizationName="Stark Packmate" /></>);` },
      plugins: [{ name: 'next-client-context-fixture', setup(p) {
        p.onResolve({ filter: /^@\/lib\/supabase\/client$/ }, () => ({path: 'supabase-browser', namespace: 'fixture'}));
        p.onLoad({ filter: /^supabase-browser$/, namespace: 'fixture' }, () => ({contents:
          'const channel={on(){return this;},subscribe(){return this;}}; export function createBrowserClient(){return {channel(){return channel;},removeChannel(){}};}' }));
        p.onResolve({ filter: /^next\/navigation$/ }, () => ({ path: 'next-navigation', namespace: 'fixture' }));
        p.onResolve({ filter: /^next\/(image|link)$/ }, (args) => ({ path: args.path, namespace: 'fixture' }));
        p.onLoad({ filter: /^next\/link$/, namespace: 'fixture' }, () => ({
          loader: 'jsx', resolveDir: pathToFixture, contents: 'export default function Link(props) { return <a {...props} /> }',
        }));
        p.onLoad({ filter: /.*/, namespace: 'fixture' }, ({path}) => path === 'next/image'
          ? { loader: 'jsx', resolveDir: pathToFixture, contents: 'export default function Image({priority, ...props}) { return <img {...props} /> }' }
          : { contents: stub });
      } }],
    });
    fs.writeFileSync(path.join(temp, 'index.html'), '<html><meta name="viewport" content="width=device-width,initial-scale=1"><div id="app"></div></html>');
    browser = await chromium.launch({ executablePath, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--disable-software-rasterizer'] });

    async function mount(profile, actor, small, entry = 'drawer') {
      const context = await browser.newContext(profile);
      const page = await context.newPage();
      const network = [];
      page.on('request', (request) => network.push(request.url()));
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.goto('file://' + path.join(temp, 'index.html'));
      await page.evaluate(({ small, actor, entry, orgLesson, caseId, conId }) => {
        window.small = small;
        window.entry = entry;
        window.actor = actor;
        window.apiCalls = [];
        window.cases = [{caseId,href:`/setu-guru?chat=open&conversation_id=${conId}`, question:'How should we check the artwork proof?', answer:'Akshay says to compare dye lines to the approved dieline.',status:'answered'}];
        if (actor === 'teacher') Object.defineProperty(navigator, 'mediaDevices', { configurable:true, value:{
          getUserMedia: async () => {
            const context = new AudioContext();
            await context.resume();
            const destination = context.createMediaStreamDestination();
            const oscillator = context.createOscillator();
            const muted = context.createGain();
            muted.gain.value = 0;
            oscillator.connect(muted);
            muted.connect(destination);
            oscillator.start();
            window.mockRecorderContext = context;
            return destination.stream;
          },
        }});
        const activeKnowledge = [{ id: orgLesson, question: 'How should we check artwork proofs?', answer: 'Confirm the proof against the current artwork checklist.', version: 2, source: 'text' }];
        window.fetch = async (endpoint, request = {}) => {
          const url = String(endpoint);
          const method = request.method || 'GET';
          const payload = request.body instanceof FormData
            ? Object.fromEntries(Array.from(request.body.entries(), ([k, v]) => [k, v instanceof File ? {name:v.name,size:v.size,type:v.type} : v]))
            : request.body ? JSON.parse(request.body) : null;
          window.apiCalls.push({url, method, payload});
          const ok = (data) => new Response(JSON.stringify(data), { status: 200, headers: {'Content-Type':'application/json'} });
          if (url === '/api/setu-guru/health') return new Response(null,{status:200});
          if (url === '/api/setu-guru/learning' && method === 'GET') {
            if(actor === 'cold-start') await new Promise(resolve => { window.releasePilot = resolve; });
            const teacher = ['teacher', 'owner-authorized', 'owner-on-retry'].includes(actor);
            if (actor === 'owner-on-retry' && window.apiCalls.filter(r => r.url === url).length === 1)
              return new Response(JSON.stringify({error:'Guru learning is temporarily unavailable.'}),{status:503});
            return ok({enabled:actor!=='outside', canTeach:teacher, expertAvailable:actor==='sales'||actor==='cold-start'||actor==='owner-not-designated', canReviewExpert:teacher});
          }
          if (url.endsWith('/learning/query')) {
            if (actor==='fallback' || /Courier Bags/i.test(payload.question)) return new Response('Unavailable',{status:503});
            if (/next meeting for mayank kumar/i.test(payload.question)) return ok({answer:'No matching contact or upcoming meeting was found in the CRM workspace you can access.',citation:{title:'CRM',version:1,source:'crm_record'},recordHref:'/leads/meetings'});
            if (/3 side(?: seal|real).*roll/i.test(payload.question)) return ok({answer:'250 m minimum machine run. Roll pricing is per kg. Which construction, print and order quantity?',citation:{title:'Packaging',version:3,source:'stark_commercial'},href:'/quick-quote'});
            if (/stand(?:[ -]up)? pouch/i.test(payload.question)) return ok({answer:'Largest published size: 280 × 360 mm, BG 60+60 mm. This is not a manufacturing limit.',citation:{title:'Packaging',version:3,source:'stark_commercial'},href:'/quick-quote'});
            if (/lead.*sample packaging/i.test(payload.question)) return ok({answer:'Phone: +1 202-555-0100.',citation:{title:'CRM',version:1,source:'crm_record'},recordHref:'/leads/'+conId});
            if (/quote sent to sample packaging/i.test(payload.question)) return ok({answer:'Confirmed sent quote Q-101, version 2: INR 15,300.00.',citation:{title:'CRM',version:1,source:'crm_record'},recordHref:'/quotes?quoteId='+conId});
            if (/Spout Pouches/i.test(payload.question)) return ok({answer:'Spout Pouches use manual pricing.',citation:{title:'Stark packaging and Quick Quote',version:1,source:'stark_commercial'},href:'/quick-quote'});
            if (/^Glossy clear-window pouch versus frosted-window pouch$/i.test(payload.question)) return ok({answer:'Review the approved window construction reference for this product.',citation:{title:'Window guidance fixture',version:2,knowledgeId:orgLesson}});
            if (/morning owner review/i.test(payload.question)) return ok({answer:'Start from the Dashboard. Open the 30-minute owner review.',citation:{title:'Owner dashboard daily review',version:4,source:'sprint52_workflow'},actions:[payload.question.includes('morning')?'owner':'inbound']});
            if (/phone conversation here/i.test(payload.question)) return ok({answer:'Use Log call or Schedule meeting in the selected inbound conversation.',citation:{title:'Inbound calls and meetings',version:4,source:'sprint52_workflow'},actions:[payload.question.includes('morning')?'owner':'inbound']});
            return ok({answer:'Confirm the proof against the current artwork checklist.', citation:{title:'Artwork checks',version:2,knowledgeId:orgLesson}});
          }
          if (url === '/api/setu-guru/org-search') {
            if (/won leads this week/i.test(payload.question)) return ok({answer:'2 first recorded sales wins.',mode:'lead_count',actionHref:'/reports?biPeriod=this_week'});
            return ok({answer:'Existing live workspace response.'});
          }
          if (url.endsWith('/learning/expert') && method === 'POST') {
            if (window.failNextExpertSend) {
              window.failNextExpertSend = false;
              return new Response(JSON.stringify({error:'Temporarily unavailable.'}), {status:503});
            }
            const conversationId = crypto.randomUUID();
            const entry = {caseId: crypto.randomUUID(), href:`/dashboard?chat=open&conversation_id=${conversationId}`, question:payload.question, status:'asked'};
            window.cases.unshift(entry);
            return ok({...entry, conversationId});
          }
          if (url.endsWith('/learning/expert')) return ok({cases:window.cases});
          if (url.startsWith('/api/chat/conversations?')) return ok({conversations:window.cases.map((entry) => ({
            id:new URL(entry.href, 'https://example.invalid').searchParams.get('conversation_id'),
            title:'Guru question · Akshay', entity_type:'guru_expert', conversation_type:'entity_thread',
          }))});
          if (url.startsWith('/api/chat/messages?')) {
            const id = new URL(url, 'https://example.invalid').searchParams.get('conversation_id');
            const source = window.cases.find((entry) => new URL(entry.href, 'https://example.invalid').searchParams.get('conversation_id') === id);
            if (!source) return new Response(null, {status:403});
            return ok({conversation_id:id, guru_expert:true, conversation_type:'dm', messages:[{
              id:source.caseId, content:source.question, sender_name:'Sales user', sender_id:'demo-sales',
              created_at:'2026-12-18T12:00:00.000Z', message_type:'user',
            }]});
          }
          if (url.startsWith('/api/chat/')) return ok({});
          if (url.endsWith('/learning/voice')) return ok({transcript:'Compare ink references against the approved artwork proof.'});
          if (url.endsWith('/learning/expert/reply')) return ok({href:`/setu-guru?chat=open&conversation_id=${conId}`,messageId:caseId});
          if (url.endsWith('manage=1')) return ok({knowledge:activeKnowledge,activity:[{topic:'packaging',outcome:'approved_answer',count:2}],workflow:[{event_type:'generated',count:5}]});
          if (method === 'DELETE') return ok({retired:true});
          if (url.endsWith('/learning') && method === 'POST') return ok({id:orgLesson,version:3});
          throw Error('Unmocked route: '+url);
        };
      }, { small, actor, entry, orgLesson, caseId, conId });
      await page.addStyleTag({content: css + (fixture.outputFiles.find((file) => file.path.endsWith('.css'))?.text ?? '')});
      await page.addScriptTag({ content: fixture.outputFiles.find((file) => file.path.endsWith('.js')).text });
      if (!small && entry !== 'direct') await page.getByRole('button', { name: 'Toggle Setu Guru' }).click();
      assert.deepEqual(errors,[]);
      return { page, context, network, errors, requests: () => page.evaluate(() => window.apiCalls) };
    }

    const direct = await mount({ viewport:{width:1440,height:900} }, 'owner-authorized', false, 'direct');
    await expect(direct.page.getByRole('button',{name:'Teach Guru'})).toBeVisible();
    await direct.page.getByRole('button',{name:'Teach Guru'}).click();
    await expect(direct.page.getByRole('button',{name:'Publish to Guru'})).toBeDisabled();
    await direct.page.waitForTimeout(950); // Original entry point fired toggles at 150, 450 and 900ms.
    assert.equal((await direct.requests()).filter(r=>r.url==='/api/setu-guru/learning').length,1);
    await expect(direct.page.getByRole('button',{name:'Publish to Guru'})).toBeDisabled();
    await direct.page.getByRole('button',{name:'Hide', exact:true}).click();
    await direct.page.getByRole('button',{name:'Open Setu Guru', exact:true}).click();
    await expect(direct.page.getByRole('button',{name:'Teach Guru'})).toBeVisible();
    assert.deepEqual(direct.errors,[]);
    await direct.context.close();

    for (const [profile, small] of [[{viewport:{width:1440,height:900}},false],[devices['iPhone 13'],true]]) {
      const retry = await mount(profile,'owner-on-retry',small);
      await expect(retry.page.getByRole('button',{name:'Retry learning access'})).toBeVisible();
      await expect(retry.page.getByRole('button',{name:'Teach Guru'})).toHaveCount(0);
      await retry.page.getByRole('button',{name:'Retry learning access'}).click();
      await expect(retry.page.getByRole('button',{name:'Teach Guru'})).toBeVisible();
      assert.equal((await retry.requests()).filter(r=>r.url==='/api/setu-guru/learning').length,2);
      await retry.context.close();
    }

    const notDesignated = await mount({ viewport:{width:1440,height:900} },'owner-not-designated',false);
    await expect(notDesignated.page.getByRole('button',{name:'Ask @Akshay'})).toBeVisible();
    await expect(notDesignated.page.getByRole('button',{name:'Teach Guru'})).toHaveCount(0);
    await expect(notDesignated.page.getByRole('button',{name:'Retry learning access'})).toHaveCount(0);
    await notDesignated.context.close();

    const packagingPage = await mount({ viewport:{width:1440,height:900} },'owner-authorized',false,'template');
    await expect(packagingPage.page.getByRole('button',{name:'Teach Guru'})).toBeVisible();
    await packagingPage.page.getByRole('textbox',{name:'Ask Setu Guru'}).fill('Glossy clear-window pouch versus frosted-window pouch');
    await packagingPage.page.getByRole('button',{name:'Send message'}).click();
    await expect(packagingPage.page.getByText('Review the approved window construction reference for this product.')).toBeVisible();
    assert.equal((await packagingPage.requests()).filter(r=>r.url.endsWith('/query')).length,1);
    await packagingPage.context.close();
    console.log('PASS authorized teacher on dedicated desktop route and during retries on desktop/mobile, non-designated owner denied, and terse window FAQ on the template screen.');

    async function checkSalesGuidance(surface) {
      const page=surface.page;
      const ask=async(q)=>{await page.getByRole('textbox',{name:'Ask Setu Guru'}).fill(q);await page.getByRole('button',{name:'Send message'}).click();};
      await ask('Can we add a meeting or phone conversation here?');
      await expect(page.getByText('Use Log call or Schedule meeting in the selected inbound conversation.')).toBeVisible();
      await expect(page.getByRole('link',{name:'Open Inbound'})).toHaveAttribute('href','/leads/inbound');
      await expect(page.getByRole('complementary',{name:'Guru answer source'})).toHaveCount(0);
      await ask('Can I auto-price Spout Pouches?');
      await expect(page.getByText('Spout Pouches use manual pricing.')).toBeVisible();
      await expect(page.getByRole('link',{name:'Open Quick Quote'}).last()).toHaveAttribute('href','/quick-quote');
      await ask('Can I auto-price Courier Bags?');
      await expect(page.getByText(/couldn’t verify the current rule/)).toBeVisible();
      const before=(await surface.requests()).filter(r=>r.url.endsWith('/query')).length;
      await ask('Count of Won leads this week');
      await expect(page.getByText('2 first recorded sales wins.')).toBeVisible();
      const calls=await surface.requests();
      assert.equal(calls.filter(r=>r.url.endsWith('/query')).length,before);
      assert.equal(calls.findLast(r=>r.url.endsWith('/org-search')).payload.mode,undefined);
    }
    for (const [name, profile, mobile] of [['desktop',{viewport:{width:1440,height:900}},false], ['iPhone 13',devices['iPhone 13'],true], ['Pixel 7',devices['Pixel 7'],true]]) {
      const surface=await mount(profile,'sales',mobile);
      const page=surface.page;
      const ask=async(q)=>{await page.getByRole('textbox',{name:'Ask Setu Guru'}).fill(q);await page.getByRole('button',{name:'Send message'}).click();};
      for (const [question, answer, link, href] of [
        ['How do I create a meeting?', /select the customer conversation/, 'Open Inbound', '/leads/inbound'],
        ['How do I create a new lead?', /Open Quick Add Lead, enter the customer/, 'Open Quick Add Lead', '/leads?quickLead=1'],
        ['Where should I enter notes for a lead?', /select Notes, then enter and save/, 'Open CRM Leads', '/leads'],
        ['Where should I schedule a meeting in inbound lead or a CRM lead?', /schedule from the CRM lead instead/, 'Open Inbound', '/leads/inbound'],
        ['Where do I create a quick quote?', /start a new estimate/, 'Open Quick Quote', '/quick-quote'],
        ['What is the MOQ for 3 side seal roll form 120x 320', /250 m minimum machine run/, 'Open Quick Quote', '/quick-quote'],
        ['What is the biggest size of stand pouch we can build?', /Largest published size/, 'Open Quick Quote', '/quick-quote'],
        ['What is the phone number for a lead named Sample Packaging?', /202-555-0100/, 'Open lead', '/leads/'+conId],
        ['What is the total amount of the quote sent to Sample Packaging?', /INR 15,300.00/, 'Open quote', '/quotes?quoteId='+conId],
      ]) {
        await ask(question);
        await expect(page.getByText(answer).last()).toBeVisible();
        await expect(page.getByRole('link',{name:link,exact:true}).last()).toHaveAttribute('href',href);
      }
      await ask('When is the next meeting for Mayank Kumar?');
      await expect(page.getByText(/No matching contact or upcoming meeting/)).toBeVisible();
      await expect(page.getByRole('link',{name:'Open Meetings',exact:true})).toHaveAttribute('href','/leads/meetings');
      await expect(page.getByRole('complementary',{name:'Guru answer source'})).toHaveCount(0);
      assert.ok(!(await surface.requests()).some(r=>r.url.endsWith('/org-search')));
      console.log('PASS '+name+': screenshot questions, stand-up sizing, and scoped record reply UI with direct links.');
      await surface.context.close();
    }
    for (const [which, profile, small] of [['desktop', {viewport:{width:1440,height:900}}, false], ['mobile', devices['iPhone 13'], true]]) {
      const surface=await mount(profile,'cold-start',small);
      const p=surface.page;
      const question=p.getByRole('textbox',{name:'Ask Setu Guru'});
      await p.waitForFunction(() => typeof window.releasePilot === 'function');
      await question.fill('How do I start my morning owner review?');
      await question.press('Enter');
      try {
        await expect(question,which+' must retain the first question while capabilities are still loading')
          .toHaveValue('How do I start my morning owner review?',{timeout:1500});
        await expect(p.getByRole('button',{name:'Send message'})).toBeDisabled();
        assert.ok(!(await surface.requests()).some(r=>r.url.endsWith('/query')||r.url.endsWith('/org-search')));
      } finally { await p.evaluate(() => window.releasePilot()); }
      await p.getByRole('button',{name:'Send message'}).click();
      await expect(p.getByRole('link',{name:'Open Owner Review'})).toHaveAttribute('href',small?'/mobile/owner#owner-review':'/dashboard#owner-review');
      await expect(p.getByText(/Owner dashboard daily review · Version/)).toHaveCount(0);
      assert.equal((await surface.requests()).filter(r=>r.url.endsWith('/query')).length,1);
      await surface.context.close();
      console.log('PASS '+which+' first owner question waits for capability hydration and uses the correct guide.');
    }
    const desktop = await mount({ viewport:{width:1440,height:900} }, 'owner-not-designated', false, 'dashboard');
    const d = desktop.page;
    await expect(d.getByRole('button',{name:'Ask @Akshay'})).toBeVisible();
    await expect(d.getByRole('button',{name:'Teach Guru'})).toHaveCount(0);
    await d.getByRole('textbox',{name:'Ask Setu Guru'}).fill('How do I check the artwork proof?');
    await d.getByRole('button',{name:'Send message'}).click();
    await expect(d.getByText('Confirm the proof against the current artwork checklist.')).toBeVisible();
    await d.getByRole('button',{name:'Missing detail'}).click();
    await expect(d.getByText('Use Ask @Akshay to report a correction privately.',{exact:false})).toBeVisible();
    assert.equal(await d.evaluate(() => localStorage.getItem('setu-guru-feedback-log')), null);
    await checkSalesGuidance(desktop);
    await d.getByRole('textbox',{name:'Ask Setu Guru'}).fill('@Akshay Could you explain how to align the pouch artwork?');
    await d.getByRole('button',{name:'Send message'}).click();
    const draft = d.getByRole('textbox',{name:'Your question for Akshay'});
    await expect(draft).toHaveValue('Could you explain how to align the pouch artwork?');
    assert.equal((await desktop.requests()).filter((r) => r.url.endsWith('/expert') && r.method==='POST').length, 0);
    await d.getByRole('button',{name:'Send private DM'}).click();
    const history = d.getByRole('region',{name:'Private question history'});
    await expect(history.getByText('Could you explain how to align the pouch artwork?')).toBeVisible();
    await expect(history.getByText('How should we check the artwork proof?')).toBeVisible();
    const originalURL = d.url();
    const newQuestion = history.getByRole('article').filter({hasText:'Could you explain how to align the pouch artwork?'});
    await newQuestion.getByRole('button',{name:'Open Setu Chat'}).click();
    const chat = d.getByRole('dialog',{name:'Chat conversations'});
    await expect(chat.getByText('Could you explain how to align the pouch artwork?')).toBeVisible();
    await expect(d.getByRole('textbox',{name:'Your question for Akshay'})).toHaveCount(0);
    assert.equal(d.url(), originalURL, 'Open Chat must not navigate the current workspace');
    assert.equal(desktop.context.pages().length, 1, 'Open Chat must not create a background page');
    assert.equal((await desktop.requests()).filter((r) => r.url.startsWith('/api/chat/messages?')).length, 1);
    await chat.getByRole('button',{name:'Close chat'}).click();
    await d.getByRole('button',{name:'Toggle Setu Guru'}).click();
    await d.getByRole('button',{name:'Ask @Akshay'}).click();
    await expect(history.getByText('Could you explain how to align the pouch artwork?')).toBeVisible();
    const sent = (await desktop.requests()).find((r) => r.url.endsWith('/expert') && r.method==='POST');
    assert.match(sent.payload.requestId, /^[0-9a-f-]{36}$/i);
    assert.deepEqual(Object.keys(sent.payload).sort(), ['question','requestId']);
    await d.getByRole('button',{name:'Private questions'}).click();
    await expect(d.getByText('Akshay replied')).toBeVisible();
    await expect(d.getByRole('button',{name:'Use as Guru answer'})).toHaveCount(0);
    assert.deepEqual(desktop.errors,[]);
    assert.ok(desktop.network.every(url => /^(?:file|blob):/.test(url)));
    await desktop.context.close();

    for (const device of ['iPhone 13', 'Pixel 7']) {
      const mobile = await mount(devices[device], 'teacher', true);
      const p = mobile.page;
      await expect(p.getByRole('button',{name:'Teach Guru'})).toBeVisible();
      await expect(p.getByRole('button',{name:'Ask @Akshay'})).toHaveCount(0);
      await p.getByRole('button',{name:'Private questions'}).click();
      await p.getByRole('button',{name:'Use as Guru answer'}).click();
      await expect(p.getByLabel('Answer others can reuse')).toHaveValue(/Akshay says/);
      assert.ok(!(await mobile.requests()).some((r) => r.url.endsWith('/learning') && r.method==='POST'));
      await expect(p.getByRole('button',{name:'Publish to Guru'})).toBeDisabled();
      await p.getByLabel('Answer others can reuse').fill('Compare the dye lines to the approved artwork dieline.');
      await p.getByRole('checkbox',{name:/I reviewed the answer/}).check();
      await p.getByRole('button',{name:'Publish to Guru'}).click();
      await expect(p.getByText(/Published to Stark Packmate/)).toBeVisible();
      const forwarded = (await mobile.requests()).find((r) => r.url.endsWith('/learning') && r.method==='POST');
      assert.equal(forwarded.payload.sourceCaseId, caseId);
      assert.equal(forwarded.payload.source, 'expert');
      assert.equal(forwarded.payload.answer, 'Compare the dye lines to the approved artwork dieline.');

      await p.getByLabel('Upload voice note',{exact:false}).setInputFiles({ name:'pilot.webm', mimeType:'audio/webm', buffer:Buffer.from('synthetic bytes') });
      await expect(p.getByRole('button',{name:'Transcribe voice note'})).toBeDisabled();
      await p.getByRole('checkbox',{name:/Send this audio to OpenAI/}).check();
      await p.getByRole('button',{name:'Transcribe voice note'}).click();
      await expect(p.getByLabel('Answer others can reuse')).toHaveValue('Compare ink references against the approved artwork proof.');
      const audio = (await mobile.requests()).find((r) => r.url.endsWith('/voice'));
      assert.equal(audio.payload.consent,'true');
      assert.equal(audio.payload.audio.name,'pilot.webm');
      await expect(p.getByRole('button',{name:'Publish to Guru'})).toBeDisabled();

      await p.getByRole('button',{name:'Record voice note'}).click();
      await expect(p.getByRole('button',{name:'Stop recording'})).toBeVisible();
      await p.waitForFunction(() => window.mockRecorderContext?.currentTime > .5);
      await p.getByRole('button',{name:'Stop recording'}).click();
      await expect(p.getByLabel('Preview voice note')).toBeVisible();
      await expect(p.getByRole('button',{name:'Transcribe voice note'})).toBeDisabled();
      await p.getByRole('button',{name:'Remove audio'}).click();
      assert.equal((await mobile.requests()).filter((r) => r.url.endsWith('/voice')).length,1);

      await p.getByRole('button',{name:'Private questions'}).click();
      await p.getByRole('button',{name:'Reply by text or voice'}).click();
      await p.getByLabel('Upload voice note',{exact:false}).setInputFiles({ name:'reply.m4a', mimeType:'audio/mp4', buffer:Buffer.from('synthetic reply bytes') });
      await p.getByRole('checkbox',{name:/Send this audio to OpenAI/}).check();
      await p.getByRole('button',{name:'Transcribe voice note'}).click();
      await expect(p.getByLabel('Your private reply')).toHaveValue('Compare ink references against the approved artwork proof.');
      assert.ok(!(await mobile.requests()).some(r => r.url.endsWith('/expert/reply')));
      await p.getByLabel('Your private reply').fill('Confirm the swatch before artwork approval.');
      await p.getByRole('button',{name:'Send private reply'}).click();
      await expect(p.getByText(/Private reply sent to the original asker/)).toBeVisible();
      const reply = (await mobile.requests()).find((r) => r.url.endsWith('/expert/reply'));
      assert.equal(reply.payload.caseId, caseId);
      assert.equal(reply.payload.answer, 'Confirm the swatch before artwork approval.');
      await p.getByRole('button',{name:'Draft a reusable answer'}).click();
      await expect(p.getByLabel('Answer others can reuse')).toHaveValue('Confirm the swatch before artwork approval.');
      await expect(p.getByRole('button',{name:'Publish to Guru'})).toBeDisabled();

      await p.getByRole('button',{name:'Guru knowledge',exact:true}).click();
      await p.getByText('Learning signals (last 30 days)',{exact:true}).click();
      await expect(p.getByText('packaging · approved answer: 2')).toBeVisible();
      await p.getByRole('button',{name:'Publish a new version'}).click();
      await expect(p.getByRole('button',{name:'Publish new version'})).toBeDisabled();
      await p.getByRole('checkbox',{name:/I reviewed the answer/}).check();
      await p.getByRole('button',{name:'Publish new version'}).click();
      await expect(p.getByText(/Published to Stark Packmate/)).toBeVisible();
      assert.equal((await mobile.requests()).filter((r) => r.url.endsWith('/learning') && r.method==='POST').at(-1).payload.replacesKnowledgeId,orgLesson);
      await p.getByRole('button',{name:'Guru knowledge',exact:true}).click();
      await p.getByRole('button',{name:'Retire answer'}).click();
      assert.ok(!(await mobile.requests()).some((r) => r.method==='DELETE'));
      await p.getByRole('button',{name:'Confirm retirement'}).click();
      await expect(p.getByText(/Answer retired/)).toBeVisible();

      await p.getByRole('textbox',{name:'Ask Setu Guru'}).fill('How do I check the artwork proof?');
      await p.getByRole('button',{name:'Send message'}).click();
      await expect(p.getByText('Confirm the proof against the current artwork checklist.')).toBeVisible();
      await p.getByRole('textbox',{name:'Ask Setu Guru'}).fill('What is the HSN code for a printed pouch?');
      await p.getByRole('button',{name:'Send message'}).click();
      await expect(p.getByText('Existing live workspace response.')).toBeVisible();
      assert.equal((await mobile.requests()).filter((r) => r.url.endsWith('/query')).length,1);
      assert.equal((await mobile.requests()).find((r) => r.url.endsWith('/org-search')).payload.mode,undefined);
      await checkSalesGuidance(mobile);
      await expect(p.getByRole('link',{name:'Open matching report or records'})).toHaveAttribute('href','/reports?biPeriod=this_week');
      assert.deepEqual(mobile.errors,[]);
      assert.ok(mobile.network.every(url => /^(?:file|blob):/.test(url)));
      await mobile.context.close();
      console.log(`PASS ${device} emulation: private answer review, voice consent, publication, versions, retire, concise answers and governed HSN path.`);
    }

    for (const [label, profile, mobile] of [['Desktop, short window',{viewport:{width:1260,height:520}},false],['iPhone 13',devices['iPhone 13'],true],['Pixel 7',devices['Pixel 7'],true]]) {
      const surface=await mount(profile,'sales',mobile);
      const p=surface.page;
      await p.getByRole('textbox',{name:'Ask Setu Guru'}).fill('How do I check the artwork proof?');
      await p.getByRole('button',{name:'Send message'}).click();
      await expect(p.getByText('Confirm the proof against the current artwork checklist.')).toBeVisible();
      await p.getByRole('button',{name:'Ask @Akshay'}).click();
      const question=p.getByRole('textbox',{name:'Your question for Akshay'});
      await expect(question).toHaveValue('How do I check the artwork proof?');
      const send = p.getByRole('button',{name:'Send private DM'});
      await expect(p.getByRole('textbox',{name:'Ask Setu Guru'})).toHaveCount(0);
      await expect(send).toBeInViewport();
      const layout = await send.evaluate((button) => {
        const a = button.getBoundingClientRect();
        const b = button.form.querySelector('textarea').getBoundingClientRect();
        return {sideBySide:a.left >= b.right, visible:document.elementFromPoint(a.left+a.width/2,a.top+a.height/2) === button};
      });
      assert.deepEqual(layout, {sideBySide:true,visible:true});
      await p.getByText('Options & privacy',{exact:true}).click();
      await p.getByRole('button',{name:'Add the last reviewed Guru answer to this draft'}).click();
      await expect(question).toHaveValue(/Prior Guru answer for context:\nConfirm the proof/);
      assert.equal((await surface.requests()).filter((r)=>r.url.endsWith('/expert')&&r.method==='POST').length,0);
      if(mobile) await p.getByRole('checkbox',{name:'Include a link to this workspace page'}).check();
      await p.evaluate(() => { window.failNextExpertSend = true; });
      await send.click();
      await expect(p.getByRole('alert')).toHaveText('Temporarily unavailable.');
      const failed = (await surface.requests()).find((r)=>r.url.endsWith('/expert')&&r.method==='POST');
      await expect(question).toHaveValue(/Prior Guru answer for context/);
      await expect(send).toBeInViewport();
      await send.click();
      await expect(p.getByText(/Sent privately to Akshay/)).toBeVisible();
      const sent=(await surface.requests()).filter((r)=>r.url.endsWith('/expert')&&r.method==='POST').at(-1);
      assert.equal(sent.payload.requestId, failed.payload.requestId, 'Retry uses the same idempotency ID');
      const history = p.getByRole('region',{name:'Private question history'});
      await expect(history.getByText(/Prior Guru answer for context/)).toBeVisible();
      await expect(history.getByText('How should we check the artwork proof?')).toBeVisible();
      await p.evaluate(() => {
        window.cases[0].status = 'answered';
        window.cases[0].answer = 'Reply attached to the new question.';
      });
      await p.getByRole('button',{name:'Refresh replies'}).click();
      await expect(history.getByText('Reply attached to the new question.')).toBeVisible();
      if (mobile) {
        const before = p.url();
        await history.getByRole('article').filter({hasText:'Reply attached to the new question.'}).getByRole('button',{name:'Open Setu Chat'}).click();
        const chat = p.getByRole('dialog',{name:'Chat conversations'});
        await expect(chat.getByText(/Prior Guru answer for context/)).toBeVisible();
        assert.equal(p.url(), before);
        assert.equal(surface.context.pages().length, 1);
        await chat.getByRole('button',{name:'Close chat'}).click();
        await expect(history.getByText('Reply attached to the new question.')).toBeVisible();
      }
      assert.match(sent.payload.question,/How do I check the artwork proof\?\n\nPrior Guru answer for context:/);
      assert.equal(sent.payload.contextPath,mobile?'/mobile/guru':undefined);
      assert.deepEqual(surface.errors,[]);
      await surface.context.close();
      console.log('PASS '+label+' optional prior Guru answer is visible and editable before explicit private send.');
    }
    for (const actor of ['outside','fallback']) {
      const state = await mount(devices['Pixel 7'], actor, true);
      await state.page.waitForFunction(() => window.apiCalls.some(r => r.url === '/api/setu-guru/learning'));
      await expect(state.page.getByRole('button',{name:'Teach Guru'})).toHaveCount(0);
      await state.page.getByRole('textbox',{name:'Ask Setu Guru'}).fill('How do I check the artwork proof?');
      await state.page.getByRole('button',{name:'Send message'}).click();
      await expect(state.page.getByText('Existing live workspace response.')).toBeVisible();
      const calls = await state.requests();
      assert.equal(calls.filter((r) => r.url.endsWith('/query')).length,actor === 'outside' ? 0 : 1);
      assert.equal(calls.find((r) => r.url.endsWith('/org-search')).payload.mode,'page_help');
      assert.deepEqual(state.errors,[]);
      await state.context.close();
    }
    console.log('PASS desktop and mobile: opt-in @Akshay handoff, no auto-send, safe Chat link, teacher-only controls, legacy fallback for non-pilot and API failure.');
  } finally {
    await browser?.close();
    fs.rmSync(temp, {recursive:true,force:true});
  }
}
run().catch((error) => { console.error(error); process.exitCode=1; });
