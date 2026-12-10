import Image from 'next/image';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { ArrowRight, FileCheck2, Inbox, PackageCheck, Sparkles } from 'lucide-react';
import { CustomerTrustHighlights } from './customer-trust-pages';
import { SiteShell } from './site-shell';

const steps = [
  { title: 'Capture the inquiry', body: 'Keep the buyer, requirements and follow-ups together from the first conversation.', icon: Inbox },
  { title: 'Agree on the quote', body: 'Build the offer, keep versions straight and bring approvals into the same record.', icon: FileCheck2 },
  { title: 'Hand off the order', body: 'Give operations the accepted quote, documents and open tasks, without rebuilding the deal.', icon: PackageCheck },
];

const clientLogos = [
  { src: '/clients/blue-orbit-international.jpg', alt: 'Blue Orbit International', width: 160, height: 36 },
  { src: '/clients/avanti-foods.png', alt: 'Avanti Foods', width: 76, height: 52 },
  { src: '/clients/wholesome-food.png', alt: 'Wholesome Food', width: 140, height: 48 },
  { src: '/clients/ash-and-noir.png', alt: 'Ash and Noir', width: 118, height: 42, dark: true },
  { src: '/clients/stark-packmate-logo.webp', alt: 'Stark Packmate', width: 76, height: 76 },
];

function Eyebrow({ children, light = false }: { children: ReactNode; light?: boolean }) {
  return <p className={`text-xs font-bold uppercase tracking-widest ${light ? 'text-teal-200' : 'text-teal-800'}`}>{children}</p>;
}

const primaryAction = 'inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-teal-700 px-5 py-3 text-sm font-semibold text-white transition hover:bg-teal-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600';
const textAction = 'inline-flex min-h-11 items-center gap-2 rounded text-sm font-semibold text-teal-800 underline decoration-teal-600/50 underline-offset-4 hover:decoration-teal-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700';

function ClientLogoStrip() {
  return (
    <section className="border-b border-slate-200 bg-white px-4 py-7 sm:px-6 lg:px-8" aria-label="SETU Flow customers">
      <div className="mx-auto max-w-7xl text-center">
        <p className="text-xs font-bold uppercase tracking-widest text-slate-600">Trusted by businesses growing across borders</p>
        <div className="mt-5 flex flex-wrap items-center justify-center gap-6 sm:gap-10">
          {clientLogos.map((logo) => logo.dark
            ? <div key={logo.alt} className="flex h-11 items-center rounded-xl bg-slate-900 px-4"><Image src={logo.src} alt={logo.alt} width={logo.width} height={logo.height} className="max-h-8 w-auto object-contain" /></div>
            : <Image key={logo.alt} src={logo.src} alt={logo.alt} width={logo.width} height={logo.height} className="max-h-10 w-auto max-w-32 object-contain" />)}
        </div>
      </div>
    </section>
  );
}

function ProductVisual() {
  return (
    <figure className="min-w-0 overflow-hidden rounded-2xl border border-white/20 bg-white text-slate-900 shadow-2xl">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3 sm:px-6">
        <span className="text-sm font-semibold">Order execution workspace</span>
        <span className="rounded-full bg-teal-50 px-3 py-1 text-xs font-medium text-teal-800">Demo data</span>
      </div>
      <div className="relative aspect-[1.45] overflow-hidden sm:aspect-[2.72] bg-slate-100" aria-hidden="true">
        {/* An intentionally cropped view of the existing public sample tenant image. */}
        <Image
          src="/marketing/orders-execution.png"
          alt=""
          width={1628}
          height={858}
          sizes="(min-width: 1024px) 1200px, 900px"
          priority
          className="absolute -left-[39%] -top-[170%] h-auto w-[405%] max-w-none sm:-left-[20%] sm:-top-[166%] sm:w-[209%]"
        />
      </div>
      <figcaption className="border-t border-slate-200 bg-slate-50 px-4 py-4 sm:px-6">
        <p className="text-sm font-semibold">Sales hands over the order. Operations knows what’s missing.</p>
        <p className="mt-1 text-sm leading-6 text-slate-600">An example from SETU Flow: the quote is accepted, but dispatch is blocked until documents are ready.</p>
      </figcaption>
    </figure>
  );
}

