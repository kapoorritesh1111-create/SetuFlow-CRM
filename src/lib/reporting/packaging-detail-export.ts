import type { loadPackagingReport } from './packaging-kpi-source';
import type { PackagingExportDetail } from './packaging-request';

export type PackagingExportRow = { label: string; value: string | number | null; status?: 'available' | 'partial' | 'unavailable' | 'not_recorded' };
export type PackagingExportDetails = { title: string; rows: PackagingExportRow[] };
type DetailData = Pick<NonNullable<Awaited<ReturnType<typeof loadPackagingReport>>>, 'commercial' | 'pipeline' | 'operations'>;

/** Aggregate display values only: never put record identifiers or customer data in this export. */
export function buildPackagingDetailExport(detail: PackagingExportDetail, data: DetailData): PackagingExportDetails {
  const rows: PackagingExportRow[] = [];
  const titles = { commercial: 'Quotation and product details', pipeline: 'CRM pipeline', operations: 'Trade events and operations' };
  const add = (label: string, value: PackagingExportRow['value'], status?: PackagingExportRow['status']) => {
    rows.push({ label, value, status: status ?? (value === null ? 'unavailable' : 'available') });
  };
  if (detail === 'commercial') {
    const quote = data.commercial;
    add('Quotations created', quote?.lifecycle.created ?? null);
    add('Confirmed sent', quote?.lifecycle.sendingEvidence === 'available' ? quote.lifecycle.confirmedSent : null);
    add('Accepted quotations', quote?.lifecycle.acceptanceEvidence === 'available' ? quote.lifecycle.accepted : null);
    add('Open quotations (current snapshot)', quote?.lifecycle.open ?? null);
    for (const [label, values] of [
      ['Quoted value', quote?.values.quoted], ['Accepted value', quote?.values.accepted],
      ['Recorded win value', quote?.values.won], ['Realized revenue', quote?.values.realized],
    ] as const) {
      if (!values || values.status === 'unavailable') add(label, null);
      else if (!values.byCurrency.length) add(label, null, 'not_recorded');
      else for (const total of values.byCurrency) add(label + ' (' + total.currency + ')', String(total.amount));
      if (values?.recordsWithoutValue) add(label + ' — records without value', values.recordsWithoutValue);
    }
    const products = quote?.products;
    if (!products || products.status === 'unavailable') add('Packaging families', null);
    else if (!products.rows.length) add('Packaging families', null, products.status === 'partial' ? 'partial' : 'not_recorded');
    else for (const group of products.rows) {
      const status = products.status === 'partial' ? 'partial' : 'available';
      add(group.name + ' — quoted', group.quotedQuotes, status);
      add(group.name + ' — accepted', group.acceptedQuotes, status);
      for (const quantity of group.quotedQuantityByUnit) add(group.name + ' — quoted quantity (' + quantity.unit + ')', quantity.amount, status);
      for (const spec of group.recordedSpecifications ?? []) add(group.name + ' — ' + spec.label + ' (lines)', spec.lines, status);
    }
  } else if (detail === 'pipeline') {
    const { snapshot, period } = data.pipeline ?? {};
    add('Open opportunities (current snapshot)', snapshot?.states.open ?? null);
    add('Stage unknown (current snapshot)', snapshot?.states.unknown ?? null);
    add('First wins in period', period?.firstWins ?? null);
    add('Distinct lost in period', period?.distinctLostLeads ?? null);
    if (period?.lossReasons) for (const row of period.lossReasons) add('Loss reason: ' + row.category, row.count);
    if (snapshot) {
      for (const stage of snapshot.openByStage) add('Open stage: ' + stage.label, stage.count);
      for (const total of snapshot.openCurrencyTotals) add('Open pipeline value (' + total.currency + ')', String(total.amount));
      if (snapshot.unvaluedOpen) add('Open without eligible value', snapshot.unvaluedOpen);
      for (const [label, value] of Object.entries(snapshot.openAgeSinceCreation)) add('Open age: ' + label, value);
    }
  } else {
    const dataOps = data.operations;
    if (dataOps?.enabledTrade) {
      add('Trade-event distinct captures', dataOps.trade?.captured ?? null);
      add('Trade-event duplicates marked', dataOps.trade?.markedDuplicate ?? null);
      add('Trade-event distinct CRM leads converted', dataOps.trade?.converted ?? null);
    }
    if (dataOps?.enabledProduction) {
      add('Production orders created', dataOps.production?.opened ?? null);
      add('Production orders completed', dataOps.production?.completed ?? null);
    }
  }
  return { title: titles[detail], rows };
}
