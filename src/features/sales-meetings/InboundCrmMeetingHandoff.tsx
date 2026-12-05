import Link from 'next/link';
import { readExactActiveInboundInquiry } from '@/features/integrations/interakt/inbound-workspace';
import { StarkMeetingPanel } from './StarkMeetingPanel';

export async function InboundCrmMeetingHandoff({ inquiryId, canWork }: { inquiryId: string; canWork: boolean }) {
  const inquiry = canWork ? await readExactActiveInboundInquiry(inquiryId) : null;
  if (!inquiry) return (
    <section className="rounded-panel border border-line bg-surface p-4" aria-label="Meeting handoff">
      <p className="text-small">The requested inquiry is unavailable. No other customer has been opened.</p>
      <Link href="/leads/inbound" className="text-small font-semibold text-brand-700">Return to Inbound</Link>
    </section>
  );
  const label = (value: unknown) => typeof value === 'string' ? value.trim() : '';
  const customer = label(inquiry.person_name) || label(inquiry.contact_name) || 'Customer';
  return (
    <section className="space-y-3 rounded-panel border border-line bg-surface p-4" aria-label="Meeting from Inbound">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div><h2 className="text-section font-semibold">Arrange meeting from Inbound</h2>
          <p className="text-small text-content-secondary">This meeting stays linked to the inquiry. No CRM lead is created automatically.</p></div>
        <Link prefetch={false} href={'/leads/inbound?review=' + encodeURIComponent(inquiry.id)} className="text-small font-semibold text-brand-700">Back to inquiry</Link>
      </div>
      <StarkMeetingPanel entityType="inbound_lead" entityId={inquiry.id} customerName={customer}
        companyName={label(inquiry.company_name) || customer}
        customerEmail={label(inquiry.email) || null} customerPhone={label(inquiry.full_phone_number) || null} canWork={canWork} compact />
    </section>
  );
}
