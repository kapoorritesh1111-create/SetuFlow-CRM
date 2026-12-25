export const NATIVE_CALENDAR_GUEST_LIMIT = 4;
export const nativeCalendarGuestAddress = /^[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,189}\.[A-Za-z]{2,24}$/;
export type CalendarPeopleValue = { emails: string[]; draft: string };
const splitRecipients = /[;,\r\n]+/;
export const calendarRecipientSeparators = /[;,\r\n]/;

function emailAddress(raw: string): string | null {
  const address = (raw.match(/^[^<>]*<([^<>]+)>$/)?.[1] ?? raw).trim().toLowerCase();
  if (address.length > 254 || !/^[^\s@<>]+@[^\s@<>.]+(?:\.[^\s@<>.]+)+$/.test(address)) return null;
  return address;
}

export function resolveCalendarPeople(value: CalendarPeopleValue, otherEmails: string[] = []) {
  const emails = [...value.emails];
  const invalid: string[] = [];
  const duplicate: string[] = [];
  const crossRole: string[] = [];
  for (const item of value.draft.split(splitRecipients).map(text => text.trim()).filter(Boolean)) {
    const email = emailAddress(item);
    if (!email) invalid.push(item);
    else if (otherEmails.includes(email)) crossRole.push(item);
    else if (emails.includes(email)) duplicate.push(email);
    else emails.push(email);
  }
  return { emails, invalid, duplicate, crossRole };
}

export function initialCalendarPeople(existing: string[], draft = ''): CalendarPeopleValue {
  const emails = Array.from(new Set(existing.map(address => address.trim().toLowerCase()).filter(Boolean)));
  const result = resolveCalendarPeople({ emails, draft });
  return { emails: result.emails, draft: result.invalid.join(', ') };
}

export function calendarPeopleForSave(required: CalendarPeopleValue, optional: CalendarPeopleValue, native: boolean) {
  const first = resolveCalendarPeople(required);
  const second = resolveCalendarPeople(optional, first.emails);
  if (first.invalid.length || second.invalid.length) {
    return { error: 'Correct or clear the incomplete attendee email address before saving.' } as const;
  }
  const overlap = second.crossRole.length > 0 || optional.emails.some(email => first.emails.includes(email));
  if (overlap) return { error: 'An email address is listed as both required and optional. Keep each attendee in one list.' } as const;
  if (first.duplicate.length || second.duplicate.length) {
    return { error: 'An email address is already added. Clear the duplicate text before saving.' } as const;
  }
  const all = [...first.emails, ...second.emails];
  if (native && all.length > NATIVE_CALENDAR_GUEST_LIMIT) {
    return { error: 'SETU Meet allows up to four guests total, including optional attendees.' } as const;
  }
  if (native && all.some(email => !nativeCalendarGuestAddress.test(email))) {
    return { error: 'Check the guest email addresses for SETU Meet.' } as const;
  }
  return { required: first.emails, optional: second.emails } as const;
}
