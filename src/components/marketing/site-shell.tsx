'use client';

import Link from 'next/link';
import Image from 'next/image';
import { useState } from 'react';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { LanguageSelector } from './language-selector';
import { GlobalTranslator } from './global-translator';
import { SetuGuruLiteWidget } from '@/features/setu-guru/setu-guru-lite-widget';

const navItems: [string, string][] = [
  ['/platform', 'Platform'],
  ['/solutions', 'Solutions'],
  ['/setu-guru-ai', 'Setu Guru AI'],
  ['/field-mobile', 'Mobile'],
  ['/pricing', 'Pricing'],
  ['/compare', 'Compare'],
];

const sharedHeroRoutes = new Set([
  '/solutions',
  '/setu-guru-ai',
  '/field-mobile',
  '/pricing',
  '/compare',
  '/trade-show-trial',
]);

function MenuIcon() {
  return <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round"><path d="M3 6h18M3 12h18M3 18h18" /></svg>;
}

function CloseIcon() {
  return <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round"><path d="M18 6 6 18M6 6l12 12" /></svg>;
}

function HomeIcon() {
  return <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><path d="M3 9.5L12 3l9 6.5V20a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9.5z" /><path d="M9 21V12h6v9" /></svg>;
}

function SharedMarketingHeroBackground({ strong = false }: { strong?: boolean }) {
  return (
    <div className="setu-shared-hero-background" aria-hidden="true">
      <iframe className="setu-shared-hero-background__frame" src="/marketing/setuflow-bg-video.html" title="" tabIndex={-1} loading="eager" />
      <div className={strong ? 'setu-shared-hero-background__overlay setu-shared-hero-background__overlay--strong' : 'setu-shared-hero-background__overlay'} />
      <div className="setu-shared-hero-background__glow" />
    </div>
  );
}

function FooterLink({ href, children, active }: { href: string; children: ReactNode; active: boolean }) {
  return <Link href={href} className={`text-sm font-medium transition hover:text-accent-700 ${active ? 'font-semibold text-accent-700' : 'text-slate-600'}`}>{children}</Link>;
}

