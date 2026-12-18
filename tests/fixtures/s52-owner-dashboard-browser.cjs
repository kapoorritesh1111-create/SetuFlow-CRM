/* Local-only interaction check. Uses production React views, synthetic metrics and a fixture permission context.
   No database, hosted sign-in, shell access, customer details, or actions beyond localhost. */
const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { build } = require('esbuild');
const { chromium, devices, expect } = require('@playwright/test');
const root = path.resolve(__dirname, '../..');

async function main() {
  const dir = mkdtempSync(path.join(tmpdir(), 'setu-owner-dashboard-'));
  let server, browser;
  try {
    const input = path.join(dir, 'input.css');
    const output = path.join(dir, 'owner.css');
    writeFileSync(input, '@tailwind base; @tailwind components; @tailwind utilities;');
    execFileSync(process.execPath, [
      path.join(root, 'node_modules/tailwindcss/lib/cli.js'), '-i', input, '-o', output,
      '--config', path.join(root, 'tailwind.config.ts'),
      '--content', path.join(root, 'src/features/packaging-intelligence/components/packaging-owner-dashboard*.tsx'),
    ], { cwd: root, stdio: 'pipe' });
    const css = readFileSync(path.join(root, 'src/app/design-tokens.css'), 'utf8') + readFileSync(output, 'utf8');
    const fixture = await build({
      absWorkingDir: root, bundle: true, jsx: 'automatic', write: false, format: 'iife',
      define: { 'process.env.NODE_ENV': '"production"' },
      plugins: [{ name: 'link-fixture', setup(p) {
        p.onResolve({ filter: /^next\/link$/ }, () => ({ path: 'link', namespace: 'fixture' }));
        p.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ resolveDir: root, loader: 'jsx',
          contents: 'export default function Link({prefetch, ...props}) { return <a {...props} /> }' }));
      } }],
      stdin: { resolveDir: root, loader: 'tsx', contents: `
        import { createRoot } from 'react-dom/client';
        import { PackagingOwnerDashboardPeriod } from '@/features/packaging-intelligence/components/packaging-owner-dashboard-period';
        import { OwnerDashboardHeading, OwnerCockpit, OwnerInbound, OwnerPeople, OwnerProducts } from '@/features/packaging-intelligence/components/packaging-owner-dashboard-view';
        import { OWNER_DASHBOARD_VIEWS, resolveOwnerDashboardQuery } from '@/features/packaging-intelligence/owner-dashboard-query';
        import { parsePackagingReportRequest } from '@/lib/reporting/packaging-request';
        import { canViewStarkSalesRatings, STARK_SALES_RATINGS_ORG_ID } from '@/lib/reporting/stark-sales-ratings';
        const page = new URL(location.href);
        const query = Object.fromEntries(page.searchParams);
        if (page.searchParams.has('ownerPerson')) query.ownerPerson = page.searchParams.getAll('ownerPerson');
        const isSupport = document.body.dataset.actor === 'support';
        const hasRatings = canViewStarkSalesRatings(STARK_SALES_RATINGS_ORG_ID, ['owner'], true, isSupport);
        const {view, dateParams, requestedPeople} = resolveOwnerDashboardQuery(query, hasRatings);
        const dateQuery = dateParams.toString();
        const trendMetric = ['inboundQualified','salesWon'].includes(query.ownerTrend) ? query.ownerTrend : 'inquiriesStarted';
        const report = { request: parsePackagingReportRequest(Object.fromEntries(dateParams), {timeZone:'Asia/Kolkata'}, new Date('2026-12-18T14:00:00Z')), summary: {
          current: { inquiriesStarted: {status:'available',count:238}, inboundQualified:{status:'available',count:42}, inboundSalesWon:{status:'available',count:4}, salesWon:{status:'available',count:9} },
          comparison: dateParams.get('biCompare') === 'none' ? null : { inquiriesStarted:{status:'available',count:211}, inboundQualified:{status:'available',count:38}, salesWon:{status:'available',count:7} },
          trend: {metric:trendMetric,points:[{label:'Monday',current:17,comparison:0},{label:'Tuesday',current:null,comparison:2},{label:'Wednesday',current:12,comparison:8}]},
          providers: [{ label: 'Interakt', count: 191 }, { label: 'IndiaMART', count: 47 }],
          scorecard: { rows: ['Sales Rep A','Sales Rep B','Sales Rep C'].map((label, i) => ({label,userId:'person-' + i,counts:{inquiryQualified:2,quoteCreated:12 - i,firstWin:1}})),
            unattributed:{inquiryQualified:0,quoteCreated:0,firstWin:0} },
        }, commercial: { confirmedSendFacts:Array.from({length:31}, () => ({})), previousConfirmedSendCount: 27,
          products: {status:'available',rows:[{familyId:'family-one',name:'Three-side seal',quotedQuotes:14}]} } };
        const path = page.pathname;
        const current = report.request.current;
        const selected = report.summary.scorecard.rows.filter(row => requestedPeople.includes(row.userId)).map(row => row.userId);
        createRoot(document.querySelector('main')).render(<div className="mx-auto max-w-6xl min-w-0 space-y-4 pb-6" aria-label="Owner dashboard">
          <OwnerDashboardHeading organization="Stark Packmate" support={isSupport} sample />
          <nav aria-label="Owner dashboard views" className="flex flex-wrap gap-1 rounded-2xl border border-line bg-surface p-1.5">
            {OWNER_DASHBOARD_VIEWS.filter(([id]) => id !== 'ratings' || hasRatings).map(([id,label]) => <a key={id} href={path + '?' + dateQuery + '&ownerView=' + id}
              aria-current={id===view?'page':undefined} className={'inline-flex min-h-11 items-center rounded-lg px-2.5 text-sm font-semibold ' + (view === id ? 'bg-brand-900 text-white shadow-sm' : 'text-content-secondary hover:bg-surface-2')}>{label}</a>)}
          </nav>
          <PackagingOwnerDashboardPeriod action={path} view={view} trendMetric={trendMetric} preset={report.request.preset} comparison={report.request.comparisonKey}
            start={dateParams.get('biStart') ?? current.startDate} end={dateParams.get('biEnd') ?? current.endDate} priorStart={dateParams.get('biPriorStart')} priorEnd={dateParams.get('biPriorEnd')} selectedPeople={selected} />
          <p className="text-xs text-content-muted">{current.label} · Asia/Kolkata</p>
          {view === 'overview' && <OwnerCockpit report={report as never} path={path} dateQuery={dateQuery}
            trendMetric={trendMetric} queue={<a href="/leads/inbound?inbox=unassigned">Unassigned inbound</a>}
            approvals={hasRatings ? <p>Signed approval example</p> : null} />}
          {view === 'inbound' && <OwnerInbound report={report as never} dateQuery={dateQuery} />}
          {view === 'people' && <OwnerPeople path={path} report={report as never} dateQuery={dateQuery} selected={selected} staleSelection={requestedPeople.length !== selected.length} />}
          {view === 'products' && <OwnerProducts report={report as never} dateQuery={dateQuery} />}
        </div>);` },
    });
    server = createServer((req,res) => {
      const page = new URL(req.url, 'http://localhost');
      if (page.pathname === '/app.js') {
        res.setHeader('Content-Type', 'application/javascript');
        return res.end(fixture.outputFiles[0].text);
      }
      res.setHeader('Content-Type', 'text/html');
      res.end('<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>:root{--font-jakarta:system-ui} ' + css + '</style><body class="bg-surface-2 font-sans" data-actor="' + (req.headers.cookie === 'actor=support' ? 'support' : 'owner') + '"><main class="p-4 md:p-8"></main><script defer src="/app.js"></script>');
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const origin = 'http://127.0.0.1:' + server.address().port;
    browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
    for (const [name, route, opts, actor] of [
      ['Desktop owner', '/dashboard', {viewport:{width:1280,height:770}}, 'owner'],
      ['Desktop Support', '/dashboard', {viewport:{width:1280,height:770}}, 'support'],
      ['iPhone owner', '/mobile/owner', devices['iPhone 13'], 'owner'],
      ['Pixel owner', '/mobile/owner', devices['Pixel 7'], 'owner'],
    ]) {
      const context = await browser.newContext(opts);
      if (actor === 'support') await context.addCookies([{name:'actor',value:actor,url:origin}]);
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.goto(origin + route);
      await expect(page.getByRole('heading', {name:'Company at a glance'})).toBeVisible();
      assert.equal(await page.getByRole('link',{name:'Sales ratings',exact:true}).count(), actor === 'owner' ? 1 : 0);
      await expect(page.getByRole('heading',{name:'Needs attention'})).toBeVisible();
      await expect(page.getByRole('heading',{name:'How we’re winning'})).toHaveCount(actor === 'owner' ? 1 : 0);
      await page.getByLabel('Trend metric').selectOption('salesWon');
      await page.getByRole('button',{name:'Show trend'}).click();
      assert.equal(new URL(page.url()).searchParams.get('ownerTrend'), 'salesWon');
      await expect(page.getByRole('img',{name:/First sales wins by period/})).toBeVisible();
      await page.getByText('View trend values',{exact:true}).click();
      await expect(page.getByRole('cell',{name:'Unavailable'})).toBeVisible();
      if ((process.env.OWNER_INBOUND_SCREENSHOT && name === 'Desktop owner')
        || (process.env.OWNER_INBOUND_MOBILE_SCREENSHOT && name === 'iPhone owner')) {
        await page.getByRole('link',{name:'Inbound & sources',exact:true}).click();
        await expect(page.getByRole('heading',{name:'Inbound results'})).toBeVisible();
        await page.screenshot({path: name === 'Desktop owner' ? process.env.OWNER_INBOUND_SCREENSHOT : process.env.OWNER_INBOUND_MOBILE_SCREENSHOT, fullPage:true});
        await page.getByRole('link',{name:'Overview',exact:true}).click();
      }
      await page.getByLabel('Report period').selectOption('custom');
      await page.getByLabel('From',{exact:true}).fill('2026-12-02');
      await page.getByLabel('To',{exact:true}).fill('2026-12-16');
      await page.getByLabel('Compare with').selectOption('custom');
      await page.getByLabel('Compare from',{exact:true}).fill('2026-11-02');
      await page.getByLabel('Compare to',{exact:true}).fill('2026-11-16');
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await page.getByRole('button',{name:'Apply dates'}).click();
      await expect(page.getByText('Prior: 27')).toBeVisible();
      assert.equal(new URL(page.url()).searchParams.get('biPriorEnd'), '2026-11-16');
      if (process.env.OWNER_DASHBOARD_SCREENSHOT && name === 'Desktop owner') {
        await page.screenshot({path: process.env.OWNER_DASHBOARD_SCREENSHOT, fullPage:true});
      }
      if (process.env.OWNER_DASHBOARD_MOBILE_SCREENSHOT && name === 'iPhone owner') {
        await page.screenshot({path: process.env.OWNER_DASHBOARD_MOBILE_SCREENSHOT, fullPage:true});
      }
      await page.getByRole('link',{name:'People',exact:true}).click();
      await page.getByText('Choose people', {exact:true}).click();
      await page.getByRole('checkbox',{name:'Sales Rep A'}).check();
      await page.getByRole('checkbox',{name:'Sales Rep C'}).check();
      await page.getByRole('button',{name:'Apply people'}).click();
      await expect(page.getByRole('rowheader',{name:'Sales Rep A'})).toBeVisible();
      await expect(page.getByRole('rowheader',{name:'Sales Rep B'})).toHaveCount(0);
      await expect(page.getByRole('rowheader',{name:'Sales Rep C'})).toBeVisible();
      await page.getByRole('link',{name:'Inbound & sources',exact:true}).click();
      await expect(page.getByText('Interakt',{exact:true})).toBeVisible();
      await expect(page.getByRole('heading',{name:'Inbound results'})).toBeVisible();
      await expect(page.getByText('80.3% of source records',{exact:true})).toBeVisible();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await page.getByRole('link',{name:'Service families',exact:true}).click();
      const details = await page.getByRole('link',{name:'Three-side seal',exact:true}).getAttribute('href');
      assert.match(details,/biProductFamily=family-one/);
      assert.deepEqual(errors,[]);
      console.log('PASS ' + name + ': overview, date controls, People, source and family view; no horizontal viewport overflow.');
      await context.close();
    }
  } finally {
    await browser?.close();
    server?.close();
    rmSync(dir, {recursive:true,force:true});
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
