import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { test } from 'node:test';
import { require as tsxRequire } from 'tsx/cjs/api';
import { resolveOrderHandoff } from '../src/features/orders/lib/order-handoff.ts';

const { buildOrderDocumentPdf, getOrderDocumentQuantity, readOrderPricingBasis } = tsxRequire(
  '../src/lib/orders/order-document-pdf.ts',
  import.meta.url,
);

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('8.2A Quick Lead keeps new buyer on coverage path before quote creation', () => {
  const leadFacade = read('src/features/leads/components/leads-workspace.tsx');
  assert.match(leadFacade, /leads-workspace-implementation/);
  const leadWorkspace = read('src/features/leads/components/workspace/leads-workspace-implementation.tsx');
  assert.match(leadWorkspace, /needsCoverageAfterQuickLead/);
  assert.match(leadWorkspace, /initialStepId: 'coverage'/);
  assert.match(leadWorkspace, /Open coverage manager/);
  assert.match(leadWorkspace, /React\.useState\(\(\) => selectedProductIds\.length \? 1 : 0\)/);
  assert.match(leadWorkspace, /Select at least one product before pricing/);
});

test('8.2A quote-to-order handoff uses the returned order ID or an explicit source quote', () => {
  const quotesPage = read('src/app/(app)/quotes/page.tsx');
  const quoteActions = read('src/features/quotes/server/actions.ts');
  assert.doesNotMatch(quotesPage, /openOrderId\s*:\s*selected\.id/);
  assert.doesNotMatch(quotesPage, /openOrderId=\$\{quoteId\}/);
  assert.match(quotesPage, /sourceQuoteId\s*:\s*selected\.id/);
  assert.match(quotesPage, /const orderId = String\(result\.record\?\.orderId/);
  assert.match(quotesPage, /params\.set\('openOrderId', orderId\);\s*else params\.set\('sourceQuoteId', quoteId\);/);
  assert.match(quoteActions, /record: \{ quoteId, orderId:/);

  const ordersLayout = read('src/app/(app)/orders/layout.tsx');
  assert.match(ordersLayout, /<OrdersProductionWorkspace8S orders=\{orders\}/);
  assert.match(ordersLayout, /<MobileOrdersWorkspace orders=\{orders\}/);
  assert.match(read('src/features/orders/components/OrdersProductionWorkspace81DRepair3.tsx'), /resolveOrderHandoff\(filteredOrders, searchParams\)/);
  assert.match(read('src/features/orders/components/mobile-orders-workspace.tsx'), /resolveOrderHandoff\(orders, searchParams\)/);

  const requested = { orderId: 'order-123', quoteId: 'quote-123' };
  const unrelated = { orderId: 'quote-123', quoteId: 'other-quote' };
  const rows = [unrelated, requested];
  assert.strictEqual(resolveOrderHandoff(rows, new URLSearchParams({ openOrderId: 'order-123', quoteId: 'other-quote' })), requested);
  assert.strictEqual(resolveOrderHandoff(rows, new URLSearchParams({ sourceQuoteId: 'quote-123' })), requested);
  assert.strictEqual(resolveOrderHandoff(rows, new URLSearchParams({ quoteId: 'quote-123' })), requested);
  assert.strictEqual(resolveOrderHandoff(rows, new URLSearchParams({ openOrderId: 'no-order', quoteId: 'quote-123' })), undefined);
  assert.strictEqual(resolveOrderHandoff(rows, new URLSearchParams({ sourceQuoteId: 'order-123' })), undefined);
});

test('8.2A Proforma and Order Confirmation preview render ordered quantity and corresponding totals', () => {
  const previewPage = read('src/app/order-documents/preview/[token]/page.tsx');
  const previewPdf = read('src/app/order-documents/preview/[token]/pdf/route.ts');
  assert.match(previewPage, /\/order-documents\/preview\/.*encodeURIComponent\(token\).*\/pdf/);
  assert.match(previewPdf, /quantity: getOrderDocumentQuantity\(line, documentType\)/);
  assert.match(previewPdf, /buildOrderDocumentPdf\(\{/);

  const line = { ordered_quantity: 75, quoted_quantity: 100, approved_quantity: 70, packed_quantity: 66, dispatched_quantity: 50, loaded_quantity: 55 };
  for (const kind of ['proforma_invoice', 'order_confirmation']) {
    const quantity = getOrderDocumentQuantity(line, kind);
    assert.equal(quantity, 75, kind);
    assert.equal(getOrderDocumentQuantity({ ...line, ordered_quantity: null }, kind), 100, kind);
    assert.equal(getOrderDocumentQuantity({ ...line, ordered_quantity: 0 }, kind), 0, kind);

    const pdf = buildOrderDocumentPdf({
      documentType: 'order-confirmation', documentNo: kind, companyName: 'QA Buyer', quoteId: 'qa-quote',
      contractId: 'qa-contract', quoteCurrency: 'USD', createdAt: '2026-12-05',
      lines: [{ productName: 'QA packaging', quantity, unitPrice: 3.25 }],
    }).toString('latin1');
    assert.match(pdf, /^%PDF-/);
    assert.match(pdf, /\(75\) Tj/, kind);
    assert.match(pdf, /\(Subtotal: USD 243\.75\) Tj/, kind);
  }
  assert.equal(getOrderDocumentQuantity(line, 'packing_list'), 66);
  assert.equal(getOrderDocumentQuantity(line, 'delivery_note'), 50);
  assert.equal(getOrderDocumentQuantity({ ...line, dispatched_quantity: null }, 'dispatch_invoice'), 55);
});


test('order documents distinguish canonical pricing basis from delivery Incoterm', () => {
  assert.equal(readOrderPricingBasis(' FOB '), 'fob');
  assert.equal(readOrderPricingBasis('Ex-Factory'), 'ex_factory');
  assert.equal(readOrderPricingBasis('CIF'), 'cif');
  assert.equal(readOrderPricingBasis('Bulk/Kg'), 'bulk_chips');
  for (const value of [null, undefined, '', 'case', 'units', 'DAP']) {
    assert.equal(readOrderPricingBasis(value), null);
  }

  const data = {
    documentType: 'order-confirmation', documentNo: 'TEST-basis', companyName: 'QA Buyer',
    quoteId: 'qa-quote', contractId: 'qa-contract', quoteCurrency: 'INR',
    deliveryBasisLabel: 'DAP',
    lines: [{ productName: 'QA packaging', quantity: 2, unitPrice: 9 }],
  };
  const pdf = buildOrderDocumentPdf({ ...data, pricingBasis: 'fob' }).toString('latin1');
  assert.match(pdf, /Pricing basis: FOB/);
  assert.match(pdf, /Delivery basis: DAP/);
  assert.match(pdf, /Subtotal: INR 18\.00/);
  const missingPricingBasis = buildOrderDocumentPdf(data).toString('latin1');
  assert.match(missingPricingBasis, /Pricing basis: As agreed/);
  assert.match(missingPricingBasis, /Delivery basis: DAP/);
});

test('8.2A preview-only document flow cannot create approved documents', () => {
  const shareActions = read('src/features/orders/server/_documents/share-actions.ts');
  assert.doesNotMatch(shareActions, /findOrCreateApprovedOrderDocument/);
  assert.match(shareActions, /findApprovedOrderDocument/);
  assert.match(shareActions, /initialStatus: 'previewed'/);
  assert.match(shareActions, /order-document-approval-required/);
  assert.match(shareActions, /approved_by: initialStatus === 'approved'/);
  assert.doesNotMatch(shareActions, /status: 'approved',\s*version_no: 1/);
});

test('8.2A order workspace exposes actual line discounts, gates, locks, and closeout', () => {
  const workspace = read('src/features/orders/components/OrdersProductionWorkspace81DRepair3.tsx');
  assert.match(workspace, /const blocker = stageBlocker\(order, stageKey\);\s*if \(blocker\)/);
  assert.match(workspace, /Approval gate required/);
  assert.match(workspace, /key === 'paid_closed' && !state\.finalInvoiceApproved/);
  assert.match(workspace, /const locked = !state\.finalInvoiceApproved \|\| isBlocked\(order\)/);
  assert.match(workspace, /saveOrderDiscountAction/);
  assert.match(workspace, /line_discount_type/);
  assert.match(workspace, /savePackingOverridesAction/);
  assert.match(workspace, /saveProcessingCheckAction/);
  assert.match(workspace, /approveDeliveryNoteAction/);
  assert.match(workspace, /Paid & Closed/);
  assert.match(workspace, /payment_received/);
  assert.match(workspace, /Close order/);
});

test('8.2A server actions enforce stage gates before later stages and closeout', () => {
  const stageActions = read('src/features/orders/server/_stage-gates/stage-gate-actions.ts');
  const firstDocActions = read('src/features/orders/server/_stage-gates/execution-order-actions.ts');
  const invoiceActions = read('src/features/orders/server/_stage-gates/dispatch-invoice-gate-actions.ts');
  assert.match(stageActions, /requireApprovedGate/);
  assert.match(stageActions, /first-document-approval-required/);
  assert.match(stageActions, /packing-approval-required/);
  assert.match(stageActions, /processing-approval-required/);
  assert.match(stageActions, /final-invoice-approval-required/);
  assert.match(stageActions, /reconciliation_status/);
  assert.match(stageActions, /documents_archived/);
  assert.match(stageActions, /status: 'completed'/);
  assert.match(firstDocActions, /actual-lines-approval-required/);
  assert.match(invoiceActions, /delivery-note-approval-required/);
  assert.match(invoiceActions, /updateDocumentGate\(formData, 'final_invoice', 'dispatch_invoice'/);
});

test('8.2A order layout carries gate and discount snapshots into UI model', () => {
  const ordersLayout = read('src/app/(app)/orders/layout.tsx');
  assert.match(ordersLayout, /metadata/);
  assert.match(ordersLayout, /approved_at, previewed_at, completed_at/);
  assert.match(ordersLayout, /line_discount_type/);
  assert.match(ordersLayout, /orderDiscountType/);
  assert.match(ordersLayout, /gates: gatesForOrder\.map/);
});

test('SF-18-055 orders server exposes only canonical root domain files', () => {
  const rootFiles = ['index.ts', 'order-documents.ts', 'order-integrations.ts', 'order-lifecycle.ts', 'order-stage-gates.ts'];
  const rootEntries = readdirSync(new URL('../src/features/orders/server', import.meta.url))
    .filter((entry) => statSync(new URL(`../src/features/orders/server/${entry}`, import.meta.url)).isFile())
    .sort();
  assert.deepEqual(rootEntries, rootFiles);
  const index = read('src/features/orders/server/index.ts');
  assert.match(index, /order-lifecycle/);
  assert.match(index, /order-stage-gates/);
  assert.match(index, /order-documents/);
  assert.match(index, /order-integrations/);
});