export function HomeGrowthExecutionPage() {
  return (
    <SiteShell>
      <main className="overflow-hidden bg-white text-slate-950">
        <section className="bg-gradient-to-br from-slate-950 via-slate-900 to-teal-950 px-4 py-12 text-white sm:px-6 sm:py-16 lg:px-8 lg:py-20">
          <div className="mx-auto grid max-w-7xl gap-8 lg:grid-cols-[0.97fr_1.03fr] lg:items-center lg:gap-12">
            <div>
              <Eyebrow light>Trade execution software</Eyebrow>
              <h1 className="mt-4 max-w-xl text-4xl font-semibold leading-tight tracking-tight sm:text-5xl lg:text-6xl">From buyer inquiry to shipment, <span className="text-teal-200">without <span className="whitespace-nowrap">re-entering</span> the deal.</span></h1>
              <p className="mt-5 max-w-xl text-base leading-7 text-slate-200 sm:text-lg">SETU Flow keeps buyer and supplier conversations, quotes, approvals and orders in one place for teams that buy, sell or ship across borders.</p>
              <div className="mt-7 flex flex-wrap gap-3">
                <Link href="/book-demo" className={primaryAction}>Book a Demo <ArrowRight className="h-4 w-4" aria-hidden="true" /></Link>
                <a href="#workflow" className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-white/30 px-5 py-3 text-sm font-semibold text-white transition hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-200">See the workflow</a>
              </div>
            </div>
            <ProductVisual />
          </div>
        </section>
        <ClientLogoStrip />
        <section id="workflow" aria-labelledby="workflow-title" className="scroll-mt-24 bg-slate-50 px-4 py-12 sm:px-6 sm:py-16 lg:px-8">
          <div className="mx-auto max-w-7xl">
            <Eyebrow>How it works</Eyebrow>
            <h2 id="workflow-title" className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">One record across sales and operations.</h2>
            <ol className="mt-7 grid gap-4 md:grid-cols-3">
              {steps.map(({ title, body, icon: Icon }, index) => (
                <li key={title} className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
                  <div className="flex items-center gap-3">
                    <Icon className="h-5 w-5 text-teal-800" aria-hidden="true" />
                    <span className="text-xs font-semibold text-slate-600">Step {index + 1}</span>
                  </div>
                  <h3 className="mt-3 text-xl font-semibold tracking-tight">{title}</h3>
                  <p className="mt-2 text-sm leading-6 text-slate-600">{body}</p>
                </li>
              ))}
            </ol>
            <div className="mt-4 flex flex-wrap gap-x-6">
              <Link href="/platform" className={textAction}>Explore the platform <ArrowRight className="h-4 w-4" aria-hidden="true" /></Link>
              <Link href="/solutions" className={textAction}>See industry workflows <ArrowRight className="h-4 w-4" aria-hidden="true" /></Link>
              <Link href="/compare" className={textAction}>Compare with a CRM <ArrowRight className="h-4 w-4" aria-hidden="true" /></Link>
            </div>
          </div>
        </section>
        <CustomerTrustHighlights />
        <section className="px-4 py-10 sm:px-6 sm:py-14 lg:px-8">
          <div className="mx-auto grid max-w-7xl grid-cols-[2.75rem_minmax(0,1fr)] items-start gap-x-4 gap-y-2 rounded-2xl border border-teal-200 bg-teal-50 p-5 sm:grid-cols-[2.75rem_minmax(0,1fr)_auto] sm:items-center sm:gap-5 sm:p-7">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-teal-100 text-teal-800"><Sparkles className="h-6 w-6" aria-hidden="true" /></div>
            <div className="min-w-0">
              <h2 className="text-xl font-semibold tracking-tight">See what needs attention with Setu Guru.</h2>
              <p className="mt-1 text-sm leading-6 text-slate-700">Ask what’s holding up an order, check for missing documents, or draft a follow-up for review.</p>
            </div>
            <Link href="/setu-guru-ai" className={`${textAction} col-start-2 justify-self-start sm:col-start-auto`}>Meet Setu Guru <ArrowRight className="h-4 w-4" aria-hidden="true" /></Link>
          </div>
        </section>
        <section id="why-setu-flow" aria-labelledby="why-setu-flow-title" className="scroll-mt-24 border-y border-slate-200 bg-slate-50 px-4 py-10 sm:px-6 sm:py-12 lg:px-8">
          <div className="mx-auto grid max-w-7xl items-center gap-6 sm:grid-cols-[9rem_minmax(0,1fr)] lg:gap-9">
            <Image src="/marketing/ritesh-kapoor-founder.webp" alt="Portrait of Ritesh Kapoor" width={640} height={800} sizes="(min-width: 640px) 144px, 112px" className="h-auto w-28 rounded-2xl object-cover shadow-sm ring-1 ring-slate-900/10 sm:w-36" />
            <div>
              <Eyebrow>Meet the founder</Eyebrow>
              <h2 id="why-setu-flow-title" className="mt-2 text-3xl font-semibold tracking-tight">Ritesh Kapoor</h2>
              <p className="mt-1 text-sm font-semibold text-teal-800">Founder, SETU Flow</p>
              <p className="mt-3 max-w-3xl text-base leading-7 text-slate-600">Running businesses and leading complex projects showed Ritesh where details get lost as work moves between teams. SETU Flow was built to carry the buyer’s inquiry, quote history and approvals into the order handoff, so the next team can act without piecing the deal back together.</p>
              <a href="https://www.setugroups.com/en/company#founder" className={`mt-2 ${textAction}`}>Read the full founder story</a>
            </div>
          </div>
        </section>
        <section className="px-4 py-10 sm:px-6 sm:py-14 lg:px-8">
          <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-6 rounded-2xl border border-teal-200 bg-teal-50 p-6 sm:p-9">
            <div>
              <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">Bring your workflow to the demo.</h2>
              <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-700">We’ll walk through the handoff that costs your team the most time.</p>
            </div>
            <Link href="/book-demo" className={primaryAction}>Book a Demo <ArrowRight className="h-4 w-4" aria-hidden="true" /></Link>
          </div>
        </section>
      </main>
    </SiteShell>
  );
}
