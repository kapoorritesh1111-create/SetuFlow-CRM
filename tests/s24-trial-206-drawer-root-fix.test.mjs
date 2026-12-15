// S24-TRIAL-206 / S51-EVENT-028 regression: duplicate-drawer root fix.
// Asserts the DOM-pruning guard is fully deleted, the quick-lead channel is
// the single open path on /leads, the form owns validation, and no forbidden
// DOM-hack patterns remain anywhere in the leads feature.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { consumeQuickLeadLaunch } from '../src/features/leads/lib/quick-lead-capture-context.ts';

const root = new URL('..', import.meta.url).pathname;
const read = (path) => readFileSync(join(root, path), 'utf8');

const channel = read('src/features/leads/lib/quick-lead-channel.ts');
const shell = read('src/components/layout/app-shell.tsx');
const workspace = read('src/features/leads/components/workspace/leads-workspace-implementation.tsx');
const drawer = read('src/features/leads/components/drawer/lead-drawer-implementation.tsx');
const leadsPage = read('src/app/(app)/leads/page.tsx');

function walk(dir, out = []) {
  for (const entry of readdirSync(join(root, dir))) {
    const rel = join(dir, entry);
    if (statSync(join(root, rel)).isDirectory()) walk(rel, out);
    else if (/\.(ts|tsx)$/.test(entry)) out.push(rel);
  }
  return out;
}

test('the DOM-pruning guard is deleted with zero remaining references', () => {
  assert.equal(existsSync(join(root, 'src/features/leads/components/lead-capture-validation-guard.tsx')), false);
  assert.ok(!leadsPage.includes('LeadCaptureValidationGuard'));
  for (const file of walk('src')) {
    assert.ok(!read(file).includes('lead-capture-validation-guard'), `${file} still references the deleted guard`);
  }
});

test('quick-lead channel is a pure module pub/sub with no DOM coupling', () => {
  assert.ok(channel.includes('export function openQuickLeadDrawer'));
  assert.ok(channel.includes('export function subscribeQuickLeadDrawer'));
  assert.ok(!channel.includes('document'), 'channel must not touch the DOM');
  assert.ok(!channel.includes('window'), 'channel must not touch window');
  assert.ok(!channel.includes('addEventListener'));
});

test('unified Create menu invokes Quick Lead on Leads and navigates elsewhere', () => {
  const createMenu = read('src/components/layout/unified-create-menu.tsx');
  assert.ok(shell.includes("pathname.startsWith('/leads')"));
  assert.ok(shell.includes('openQuickLeadDrawer'));
  assert.ok(shell.includes('quickLead=1'), 'cross-route navigation path must remain');
  assert.ok(shell.includes('<UnifiedCreateMenu'), 'shell must mount unified menu');
  assert.ok(createMenu.includes('data-tour="quick-lead-button"'), 'tour anchor belongs on visible Create trigger');
  assert.ok(createMenu.includes("label:'Quick Lead',onClick:quickLead"), 'Create menu must keep Quick Lead action');
  assert.ok(createMenu.includes('action.onClick?.()'), 'Quick Lead selection must invoke drawer action');
});

test('LeadsWorkspace is the sole drawer owner: subscribes to channel + consumes quickLead param once', () => {
  assert.ok(workspace.includes('subscribeQuickLeadDrawer'));
  assert.match(workspace, /consumeQuickLeadLaunch\(searchParams\.toString\(\)\)/);
  const remaining = consumeQuickLeadLaunch('quickLead=1&productId=fixture-product&sourceLabel=Fixture&mode=buyers');
  assert.equal(remaining, 'mode=buyers', 'capture-only parameters clear without losing the lead mode');
  assert.equal(consumeQuickLeadLaunch(remaining), null, 'the cleaned URL does not launch a second drawer');
  assert.equal((workspace.match(/<LeadDrawer\s/g) || []).length, 1, 'exactly one LeadDrawer render site in the workspace');
});

