import { z } from 'zod';

export const STARK_PROOF_ESTIMATE = 'stark_proof_estimate';
export const STARK_PROOF_ESTIMATE_ROLES = ['owner', 'admin', 'manager', 'sales', 'field_sales'] as const;
export const STARK_PROOF_ESTIMATE_ITEMS = {
  artwork: { label: 'Artwork / prepress', unit: 'job' },
  proof_a4: { label: 'A4 proof', unit: 'sheet' },
  proof_a3: { label: 'A3 proof', unit: 'sheet' },
  proof_a2: { label: 'A2 proof', unit: 'sheet' },
  mockup: { label: 'Mock-up making', unit: 'pc' },
  emboss: { label: 'Embossing', unit: 'block' },
  foil: { label: 'Foiling', unit: 'block' },
  spot_uv: { label: 'Spot UV', unit: 'job' },
  finishing: { label: 'Other finishing', unit: 'job' },
  courier: { label: 'Courier', unit: 'shipment' },
} as const;

export type StarkProofItem = keyof typeof STARK_PROOF_ESTIMATE_ITEMS;
const keys = Object.keys(STARK_PROOF_ESTIMATE_ITEMS) as [StarkProofItem, ...StarkProofItem[]];
const singleLine = (max: number) => z.string().trim().max(max).regex(/^[^\u0000-\u001f\u007f]*$/);
const positiveUnits = z.number().int().min(1).max(100000);
const money = z.number().finite().int().min(1).max(100000000);
const line = z.object({
  kind: z.enum(keys),
  detail: singleLine(110),
  quantity: positiveUnits,
  ratePaise: money,
  gstBasisPoints: z.number().int().min(0).max(10000),
}).strict();
export const starkProofEstimateInput = z.object({
  leadId: z.string().uuid(),
  requestKey: z.string().uuid(),
  name: singleLine(120).pipe(z.string().min(1)),
  designOptions: positiveUnits,
  samplesPerOption: positiveUnits,
  paymentTerms: singleLine(160).pipe(z.string().min(1)),
  leadTime: singleLine(120).pipe(z.string().min(1)),
  dispatch: singleLine(140).pipe(z.string().min(1)),
  poTerms: singleLine(150),
  validityDays: z.number().int().min(1).max(365),
  rows: z.array(line).min(1).max(30),
}).strict().refine(d => d.designOptions * d.samplesPerOption <= 100000, { message: 'Total physical samples must be 100,000 or fewer.' });
export type StarkProofEstimateInput = z.infer<typeof starkProofEstimateInput>;

export function decimalToHundredths(value: string): number {
  if (!/^\d{1,9}(?:\.\d{1,2})?$/.test(value.trim())) return Number.NaN;
  const [whole, fraction = ''] = value.trim().split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

export function starkProofEstimateTotals(rows: StarkProofEstimateInput['rows']) {
  return rows.reduce((sum, row) => {
    const net = row.quantity * row.ratePaise;
    const gst = Number((BigInt(net) * BigInt(row.gstBasisPoints) + BigInt(5000)) / BigInt(10000));
    return { net: sum.net + net, gst: sum.gst + gst, total: sum.total + net + gst };
  }, { net: 0, gst: 0, total: 0 });
}

export function isStarkProofEstimatePreview() {
  return process.env.VERCEL_ENV === 'preview'
    && process.env.VERCEL_GIT_COMMIT_REF === 'feature/s52-packaging-business-intelligence';
}

export function isStarkProofServiceLine(line: any): boolean {
  return line?.line_type === 'packaging'
    && line?.input_snapshot_json?.source === 'manual_packaging_price'
    && line?.input_snapshot_json?.kind === STARK_PROOF_ESTIMATE;
}
