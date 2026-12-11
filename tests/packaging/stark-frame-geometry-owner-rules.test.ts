import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveFrameFamilyGeometryV5 } from '../../src/lib/packaging-pricing-v5/frame-family-geometry';

// Akshay: Center Seal roll takes open width as entered.
test('Center Seal roll uses entered open width and repeat', () => {
  const g = resolveFrameFamilyGeometryV5('center_seal_roll', 300, 200);
  assert.equal(g.open_laminate_width_mm, 300);
  assert.equal(g.repeat_length_mm, 200);
  assert.equal(g.units_per_frame, 10);
  assert.equal(g.apply_pouching, false);
});

// Akshay: Center Seal pouch takes finished width and height; adds 20 mm for the fin seal.
test('Center Seal pouch 200 x 300 converts to 420 open web and three ups', () => {
  const g = resolveFrameFamilyGeometryV5('center_seal_pouch', 200, 300);
  assert.equal(g.open_laminate_width_mm, 420);
  assert.equal(g.repeat_length_mm, 300);
  assert.equal(g.across, 1);
  assert.equal(g.along, 3);
  assert.equal(g.units_per_frame, 3);
  assert.equal(g.apply_pouching, true);
});
test('Center Seal pouch over-capacity width cannot return a valid frame yield', () => {
  const g = resolveFrameFamilyGeometryV5('center_seal_pouch', 370, 200);
  assert.equal(g.open_laminate_width_mm, 760);
  assert.equal(g.across, 0);
  assert.equal(g.units_per_frame, 0);
});

test('3SS pouch converts finished 210 x 270 dimensions into approved production geometry', () => {
  const g = resolveFrameFamilyGeometryV5('three_side_seal_pouch', 210, 270);
  assert.equal(g.open_laminate_width_mm, 552);
  assert.equal(g.repeat_length_mm, 210);
  assert.equal(g.across, 1);
  assert.equal(g.along, 5);
  assert.equal(g.units_per_frame, 5);
  assert.equal(g.apply_pouching, true);
});
test('3SS pouch also matches approved workbook 85 x 135 example', () => {
  const g = resolveFrameFamilyGeometryV5('three_side_seal_pouch', 85, 135);
  assert.equal(g.open_laminate_width_mm, 282);
  assert.equal(g.repeat_length_mm, 85);
  assert.equal(g.across, 2);
  assert.equal(g.along, 13);
  assert.equal(g.units_per_frame, 26);
});

test('3SS roll uses entered open width and repeat length', () => {
  const g = resolveFrameFamilyGeometryV5('three_side_seal_roll', 150, 220);
  assert.equal(g.open_laminate_width_mm, 150);
  assert.equal(g.repeat_length_mm, 220);
  assert.equal(g.across, 4);
  assert.equal(g.along, 5);
  assert.equal(g.units_per_frame, 20);
  assert.equal(g.apply_pouching, false);
});

test('both roll forms preserve entered open width', () => {
  for (const form of ['center_seal_roll', 'three_side_seal_roll'] as const) {
    const g = resolveFrameFamilyGeometryV5(form, 300, 200);
    assert.equal(g.open_laminate_width_mm, 300, form);
    assert.equal(g.repeat_length_mm, 200, form);
    assert.equal(g.across, 2, form);
    assert.equal(g.along, 5, form);
    assert.equal(g.units_per_frame, 10, form);
  }
});

test('3SS pouch: finished 110 × 170 yields 352 × 110 laminate and 20 pouches per frame', () => {
  const g = resolveFrameFamilyGeometryV5('three_side_seal_pouch', 110, 170, 740, 1120);
  assert.deepEqual(
    [g.open_laminate_width_mm, g.repeat_length_mm, g.across, g.along, g.units_per_frame],
    [352, 110, 2, 10, 20],
  );
});
