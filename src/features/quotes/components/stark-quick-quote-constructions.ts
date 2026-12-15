type ConstructionOption = {
  name?: string | null;
  structure_label?: string | null;
  sealant_code?: string | null;
  pe_micron?: number | null;
};

// Reorder only the PE variants of the same published material stack. Do not
// change eligibility, repricing IDs, or the order of different stacks.
export function sortStarkConstructionOptions<T extends ConstructionOption>(options: readonly T[]): T[] {
  const buckets = new Map<string, Array<{ option: T; micron: number }>>();
  const keyFor = (option: T) => {
    const name = option.name ?? '';
    const gauge = /\b(\d{2,3})\s*(?:µm?|microns?)?\s*PE\b|\bPE\s*[-_ ]?\s*(\d{2,3})\b/i;
    const match = name.match(gauge);
    if (!match) return null;
    return { key: name.replace(gauge, 'PE gauge').toLowerCase(), micron: Number(option.pe_micron ?? match[1] ?? match[2]) };
  };
  for (const option of options) {
    const info = keyFor(option);
    if (!info || !Number.isFinite(info.micron)) continue;
    const bucket = buckets.get(info.key) ?? [];
    bucket.push({ option, micron: info.micron });
    buckets.set(info.key, bucket);
  }
  for (const bucket of buckets.values()) bucket.sort((a,b) => a.micron - b.micron);
  return options.map(option => {
    const info = keyFor(option);
    return info && Number.isFinite(info.micron) ? (buckets.get(info.key)?.shift()?.option ?? option) : option;
  });
}

export function starkSupConstructionLabel(option: ConstructionOption): string {
  const name = option.name?.trim() ?? '';
  const structure = option.structure_label?.trim() ?? '';
  if (!name || !structure) return name || structure;
  if (structure.split(/\s*\/\s*/).length < 2) return name;
  const normalize = (s: string) => s.toLowerCase().replace(/[\W_µ]+/g, '');
  if (normalize(name).includes(normalize(structure))) return name;
  // SUP display names currently end with “PE60” or “95 PE”. The resolved
  // stack supplies that layer, so remove only this terminal duplicate.
  const description = name.replace(/\s*(?:[·–—|/-]\s*)?(?:PE\s*[-_ ]?\s*\d{2,3}|\d{2,3}\s*(?:µm?\s*)?PE)\s*$/i, '').trim();
  return description ? `${description} · ${structure}` : structure;
}
