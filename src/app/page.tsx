import { HomeGrowthExecutionPage } from '@/components/marketing/home-growth-execution-page';

export const metadata = {
  title: 'Trade execution from inquiry to shipment',
  description: 'Keep buyer inquiries, quotes, approvals, orders and shipping documents connected in one trade workspace.',
  alternates: { canonical: 'https://www.setuflowcrm.com/' },
};

export default function HomePage() {
  return <HomeGrowthExecutionPage />;
}
