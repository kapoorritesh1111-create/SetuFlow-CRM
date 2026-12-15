import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  sortStarkConstructionOptions, starkSupConstructionLabel,
} from '../../src/features/quotes/components/stark-quick-quote-constructions';
import { resolveFrameFamilyGeometryV5 } from '../../src/lib/packaging-pricing-v5/frame-family-geometry';

test('Stark Quick Quote sorts only PE variants of the same published stack and form', () => {
  const options = [
    { id: 'p120', name: '2 layer - 12 PET + 120 PE - Pouch form' },
    { id: 'r120', name: '2 layer - 12 PET + 120 PE - Roll form' },
    { id: 'p95', name: '2 layer - 12 PET + 95 PE - Pouch form' },
    { id: 'r95', name: '2 layer - 12 PET + 95 PE - Roll form' },
    { id: 'foil', name: '4 layer - 18 BOPP + 12 PET + 9 Al foil + 60 PE - Pouch form' },
    { id: 'plain', name: 'Unknown approved construction' },
  ];
  assert.deepEqual(sortStarkConstructionOptions(options).map(o=>o.id), ['p95','r95','p120','r120','foil','plain']);
  assert.equal(options[0].id, 'p120');
});

test('SUP dropdown keeps the descriptive catalog text and adds resolved layers without duplicating the PE gauge', () => {
  const structure_label = '18µ Matt BOPP / 12µ Clear PET / 60µ PE';
  assert.equal(starkSupConstructionLabel({name:'Matte finish with frosted window · PE60',structure_label}), `Matte finish with frosted window · ${structure_label}`);
  assert.equal(starkSupConstructionLabel({name:`Matte finish with frosted window · ${structure_label}`,structure_label}),`Matte finish with frosted window · ${structure_label}`);
  assert.equal(starkSupConstructionLabel({name:'Approved catalog label',structure_label:null}),'Approved catalog label');
});

test('the real Quick Quote component labels Center Seal and 3SS pouch fields as finished, keeping open roll inputs distinct', () => {
  const path = new URL('../../src/features/quotes/components/quick-quote-workbench.tsx', import.meta.url);
  const ui = readFileSync(path, 'utf8');
  assert.match(ui,/isFramePouch=isThreeSideSealPouch\|\|isCenterSealPouch/);
  assert.match(ui,/isFramePouch\?'Finished pouch width \(mm\)'/);
  assert.match(ui,/isFramePouch\?'Finished pouch height \(mm\)'/);
  assert.match(ui,/isThreeSideSealRoll\?'Open web width, book fold \(mm\)'/);
  assert.match(ui,/isFrameRoll\?'Repeat length \(mm\)'/);
  assert.match(ui,/isThreeSideSealRoll\?<figure/);
  assert.match(ui,/isCenterSealPouch\?centerSealWidth:defaultWidth/);
  assert.match(ui,/isCenterSealPouch\?centerSealHeight:defaultHeight/);
  assert.match(ui,/choose one quantity unit/i);
  assert.match(ui,/chosen\.kind==='sup'&&!starkSalesQuote\?<label[^\n]+Custom size/);
  assert.match(ui,/starkSalesQuote&&chosen\.kind==='sup'\?starkSupConstructionLabel\(c\)/);
});

test('Akshay confirmed material footprint for the exact Center Seal fixture, not the universal freight or process run', () => {
  const g=resolveFrameFamilyGeometryV5('center_seal_pouch',150,220);
  assert.deepEqual([g.open_laminate_width_mm,g.across,g.along,g.units_per_frame],[320,2,5,10]);
  const confirmedFilmRunMm=g.along*g.repeat_length_mm;
  assert.equal(confirmedFilmRunMm,1100);
  assert.equal(5000/g.units_per_frame * confirmedFilmRunMm/1000,550);
  const confirmedWidths=[760,670,595];
  assert.deepEqual(confirmedWidths.map(w=>w*confirmedFilmRunMm/1e6),[.836,.737,.6545]);
  assert.equal(g.material_run_mm_per_frame,1120,'unconfirmed process/MOQ engine policy remains unchanged');
});

test('Akshay’s 30 kg 3SS roll example keeps 150 mm as open width and does not apply pouching', () => {
  // Screenshot: 150 mm open web, 220 mm repeat, 12 µm PET / 120 µm PE,
  // CMYK + White, 30 kg requested. Do not infer its price from the screenshot.
  const g = resolveFrameFamilyGeometryV5('three_side_seal_roll', 150, 220);
  assert.deepEqual(
    [g.open_laminate_width_mm, g.repeat_length_mm, g.across, g.along, g.units_per_frame, g.apply_pouching],
    [150, 220, 4, 5, 20, false],
  );
  const occupiedMetresPerFrame = g.along * g.repeat_length_mm / 1000;
  assert.equal(occupiedMetresPerFrame, 1.1);
  // Worksheet 3SS ROLL FORM!B27:B39: 12 PET, 120 PE, print, one lamination.
  const gsm = 16.8 + 111 + 4 + 2;
  const kgPerFrame = (gsm * g.open_laminate_width_mm * g.repeat_length_mm / 1e9) * g.units_per_frame;
  const frames = Math.ceil(30 / kgPerFrame);
  assert.equal(frames, 340);
  assert.equal(Number((frames * occupiedMetresPerFrame).toFixed(1)), 374);
  assert.equal(Number((frames * g.material_run_mm_per_frame / 1000).toFixed(1)), 380.8);
  assert.equal(Number((250 * kgPerFrame).toFixed(3)), 22.077);
  // The sheet's 250-frame tier is not the calculator's 250-running-metre guard.
  assert.notEqual(250 * occupiedMetresPerFrame, 250);
});

test('approved frame rows missing costing data stay visible but cannot feed quote calculations', () => {
  const sales = readFileSync(new URL('../../src/lib/packaging-pricing-v5/frame-sales-options.ts', import.meta.url),'utf8');
  const ui = readFileSync(new URL('../../src/features/quotes/components/quick-quote-workbench.tsx', import.meta.url),'utf8');
  assert.match(sales,/resolved\.validation_errors\.length[\s\S]*?unavailableConstructions\.push\(\{id:item\.id,name:item\.name\}\);[\s\S]*?continue;/);
  assert.match(ui,/construction=constructions\.find/);
  assert.match(ui,/displayedConstructions\.map[\s\S]*?disabled=\{c\.unavailable===true\}/);
});
