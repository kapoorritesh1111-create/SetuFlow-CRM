import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const scanRoots = ['src/app', 'src/features', 'src/components', 'src/lib'];
const extensions = new Set(['.ts', '.tsx', '.js', '.jsx']);
const excluded = ['/app/(app)/workspace/', '/app/smc/'];
// Same exemptions as the product design contract: marketing uses display
// weights, but remains subject to color, radius, and tracking rules.
const marketing = [
  '/components/marketing/', '/app/solutions/', '/app/features/', '/app/compare/',
  '/app/resources/', '/app/roi-calculator/', '/app/trade-show-trial/',
  '/app/investors/', '/app/investor-overview/', '/app/preseed/', '/app/platform/',
];

// Include utility prefixes and modifiers in legacy keys: a former text
// color exception does not excuse a bg variant of the same literal.
export const designTokenRules = {
  arbitraryHexColor: /(?:[\w!:/-]+)?\[#[0-9a-fA-F]{3,8}\](?:\/[\w.[\]-]+)?/g,
  arbitraryRadius: /(?:[\w-]+:)*!?\brounded(?:-[trblse]{1,2})?-\[[^\]]+\]/g,
  arbitraryTracking: /(?:[\w-]+:)*!?-?\btracking-\[[^\]]+\]/g,
  bannedFontWeight: /(?:[\w-]+:)*!?\bfont-(?:black|extrabold)\b/g,
};

function* walk(root, relative) {
  for (const entry of readdirSync(path.join(root, relative), { withFileTypes: true })) {
    const file = relative + '/' + entry.name;
    if (excluded.some((part) => (file + '/').includes(part))) continue;
    if (entry.isDirectory()) yield* walk(root, file);
    else if (entry.isFile() && extensions.has(path.extname(entry.name))) yield file;
  }
}

export function scanDesignTokens(root = process.cwd()) {
  const rules = Object.keys(designTokenRules);
  const byFile = Object.fromEntries(rules.map((name) => [name, {}]));
  for (const relative of scanRoots.flatMap((dir) => [...walk(root, dir)]).sort()) {
    const source = readFileSync(path.join(root, relative), 'utf8');
    for (const name of rules) {
      if (name === 'bannedFontWeight' && marketing.some((part) => relative.includes(part))) continue;
      const counts = Object.create(null);
      for (const token of source.match(designTokenRules[name]) ?? []) {
        counts[token] = (counts[token] ?? 0) + 1;
      }
      if (Object.keys(counts).length) {
        byFile[name][relative] = Object.fromEntries(Object.entries(counts).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
      }
    }
  }
  return byFile;
}

export function excessDesignTokens(current, legacy) {
  return Object.entries(current).flatMap(([file, tokens]) =>
    Object.entries(tokens).flatMap(([token, count]) => {
      const allowed = legacy[file]?.[token] ?? 0;
      return count > allowed ? [{ file, token, count, allowed }] : [];
    })
  );
}
