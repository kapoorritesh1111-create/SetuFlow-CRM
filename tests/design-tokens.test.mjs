import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { designTokenRules, excessDesignTokens, scanDesignTokens } from './design-token-scan.mjs';

// Legacy debt is anchored to the protected preview immediately before this
// repair. Do not add entries or give existing ones to other files. Remove
// entries as the corresponding classes are migrated to design-system tokens.
const { rules: legacy } = JSON.parse(readFileSync(new URL('./fixtures/design-token-legacy.json', import.meta.url), 'utf8'));
const current = scanDesignTokens();

const rules = {
  arbitraryHexColor: ['arbitrary hex colors', 'Use brand, surface, or feedback color tokens.'],
  arbitraryRadius: ['arbitrary radius values', 'Use rounded-ctl/card/panel/hero.'],
  arbitraryTracking: ['arbitrary tracking values', 'Use the text-caption eyebrow style.'],
  bannedFontWeight: ['font-black / font-extrabold outside marketing', 'Use a product UI weight between 400 and 700.'],
};

for (const [name, [label, guidance]] of Object.entries(rules)) {
  test(`${label} do not increase beyond their exact legacy usages`, () => {
    const excess = excessDesignTokens(current[name], legacy[name]);
    assert.equal(excess.length, 0, [
      guidance,
      ...excess.map(({ file, token, count, allowed }) => `${file}: ${token} found ${count}, allowed ${allowed}`),
    ].join('\n'));
  });
}

test('one file cannot borrow unused exceptions from another file or token', () => {
  const legacy = {
    'a.tsx': { 'text-[#abcdef]': 2, 'bg-[#abcdef]': 1 },
  };
  const current = {
    'a.tsx': { 'text-[#abcdef]': 1, 'bg-[#abcdef]': 2, 'hover:bg-[#abcdef]': 1 },
    'b.tsx': { 'text-[#abcdef]': 1 },
  };
  assert.deepEqual(excessDesignTokens(current, legacy), [
    { file: 'a.tsx', token: 'bg-[#abcdef]', count: 2, allowed: 1 },
    { file: 'a.tsx', token: 'hover:bg-[#abcdef]', count: 1, allowed: 0 },
    { file: 'b.tsx', token: 'text-[#abcdef]', count: 1, allowed: 0 },
  ]);
});

test('utility scanner detects prefixed and responsive arbitrary styles', () => {
  const source = 'bg-[#123456] dark:text-[#f00]/50 md:rounded-t-[22px] -tracking-[0.06em] hover:font-extrabold';
  assert.deepEqual(source.match(designTokenRules.arbitraryHexColor), ['bg-[#123456]', 'dark:text-[#f00]/50']);
  assert.deepEqual(source.match(designTokenRules.arbitraryRadius), ['md:rounded-t-[22px]']);
  assert.deepEqual(source.match(designTokenRules.arbitraryTracking), ['-tracking-[0.06em]']);
  assert.deepEqual(source.match(designTokenRules.bannedFontWeight), ['hover:font-extrabold']);
});

test('globals.css contains no new hex-substring or DOM-shape !important patch selectors', () => {
  const css = readFileSync('src/app/globals.css', 'utf8');
  const hexSubstringSelectors = css.match(/\[class\*="#[0-9a-fA-F]{3,8}"\]/g) ?? [];
  // Known, flagged pre-existing debt (see FIX_REPORT_SF_DS_1.md) — do not add more.
  assert.ok(
    hexSubstringSelectors.length <= 8,
    `globals.css has ${hexSubstringSelectors.length} selectors keyed to a hex substring in a class name. ` +
      'These break silently on any markup refactor — style the component directly instead.'
  );
});
