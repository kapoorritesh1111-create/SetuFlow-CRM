/* Run with CHROMIUM_EXECUTABLE_PATH set. Production mobile component, synthetic records, no writes/network. */
const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { build } = require('esbuild');
const { chromium, devices } = require('@playwright/test');

async function run() {
  const { outputFiles } = await build({
    absWorkingDir: process.cwd(), write: false, bundle: true, jsx: 'automatic', format: 'iife',
    define: { 'process.env.NODE_ENV': '"production"' },
    stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
      import React from 'react';
      import { createRoot } from 'react-dom/client';
      import { buildQuotesPageViewModel } from './src/features/quotes/logic/build-quotes-page-view-model';
      import { MobileQuotesList } from './src/features/mobile/components/mobile-quotes-list';
      const own = 'b97913cb-3b95-4247-8ced-ffdc0d392d2a';
      const base = { lead_id:'test-latest-lead', status:'approved', currency:'INR', notes:null,
        created_at:'2026-12-08T07:00:00Z',updated_at:'2026-12-08T08:00:00Z',current_version_id:'test-v1' };
      const vm = buildQuotesPageViewModel({
        organizationId:own, selectedQuoteId:'test-older-receipt',
        quotes:[
          { ...base,id:'test-latest', quote_number:'TEST-51' },
          { ...base,id:'test-marked', quote_number:'TEST-50', status:'sent' },
          { ...base,id:'test-older-receipt', lead_id:'test-older-lead', status:'draft', quote_number:'TEST-19',
            review_sent_version:'test-v1', review_sent_issuance:'test-issuance', review_send_provider:'test-receipt', review_sent_at:'2026-12-08T08:15:00Z' },
        ], leads:[{id:'test-latest-lead',company_name:'Latest Buyer',contact_name:null},{id:'test-older-lead',company_name:'Exact Older Buyer',contact_name:null}],
        versions:[], negotiations:[],communications:[],contracts:[],
      });
      createRoot(document.getElementById('app')).render(<MobileQuotesList
        initialItem={vm.selectedItem!} items={vm.items.filter((item)=>item.id !== 'test-older-receipt')}
        organizationId={own} currentUserId="test-actor" currentUserName="Test Sales" />);
    ` },
    plugins: [{ name:'fixture-next', setup(p) {
      p.onResolve({filter:/^(next\/(navigation|link)|@\/components\/chat\/discussion-button)$/},(args) => ({path:args.path,namespace:'fixture'}));
      p.onLoad({filter:/.*/,namespace:'fixture'}, ({path})=> ({
        resolveDir:process.cwd(),loader:'jsx',
        contents:path==='next/navigation'
          ? 'export const useRouter=()=>({push(){},refresh(){}});export const useSearchParams=()=>new URLSearchParams();'
          : path==='next/link'
            ? 'export default function Link({href, children, ...props}){ return <a href={href} {...props}>{children}</a> }'
            : 'export function DiscussionButton(){return <button>Team discussion</button>}',
      }));
    } }],
  });
  const app = outputFiles[0].text;
  const server = createServer((req,res)=>{
    if (req.url === '/app.js') { res.setHeader('Content-Type','text/javascript'); res.end(app); return; }
    res.setHeader('Content-Type','text/html'); res.end('<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width, initial-scale=1"><div id=app></div><script defer src=/app.js></script>');
  });
  let browser;
  try {
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const origin='http://127.0.0.1:'+server.address().port;
    browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE_PATH,args:['--no-sandbox','--disable-dev-shm-usage']});
    for (const dev of ['iPhone 13','Pixel 7']) {
      const ctx=await browser.newContext(devices[dev]);
      const page=await ctx.newPage();
      await page.goto(origin + '/quotes?quoteId=test-older-receipt');
      await page.getByRole('heading',{name:'Exact Older Buyer'}).waitFor();
      await page.getByText(/TEST-19 · Send confirmed by provider/).waitFor();
      assert.ok((await page.getByRole('link',{name:'Review customer response'}).getAttribute('href')).includes('quoteId=test-older-receipt'));
      assert.equal(await page.getByRole('link',{name:'Share quote update on WhatsApp'}).count(),0);
      await page.getByRole('button',{name:'Close',exact:true}).click();
      assert.equal(await page.getByRole('heading',{name:'Exact Older Buyer'}).count(),0);
      await page.getByText('Ready to send',{exact:true}).waitFor();
      await page.getByText('Marked sent · not verified',{exact:true}).waitFor();
      await ctx.close();
      console.log('PASS ' + dev + ': exact historical quote opens; governed share, receipt and ready states stay distinct.');
    }
  } finally {
    await browser?.close(); server.close();
  }
}
run().catch(error=>{console.error(error);process.exitCode=1});
