/* Run locally: node tests/fixtures/s52-guru-contrast-browser.cjs
   Uses the actual Guru components and generated Tailwind CSS; all API data is synthetic. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const postcss = require('postcss');
const tailwind = require('tailwindcss');
const { build } = require('esbuild');
const { chromium, devices, expect } = require('@playwright/test');
const { default: chromiumBinary } = require('@sparticuz/chromium');

const root = path.resolve(__dirname, '../..');
const question = 'Price for stand up 169 x 240 mm';
const answer = 'Stand Up Pouches are priced per piece. Use Quick Quote for the exact price.';
const mockNavigation = `export const useRouter=()=>({push(){},replace(){},refresh(){}});
export const useSearchParams=()=>new URLSearchParams(); export const usePathname=()=>'/dashboard';`;

function contrast(foreground, background) {
  const luminance = (color) => color.match(/[\d.]+/g).slice(0, 3).reduce((sum, value, index) => {
    const s = Number(value) / 255;
    return sum + (s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4) * [0.2126, 0.7152, 0.0722][index];
  }, 0);
  const [dark, light] = [luminance(foreground), luminance(background)].sort((a, b) => a - b);
  return (light + 0.05) / (dark + 0.05);
}

async function colors(locator, pseudo) {
  return locator.evaluate((element, pseudo) => {
    const root = getComputedStyle(element);
    const { color, opacity } = pseudo ? getComputedStyle(element, pseudo) : root;
    let painted = element;
    while (painted && getComputedStyle(painted).backgroundColor === 'rgba(0, 0, 0, 0)') painted = painted.parentElement;
    return { color, opacity, background: getComputedStyle(painted).backgroundColor, width: element.getBoundingClientRect().width, height: element.getBoundingClientRect().height };
  }, pseudo);
}

async function run() {
  process.chdir(root);
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 's52-guru-contrast-'));
  let browser;
  try {
    const tokens = fs.readFileSync('src/app/design-tokens.css', 'utf8');
    const globalCss = fs.readFileSync('src/app/globals.css', 'utf8').replace("@import './design-tokens.css';", tokens);
    const { css } = await postcss([tailwind({ config: './tailwind.config.ts' })]).process(globalCss, { from: 'src/app/globals.css' });
    const bundle = await build({
      absWorkingDir: root, bundle: true, write: false, jsx: 'automatic', format: 'iife',
      define: { 'process.env.NODE_ENV': '"production"' },
      stdin: { resolveDir: root, loader: 'tsx', contents: `
        import { createRoot } from 'react-dom/client';
        import { SetuGuruWidget } from './src/features/setu-guru/setu-guru-widget';
        import MobileGuruPage from './src/app/(mobile)/mobile/guru/page';
        const root = createRoot(document.getElementById('app')!);
        root.render((window as any).mobile ? <MobileGuruPage /> : <SetuGuruWidget pathname="/dashboard" routeTitle="Dashboard" roleLabel="Owner" organizationName="Stark Packmate" />);` },
      plugins: [{ name: 'next-ui-fixture', setup(plugin) {
        plugin.onResolve({ filter: /^next\/(navigation|image)$/ }, ({ path }) => ({ path, namespace: 'fixtures' }));
        plugin.onLoad({ filter: /.*/, namespace: 'fixtures' }, ({ path }) => ({
          resolveDir: root, loader: 'jsx', contents: path === 'next/image'
            ? 'export default function Image({priority, ...props}) { return <img {...props} /> }' : mockNavigation,
        }));
      } }],
    });
    const index = path.join(temp, 'index.html');
    fs.writeFileSync(index, '<!doctype html><html lang="en"><meta name="viewport" content="width=device-width, initial-scale=1"><body><div id="app"></div></body></html>');
    browser = await chromium.launch({
      executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || await chromiumBinary.executablePath(),
      headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'],
    });

    for (const [device, profile, mobile] of [
      ['Desktop', { viewport: { width: 1440, height: 900 } }, false],
      ['Tablet', { viewport: { width: 820, height: 1180 }, hasTouch: true }, false],
      ['iPhone 13 emulation', devices['iPhone 13'], true],
      ['Pixel 7 emulation', devices['Pixel 7'], true],
    ]) {
      for (const theme of ['light', 'dark']) {
        // Force the app-selected theme opposite to the OS preference, as users can.
        const context = await browser.newContext({ ...profile, colorScheme: theme === 'dark' ? 'light' : 'dark' });
        try {
          const page = await context.newPage();
          await page.goto('file://' + index);
          await page.evaluate(({ mobile, theme, answer }) => {
            document.documentElement.classList.toggle('dark', theme === 'dark');
            document.documentElement.style.colorScheme = theme;
            window.mobile = mobile;
            window.fetch = async (endpoint) => {
              const url = String(endpoint);
              if (url.endsWith('/health')) return new Response(null, { status: 200 });
              if (url.endsWith('/learning')) return Response.json({ enabled: true, canTeach: false });
              if (url.endsWith('/learning/query')) return Response.json({
                answer, citation: { title: 'Fixture', version: 1, source: 'stark_commercial' }, href: '/quick-quote',
              });
              throw Error('Unmocked route: ' + url);
            };
          }, { mobile, theme, answer });
          await page.addStyleTag({ content: css });
          await page.addScriptTag({ content: bundle.outputFiles[0].text });
          if (!mobile) await page.getByRole('button', { name: 'Toggle Setu Guru' }).click();
          const input = page.getByRole('textbox', { name: 'Ask Setu Guru' });
          const send = page.getByRole('button', { name: 'Send message' });
          await expect(input).toBeVisible();
          const placeholder = await colors(input, '::placeholder');
          assert.equal(placeholder.opacity, '1', 'Placeholder must not be faded by the browser');
          const placeholderRatio = contrast(placeholder.color, placeholder.background);
          assert.ok(placeholderRatio >= 4.5, 'Insufficient placeholder contrast');
          await input.fill(question);
          await expect(input).toHaveValue(question);
          await expect(send).toBeEnabled();
          const typed = await colors(input);
          const icon = await colors(send);
          const inputRatio = contrast(typed.color, typed.background);
          const iconRatio = contrast(icon.color, icon.background);
          assert.ok(inputRatio >= 4.5, 'Insufficient typed text contrast');
          assert.ok(iconRatio >= 4.5, 'Insufficient send icon contrast');
          assert.ok(icon.width >= 44 && icon.height >= 44, 'Send target must be at least 44px square');
          await send.click();
          await expect(page.getByText(answer)).toBeVisible();
          const quickQuote = page.getByRole('link', { name: 'Open Quick Quote', exact: true });
          await expect(quickQuote).toBeVisible();
          await expect(quickQuote).toHaveAttribute('href', '/quick-quote');
          const link = await colors(quickQuote);
          const linkRatio = contrast(link.color, link.background);
          assert.ok(linkRatio >= 4.5 && link.height >= 44, 'Insufficient answer link contrast or target size');
          console.log(`PASS ${device} ${theme}: typed ${inputRatio.toFixed(2)}:1, placeholder ${placeholderRatio.toFixed(2)}:1, send ${iconRatio.toFixed(2)}:1, Quick Quote ${linkRatio.toFixed(2)}:1.`);
          if (process.env.GURU_CONTRAST_SCREENSHOTS) {
            const destination = process.env.GURU_CONTRAST_SCREENSHOTS;
            fs.mkdirSync(destination, { recursive: true });
            await input.fill('Where can I find meetings due?');
            await page.screenshot({ path: path.join(destination, `${device.replace(/\W+/g, '-')}-${theme}.png`) });
          }
        } finally { await context.close(); }
      }
    }
  } finally {
    await browser?.close();
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

run().catch((error) => { console.error(error); process.exitCode = 1; });
