/* Synthetic local UI interactions, not a hosted or signed-in test. */
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const { build } = require('esbuild');
const { chromium, devices, expect } = require('@playwright/test');

const user = '018a0984-eb34-4d04-9126-9a39874c8881';
const expert = '018a0984-eb34-4d04-9126-9a39874c8882';
const caseId = '018a0984-eb34-4d04-9126-9a39874c8883';
const conversationId = '018a0984-eb34-4d04-9126-9a39874c8884';
const question = 'How do we quote roll form?';

async function main() {
  const cwd = path.resolve(__dirname, '../..');
  const bundle = await build({ absWorkingDir:cwd, bundle:true, write:false, jsx:'automatic',
    stdin:{resolveDir:cwd, loader:'tsx', contents:`
      import {createRoot} from 'react-dom/client';
      import {SetuChatPricingHelp} from './src/features/setu-chat/pricing-help';
      const actor=location.pathname==='/expert'?'${expert}':'${user}';
      createRoot(document.getElementById('root')).render(<SetuChatPricingHelp userId={actor} onOpenConversation={id=>{location.hash=id}}/>);
    `},
  });
  const server = http.createServer(async (request, response) => {
    if(request.url==='/app.js') {
      response.writeHead(200,{'Content-Type':'text/javascript'});
      return response.end(bundle.outputFiles[0].text);
    }
    return response.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><main id="root"></main><script src="/app.js"></script>');
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE_PATH,args:['--no-sandbox','--disable-dev-shm-usage']});
  try {
    const base='http://127.0.0.1:'+server.address().port;
    for(const device of ['iPhone 13','Pixel 7','Desktop Chrome']) {
      const context=await browser.newContext(devices[device]);
      const page=await context.newPage();
      const requests=[];
      let persisted=false;
      const baseCase={caseId,conversationId,question,status:'sent'};
      await context.route('**/api/setu-chat/pricing-help',route=>{
        if(route.request().method()==='POST') {
          requests.push(route.request().postDataJSON());
          if(requests.length===1) return route.fulfill({status:503,json:{}});
          persisted=true;
          return route.fulfill({status:201,json:{caseId,conversationId}});
        }
        const isExpert=route.request().frame().url().endsWith('/expert');
        return route.fulfill({json:{userId:isExpert?expert:user,isExpert,mode:'learning',
          cases:persisted?(isExpert?[{...baseCase,status:'answered',answer:'Quote roll form per kg.'}]:[baseCase]):[]}});
      });
      await page.goto(base+'/');
      const composer=page.getByRole('textbox',{name:'Ask a pricing question'});
      await composer.fill(question);
      const send=page.getByRole('button',{name:'Send pricing question to Akshay'});
      await send.click();
      await expect(page.getByRole('alert')).toContainText('wasn’t confirmed');
      await expect(composer).toHaveValue(question);
      await send.click();
      await expect(page.getByText('Sent to Akshay').first()).toBeVisible();
      assert.equal(requests.length,2);
      assert.equal(requests[0].requestId,requests[1].requestId);
      assert.equal(requests[0].question,question);
      assert.equal(requests[0].expertId,undefined);
      await page.getByRole('button',{name:'Open conversation'}).click();
      await expect(page).toHaveURL(new RegExp('#'+conversationId+'$'));
      await page.goto(base+'/expert');
      await expect(page.getByText('Quote roll form per kg.')).toBeVisible();
      await expect(composer).toHaveCount(0);
      await expect(page.getByRole('button',{name:/publish|review for guru/i})).toHaveCount(0);
      await context.close();
      console.log('PASS '+device+': ask, failed delivery retry, named route, exact conversation and expert-only reply view');
    }
  } finally {
    await browser.close(); server.close();
  }
}
main().catch(e=>{console.error(e);process.exit(1);});
