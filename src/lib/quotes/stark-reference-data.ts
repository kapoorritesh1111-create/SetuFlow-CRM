import { STARK_PACKMATE_ID } from './stark-label-gst';

type Entry = { currency?: string | null };
type Charge = Entry & { amount: number | string; label?: string | null };
type Item = Entry & { quantity: number | string; unit_price: number | string | null };
type Advance = { percent?: unknown; basis?: unknown };

const FREIGHT_AT_ACTUALS = 'Freight charges as per actuals';
const FREIGHT_CLASSIFICATION = /^\s*(?:freight(?: charges)?|shipping(?: charges)?)\s*:\s*(.*?)\s*$/i;
const AT_ACTUALS = /^(?:(?:additional|extra)\s*[,;–—-]?\s*)?(?:(?:as per|at)\s+)?actuals?\.?$/i;
const UNLABELLED_AT_ACTUALS = /^freight(?: charges)?\s+(?:(?:additional|extra)\s*[,;–—-]?\s*)?(?:as per|at)\s+actuals?\.?$/i;
const CHARGE_FREIGHT = /\b(?:freight|shipping|delivery|transport(?:ation)?|courier)\b/i;
const PICKUP = /\b(?:self|customer|buyer|factory)\s+pick\s*up\b|^pick\s*up$|\b(?:customer|buyer)\s+collect(?:s|ion)?\b/i;
const SELLER_CARRIAGE = /^(?:cif|cfr|cnf|cip|cpt|dap|dpu|ddp)(?:\b|$)/i;
const EXPLICIT_EX_WORKS = /^(?:exw|ex works|ex factory)(?:\b|$)/i;
const normalizeTerm = (value: unknown) => String(value ?? '').trim().replace(/[-_]/g, ' ').replace(/\s+/g, ' ');
const nonzero = (value: unknown) =>
  (typeof value === 'number' || (typeof value === 'string' && value.trim() !== '')) && Number(value) !== 0;

/**
 * The version's saved customer terms carry the freight classification. A
 * domestic quote or absence of a freight fee alone does not classify it.
 * An explicit measured charge, included Incoterm, or pickup takes precedence.
 */
export function starkFreightNote(input: {
  customerMessage: string;
  pricingBasis?: unknown;
  charges: (Charge & { charge_type?: unknown })[];
  versionLines: { freight_add_on_usd?: unknown }[] | null;
}) {
  const lines = input.customerMessage.split(/\r?\n/).map(line => line.trim());
  const freightTerms = lines.map(line => line.match(FREIGHT_CLASSIFICATION)?.[1]).filter(value => value !== undefined);
  if (freightTerms.some(value => !AT_ACTUALS.test(value)) ||
      (!freightTerms.length && !lines.some(line => UNLABELLED_AT_ACTUALS.test(line)))) return '';
  if (SELLER_CARRIAGE.test(normalizeTerm(input.pricingBasis))) return '';
  for (const line of lines) {
    const entry = line.match(/^(Dispatch(?: mode)?|Delivery(?: type| location)?|Incoterm)\s*:\s*(.*)$/i);
    if (!entry) continue;
    const value = normalizeTerm(entry[2]);
    if (entry[1].toLowerCase() === 'incoterm' ? SELLER_CARRIAGE.test(value) || EXPLICIT_EX_WORKS.test(value) : PICKUP.test(value)) return '';
  }
  if (input.charges.some(charge => nonzero(charge.amount) &&
    (String(charge.charge_type).toLowerCase() === 'freight' || CHARGE_FREIGHT.test(charge.label ?? '')))) return '';
  if (!input.versionLines || input.versionLines.some(line => nonzero(line.freight_add_on_usd))) return '';
  return FREIGHT_AT_ACTUALS;
}

export function useStarkReference(organizationId: string, status?: string, hasIssuedVersion = false) {
  // Legacy issues had no immutable PDF snapshot. Keep those on the original renderer.
  return organizationId === STARK_PACKMATE_ID &&
    (hasIssuedVersion || !['sent', 'accepted', 'rejected', 'expired', 'converted'].includes(String(status).toLowerCase()));
}

