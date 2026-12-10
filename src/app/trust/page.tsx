import { TrustOverviewPage } from '@/components/marketing/customer-trust-pages';

export const metadata = {
  title: 'Trust and data control',
  description: 'Understand SETU Flow workspace access, supported exports, support and demo requests.',
  alternates: { canonical: 'https://www.setuflowcrm.com/trust' },
};

export default function TrustPage() {
  return <TrustOverviewPage />;
}
