'use client';

import { useState } from 'react';
import type { ReactNode } from 'react';
import {
  workspaceInsetClass,
  workspacePanelClass,
  workspacePrimaryButtonClass,
  workspaceSecondaryButtonClass,
} from '@/components/ui/workspace-surfaces';

type Mode = 'current' | 'proposed';
type Origin = 'lead' | 'quick';
type Scenario = 'standard' | 'approval' | 'field' | 'stale';
type Step = 'start' | 'recalculate' | 'new' | 'basket' | 'price' | 'saved' | 'commercials' | 'review' | 'pending' | 'handoff' | 'done';

const scenarioLabels: Record<Scenario, string> = {
  standard: 'Standard quote', approval: 'Approval needed', field: 'Field Sales only', stale: 'Pricing changed',
};
const primary = workspacePrimaryButtonClass + ' inline-flex min-h-11 items-center justify-center rounded-ctl px-4 py-2 text-sm font-semibold';
const secondary = workspaceSecondaryButtonClass + ' inline-flex min-h-11 items-center justify-center rounded-ctl px-4 py-2 text-sm font-semibold';

function Action({ children, onClick, muted = false }: { children: ReactNode; onClick: () => void; muted?: boolean }) {
  return <button type="button" onClick={onClick} className={muted ? secondary : primary}>{children}</button>;
}

function Choice({ label, pressed, onClick }: { label: string; pressed: boolean; onClick: () => void }) {
  return <button type="button" aria-pressed={pressed} onClick={onClick} className={pressed ? primary : secondary}>{label}</button>;
}

function QuoteSummary() {
  return (
    <section aria-label="Sample quote" className={workspaceInsetClass + ' mt-4 p-4'}>
      <p className="text-xs font-semibold uppercase tracking-wide text-content-muted">Sample customer quote</p>
      <p className="mt-2 break-words font-semibold">Sample Foods · purchasing@example.com</p>
      <p className="mt-2 text-sm text-content-secondary">3-side seal pouch · 100 × 150 mm · 5,500 pcs × ₹5.50</p>
      <p className="mt-1 text-sm text-content-secondary">12 PET / 12 MetPET / 60 PE</p>
      <dl className="mt-4 grid grid-cols-2 gap-y-2 text-sm">
        <dt>Subtotal</dt><dd className="text-right">₹30,250.00</dd>
        <dt>GST (18%)</dt><dd className="text-right">₹5,445.00</dd>
        <dt className="font-semibold">Total before freight</dt><dd className="text-right font-semibold">₹35,695.00</dd>
      </dl>
      <p className="mt-3 text-sm text-content-muted">Freight quoted separately · Standard payment terms</p>
    </section>
  );
}