test('drawer form owns validation relaxation (replaces guard)', () => {
  assert.ok(drawer.includes('noValidate'));
  assert.ok(drawer.includes('data-lead-contact-validation="app-owned"'));
});

test('no forbidden DOM-hack patterns in the drawer-owning surfaces', () => {
  const scanDirs = ['src/features/leads/components/workspace', 'src/features/leads/components/drawer', 'src/features/leads/lib'];
  for (const dir of scanDirs) for (const file of walk(dir)) {
    const source = read(file);
    assert.ok(!source.includes('MutationObserver'), `${file} contains MutationObserver`);
    assert.ok(!source.includes('pruneDuplicateLeadDrawers'), `${file} contains pruning`);
    assert.ok(!source.includes("document.addEventListener('click'") && !source.includes('document.addEventListener("click"'), `${file} contains a document click interceptor`);
    assert.ok(!source.includes('window.location.assign'), `${file} hijacks navigation`);
  }
});

test('setu-guru contract content restored (the 4 pre-existing failures)', () => {
  const publicRegistry = read('src/lib/setu-guru/public-site-registry.ts');
  const helpRegistry = read('src/lib/setu-guru/help-registry.ts');
  const guruHelp = read('docs/help/setu-guru.md');
  const ordersHelp = read('docs/help/orders.md');
  assert.ok(publicRegistry.includes('cannot access private CRM records'));
  assert.ok(guruHelp.includes('public marketing pages and training content only'));
  assert.ok(helpRegistry.includes('docs/help/dashboard.md'));
  assert.ok(helpRegistry.includes('Review order approval boundary'));
  assert.ok(ordersHelp.includes('guidance and routing only'));
});

test('singleton claim guarantees one rendered drawer and hidden duplicates do not take over after close', () => {
  const singleton = read('src/features/leads/lib/lead-drawer-singleton.ts');
  assert.ok(singleton.includes('claimLeadDrawerPrimacy'));
  assert.ok(singleton.includes('releaseLeadDrawerPrimacy'));
  assert.ok(singleton.includes('onLeadDrawerPrimacyReleased'), 'compatibility subscription must remain while drawer wiring is shared');
  assert.ok(!singleton.includes('releaseListeners.forEach'), 'closing the visible drawer must not promote a hidden responsive duplicate');
  assert.ok(!singleton.includes('document'), 'registry must be DOM-free');
  assert.ok(!singleton.includes('querySelector'), 'registry must be DOM-free');
  assert.ok(drawer.includes('claimLeadDrawerPrimacy(owner)'));
  assert.ok(drawer.includes('if (open && !isPrimaryDrawer) return null;'));
  assert.ok(drawer.includes('releaseLeadDrawerPrimacy(owner)'));
  assert.ok(drawer.includes('onLeadDrawerPrimacyReleased'));
});

test('tour and lead drawer are mutually exclusive on screen (critical fix)', () => {
  const provider = read('src/features/trial/tour-provider.tsx');
  const channel = read('src/features/leads/lib/quick-lead-channel.ts');
  assert.ok(channel.includes('notifyLeadDrawerOpened'));
  assert.ok(channel.includes('subscribeLeadDrawerOpened'));
  assert.ok(drawer.includes('notifyLeadDrawerOpened()'));
  assert.ok(provider.includes('subscribeLeadDrawerOpened'));
  assert.ok(provider.includes('hasActiveLeadDrawerClaim'));
  assert.equal((provider.match(/hasActiveLeadDrawerClaim\(\)/g) || []).length, 3, 'guard auto-run, guruStep, and relaunch paths');
  assert.ok(drawer.includes('console.warn("[LeadDrawer] duplicate open instance suppressed'));
  assert.ok(!drawer.includes("process.env.NODE_ENV !== \"production\""), 'suppression warn must not be dev-only');
});
