import fs from 'node:fs';
import { createHash } from 'node:crypto';

const read = (path) => fs.readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
const digest = (value) => createHash('sha256').update(value).digest('hex');
const visualSurface = (html) => html
  .replace(/<script\b[\s\S]*?<\/script>/gi, '')
  .replace(/\s+/g, ' ')
  .trim();

// The original comparison shell is archived in tests/fixtures/pricing. The
// legacy address was deliberately redirected to the premium owner review in
// 27fee719. Lock that live visual surface and keep the compatibility page intact.
const guard = [
  ['public/pricing-v5-review.html', (value) => value, '81a6d53e598f9a7b22d6470a95d620591da44c565ef3725ad9e8cea47ffbf511'],
  ['public/pricing-v5-review-premium.html', visualSurface, 'e053d021ccc63adb63714d02be959cc930c22dde13b20dd7bcac0b05efb937c2'],
  ['public/pricing-v5-review-premium.css', (value) => value, '6a8e89186634365f92ca9d36f5f828217b5964839973e970550d88966d47a99e'],
];
let failed = false;
for (const [path, normalize, expected] of guard) {
  const actual = digest(normalize(read(path)));
  if (actual === expected) continue;
  console.error(`Pricing v5 review UI lock failed: ${path} changed (${actual}).`);
  failed = true;
}
if (failed) {
  console.error('Review visual or compatibility changes against the approved owner workspace before updating the lock.');
  process.exitCode = 1;
} else {
  console.log('Pricing v5 review UI lock passed. Compatibility page and premium visual baseline are unchanged.');
}
