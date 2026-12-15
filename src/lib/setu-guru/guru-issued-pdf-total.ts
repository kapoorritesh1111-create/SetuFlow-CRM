/**
 * Narrow reader for the plain page-content streams written by the approved
 * Stark reference renderer. Not a general PDF reader. The caller must first
 * authorize the quote and verify the immutable issuance and its version
 * against the provider receipt. Never infer a total from rates or drafts.
 */
export function readGuruIssuedPdfTotal(bytes: Uint8Array): { amount: string; currency: string } | null {
  if (bytes.length < 300 || bytes.length > 4 * 1024 * 1024) return null;
  const pdf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('latin1');
  if (!pdf.startsWith('%PDF-1.4\n')) return null;
  const end = /\nstartxref\n(\d{1,8})\n%%EOF\n?$/.exec(pdf);
  if (!end) return null;
  const xrefStart = Number(end[1]);
  const xrefHead = /^xref\n0 (\d{1,4})\n/.exec(pdf.slice(xrefStart, xrefStart + 35));
  if (!xrefHead) return null;
  const count = Number(xrefHead[1]);
  if (count < 5 || count > 1000) return null;
  const start = xrefStart + xrefHead[0].length;
  const offsets = Array.from({ length: count }, (_, i) => {
    const line = pdf.slice(start + i * 20, start + (i + 1) * 20);
    return /^\d{10} 00000 n \n$/.test(line) ? Number(line.slice(0,10)) : 0;
  });
  if (offsets.slice(1).some((value,i) => value < 9 || value >= xrefStart || value <= offsets[i])) return null;
  const object = (n: number) => {
    if (n <= 0 || n >= count) return '';
    const prefix = n + ' 0 obj\n';
    const body = pdf.slice(offsets[n], offsets[n + 1] || xrefStart);
    return body.startsWith(prefix) && body.endsWith('\nendobj\n') ? body.slice(prefix.length, -8) : '';
  };
  const pages = object(1).match(/^<< \/Type \/Pages \/Count (\d+) \/Kids \[([\d R]+)\] >>$/);
  if (!pages) return null;
  const pageIds = [...pages[2].matchAll(/(\d+) 0 R/g)].map(m => Number(m[1]));
  if (pageIds.length !== Number(pages[1]) || pageIds.length > 150) return null;
  let match: { amount: string; currency: string } | null = null;
  const totalLabel = /^BT 1 1 1 rg \/FB 9\.7 Tf 1 0 0 1 361 (\d+(?:\.\d+)?) Tm \(Net Total\) Tj ET$/;
  const amountLine = /^BT 1 1 1 rg \/(FB|FQ) 9\.7 Tf 1 0 0 1 (\d+(?:\.\d+)?) (\d+(?:\.\d+)?) Tm \(([^()\r\n]{1,40})\) Tj ET$/;
  // Plain numbers, international grouping, or Indian grouping; no negatives,
  // scientific notation, inferred currency, or free-form labels.
  const money = /^(\d{1,13}|\d{1,3}(?:,\d{3}){1,4}|\d{1,2}(?:,\d{2}){1,4},\d{3})(?:\.\d{1,4})?$/;
  for (const pageId of pageIds) {
    const page = object(pageId);
    const ref = /^<< \/Type \/Page \/Parent 1 0 R[^\n]+ \/Contents (\d+) 0 R(?: \/Annots \[[\d R]+\])? >>$/.exec(page);
    if (!ref) return null;
    const contents = object(Number(ref[1]));
    const header = /^<< \/Length (\d+) >>\nstream\n/.exec(contents);
    if (!header) return null;
    const length = Number(header[1]);
    if (length < 1 || contents.slice(header[0].length + length) !== '\nendstream') return null;
    const lines = contents.slice(header[0].length, header[0].length + length).split('\n');
    for (let i=0; i<lines.length; i++) {
      const label = totalLabel.exec(lines[i]);
      if (!label) continue;
      if (match) return null;
      const amount = amountLine.exec(lines[i + 1] ?? '');
      if (!amount || Number(amount[2]) < 440 || amount[3] !== label[1]) return null;
      if (amount[1] === 'FQ') {
        const digits = amountLine.exec(lines[i + 2] ?? '');
        if (amount[4] !== 'R' || !digits || digits[1] !== 'FB' || Number(digits[2]) <= Number(amount[2])
          || digits[3] !== label[1] || !money.test(digits[4])) return null;
        match = { amount: digits[4], currency: 'INR' };
      } else {
        const combined = /^([A-Z]{3}) (.+)$/.exec(amount[4]);
        if (!combined || !money.test(combined[2])) return null;
        match = { amount: combined[2], currency: combined[1] };
      }
    }
  }
  return match;
}
