import Image from 'next/image';
import Link from 'next/link';
import { ArrowRight, FileDown, LifeBuoy, LockKeyhole, UsersRound } from 'lucide-react';
import { SiteShell } from './site-shell';

export const starkPackmateStory = {
  path: '/customers/stark-packmate',
  client: 'Stark Packmate',
  quotesCreated: '389',
  messagesLogged: '20,000+',
} as const;

const primary = 'inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-teal-700 px-5 py-3 text-sm font-semibold text-white transition hover:bg-teal-800';
const secondary = 'inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-5 py-3 text-sm font-semibold text-slate-900 transition hover:border-teal-700 hover:text-teal-800';
const inlineLink = 'inline-flex items-center gap-2 font-semibold text-teal-800 underline underline-offset-4 hover:text-teal-950';

function MeasurementDates() {
  return <><time dateTime="2026-11-06">6 November</time>–<time dateTime="2026-12-03">3 December 2026</time>, India time</>;
}

export function CustomerTrustHighlights() {
  return (
    <section aria-labelledby="customer-proof-title" className="border-y border-slate-200 bg-white px-4 py-10 sm:px-6 sm:py-12 lg:px-8">
      <div className="mx-auto grid max-w-7xl gap-4 lg:grid-cols-3">
        <article className="rounded-2xl border border-teal-200 bg-teal-50 p-5 sm:p-7 lg:col-span-2">
          <p className="text-xs font-bold uppercase tracking-widest text-teal-800">Customer story · Flexible packaging</p>
          <h2 id="customer-proof-title" className="mt-2 text-2xl font-semibold tracking-tight">How Stark Packmate uses SETU Flow</h2>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-700">Over four weeks, two members of Stark Packmate’s sales team created <strong>{starkPackmateStory.quotesCreated} quotes</strong> in SETU Flow.</p>
          <Link href={starkPackmateStory.path} className={`${inlineLink} mt-3 min-h-11 text-sm`}>Read the Stark Packmate story <ArrowRight className="h-4 w-4" aria-hidden="true" /></Link>
        </article>
        <article className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-7">
          <p className="text-xs font-bold uppercase tracking-widest text-teal-800">For buyers</p>
          <h2 className="mt-2 text-xl font-semibold tracking-tight">Trust &amp; data control</h2>
          <p className="mt-2 text-sm leading-6 text-slate-700">See how workspace access works, what teams can export and where to get help.</p>
          <Link href="/trust" className={`${inlineLink} mt-3 min-h-11 text-sm`}>Read the trust overview <ArrowRight className="h-4 w-4" aria-hidden="true" /></Link>
        </article>
      </div>
    </section>
  );
}

export function StarkPackmateStoryPage() {
  return (
    <SiteShell>
      <main>
        <section className="bg-gradient-to-br from-slate-950 via-slate-900 to-teal-950 px-4 py-12 text-white sm:px-6 sm:py-16 lg:px-8">
          <div className="mx-auto grid max-w-6xl gap-8 lg:grid-cols-2 lg:items-center">
            <div>
              <div className="flex items-center gap-3">
                <Image src="/clients/stark-packmate-logo.webp" alt="" width={48} height={48} className="h-12 w-12 rounded-lg bg-white object-contain" />
                <p className="text-xs font-bold uppercase tracking-widest text-teal-200">Customer story · Stark Packmate</p>
              </div>
              <h1 className="mt-5 max-w-xl text-4xl font-semibold leading-tight tracking-tight sm:text-5xl lg:text-6xl">From packaging inquiry to quote.</h1>
              <p className="mt-4 max-w-xl text-base leading-7 text-slate-200 sm:text-lg">Stark Packmate, a flexible-packaging manufacturer, uses SETU Flow to organize incoming requests and prepare quotes from configured packaging products.</p>
              <Link href="#workflow-demo" className="mt-6 inline-flex min-h-12 items-center gap-2 rounded-xl border border-white/40 px-5 py-3 text-sm font-semibold text-white transition hover:bg-white/10">See the product workflow <ArrowRight className="h-4 w-4" aria-hidden="true" /></Link>
            </div>
            <div className="rounded-2xl border border-white/20 bg-white p-5 text-slate-950 shadow-2xl sm:p-8">
              <h2 className="text-lg font-semibold tracking-tight">Four weeks of workspace activity</h2>
              <p className="mt-1 text-sm text-slate-700"><MeasurementDates /></p>
              <dl className="mt-5 grid gap-4 sm:grid-cols-2">
                <div className="rounded-xl bg-teal-50 p-4">
                  <dt className="text-sm font-semibold text-slate-900">Quotes created by two sales team members</dt>
                  <dd className="mt-2 text-4xl font-semibold tracking-tight text-teal-800">{starkPackmateStory.quotesCreated}</dd>
                </div>
                <div className="rounded-xl bg-slate-100 p-4">
                  <dt className="text-sm font-semibold text-slate-900">Inbound and outbound messages logged</dt>
                  <dd className="mt-2 text-4xl font-semibold tracking-tight text-slate-900">{starkPackmateStory.messagesLogged}</dd>
                </div>
              </dl>
              <p className="mt-4 text-sm leading-6 text-slate-700">A four-week production activity snapshot. The quote count measures creation, not quotes sent, deals won or revenue.</p>
            </div>
          </div>
        </section>
        <section className="mx-auto max-w-6xl px-4 py-10 sm:px-6 sm:py-14 lg:px-8">
          <p className="text-xs font-bold uppercase tracking-widest text-teal-800">The workflow</p>
          <h2 className="mt-3 max-w-3xl text-3xl font-semibold tracking-tight sm:text-4xl">Keep the request and the quote connected.</h2>
          <p className="mt-4 max-w-3xl text-base leading-7 text-slate-700">The sales team uses the inbound queue to work through incoming conversations. When a request is ready to quote, staff can carry customer requirements into the quotation and use configured packaging products and pricing rules to prepare it.</p>
        </section>
        <section id="workflow-demo" aria-labelledby="demo-title" className="scroll-mt-24 border-y border-slate-200 bg-slate-50 px-4 py-10 sm:px-6 sm:py-14 lg:px-8">
          <div className="mx-auto max-w-6xl">
            <p className="text-xs font-bold uppercase tracking-widest text-teal-800">Product examples</p>
            <h2 id="demo-title" className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">Inquiry → quote → order handoff</h2>
            <p className="mt-3 max-w-3xl text-base leading-7 text-slate-700">These are separate demo views from the released SETU Flow product. They do not show Stark Packmate’s workspace or a single transaction.</p>
            <figure className="mt-6 max-w-4xl overflow-hidden rounded-2xl border border-slate-200 bg-white">
              <Image src="/marketing/released-workflow-demo.png" alt="SETU Flow demo screenshots: source review for inquiry capture, a guided quote flow, and an order blocked from dispatch while documents are missing." width={1410} height={1394} sizes="(min-width: 1024px) 896px, 100vw" className="h-auto w-full" />
              <figcaption className="px-4 py-3 text-sm text-slate-700 sm:px-6">
                <a href="/marketing/released-workflow-demo.png" className={inlineLink}>Open full-size workflow screenshots <ArrowRight className="h-4 w-4" aria-hidden="true" /></a>
              </figcaption>
            </figure>
          </div>
        </section>
        <section className="mx-auto max-w-6xl px-4 py-10 sm:px-6 sm:py-14 lg:px-8">
          <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">See how it would work for your team.</h2>
          <div className="mt-5 flex flex-wrap gap-3">
            <Link href="/book-demo" className={primary}>Book a Demo <ArrowRight className="h-4 w-4" aria-hidden="true" /></Link>
            <Link href="/trust" className={secondary}>Trust &amp; data control</Link>
          </div>
        </section>
      </main>
    </SiteShell>
  );
}

