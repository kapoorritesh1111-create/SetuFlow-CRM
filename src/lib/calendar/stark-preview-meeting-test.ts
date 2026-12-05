// A caller cannot opt a real customer into QA behavior by editing the form.
// This uses the internal identifier and contact-free label stored on the inquiry.
type TestInquiryLabel = { company_name?: string | null; contact_name?: string | null; person_name?: string | null };

export function starkMeetingFixtureLabel(inquiry: TestInquiryLabel | null) {
  return [inquiry?.company_name, inquiry?.contact_name, inquiry?.person_name]
    .map((label) => label?.trim())
    .find((label) => label && /^TEST\s*\|\s*Sprint 52\b/.test(label)) ?? null;
}

export function isStarkMeetingTestFixture(inquiry: {
  external_contact_id?: string | null;
  company_name?: string | null;
  contact_name?: string | null;
  person_name?: string | null;
  email?: string | null;
  full_phone_number?: string | null;
} | null) {
  return !!inquiry
    && /^s52-test-\d{8}-[a-z0-9-]+$/.test(inquiry.external_contact_id ?? '')
    && !!starkMeetingFixtureLabel(inquiry)
    && !inquiry.email?.trim()
    && !inquiry.full_phone_number?.trim();
}

export function starkMeetingNotice(kind: 'scheduled' | 'rescheduled' | 'walk_in', label: string, detail: string, isTest = false) {
  const lead = kind === 'rescheduled' ? 'Meeting rescheduled' : kind === 'walk_in' ? 'Walk-in meeting recorded' : 'Customer meeting scheduled';
  const display = isTest ? label.replace(/^TEST\s*\|\s*/, '') : label;
  return {
    title: `${isTest ? 'TEST | ' : ''}${lead}: ${display}`,
    body: isTest ? `TEST only. No action needed. ${detail}` : detail,
  };
}
