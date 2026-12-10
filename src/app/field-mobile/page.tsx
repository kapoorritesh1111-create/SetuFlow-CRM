import { MobileMarketingPage } from '@/components/marketing/public-pages';

export const metadata = {
  title: 'SETU Flow on mobile',
  description: 'Use your trade workspace in the browser on iPhone or Android, and learn how to add it to your Home Screen.',
  alternates: { canonical: 'https://www.setuflowcrm.com/field-mobile' },
};

export default function FieldMobilePage() {
  return <MobileMarketingPage />;
}