const trustTopics = [
  {
    title: 'Individual access',
    icon: LockKeyhole,
    text: 'People sign in with individual accounts. Workspace access requires membership, and roles determine which actions someone can take, such as sending quotes or managing settings.',
  },
  {
    title: 'Workspace administration',
    icon: UsersRound,
    text: 'Workspace administrators are the point of contact for team access. Ask us before rollout which roles and workspace controls fit your team.',
  },
  {
    title: 'Available exports',
    icon: FileDown,
    text: 'Available exports include CSV for supported reports and PDF for quotations, subject to access. If you need specific records for migration or offboarding, confirm what is available with us.',
  },
  {
    title: 'A contact for questions',
    icon: LifeBuoy,
    text: 'Contact us if your procurement team needs details on hosting, retention or contractual data-handling terms. We can discuss the requirements for your setup.',
  },
];

export function TrustOverviewPage() {
  return (
    <SiteShell>
      <main>
        <section className="border-b border-slate-200 bg-slate-50 px-4 py-12 sm:px-6 sm:py-16 lg:px-8">
          <div className="mx-auto max-w-6xl">
            <p className="text-xs font-bold uppercase tracking-widest text-teal-800">Buyer information</p>
            <h1 className="mt-3 text-4xl font-semibold tracking-tight sm:text-5xl">Trust &amp; data control</h1>
            <p className="mt-4 max-w-2xl text-base leading-7 text-slate-700 sm:text-lg">How access works in SETU Flow, what your team can export and who to contact before rollout.</p>
          </div>
        </section>
        <section aria-labelledby="workspace-trust" className="mx-auto max-w-6xl px-4 py-10 sm:px-6 sm:py-14 lg:px-8">
          <h2 id="workspace-trust" className="text-3xl font-semibold tracking-tight">Inside your workspace</h2>
          <div className="mt-6 grid gap-4 sm:grid-cols-2">
            {trustTopics.map(({ title, icon: Icon, text }) => (
              <article key={title} className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-7">
                <Icon className="h-6 w-6 text-teal-800" aria-hidden="true" />
                <h3 className="mt-4 text-xl font-semibold tracking-tight">{title}</h3>
                <p className="mt-2 text-sm leading-6 text-slate-700">{text}</p>
              </article>
            ))}
          </div>
        </section>
        <section id="website-requests" aria-labelledby="website-requests-title" className="scroll-mt-24 border-y border-slate-200 bg-slate-50 px-4 py-9 sm:px-6 sm:py-12 lg:px-8">
          <div className="mx-auto max-w-6xl">
            <h2 id="website-requests-title" className="text-2xl font-semibold tracking-tight">When you request a demo</h2>
            <p className="mt-3 max-w-3xl text-sm leading-7 text-slate-700">We send the information you enter to the SETU Flow team to respond and arrange the demo. We also record referral or campaign details when available to understand how visitors find SETU Flow. Please don’t include customer records, passwords or other confidential information.</p>
            <div className="mt-5 flex flex-wrap gap-3">
              <a href="mailto:help@setugroups.com" className={primary}>Contact SETU Flow support <ArrowRight className="h-4 w-4" aria-hidden="true" /></a>
              <Link href="/book-demo" className={secondary}>Book a Demo</Link>
            </div>
          </div>
        </section>
      </main>
    </SiteShell>
  );
}