export function SiteShell({ children }: { children: ReactNode }) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const pathname = usePathname();
  const isActive = (href: string) => pathname === href;
  const isHome = pathname === '/';
  const isVideoHeroPage = pathname === '/trade-show-trial';
  const hasSharedHeroBackground = sharedHeroRoutes.has(pathname);
  const headerClassName = isVideoHeroPage
    ? 'sticky top-0 z-40 border-b border-white/15 bg-brand-marketing-nav/90 shadow-[0_12px_38px_rgba(0,0,0,0.18)] backdrop-blur-2xl'
    : 'sticky top-0 z-40 border-b border-brand-700/10 bg-white/95 shadow-[0_8px_24px_rgba(31,72,124,0.07)] backdrop-blur-xl';
  const navLinkClassName = (active: boolean) => isVideoHeroPage
    ? `relative whitespace-nowrap rounded-lg px-2.5 py-2 text-[13px] font-semibold transition ${active ? 'bg-white/15 text-white' : 'text-white/85 hover:bg-white/10 hover:text-white'}`
    : `relative whitespace-nowrap rounded-lg px-2.5 py-2 text-[13px] font-semibold transition ${active ? 'bg-teal-50 text-accent-700' : 'text-slate-600 hover:bg-slate-50 hover:text-slate-950'}`;

  const shellClassName = hasSharedHeroBackground
    ? `setu-shared-hero-shell ${isVideoHeroPage ? 'setu-shared-hero-shell--trial' : 'setu-shared-hero-shell--home'}`
    : undefined;

  return (
    <div className="setu-marketing-shell min-h-screen bg-white text-slate-900">
      <GlobalTranslator />
      <header className={headerClassName}>
        <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3 sm:px-6 lg:px-8">
          <Link href="/" className="flex items-center gap-2 rounded-xl" onClick={() => setMobileOpen(false)}>
            <Image src="/logos/setu-flow-logo.png" alt="Setu Flow — AI-powered Trade Execution OS" width={200} height={60} className="h-[48px] w-auto" />
            {!isHome && <span className={`hidden items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition sm:inline-flex xl:hidden ${isVideoHeroPage ? 'border-white/20 bg-white/10 text-white/85 hover:bg-white/15 hover:text-white' : 'border-slate-200 bg-slate-50 text-slate-600 hover:border-teal-200 hover:bg-teal-50 hover:text-teal-800'}`}><HomeIcon />Home</span>}
          </Link>

          <nav className="hidden items-center gap-1 xl:flex" aria-label="Main navigation">
            {navItems.map(([href, label]) => {
              const active = isActive(href);
              return <Link key={href} href={href} className={navLinkClassName(active)} aria-current={active ? 'page' : undefined}>{label}{active && <span className="absolute bottom-0 left-1/2 h-0.5 w-4 -translate-x-1/2 translate-y-[1px] rounded-full bg-accent-700" />}</Link>;
            })}
            <div className="ml-3 flex items-center gap-2">
              <LanguageSelector />
              <Link href="/roi-calculator" className={`whitespace-nowrap rounded-full border px-4 py-2 text-[13px] font-semibold transition hover:-translate-y-0.5 ${isVideoHeroPage ? 'border-white/25 bg-white text-accent-700 hover:bg-teal-50' : isActive('/roi-calculator') ? 'border-accent-700 bg-teal-50 text-accent-700' : 'border-accent-700/30 bg-white text-accent-700 hover:bg-[#eef6fb]'}`}>ROI Calculator</Link>
              <Link href="/book-demo" aria-current={isActive('/book-demo') ? 'page' : undefined} className="whitespace-nowrap rounded-full bg-brand-700 px-4 py-2 text-[13px] font-semibold text-white shadow-sm transition hover:bg-brand-800">Book Demo</Link>
              <Link href="/client-login" className={`whitespace-nowrap rounded-full border px-4 py-2 text-[13px] font-semibold transition ${isVideoHeroPage ? 'border-white/25 bg-white/10 text-white hover:bg-white/20' : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'}`}>Enter workspace</Link>
            </div>
          </nav>

          <div className="flex items-center gap-2 xl:hidden">
            {!isHome && <Link href="/" className={`hidden items-center gap-1 rounded-full border px-2.5 py-1.5 text-[11px] font-semibold min-[440px]:flex ${isVideoHeroPage ? 'border-white/20 text-white/90' : 'border-slate-200 text-slate-600'}`}><HomeIcon />Home</Link>}
            <LanguageSelector compact />
            <Link href="/client-login" className="rounded-full bg-brand-700 px-3 py-1.5 text-xs font-semibold text-white shadow-md">Enter</Link>
            <button onClick={() => setMobileOpen(!mobileOpen)} className={`flex h-9 w-9 items-center justify-center rounded-xl border shadow-sm ${isVideoHeroPage ? 'border-white/20 bg-white/10 text-white' : 'border-slate-200 bg-white text-slate-700'}`} aria-label={mobileOpen ? 'Close menu' : 'Open menu'} aria-expanded={mobileOpen}>{mobileOpen ? <CloseIcon /> : <MenuIcon />}</button>
          </div>
        </div>

        {mobileOpen && (
          <nav className="border-t border-brand-700/10 bg-white/98 px-4 pb-5 pt-3 shadow-lg backdrop-blur-xl xl:hidden" aria-label="Mobile navigation">
            <div className="flex flex-col gap-0.5">
              <Link href="/" onClick={() => setMobileOpen(false)} className={`flex items-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold transition ${isHome ? 'bg-teal-50 text-accent-700' : 'text-slate-700 hover:bg-slate-50'}`} aria-current={isHome ? 'page' : undefined}><HomeIcon />Home{isHome && <span className="ml-auto h-1.5 w-1.5 rounded-full bg-accent-700" />}</Link>
              {[...navItems, ['/roi-calculator', 'ROI Calculator'] as [string, string], ['/book-demo', 'Book Demo'] as [string, string]].map(([href, label]) => {
                const active = isActive(href);
                return <Link key={href} href={href} onClick={() => setMobileOpen(false)} className={`flex items-center justify-between rounded-xl px-4 py-3 text-sm font-semibold transition ${active ? 'bg-teal-50 text-accent-700' : 'text-slate-700 hover:bg-slate-50 hover:text-accent-700'}`} aria-current={active ? 'page' : undefined}>{label}{active && <span className="h-1.5 w-1.5 rounded-full bg-accent-700" />}</Link>;
              })}
            </div>
          </nav>
        )}
      </header>

      <div className={shellClassName}>
        {hasSharedHeroBackground && <SharedMarketingHeroBackground strong={isVideoHeroPage} />}
        {children}
      </div>
      <SetuGuruLiteWidget />

      <footer className="border-t border-brand-700/10 bg-white">
        <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
          <div className="grid gap-10 lg:grid-cols-[1.5fr_1fr_1fr_1fr]">
            <div>
              <Link href="/" className="inline-flex rounded-xl"><Image src="/logos/setu-flow-logo.png" alt="Setu Flow" width={150} height={46} className="h-10 w-auto" /></Link>
              <p className="mt-4 max-w-[22rem] text-sm leading-7 text-slate-600">AI-powered Trade Execution OS for importers, exporters, manufacturers and distributors — from market opportunity to final dispatch.</p>
              <a href="mailto:help@setugroups.com" className="mt-4 inline-flex rounded text-sm font-semibold text-accent-700 underline-offset-4 hover:underline">help@setugroups.com</a>
            </div>

            <div>
              <p className="text-[10px] font-semibold uppercase tracking-[0.20em] text-slate-500">Platform</p>
              <ul className="mt-4 space-y-3">{navItems.slice(0, 4).map(([href, label]) => <li key={href}><FooterLink href={href} active={isActive(href)}>{label}</FooterLink></li>)}</ul>
            </div>

            <div>
              <p className="text-[10px] font-semibold uppercase tracking-[0.20em] text-slate-500">Company</p>
              <ul className="mt-4 space-y-3">
                <li><FooterLink href="/training" active={isActive('/training')}>Product Overview</FooterLink></li>
                <li><FooterLink href="/pricing" active={isActive('/pricing')}>Pricing</FooterLink></li>
                <li><FooterLink href="/compare" active={isActive('/compare')}>Compare</FooterLink></li>
                <li><FooterLink href="/roi-calculator" active={isActive('/roi-calculator')}>ROI Calculator</FooterLink></li>
                <li><FooterLink href="/book-demo" active={isActive('/book-demo')}>Book a demo</FooterLink></li>
                <li><FooterLink href="/customers/stark-packmate" active={isActive('/customers/stark-packmate')}>Stark Packmate story</FooterLink></li>
              </ul>
            </div>

            <div>
              <p className="text-[10px] font-semibold uppercase tracking-[0.20em] text-slate-500">Access</p>
              <ul className="mt-4 space-y-3">
                <li><a href="mailto:help@setugroups.com" className="text-sm font-medium text-slate-600 transition hover:text-accent-700">Contact support</a></li>
                <li><FooterLink href="/trust" active={isActive('/trust')}>Trust &amp; data control</FooterLink></li>
                <li><a href="mailto:admin@setugroups.com" className="text-sm font-medium text-slate-600 transition hover:text-accent-700">Sales &amp; demos</a></li>
                <li className="flex flex-wrap gap-x-3">
                  <a href="tel:+17069936121" aria-label="US: +1 706-993-6121. Call this number" className="inline-flex min-h-11 items-center gap-2 whitespace-nowrap rounded text-sm font-medium text-slate-600 underline-offset-4 hover:text-accent-700 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-700"><Image src="/flags/us.svg" alt="" aria-hidden="true" width={20} height={14} className="h-3.5 w-5 rounded-sm border border-slate-200 object-cover" /><span>US: +1 706-993-6121</span></a>
                  <a href="tel:+995551156868" aria-label="Georgia: +995 551 156 868. Call this number" className="inline-flex min-h-11 items-center gap-2 whitespace-nowrap rounded text-sm font-medium text-slate-600 underline-offset-4 hover:text-accent-700 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-700"><Image src="/flags/ge.svg" alt="" aria-hidden="true" width={20} height={14} className="h-3.5 w-5 rounded-sm border border-slate-200 object-cover" /><span>Georgia: +995 551 156 868</span></a>
                </li>
                <li><FooterLink href="/trade-show-trial" active={isActive('/trade-show-trial')}>Trade show trial</FooterLink></li>
                <li><FooterLink href="/client-login" active={isActive('/client-login')}>Enter workspace</FooterLink></li>
              </ul>
            </div>
          </div>
          <div className="mt-10 flex flex-col items-start gap-4 border-t border-slate-100 pt-8 sm:flex-row sm:items-center sm:justify-between"><p className="text-xs text-slate-500" suppressHydrationWarning>&copy; {new Date().getFullYear()} Setu Groups. All rights reserved.</p><p className="text-xs text-slate-500">Trade Execution OS for global import-export teams.</p></div>
        </div>
      </footer>
    </div>
  );
}
