'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { adjustPackagingPricingV5QuoteLine } from '@/features/packaging/server/pricing-v5-line-commercial-actions';

export default function StarkProofDiscount({ quoteId, leadId, lineId, unit }: { quoteId: string; leadId: string; lineId: string; unit: string }) {
  const router = useRouter();
  const [type, setType] = useState<'percent'|'amount'|'customer_price'|'none'>('percent');
  const [notice, setNotice] = useState('');
  const [pending, setPending] = useState(false);
  const className = 'mt-1 block w-full rounded-ctl border border-line bg-surface-1 px-2 py-1.5';
  return <details className="mt-2">
    <summary className="cursor-pointer text-sm font-semibold text-brand-700">Adjust price</summary>
    <form className="mt-2 grid gap-2 sm:grid-cols-2" onSubmit={async e => {
      e.preventDefault();
      if (pending) return;
      const values = new FormData(e.currentTarget);
      setPending(true);setNotice('');
      try {
        const result = await adjustPackagingPricingV5QuoteLine({
          quoteId, leadId, lineId, discountType: type, discountValue: type === 'none' ? 0 : Number(values.get('value')),
          reason: String(values.get('reason') ?? ''),
        });
        setNotice(result.ok ? 'Price adjustment saved.' : result.error || 'Price could not be adjusted.');
        if (result.ok) router.refresh();
      } catch {
        setNotice('Unable to verify the price adjustment. Reload before retrying.');
      } finally { setPending(false); }
    }}>
      <label className="text-xs font-semibold text-content-primary">Adjustment<select value={type} className={className} onChange={e => setType(e.target.value as typeof type)}>
        <option value="percent">Percent discount</option><option value="amount">₹ off per {unit}</option>
        <option value="customer_price">Final ₹ per {unit}</option><option value="none">Remove adjustment</option>
      </select></label>
      {type !== 'none' && <label className="text-xs font-semibold text-content-primary">Amount<input className={className} name="value" type="number" step="0.01" min={type === 'customer_price' ? '0.01' : '0'} max={type === 'percent' ? '99.99' : '1000000'} required/></label>}
      <label className="text-xs font-semibold text-content-primary">Reason<input className={className} name="reason" required maxLength={250}/></label>
      <button disabled={pending} className="self-end rounded-ctl border border-line px-3 py-1.5 text-xs font-semibold text-brand-700 disabled:opacity-60">Save adjustment</button>
      {notice && <p role="status" className="text-sm text-content-muted sm:col-span-2">{notice}</p>}
    </form>
  </details>;
}
