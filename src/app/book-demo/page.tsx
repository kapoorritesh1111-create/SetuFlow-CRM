import { BookDemoMarketingPage } from '@/components/marketing/public-pages';

export const metadata = {
  title: 'Request a SETU Flow demo',
  description: 'Choose a preferred time in your timezone for a walkthrough of how SETU Flow connects inquiries, quotes and orders.',
  alternates: { canonical: 'https://www.setuflowcrm.com/book-demo' },
};

export default function BookDemoPage() {
  return <BookDemoMarketingPage />;
}
