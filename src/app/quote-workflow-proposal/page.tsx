import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import QuoteWorkflowDemo from './quote-workflow-demo';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Stark Packmate quote proposal',
  robots: { index: false, follow: false },
};

export default function QuoteWorkflowProposalPage() {
  if (
    process.env.VERCEL_ENV !== 'preview' ||
    process.env.VERCEL_GIT_COMMIT_REF !== 'preview/stark-quote-workflow-proposal'
  ) notFound();
  return <QuoteWorkflowDemo />;
}

