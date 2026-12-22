export const STARK_FREIGHT_OPTIONS = ['Included', 'At actuals', 'Customer pickup'] as const;
type Freight = typeof STARK_FREIGHT_OPTIONS[number];
export const starkCommercialDate = (now = new Date()) =>
  new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
export function defaultStarkValidity(now = new Date()) {
  const date = new Date(starkCommercialDate(now) + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() + 30);
  return date.toISOString().slice(0, 10);
}
export function validStarkDate(value: string, now = new Date()) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value && value >= starkCommercialDate(now);
}
const clean = (value: unknown) => typeof value === 'string' ? value.trim() : '';
function specific(value: string) {
  return value && !/^(?:n\/?a|tbd|unknown|not specified|to be (?:confirmed|determined)|confirm(?: place)? before sending)$/i.test(value);
}
const LABEL = /^(Payment terms|Shipping details|Freight|Freight charges|Shipping charges)\s*:/i;
const AT_ACTUALS = /^(?:(?:extra|additional)\s*[,;–—-]?\s*)?(?:(?:as per|at)\s+)?actuals?\.?$/i;
function values(message: string, labels: string[]) {
  return message.split(/\r?\n/).flatMap(line => {
    const at = line.indexOf(':');
    const key = line.slice(0, at).trim().toLowerCase();
    return at >= 0 && labels.includes(key) ? [line.slice(at+1).trim()] : [];
  });
}
function freightChoice(value: string): Freight | '' {
  if (AT_ACTUALS.test(value)) return 'At actuals';
  if (/^included(?: in (?:the )?(?:quote|price|total))?\.?$/i.test(value)) return 'Included';
  if (/^(?:customer|buyer|self|factory) pick[-_ ]?up\.?$/i.test(value)) return 'Customer pickup';
  return '';
}
export function readStarkCommercialTerms(customerMessage: unknown) {
  const message = clean(customerMessage);
  const freightLines = values(message, ['freight','freight charges','shipping charges']);
  const candidates = freightLines.length ? freightLines.map(freightChoice)
    : message.split(/\r?\n/).some(line => /^freight(?: charges)?\s+(?:as per|at) actuals?\.?$/i.test(line.trim())) ? ['At actuals' as const] : [];
  const freight = candidates[0] && candidates.every(choice => choice === candidates[0]) ? candidates[0] : '';
  const delivery = values(message, ['delivery']).find(value => specific(value) && !/^domestic(?: \(india\))?$/i.test(value));
  const shipping = values(message,['shipping details','delivery location']).find(specific) || delivery || '';
  return {
    payment: values(message, ['payment terms']).find(specific) || '',
    shipping: shipping.replace(/^Domestic \(India\)\s*[—–-]\s*/i, ''),
    freight: freight as Freight | '',
  };
}
export function starkReviewChecks(input: {
  company?: unknown; contact?: unknown; email?: unknown; phone?: unknown; customerMessage?: unknown; validUntil?: unknown;
}, now = new Date()) {
  const terms = readStarkCommercialTerms(input.customerMessage);
  const name = clean(input.contact) || clean(input.company);
  const email = clean(input.email);
  const phone = clean(input.phone);
  const hasChannel = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(email) || /^\+?[0-9 ().-]+$/.test(phone) && phone.replace(/\D/g,'').length >= 7;
  const validity = clean(input.validUntil);
  const missing = [
    !specific(name) || !hasChannel ? 'buyer contact' : '',
    !validStarkDate(validity, now) ? 'valid-until date' : '',
    !terms.payment ? 'payment terms' : '',
    !terms.freight ? 'freight choice' : '',
    !terms.shipping && terms.freight !== 'Customer pickup' ? 'shipping details' : '',
  ].filter(Boolean);
  return { ...terms, validity, missing, buyer: [name,[email,phone].filter(Boolean).join(' / ')].filter(Boolean).join(' · ') };
}
export function assembleStarkCommercialTerms(previous: unknown, input: { payment: string; shipping: string; freight: string }) {
  const payment = clean(input.payment);
  const shipping = clean(input.shipping);
  const freight = STARK_FREIGHT_OPTIONS.find(option => option === input.freight);
  if (!specific(payment) || !freight || (!specific(shipping) && freight !== 'Customer pickup') ||
      payment.length > 280 || shipping.length > 480 || /[\r\n]/.test(payment + shipping)) {
    throw new Error('Enter payment terms, a freight choice and shipping details (unless the customer is picking up).');
  }
  // Preserve existing lead time, export data, other commercial lines and free-text notes.
  // The explicit freight selection replaces unlabelled legacy freight-at-actuals notes.
  const notes = clean(previous).split(/\r?\n/).filter(line => {
    const value = line.trim();
    return value && !LABEL.test(value) && !/^freight(?: charges)?\s+(?:as per|at) actuals?\.?$/i.test(value);
  });
  return [...notes, 'Payment terms: '+payment, ...(shipping ? ['Shipping details: '+shipping] : []), 'Freight: '+freight].join('\n');
}
