import type { ConstructionLayerV5, CostMasterRateV5 } from './types';

export const STARK_FRAME_PRICING_ORG_ID = 'b97913cb-3b95-4247-8ced-ffdc0d392d2a';

type StockWebRow = { required_max_mm?: number; stock_web_mm: number };

// Same catalogue and fit rules already used by Stark’s published SUP template.
// 595 mm is available PE stock, but cannot replace a wider physical web.
const innerStock: StockWebRow[] = [
  { required_max_mm: 585, stock_web_mm: 590 },
  { required_max_mm: 660, stock_web_mm: 670 },
  { stock_web_mm: 770 },
];
const sealantStock: StockWebRow[] = [
  { required_max_mm: 590, stock_web_mm: 595 },
  { required_max_mm: 660, stock_web_mm: 675 },
  { stock_web_mm: 775 },
];

function stockWidth(requiredMm: number, rows: StockWebRow[]) {
  return rows.find(({required_max_mm: max, stock_web_mm: width}) =>
    Number(width) >= requiredMm && (max == null || requiredMm <= Number(max))
  )?.stock_web_mm ?? null;
}

export function starkFrameLayerWebMm(
  layer: ConstructionLayerV5 & { master: CostMasterRateV5 },
  requiredMm: number,
  rules: Record<string, unknown>,
) {
  const { code } = layer.master;
  if (layer.is_print_layer || code === 'MAT_AL_FOIL_9') return requiredMm <= 760 ? 760 : null;
  const innerRules = Array.isArray(rules.inner_web_ladder) ? rules.inner_web_ladder : innerStock;
  const sealantRules = Array.isArray(rules.pe_web_ladder) ? rules.pe_web_ladder : sealantStock;
  const chosen = Number(stockWidth(requiredMm, layer.is_sealant_layer ? sealantRules : innerRules));
  return Number.isFinite(chosen) && chosen > 0 ? chosen : null;
}
