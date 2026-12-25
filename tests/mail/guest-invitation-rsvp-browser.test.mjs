import test from 'node:test';import assert from 'node:assert/strict';import {createServer} from 'node:http';import {existsSync} from 'node:fs';import {build} from 'esbuild';import {chromium} from 'playwright';
const executable=process.env.SETU_TEST_CHROMIUM||(existsSync(chromium.executablePath())?chromium.executablePath():existsSync('/tmp/chromium')?'/tmp/chromium':'/usr/lib/chromium/chromium');
test('recipient RSVP page works on desktop/mobile, displays device timezone, and never exposes host join URL',{skip:!existsSync(executable)},async()=>{
 const bundle=await build({stdin:{contents:`
  import React from 'react';import{createRoot}from'react-dom/client';
  import{PublicRsvp}from'./src/features/calendar/components/public-rsvp';
  window.responses=[];
  let response='needs_action';
  window.fetch=async(url,opt={})=>{
    if(opt.method==='POST'){response=JSON.parse(opt.body).response;window.responses.push(response);return Response.json({response,respondedAt:'2026-12-25T05:00:00Z'});}
    return Response.json({attendee:{email:'guest@example.invalid',attendeeType:'required',response},event:{id:'fixture',title:'Fictional meeting',startsAt:'2026-12-25T05:30:00Z',endsAt:'2026-12-25T06:30:00Z',timezone:'Asia/Tbilisi',isAllDay:false,status:'confirmed',meetingProvider:'custom',meetingUrl:null,protectedMeet:true}});
  };
  createRoot(document.getElementById('root')).render(<PublicRsvp token="12345678-1234-4234-8234-123456789abc" suggestedResponse="accepted"/>);
 `,resolveDir:process.cwd(),loader:'tsx'},bundle:true,jsx:'automatic',write:false,platform:'browser',define:{'process.env':JSON.stringify({NODE_ENV:'production'})}});
 const js=bundle.outputFiles[0].text;
 const server=createServer((req,res)=>{if(req.url==='/bundle.js'){res.setHeader('content-type','application/javascript');res.end(js);}else{res.setHeader('content-type','text/html');res.end('<!doctype html><html><head><meta name="viewport" content="width=device-width"></head><body><div id="root"></div><script src="/bundle.js"></script></body></html>');}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser;
 try {browser=await chromium.launch({executablePath:executable,args:['--no-sandbox','--disable-dev-shm-usage']});
  for(const [zone,expected,viewport] of [['Asia/Kolkata',/11:00 AM/,{width:390,height:844}],['America/New_York',/12:30 AM/,{width:1440,height:900}]]){
    const c=await browser.newContext({timezoneId:zone,locale:'en-US',viewport});const p=await c.newPage();await p.goto('http://127.0.0.1:'+server.address().port);
    await p.getByRole('heading',{name:'Fictional meeting'}).waitFor();
    assert.match(await p.locator('body').innerText(),expected);
    assert.match(await p.locator('body').innerText(),/Organizer timezone: Asia\/Tbilisi/);
    assert.deepEqual(await p.evaluate(()=>window.responses),[]);
    assert.equal(await p.locator('a[href*="/meet/event/"]').count(),0);
    for(const [label,value] of [['Accept','accepted'],['Tentative','tentative'],['Decline','declined']]){
      await p.getByRole('button',{name:label}).click();
      await p.getByText('Response saved: '+label+(label==='Accept'?'ed':label==='Decline'?'d':'')+'.',{exact:true}).waitFor();
      assert.equal((await p.evaluate(()=>window.responses)).at(-1),value);
    }
    await c.close();
  }
 } finally {await browser?.close();server.close();}
});
