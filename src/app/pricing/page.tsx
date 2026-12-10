import { PricingMarketingPage } from '@/components/marketing/public-pages';

export const metadata = {
  title: 'SETU Flow pricing',
  description: 'Compare Starter, Growth and Enterprise plans for trade lead capture, quoting and order execution.',
  alternates: { canonical: 'https://www.setuflowcrm.com/pricing' },
};

export default function PricingPage() {
  return <PricingMarketingPage />;
}
