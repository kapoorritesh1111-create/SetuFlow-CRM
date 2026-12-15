const path=require('node:path');const fs=require('node:fs');const assert=require('node:assert/strict');
const cwd=process.cwd();const esbuild=require(path.join(cwd,'node_modules/esbuild'));const {chromium}=require(path.join(cwd,'node_modules/playwright'));
const app=path.join(cwd,'src/features/quotes/components/quick-quote-workbench.tsx');
const stubs={
 'quick-quote-conversion-actions':['convertQuickQuoteDraft'],
 'quick-quote-estimate-actions':['findQuickQuoteCustomer','listQuickQuoteEstimates','saveQuickQuoteEstimate'],
 'pricing-v5-actions':['previewPackagingPricingV5'],
 'pricing-v5-frame-actions':['previewPackagingFramePricingV5'],
 'stark-label-quote-actions':['previewStarkLabelQuote'],
};
(async()=>{
const code=await esbuild.build({absWorkingDir:cwd,stdin:{loader:'tsx',resolveDir:cwd,contents:`
import React from 'react'; import {createRoot} from 'react-dom/client'; import Workbench from '${app}';
const sup={families:[{id:'sup',name:'Stand-Up Pouch'}],templates:[{id:'s'}],sizes:[{id:'size',name:'Standard',allowed_pe_microns:[60,95,120]}],constructions:[{id:'w120',name:'Glossy clear window PE120',pe_micron:120,structure_label:'12µ PET / 120µ PE'},{id:'w95',name:'Glossy clear window PE95',pe_micron:95,structure_label:'12µ PET / 95µ PE'}]};
const c=[{id:'c',name:'Approved stack'}]; const template=(f:string,label:string)=>({id:f,supply_form:f,family_id:f,supply_label:label,constructions:c,unavailable_constructions:f==='three_side_seal_pouch'?[{id:'foil',name:'Four-layer foil 60 PE'}]:[]});
createRoot(document.getElementById('root')!).render(<Workbench sup={sup} frame={{templates:[template('center_seal_pouch','Center Seal Pouch'),template('three_side_seal_pouch','3SS Pouch'),template('center_seal_roll','Center Seal Roll'),template('three_side_seal_roll','3SS Roll')]}} manualFamilies={[]} starkSalesQuote/>);
`},bundle:true,write:false,jsx:'automatic',platform:'browser',plugins:[{name:'synthetic server ports',setup(b){
b.onResolve({filter:/^@\/features\/.+\/server\//},args=>({path:args.path,namespace:'fixture-server'}));
b.onLoad({filter:/.*/,namespace:'fixture-server'},args=>{const names=stubs[args.path.split('/').at(-1)]||[];return {contents:names.map(n=>`export async function ${n}(...args){globalThis.lastCall={method:'${n}',args};return {ok:false,error:'Fixture response; no live request'};}`).join('\n')}});
}}]});
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE || undefined,headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--single-process']});
try{
const page=await browser.newPage();
for(const viewport of [{width:390,height:844},{width:1440,height:900}]){
 await page.setViewportSize(viewport); let errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.setContent('<div id="root"></div>');await page.addScriptTag({content:code.outputFiles[0].text});
 await page.getByRole('button',{name:'Center Seal Pouch',exact:true}).click();assert.equal(await page.getByLabel('Finished pouch width (mm)',{exact:true}).inputValue(),'150');await page.getByLabel('Finished pouch width (mm)',{exact:true}).fill('128');
 await page.getByLabel('Finished pouch height (mm)',{exact:true}).fill('186');
 await page.getByRole('button',{name:'Calculate All Valid Prices'}).click();
 await page.waitForFunction(()=>globalThis.lastCall?.args[0]?.input?.supply_form==='center_seal_pouch');
 assert.deepEqual(await page.evaluate(()=>[globalThis.lastCall.args[0].input.width_mm,globalThis.lastCall.args[0].input.height_mm]),[128,186]);
 await page.getByRole('button',{name:'Center Seal Roll',exact:true}).click();await page.getByLabel('Open web width (mm)',{exact:true}).fill('276');await page.getByLabel('Repeat length (mm)',{exact:true}).fill('186');const unit=page.getByLabel('Choose one quantity unit: estimated pieces or kilograms');assert.equal(await unit.inputValue(),'kg');await unit.selectOption('pcs');assert.equal(await unit.inputValue(),'pcs');assert.equal(await unit.count(),1);
 await page.getByRole('button',{name:'3SS Roll',exact:true}).click();assert.equal(await page.getByRole('img',{name:/Book-fold laminate opened flat/}).count(),1);
 await page.getByRole('button',{name:'3SS Pouch',exact:true}).click();assert.equal(await page.getByLabel('Finished pouch width (mm)',{exact:true}).inputValue(),'');assert.equal(await page.getByRole('img',{name:/Book-fold laminate opened flat/}).count(),0); const disabled=page.locator('option[value=foil]');assert.equal(await disabled.count(),1);assert.equal(await disabled.evaluate(option=>option.disabled),true);assert.equal(await page.locator('label').filter({hasText:/^Construction/}).locator('select').inputValue(),'c');
 await page.getByRole('button',{name:'Center Seal Pouch',exact:true}).click();assert.equal(await page.getByLabel('Finished pouch width (mm)',{exact:true}).inputValue(),'128');
 await page.getByRole('button',{name:'Stand-Up Pouch',exact:true}).click();assert.equal(await page.getByText('Custom size',{exact:true}).count(),0);
 const selector=page.locator('label').filter({hasText:/^Construction/}).locator('select');await selector.locator('option').first().waitFor({state:'attached'});const choices=await selector.locator('option').allTextContents();assert.deepEqual(choices,['Glossy clear window · 12µ PET / 95µ PE','Glossy clear window · 12µ PET / 120µ PE']);
 assert.deepEqual(errors,[]);console.log('PASS real Quick Quote component, fixture-only server calls at', viewport.width);await page.goto('about:blank');
}
}finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
