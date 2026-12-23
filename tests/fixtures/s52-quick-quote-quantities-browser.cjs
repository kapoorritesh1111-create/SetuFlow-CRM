/* Local fixture; uses the actual Quick Quote component with synthetic engine prices. */
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { build } = require('esbuild');
const postcss = require('postcss');
const tailwind = require('tailwindcss');
const { chromium, devices, expect } = require('@playwright/test');
const { default: chromiumBinary } = require('@sparticuz/chromium');

const root = path.resolve(__dirname, '../..');
const result = {
  selling_price: { currency:'INR', unit_price:1.21170384, product_total:233695.26 },
  roll_weight: { finished_weight_kg:200.01, price_per_kg:1168.21 },
  smart_moq:{minimum_run_length_m:250},
  suggested_quantities: [
    { quantity:250000, unit_price:1.16, product_total:290000, finished_weight_kg:259.24, price_per_kg:1118.65 },
  ],
};
const actionStubs = `
export async function previewPackagingFramePricingV5({input}) {
  if (input.quantity===10000 && input.supply_form.endsWith('_roll')) return {ok:true, result:{roll_weight:{finished_weight_kg:2000000/192864.5}}};
  if (input.quantity<10000 && input.supply_form.endsWith('_roll')) return {ok:false, result:{smart_moq:{below_minimum:true,minimum_run_length_m:250,options:[{label:'Minimum order',quantity:30001,run_length_m:250,unit_price:1.9,product_total:57001.9,finished_weight_kg:31.11,price_per_kg:1832.27}]}}};
  if (!input.supply_form.endsWith('_roll')) return {ok:true, result:{selling_price:{currency:'INR',unit_price:2.5,product_total:input.quantity*2.5},roll_weight:{finished_weight_kg:22.1,price_per_kg:564}}};
  window.__engineQuantity = input.quantity;
  return {ok:true, result:${JSON.stringify(result)}};
}
export async function saveQuickQuoteEstimate({items}) { window.__estimate = JSON.parse(JSON.stringify(items)); return {ok:true,id:'fixture-estimate'} }
export async function listQuickQuoteEstimates(){return {ok:true,estimates:[{id:'fixture-estimate',label:'Call estimate',items:window.__estimate,updated_at:'2026-12-09'}]}}
export async function convertQuickQuoteDraft(){throw Error('Fixture does not convert or mutate any data')}
export async function previewPackagingPricingV5(){throw Error('Not used')}
export async function previewStarkLabelQuote(){throw Error('Not used')}
export async function findQuickQuoteCustomer(){throw Error('Not used')}
`;

