import assert from 'node:assert/strict';
import test from 'node:test';
import http from 'node:http';
import {readFileSync} from 'node:fs';
import {build} from 'esbuild';
import {createRequire} from 'node:module';
import ts from 'typescript';
const require=createRequire(import.meta.url);
const component=`
import React from 'react';import {createRoot} from 'react-dom/client';
import {WorkspaceDriveLibrary} from './src/features/mail/components/workspace-drive-library';
import {SaveDriveAttachment} from './src/features/mail/components/save-drive-attachment';
const owner=!location.search.includes('recipient');
createRoot(document.getElementById('root')).render(<main className="p-4"><WorkspaceDriveLibrary canOwn={owner} sharingEnabled={true} meetings={<p>Owner-only transcript fixture</p>}/><SaveDriveAttachment enabled={owner} mailboxId="box" attachment={{id:'mail-file',message_id:'mail',filename:'verified.pdf',content_type:'application/pdf',size_bytes:20,created_at:'2026-12-23',security_status:'clean',scan_provider:'cloudmersive'}} onNotice={v=>document.getElementById('mailnotice').textContent=v}/><div id="mailnotice"/></main>);
`;
function api(){
 const folders=[];const files=[{id:'file',filename:'Proposal.pdf',size_bytes:1024,folder_id:null,created_at:'2026-12-23'}];const grants=[];window.calls=[];
 window.fetch=async(url,options)=>{
  const body=JSON.parse(options.body);window.calls.push(body);
  const {action}=body;let data={};
  switch(action){
   case 'list': data={folders,files:files.filter(f=>!f.trashed&&f.folder_id===body.query.folderId),quota:{used_bytes:1024,reserved_bytes:0,limit_bytes:1000000000},sharedOrganizationPool:true,hasMore:false};break;
   case 'create-folder':folders.push({id:'new-folder',name:body.name});data={status:'created'};break;
   case 'move':files[0].folder_id=body.folderId;data={status:'moved'};break;
   case 'share':grants.push({grantId:'g1',name:'Contracts',target:'folder',recipientEmail:body.email,expiresAt:'2027-01-23',revokedAt:null});data={status:'shared',files:1};break;
   case 'outgoing-list':data={items:grants,hasMore:false};break;
   case 'shared-list':data={items:[{grantId:'g1',fileId:'file',filename:'Proposal.pdf',folderName:'Contracts',sizeBytes:1024,expiresAt:'2027-01-23'}],hasMore:false};break;
   case 'revoke':grants[0].revokedAt=new Date().toISOString();data={ok:true};break;
   case 'copy-mail':data={status:'saved'};break;
  }
  return Response.json(data);
 };
}
test('desktop and mobile Drive route fixture exercises real controls for folders, sharing, revoke and Mail copy',{timeout:90000},async()=>{
 const bundle=await build({stdin:{contents:component,resolveDir:process.cwd(),loader:'tsx'},platform:'browser',format:'iife',bundle:true,write:false,jsx:'automatic',define:{'process.env.NODE_ENV':JSON.stringify('production')}});
 const js=bundle.outputFiles[0].text;
 const mod={exports:{}};new Function('module','exports','require',ts.transpileModule(readFileSync('tailwind.config.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,esModuleInterop:true}}).outputText)(mod,mod.exports,require);
 const css=(await require('postcss')([require('tailwindcss')(mod.exports.default)]).process('@tailwind base;@tailwind components;@tailwind utilities;',{from:undefined})).css;
 const server=http.createServer((req,res)=>{res.setHeader('Content-Type','text/html');res.end(`<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>${readFileSync('src/app/design-tokens.css','utf8')}${css}</style></head><body><div id="root"></div><script>(${api.toString()})();</script><script>${js.replace(/<\/script/gi,'<\\/script')}</script></body></html>`)});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+server.address().port;
 const module=require('@sparticuz/chromium'),chromium=module.default??module;
 const browser=await require('puppeteer-core').launch({args:chromium.args,executablePath:await chromium.executablePath(),headless:'shell'});
 async function button(page,name){await page.waitForFunction(n=>Array.from(document.querySelectorAll('button')).some(b=>b.textContent.trim()===n&&!b.disabled),{},name);await page.evaluate(n=>Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()===n&&!b.disabled).click(),name);}
 async function visible(page,text){await page.waitForFunction(v=>document.body.innerText.includes(v),{},text);}
 try{
  for(const width of [1440,390]){
   const page=await browser.newPage();await page.setViewport({width,height:900,deviceScaleFactor:1,isMobile:width===390,hasTouch:width===390});
   await page.goto(origin+'/mail/workspace/drive',{waitUntil:'networkidle0'});await visible(page,'Proposal.pdf');await visible(page,'shared 1 GB organization Drive pool');
   await button(page,'New folder');await page.type('form input[required]','Contracts');await button(page,'Save');await visible(page,'Folder created.');
   await button(page,'Move');await page.select('form select','new-folder');await button(page,'Save');await visible(page,'File moved.');
   await button(page,'Contracts');await visible(page,'Proposal.pdf');
   assert.ok(await page.$('[aria-current="page"]')); // navigation remains present
   await button(page,'My Drive');await visible(page,'Contracts');await page.click('[aria-label="Share folder Contracts"]');await page.type('input[type=email]','support@example.test');await button(page,'Share read-only');await visible(page,'Shared 1 current file(s)');
   await button(page,'Manage sharing');await visible(page,'support@example.test');await button(page,'Revoke');await visible(page,'Sharing revoked.');
   await button(page,'Save to Drive');await visible(page,'Saved to My Drive.');
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),'no horizontal overflow');
   assert.ok(await page.evaluate(()=>window.calls.some(x=>x.action==='share'&&x.target==='folder'&&x.email==='support@example.test')));
   await page.close();
  }
  const viewer=await browser.newPage();await viewer.setViewport({width:390,height:844});await viewer.goto(origin+'/mail/workspace/drive?recipient=1',{waitUntil:'networkidle0'});await visible(viewer,'Read-only until');
  assert.equal(await viewer.evaluate(()=>document.body.innerText.includes('New folder')),false);assert.equal(await viewer.evaluate(()=>document.body.innerText.includes('Manage sharing')),false);await viewer.close();
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
});
