import React from 'react';
import type { summarizeStarkSalesRatings } from '@/lib/reporting/stark-sales-ratings';

const number = new Intl.NumberFormat('en-IN');

export function StarkSalesRatings({ rows }: { rows: ReturnType<typeof summarizeStarkSalesRatings> | null }) {
  return <section aria-labelledby="stark-sales-rating-heading" className="rounded-panel border border-line bg-surface p-4 md:p-5">
    <h2 id="stark-sales-rating-heading" className="text-section font-semibold">Sales quote approvals</h2>
    <p className="mt-1 text-small text-content-muted">
      Signed by customers during this period, credited to the quote creator. Internal approvals, drafts, sends and test quotes
      don’t count. Sales Won is tracked separately.
    </p>
    {!rows ? <p role="status" className="mt-3 text-small">Approval or pricing evidence is unavailable.</p>
      : !rows.length ? <p className="mt-3 text-small">No eligible Sales or Field Sales members found.</p>
      : <div className="mt-4 max-w-full overflow-x-auto" role="region" aria-label="Sales quote approvals by creator" tabIndex={0}>
        <table className="w-full min-w-96 text-left text-small">
          <caption className="sr-only">Buyer approvals with and without a discount, by quote creator</caption>
          <thead className="border-b border-line text-content-muted">
            <tr>
              <th scope="col" className="p-2 font-semibold">Quote creator</th>
              <th scope="col" className="p-2 text-right font-semibold">Buyer approvals</th>
              <th scope="col" className="p-2 text-right font-semibold">No discount</th>
              <th scope="col" className="p-2 text-right font-semibold">With discount</th>
              <th scope="col" className="p-2 text-right font-semibold">Price not verified</th>
              <th scope="col" className="p-2 text-right font-semibold">No-discount share</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.map(row => <tr key={row.userId}>
              <th scope="row" className="p-2 font-semibold">
                {row.label}<span className="block font-normal text-content-muted">{row.roleLabel}</span>
              </th>
              {[row.approved, row.withoutDiscount, row.withDiscount, row.unknownDiscount].map((value, column) =>
                <td key={column} className="p-2 text-right tabular-nums">{number.format(value)}</td>)}
              <td className="p-2 text-right tabular-nums">{row.withoutDiscountRate === null ? '—' : number.format(row.withoutDiscountRate) + '%'}</td>
            </tr>)}
          </tbody>
        </table>
      </div>}
    <p className="mt-3 text-small text-content-muted">
      No-discount share is the percentage of buyer approvals with verified pricing that had no product-line discount.
      It is not a conversion rate or a compensation score.
    </p>
  </section>;
}