async function run() {
  process.chdir(root);
  const tokens = fs.readFileSync('src/app/design-tokens.css','utf8');
  const globalCss = fs.readFileSync('src/app/globals.css','utf8').replace("@import './design-tokens.css';",tokens);
  const {css} = await postcss([tailwind({config:'./tailwind.config.ts'})]).process(globalCss,{from:'src/app/globals.css'});
  const bundle = await build({
    absWorkingDir:root,bundle:true,write:false,jsx:'automatic',format:'iife',
    define:{'process.env.NODE_ENV':'"production"'},
    stdin:{resolveDir:root,loader:'tsx',contents:`
      import {createRoot} from 'react-dom/client';
      import QuickQuoteWorkbench from './src/features/quotes/components/quick-quote-workbench';
      const templates = [{id:'roll',family_id:'roll-family',name:'Three Side Seal Roll',supply_form:'three_side_seal_roll',constructions:[{id:'r',name:'Roll laminate'}]},{id:'center-roll',family_id:'center-roll-family',name:'Center Seal Roll',supply_form:'center_seal_roll',constructions:[{id:'c',name:'Center roll laminate'}]},{id:'pouch',family_id:'pouch-family',name:'Three Side Seal Pouch',supply_form:'three_side_seal_pouch',constructions:[{id:'p',name:'Pouch laminate'}]}];
      createRoot(document.getElementById('app')!).render(<QuickQuoteWorkbench sup={{}} frame={{templates}} manualFamilies={[]} starkSalesQuote />);
    `},
    plugins:[{name:'mock-server-actions',setup(plugin) {
      plugin.onResolve({filter:/^@\/features\/(quotes|packaging)\/server\//},()=>({path:'quick-quote-actions',namespace:'fixture'}));
      plugin.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:actionStubs,loader:'js'}));
    }}],
  });
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE_PATH||await chromiumBinary.executablePath(),headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
  try {
    for(const [device,profile,mobile] of [['Desktop',{viewport:{width:1440,height:900}},false],['iPhone 13',devices['iPhone 13'],true],['Pixel 7',devices['Pixel 7'],true]]) {
      const context=await browser.newContext(profile);
      try {
        const page=await context.newPage();
        await page.setContent('<!doctype html><html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1"><div id="app"></div></html>');
        await page.addStyleTag({content:css});
        await page.addScriptTag({content:bundle.outputFiles[0].text});
        await page.getByRole('button',{name:'Three Side Seal Roll'}).click();
        const qty=page.getByRole('textbox',{name:/Requested quantity/});
        const calculate=page.getByRole('button',{name:'Calculate All Valid Prices'});
        await qty.fill('200');
        await calculate.click();
        const offers=mobile?page.getByLabel('Mobile quantity price comparison'):page.getByRole('table');
        await expect(offers.getByText(/200\.01 kg/)).toBeVisible();
        await expect(offers.getByText(/1,92,865/)).toBeVisible();
        await expect(offers.getByText(/1,168\.21/)).toBeVisible();
        await expect(offers.getByText(/₹1\.21/)).toBeVisible();
        await expect(offers.getByText(/₹1\.16/)).toBeVisible();
        const basis=page.getByLabel('Quote customer by');
        await expect(basis).toHaveValue('kg');
        await basis.selectOption('pcs');
        await expect(offers.getByText(/259\.24 kg/)).toBeVisible();
        await expect(offers.getByText(/2,50,000/)).toBeVisible();
        await expect(offers.getByText('Requested',{exact:true})).toBeVisible();
        if(!mobile) {
          await expect(offers.getByRole('columnheader',{name:'Total weight (kg)'})).toBeVisible();
          await expect(offers.getByRole('columnheader',{name:'Est. output (units)'})).toBeVisible();
          await expect(offers.getByRole('columnheader',{name:'Rate per kg'})).toBeVisible();
          await expect(offers.getByRole('columnheader',{name:'Unit price',exact:true})).toHaveCount(0);
        }
        assert.equal(await page.evaluate(()=>window.__engineQuantity),192865);
        await page.getByRole('button',{name:'Add Selected Price to Internal Basket'}).click();
        const summary=page.getByText(/Total weight: 200\.01 kg · Est\. output: 1,92,865 units/);
        await expect(summary).toBeVisible();
        await page.getByRole('button',{name:'Save Estimate',exact:true}).click();
        await expect(page.getByRole('status').filter({hasText:'Internal estimate saved securely.'})).toBeVisible();
        const saved=await page.evaluate(()=>window.__estimate[0]);
        assert.equal(saved.quantity,192865);
        assert.equal(saved.input.quantity,192865);
        assert.equal(saved.input.customer_quote_unit,'pcs');
        assert.equal(saved.price,result.selling_price.unit_price);
        assert.deepEqual(saved.rollDisplay,{weightKg:200.01,ratePerKg:1168.21});
        await page.getByRole('button',{name:'Remove',exact:true}).click();
        await page.getByRole('button',{name:'Resume Estimate',exact:true}).click();
        await page.getByRole('button',{name:/Call estimate · /}).click();
        await expect(summary).toBeVisible();
        await expect(page.getByText('Quote by: Pieces (roll repeats)')).toBeVisible();
        await qty.fill('1');
        await calculate.click();
        await expect(offers.getByText('Minimum order',{exact:true})).toBeVisible();
        await expect(offers.getByText(/31\.11 kg/)).toBeVisible();
        await expect(offers.getByText(/30,001/)).toBeVisible();
        await expect(offers.getByText(/1,832\.27/)).toBeVisible();
        await page.getByRole('button',{name:'Center Seal Roll'}).click();
        await page.getByLabel(/Choose one quantity unit/).selectOption('pcs');
        await qty.fill('192865');
        await calculate.click();
        await expect(basis).toHaveValue('kg');
        await expect(offers.getByText(/₹1\.16/)).toBeVisible();
        assert.equal(await page.evaluate(()=>window.__engineQuantity),192865);
        await page.getByRole('button',{name:'Add Selected Price to Internal Basket'}).click();
        await page.getByRole('button',{name:'Save Estimate',exact:true}).click();
        await expect(page.getByText('Quote by: Kilograms (kg)')).toBeVisible();
        const kg=await page.evaluate(()=>window.__estimate[1]);
        assert.equal(kg.input.customer_quote_unit,'kg');
        assert.equal(kg.input.quantity,192865);
        await page.getByRole('button',{name:'Three Side Seal Pouch'}).click();
        const pouchWidth=page.getByLabel('Finished pouch width (mm)',{exact:true});
        const pouchHeight=page.getByLabel('Finished pouch height (mm)',{exact:true});
        await expect(pouchWidth).toHaveValue('');
        await expect(pouchHeight).toHaveValue('');
        await calculate.click();
        await expect(page.getByRole('alert')).toContainText('Enter the finished pouch width and height');
        await pouchWidth.fill('110');
        await pouchHeight.fill('170');
        await calculate.click();
        if(!mobile) await expect(offers.getByRole('columnheader',{name:'Quantity (pcs)'})).toBeVisible();
        else await expect(offers.getByText(/5,000 pcs/)).toBeVisible();
        await expect(offers.getByText(/22\.1 kg/)).toHaveCount(0);
        await expect(basis).toHaveCount(0);
        console.log(`${device}: requested roll, alternative, MOQ, estimate save/resume, governed engine input and piece-priced pouch passed`);
      } finally { await context.close(); }
    }
  } finally { await browser.close(); }
}
run().catch(e=>{console.error(e);process.exitCode=1;});