export default function QuoteWorkflowDemo() {
  const [origin, setOrigin] = useState<Origin>('lead');
  const [mode, setMode] = useState<Mode>('current');
  const [scenario, setScenario] = useState<Scenario>('standard');
  const [step, setStep] = useState<Step>('start');
  const [actions, setActions] = useState(0);
  const [approved, setApproved] = useState(false);
  const [authorized, setAuthorized] = useState(false);
  const [estimateRefreshed, setEstimateRefreshed] = useState(false);
  const [decision, setDecision] = useState('');
  const [feedback, setFeedback] = useState('');
  const [copyStatus, setCopyStatus] = useState('');
  const current = mode === 'current';
  const quick = origin === 'quick';
  const needsApproval = scenario === 'approval' && !approved;
  const needsSender = scenario === 'field' && !authorized;
  const heading = step === 'start' ? (quick ? 'Saved Quick Quote estimate' : 'Lead overview')
    : step === 'recalculate' ? 'Quick Quote: pricing changed'
    : step === 'new' ? 'Customer Quotations'
    : step === 'basket' || step === 'saved' ? 'Quote Basket'
    : step === 'price' ? (current ? 'Product Workspace' : 'Confirm product and price')
    : step === 'commercials' ? 'Commercials'
    : step === 'pending' ? 'Waiting for approval'
    : step === 'handoff' ? 'Waiting for an authorized sender'
    : step === 'done' ? 'Walkthrough complete' : 'Review & send';

  function reset() {
    setStep('start'); setActions(0); setApproved(false); setAuthorized(false); setEstimateRefreshed(false);
  }
  function go(next: Step) {
    setStep(next); setActions((count) => count + 1);
  }
  async function copyFeedback() {
    if (!decision) { setCopyStatus('Choose a decision before copying.'); return; }
    const message = 'Stark Packmate quote proposal: ' + decision + (feedback.trim() ? '\n' + feedback.trim() : '');
    try {
      await navigator.clipboard.writeText(message);
      setCopyStatus('Copied. Paste it into your message to Ritesh; nothing was submitted.');
    } catch {
      setCopyStatus('Clipboard unavailable. Copy your feedback manually and send it to Ritesh.');
    }
  }

  return (
    <main className="min-h-screen bg-surface-2 text-content-primary">
      <header className="bg-brand-900 text-white">
        <div className="mx-auto max-w-6xl px-4 py-8 sm:px-8 sm:py-12">
          <p className="text-xs font-semibold uppercase tracking-wide">SETU Flow / Stark Packmate</p>
          <h1 className="mt-3 text-3xl font-bold sm:text-4xl">Can Sales send the same quote in fewer steps?</h1>
          <p className="mt-3 max-w-3xl text-sm sm:text-base">Try the current flow first, then the proposal. Both use the same sample quote. Quick Quote, pricing rules and approval permissions stay unchanged.</p>
          <p className="mt-4 text-sm font-semibold">Approval demo · Sample data · No records saved and no email sent</p>
        </div>
      </header>
      <div className="mx-auto grid max-w-6xl gap-5 px-4 py-6 sm:px-8 lg:grid-cols-3">
        <aside className={workspacePanelClass + ' space-y-5 p-4 lg:self-start'}>
          <div role="group" aria-label="Starting point">
            <h2 className="font-bold">1. Choose a starting point</h2>
            <div className="mt-2 flex flex-wrap gap-2">
              <Choice label="New quote from lead" pressed={!quick} onClick={() => { if (quick) { setOrigin('lead'); reset(); } }} />
              <Choice label="Quick Quote draft" pressed={quick} onClick={() => { if (!quick) { setOrigin('quick'); reset(); } }} />
            </div>
          </div>
          <div role="group" aria-label="Workflow">
            <h2 className="font-bold">2. Compare the workflows</h2>
            <div className="mt-2 flex flex-wrap gap-2">
              <Choice label="Current" pressed={current} onClick={() => { if (!current) { setMode('current'); reset(); } }} />
              <Choice label="Proposed" pressed={!current} onClick={() => { if (current) { setMode('proposed'); reset(); } }} />
            </div>
          </div>
          <div>
            <label htmlFor="quote-demo-scenario" className="font-bold">3. Try an exception</label>
            <select id="quote-demo-scenario" value={scenario} className="mt-2 min-h-11 w-full rounded-ctl border border-line bg-surface-2 px-3 text-sm"
              onChange={(event) => { setScenario(event.target.value as Scenario); reset(); }}>
              {Object.entries(scenarioLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
          </div>
          <p className="text-sm text-content-muted">Demo actions only. Counts exclude setup, switching scenarios and resetting, and are not measured production times.</p>
          <div className={workspaceInsetClass + ' p-3 text-sm'}>
            <p className="font-semibold">Standard quote comparison</p>
            <p className="mt-1">From a lead: 7 → 3 actions</p>
            <p>From a saved Quick Quote estimate: 4 → 2 actions</p>
          </div>
        </aside>
        <section aria-label="Interactive quote walkthrough" className={workspacePanelClass + ' min-w-0 p-4 sm:p-6 lg:col-span-2'}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-content-muted">{current ? 'Current flow' : 'Proposed flow'} · Demo quote</p>
            <Action muted onClick={reset}>Restart walkthrough</Action>
          </div>
          <h2 className="mt-3 text-2xl font-bold" aria-live="polite">{heading}</h2>
          <p className="mt-2 text-sm text-content-muted" aria-live="polite" data-testid="walkthrough-actions">{actions} demo {actions === 1 ? 'action' : 'actions'}</p>
          <div className="mt-5 space-y-4">
            {step === 'start' && <><p>{quick ? 'The saved estimate is ready to hand off. On success, SETU validates and saves formal prices in the draft; nothing is sent.' : 'Sample Foods asked for 5,500 three-side seal pouches. The requirement is already on the lead.'}</p>
              {quick ? <Action onClick={() => go(scenario === 'stale' && !estimateRefreshed ? 'recalculate' : current ? 'saved' : 'review')}>Create Draft for Pricing Review</Action>
                : current ? <Action onClick={() => go('new')}>Open Quotes tab</Action>
                : <Action onClick={() => go('price')}>Create quote</Action>}</>}
            {step === 'recalculate' && <><p role="status">The estimate price changed before conversion. In either workflow, return to the existing Quick Quote calculator, recalculate and save before creating the formal draft.</p>
              <Action onClick={() => { setEstimateRefreshed(true); go('start'); }}>Simulate recalculation and save</Action></>}
            {step === 'new' && <><p>Start a quote from the lead’s Quotations tab.</p><Action onClick={() => go('basket')}>+ New Quote</Action></>}
            {step === 'basket' && <><p>Pick the requirement that Sales already captured.</p><Action onClick={() => go('price')}>Use saved requirement</Action></>}
            {step === 'price' && <><p>{'Confirm the carried-over specifications and quantity. SETU uses the existing formal pricing rules.'}</p><QuoteSummary />
              <Action onClick={() => go(current ? 'saved' : 'review')}>{current ? 'Add to quote' : 'Save & review'}</Action></>}
            {step === 'saved' && <><p>{quick ? 'The successful conversion opened a priced draft. There is no manual pricing step.' : 'The priced item is saved. The current workflow returns you to the basket.'}</p><QuoteSummary /><Action onClick={() => go('commercials')}>Continue to Commercials</Action></>}
            {step === 'commercials' && <><p>Check commercial terms, discounts and approvals before final review.</p><QuoteSummary /><Action onClick={() => go('review')}>Review & send</Action></>}
            {step === 'review' && <><p>Check the recipient and the same customer quote before taking the next action.</p><QuoteSummary />
              {needsApproval ? <><p role="status" className="rounded-card border border-warning-border bg-warning-bg p-3 text-warning-fg">This scenario requires pricing approval. Sending is unavailable until approval is granted.</p><Action onClick={() => go('pending')}>Request approval</Action></>
                : needsSender ? <><p role="status" className="rounded-card border border-warning-border bg-warning-bg p-3 text-warning-fg">Field Sales only can prepare the quote but cannot send it. This is separate from pricing approval.</p><Action onClick={() => go('handoff')}>Hand off to Sales</Action></>
                : <Action onClick={() => go('done')}>Simulate send</Action>}</>}
            {step === 'pending' && <><p role="status">This is a simulated request. In the real CRM, an authorized approver must act before Sales can send.</p>
              <Action onClick={() => { setApproved(true); go('review'); }}>Simulate manager approval</Action></>}
            {step === 'handoff' && <><p role="status">The draft remains unchanged. This button simulates an authorized Sales rep opening the same review.</p>
              <Action onClick={() => { setAuthorized(true); go('review'); }}>Continue as authorized Sales</Action></>}
            {step === 'done' && <><p role="status" className="rounded-card border border-success-border bg-success-bg p-3 font-semibold text-success-fg">Simulation complete. No customer email was sent.</p><QuoteSummary />
              <Action onClick={() => { setMode(current ? 'proposed' : 'current'); reset(); }}>{current ? 'Try proposed' : 'Try current'}</Action></>}
          </div>
        </section>
        <section aria-labelledby="quote-owner-decision" className={workspacePanelClass + ' space-y-3 p-4 sm:p-6 lg:col-span-3'}>
          <h2 id="quote-owner-decision" className="text-lg font-bold">Owner decision</h2>
          <p className="text-sm text-content-secondary">Would you approve the shorter workflow? Copy your feedback and send it to Ritesh. Nothing is recorded here.</p>
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="text-sm font-semibold">Decision
              <select aria-label="Decision" className="mt-1 min-h-11 w-full rounded-ctl border border-line bg-surface-2 px-3" value={decision} onChange={(event) => { setDecision(event.target.value); setCopyStatus(''); }}>
                <option value="">Select a decision</option><option>Ready for implementation</option><option>Needs changes</option><option>Keep current flow</option>
              </select>
            </label>
            <label className="text-sm font-semibold sm:col-span-2">Feedback (optional)
              <input aria-label="Feedback (optional)" className="mt-1 min-h-11 w-full rounded-ctl border border-line bg-surface-2 px-3" value={feedback} maxLength={500} onChange={(event) => { setFeedback(event.target.value); setCopyStatus(''); }} />
            </label>
          </div>
          <Action onClick={() => { void copyFeedback(); }}>Copy feedback</Action>
          {copyStatus && <p role="status" className="text-sm">{copyStatus}</p>}
        </section>
      </div>
    </main>
  );
}

