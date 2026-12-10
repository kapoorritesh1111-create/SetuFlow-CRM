'use client';

import { useEffect, useMemo, useState } from 'react';

type FormState = 'calendar' | 'form' | 'success' | 'error';

const interests = ['Lead capture & pipeline', 'Quote workflow & pricing', 'Order execution & dispatch', 'Trade events & field capture', 'Setu Guru AI assistant', 'Digital vCard & contact exchange', 'Full platform walkthrough'];
const teamSizes = ['1–5 users', '6–10 users', '11–25 users', '25+ users'];
const ATTRIBUTION_KEY = 'setuflow-first-touch-v1';

const HELP_EMAIL = 'help@setugroups.com';
const SLOT_HOURS_UTC = [9, 11, 14, 16];
const UTC_DAY_MS = 86_400_000;
type Slot = { iso: string };

function buildSlots(now: Date): Slot[] {
  const slots: Slot[] = [];
  const day = new Date(now);
  day.setUTCHours(0, 0, 0, 0);
  let weekdays = 0;
  while (slots.length < 12) {
    day.setTime(day.getTime() + UTC_DAY_MS);
    const weekday = day.getUTCDay();
    if (weekday === 0 || weekday === 6) continue;
    weekdays++;
    if (weekdays < 2) continue;
    for (const hour of SLOT_HOURS_UTC) {
      slots.push({ iso: new Date(day.getTime() + hour * 3_600_000).toISOString() });
    }
  }
  return slots;
}

function formatSlot(iso: string, timeZone: string, includeYear = false) {
  const slot = new Date(iso);
  return {
    day: new Intl.DateTimeFormat('en-GB', {
      timeZone, weekday: 'short', month: 'short', day: 'numeric',
      ...(includeYear ? { year: 'numeric' } : {}),
    }).format(slot),
    time: new Intl.DateTimeFormat('en-US', {
      timeZone, hour: 'numeric', minute: '2-digit', hour12: true,
    }).format(slot),
  };
}