export function summarizeStarkQuote(currency: string, items: Item[], charges: Charge[], gst: number, advance?: Advance) {
  const iso = currency.toUpperCase();
  const digits = new Intl.NumberFormat('en', { style: 'currency', currency: iso }).resolvedOptions().maximumFractionDigits ?? 2;
  const factor = 10 ** digits;
  const toMinor = (n: number) => Math.round((n + Math.sign(n) * Number.EPSILON) * factor);
  const validateCurrency = ({ currency: value }: Entry) => {
    if (value?.trim() && value.trim().toUpperCase() !== iso) throw new Error('Quotation contains amounts in more than one currency.');
  };
  const subtotal = items.reduce((sum, line) => {
    validateCurrency(line);
    return sum + toMinor(Number(line.quantity) * Number(line.unit_price));
  }, 0);
  const fees = charges.map((charge) => {
    validateCurrency(charge);
    return { label: String(charge.label || 'Additional charge'), minor: toMinor(Number(charge.amount)) };
  }).filter((charge) => charge.minor !== 0);
  const tax = toMinor(gst);
  const net = subtotal + tax + fees.reduce((sum, fee) => sum + fee.minor, 0);
  if (![subtotal, tax, net, ...fees.map(fee => fee.minor)].every(Number.isSafeInteger)) {
    throw new Error('Quotation totals contain an invalid amount.');
  }

  const percent = Number(advance?.percent);
  const basis = advance?.basis;
  // Do not infer the basis from percentage text, competitor examples, or GST treatment.
  const payable = Number.isFinite(percent) && percent > 0 && percent <= 100 &&
    (basis === 'subtotal' || basis === 'net_total')
    ? { amount: Math.round((basis === 'subtotal' ? subtotal : net) * percent / 100) / factor, percent, basis }
    : undefined;
  return {
    subtotal: subtotal / factor, gst: tax / factor,
    fees: fees.map(fee => ({ label: fee.label, amount: fee.minor / factor })),
    net: net / factor, payable,
  };
}

/** Staff review surfaces use exactly the same saved amounts and rounding as the issued PDF. */
export function summarizeStarkQuotePreview(currency: string, items: Item[], charges: Charge[], gst: number) {
  try {
    return summarizeStarkQuote(currency, items, charges, gst);
  } catch {
    // Incomplete/mixed-currency drafts must not display a conflicting estimate
    // or make the share controls appear ready. Issuance has its own validation.
    return null;
  }
}

const SMALL = ['zero','one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve','thirteen','fourteen','fifteen','sixteen','seventeen','eighteen','nineteen'];
const TENS = ['', '', 'twenty','thirty','forty','fifty','sixty','seventy','eighty','ninety'];

function words(n: number, indian: boolean): string {
  if (n < 20) return SMALL[n];
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? '-' + SMALL[n % 10] : '');
  const scales = indian
    ? [[1e12,'lakh crore'],[1e7,'crore'],[1e5,'lakh'],[1e3,'thousand'],[1e2,'hundred']] as const
    : [[1e12,'trillion'],[1e9,'billion'],[1e6,'million'],[1e3,'thousand'],[1e2,'hundred']] as const;
  for (const [factor,label] of scales) {
    if (n >= factor) return words(Math.floor(n / factor), indian) + ' ' + label +
      (n % factor ? ' ' + words(n % factor, indian) : '');
  }
  return '';
}

export function starkAmountInWords(value: number, currency: string): string {
  const { maximumFractionDigits: digits = 2 } = new Intl.NumberFormat('en', {style:'currency',currency}).resolvedOptions();
  const factor = 10 ** digits;
  const minor = Math.round(Math.abs(value) * factor);
  if (!Number.isSafeInteger(minor)) return '';
  const fraction = minor % factor;
  const whole = words(Math.floor(minor / factor), currency === 'INR');
  const units = currency === 'INR' ? ['rupees','paise'] : currency === 'USD' ? ['US dollars','cents'] :
    currency === 'EUR' ? ['euros','cents'] : currency === 'GBP' ? ['pounds sterling','pence'] : [currency,''];
  const suffix = !fraction ? '' : units[1] ? ' and ' + words(fraction, false) + ' ' + units[1] :
    ' and ' + String(fraction).padStart(digits, '0') + '/' + factor;
  const label = (value < 0 ? 'minus ' : '') + whole + ' ' + units[0] + suffix + ' only';
  return label[0].toUpperCase() + label.slice(1);
}