export function BookDemoForm() {
  const [state, setState] = useState<FormState>('calendar');
  const [message, setMessage] = useState('');
  const [isPending, setIsPending] = useState(false);
  const [selectedSlot, setSelectedSlot] = useState('');
  const [slots, setSlots] = useState<Slot[]>([]);
  const [visitorZone, setVisitorZone] = useState('UTC');
  const [showUtc, setShowUtc] = useState(false);

  useEffect(() => {
    // Browser-only dates and timezone keep the initial server and client HTML identical.
    setSlots(buildSlots(new Date()));
    setVisitorZone(Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC');
  }, []);

  const timeZone = showUtc ? 'UTC' : visitorZone;
  const printableZone = timeZone.replaceAll('_', ' ');
  const selectedTime = selectedSlot ? formatSlot(selectedSlot, timeZone) : null;
  const selectedSlotLabel = selectedTime ? `${selectedTime.day} at ${selectedTime.time} (${printableZone})` : '';
  const supportEmail = HELP_EMAIL;

  const mailtoHref = useMemo(() => {
    const subject = encodeURIComponent('Setu Flow demo request');
    const body = encodeURIComponent('Hi Setu Flow team,\n\nI would like to book a demo.\n\nCompany:\nName:\nEmail:\nPhone:\nPreferred time:\n');
    return `mailto:${supportEmail}?subject=${subject}&body=${body}`;
  }, []);

  function handleSlotSelect(slot: Slot) {
    setSelectedSlot(slot.iso);
    setMessage('');
    setState('form');
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isPending) return;
    const form = event.currentTarget;
    const formData = new FormData(form);
    if (selectedSlot) {
      const utc = formatSlot(selectedSlot, 'UTC', true);
      formData.set('preferredSlot', `${utc.day} at ${utc.time} UTC`);
    }
    try {
      formData.set('conversionPage', `${window.location.pathname}${window.location.search}`);
      const raw = window.localStorage.getItem(ATTRIBUTION_KEY);
      if (raw) {
        const attribution = JSON.parse(raw) as Record<string, unknown>;
        const mappings: Array<[string, string]> = [
          ['channel', 'attributionChannel'],
          ['landingPage', 'firstTouchLandingPage'],
          ['referrer', 'firstTouchReferrer'],
          ['utmSource', 'utmSource'],
          ['utmMedium', 'utmMedium'],
          ['utmCampaign', 'utmCampaign'],
          ['utmContent', 'utmContent'],
          ['utmTerm', 'utmTerm'],
          ['gclid', 'gclid'],
          ['capturedAt', 'attributionCapturedAt'],
        ];
        for (const [sourceKey, formKey] of mappings) {
          const value = attribution[sourceKey];
          if (typeof value === 'string' && value) formData.set(formKey, value);
        }
      }
    } catch {
      // Attribution must never block a demo request.
    }
    setIsPending(true);
    setMessage('');
    try {
      const response = await fetch('/api/book-demo', { method: 'POST', body: formData });
      if (!response.ok) throw new Error('Demo request failed.');
      form.reset();
      setState('success');
      setMessage('We received your demo request. Our team will follow up by email to confirm a time.');
    } catch {
      setState('error');
      setMessage('We couldn’t confirm your request was sent. Try again or email help@setugroups.com.');
    } finally {
      setIsPending(false);
    }
  }

  if (state === 'success') {
    return (
      <div className="rounded-hero border border-emerald-200 bg-emerald-50 p-10 text-center shadow-[0_24px_70px_rgba(5,150,105,0.12)]">
        <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-emerald-100 text-emerald-700 text-3xl">✓</div>
        <h3 className="mt-5 text-2xl font-semibold tracking-[-0.025em] text-slate-950">Demo request received</h3>
        <p className="mx-auto mt-3 max-w-sm text-sm leading-7 text-slate-600">{message}</p>
        {selectedSlotLabel && (
          <div className="mx-auto mt-5 inline-flex items-center gap-2 rounded-2xl bg-white px-5 py-3 text-sm font-semibold text-slate-700 shadow-sm ring-1 ring-slate-200">
            <span>📅</span> {selectedSlotLabel}
          </div>
        )}
        <p className="mt-6 text-sm text-slate-500">Questions? Write to <a href={`mailto:${supportEmail}`} className="font-semibold text-brand-700 hover:underline">{supportEmail}</a></p>
      </div>
    );
  }

  if (state === 'calendar') {
    const byDate: Record<string, typeof slots> = {};
    slots.forEach(slot => {
      const { day } = formatSlot(slot.iso, timeZone);
      (byDate[day] ??= []).push(slot);
    });
    return (
      <div className="rounded-hero border border-brand-700/10 bg-white p-5 shadow-[0_24px_70px_rgba(31,72,124,0.10)] sm:p-7">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-accent-700">Schedule a demo</p>
            <h3 className="mt-3 text-2xl font-semibold tracking-[-0.03em] text-slate-950">Pick a time that works for you.</h3>
            <p className="mt-2 text-sm leading-6 text-slate-600">Request a 30-minute walkthrough around your workflow. We’ll confirm availability by email.</p>
          </div>
          <a href={mailtoHref} className="shrink-0 text-sm font-semibold text-brand-700 underline-offset-4 hover:underline">Prefer email?</a>
        </div>
        <div className="mt-5 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-50 px-3 py-2">
          <p className="text-sm font-medium text-slate-700" aria-live="polite">
            {slots.length ? `Times shown in ${printableZone}` : 'Loading demo times…'}
          </p>
          {visitorZone !== 'UTC' && <button type="button" onClick={() => setShowUtc(!showUtc)} className="min-h-10 rounded px-2 text-sm font-semibold text-brand-700 underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">
            {showUtc ? 'Show my local time' : 'Show UTC'}
          </button>}
        </div>
        <div className="mt-5 space-y-5">
          {Object.entries(byDate).map(([date, daySlots]) => (
            <div key={date}>
              <p className="mb-2 text-xs font-bold uppercase tracking-widest text-slate-600">{date}</p>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {daySlots.map(slot => (
                  <button key={slot.iso} type="button" onClick={() => handleSlotSelect(slot)} className="rounded-2xl border border-brand-700/12 bg-brand-50 px-3 py-3 text-center text-sm font-semibold text-slate-700 transition hover:border-accent-500 hover:bg-[#eef6fb] hover:text-accent-700 focus:outline-none focus:ring-2 focus:ring-accent-500/30">
                    {formatSlot(slot.iso, timeZone).time}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
        <button type="button" onClick={() => { setSelectedSlot(''); setState('form'); }} className="mt-6 w-full rounded-2xl border border-slate-200 bg-white py-3 text-sm font-semibold text-slate-700 transition hover:text-slate-950">Request a demo without picking a time</button>
      </div>
    );
  }

  return (
    <form className="rounded-hero border border-brand-700/10 bg-white p-5 shadow-[0_24px_70px_rgba(31,72,124,0.10)] sm:p-7" onSubmit={handleSubmit}>
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-accent-700">Almost done</p>
          <h3 className="mt-3 text-2xl font-semibold tracking-[-0.03em] text-slate-950">Tell us about your trade operation.</h3>
          {selectedSlotLabel && (
            <div className="mt-3 flex flex-wrap items-center gap-2 rounded-2xl bg-brand-50 px-3 py-2 text-sm text-slate-700">
              <span><span className="font-semibold">Preferred time:</span> {selectedSlotLabel}</span>
              <button type="button" disabled={isPending} onClick={() => { setSelectedSlot(''); setMessage(''); setState('calendar'); }} className="min-h-10 rounded px-2 font-semibold text-brand-700 underline underline-offset-4">Change time</button>
            </div>
          )}
        </div>
        <a href={mailtoHref} className="shrink-0 text-sm font-semibold text-brand-700 underline-offset-4 hover:underline">Prefer email?</a>
      </div>

      <div className="mt-6 grid gap-4 md:grid-cols-2">
        <label className="text-sm font-medium text-slate-700">Your name
          <input name="name" autoComplete="name" required placeholder="Full name" className="mt-2 min-h-12 w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm outline-none transition focus:border-accent-500 focus:ring-4 focus:ring-accent-500/10" />
        </label>
        <label className="text-sm font-medium text-slate-700">Work email
          <input name="email" type="email" autoComplete="email" required placeholder="you@company.com" className="mt-2 min-h-12 w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm outline-none transition focus:border-accent-500 focus:ring-4 focus:ring-accent-500/10" />
        </label>
        <label className="text-sm font-medium text-slate-700">Company
          <input name="company" autoComplete="organization" required placeholder="Company name" className="mt-2 min-h-12 w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm outline-none transition focus:border-accent-500 focus:ring-4 focus:ring-accent-500/10" />
        </label>
        <label className="text-sm font-medium text-slate-700">Phone / WhatsApp (optional)
          <input name="phone" type="tel" autoComplete="tel" placeholder="+1 555..." className="mt-2 min-h-12 w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm outline-none transition focus:border-accent-500 focus:ring-4 focus:ring-accent-500/10" />
        </label>
        <label className="text-sm font-medium text-slate-700">Team size
          <select name="teamSize" required className="mt-2 min-h-12 w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm outline-none transition focus:border-accent-500 focus:ring-4 focus:ring-accent-500/10">
            <option value="">Select team size</option>
            {teamSizes.map((size) => <option key={size}>{size}</option>)}
          </select>
        </label>
        <label className="text-sm font-medium text-slate-700">Primary interest
          <select name="interest" required className="mt-2 min-h-12 w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm outline-none transition focus:border-accent-500 focus:ring-4 focus:ring-accent-500/10">
            <option value="">What should we focus on?</option>
            {interests.map((item) => <option key={item}>{item}</option>)}
          </select>
        </label>
      </div>

      <label className="mt-4 block text-sm font-medium text-slate-700">What is currently slowing your team down?
        <textarea name="notes" rows={3} placeholder="Describe your biggest trade workflow challenge..." className="mt-2 w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm outline-none transition focus:border-accent-500 focus:ring-4 focus:ring-accent-500/10" />
      </label>

      {(state === 'error') && message && <p role="alert" className="mt-4 rounded-2xl bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700">{message}</p>}

      <div className="mt-5 flex flex-col gap-3 sm:flex-row">
        {!selectedSlotLabel && <button type="button" disabled={isPending} onClick={() => { setMessage(''); setState('calendar'); }} className="flex-1 rounded-2xl border border-slate-200 bg-white py-3.5 text-sm font-semibold text-slate-600 transition hover:bg-slate-50">← Pick a time slot</button>}
        <button type="submit" disabled={isPending} className="flex-1 rounded-2xl bg-[linear-gradient(135deg,#1F487C,#0c7fff)] py-3.5 text-sm font-semibold text-white shadow-[0_16px_40px_rgba(12,127,255,0.26)] transition hover:-translate-y-0.5 disabled:opacity-60">
          {isPending ? 'Sending…' : 'Send demo request →'}
        </button>
      </div>
      <details className="mt-4 rounded-xl border border-slate-200 px-3 py-2 text-sm leading-6 text-slate-700">
        <summary className="cursor-pointer py-1 font-semibold text-brand-700">How we use your demo request</summary>
        <p className="mt-1">We send the information you enter to the SETU Flow team to respond and arrange your demo. We also record referral or campaign details when available to understand how visitors find SETU Flow. Please don’t include passwords or confidential customer information. <a href={`mailto:${supportEmail}?subject=SETU%20Flow%20privacy%20question`} className="font-semibold text-brand-700 underline underline-offset-2">Ask a privacy question</a>.</p>
      </details>
    </form>
  );
}
