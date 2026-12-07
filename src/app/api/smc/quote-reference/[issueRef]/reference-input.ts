export const INTERNAL_ORG = '3327b9a7-aadb-44b0-9793-30c4045d3c92';
export const ANCHOR_ISSUE = 'S52-PBI-024';
const RELATED_ISSUES = new Set([ANCHOR_ISSUE, 'S52-PBI-025', 'S52-PBI-026', 'S52-PBI-027', 'S52-PBI-028', 'S52-PBI-029']);
export const MAX_BYTES = 1024 * 1024;

export function issueAllowed(issueRef: string, write = false) {
  return write ? issueRef === ANCHOR_ISSUE : RELATED_ISSUES.has(issueRef);
}

// The cookie is used only to narrow access: it is never treated as proof of
// identity, membership, or role. Do not fall back to a different workspace.
export function selectedInternalOrg(value: string | undefined, userId: string) {
  if (!value) return false;
  let decoded = value;
  try { decoded = decodeURIComponent(value); } catch { return false; }
  if (decoded === INTERNAL_ORG) return true; // existing legacy cookie format
  try {
    const selection = JSON.parse(decoded);
    return selection?.userId === userId && selection?.organizationId === INTERNAL_ORG;
  } catch { return false; }
}

const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const END = Buffer.from([0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130]);

export async function readReference(request: Request): Promise<{ bytes: Buffer } | { status: number }> {
  if (request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'image/png') {
    return { status: 415 };
  }
  const rawSize = request.headers.get('content-length');
  const declaredSize = rawSize != null && /^\d+$/.test(rawSize) ? Number(rawSize) : null;
  if (declaredSize != null && declaredSize > MAX_BYTES) return { status: 413 };
  const reader = request.body?.getReader();
  if (!reader) return { status: 400 };

  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BYTES) {
        await reader.cancel().catch(() => {});
        return { status: 413 };
      }
      chunks.push(value);
    }
  } catch {
    return { status: 400 };
  } finally { reader.releaseLock(); }

  if ((declaredSize != null && declaredSize !== size) || size < 45) return { status: 400 };
  const bytes = Buffer.concat(chunks, size);
  // Reject a mismatched file type. These bytes are stored and downloaded as an
  // attachment; the server does not parse, execute or render uploaded images.
  if (!bytes.subarray(0, 8).equals(SIGNATURE) || !bytes.subarray(-12).equals(END)
    || bytes.readUInt32BE(8) !== 13 || bytes.toString('ascii', 12, 16) !== 'IHDR'
    || bytes.readUInt32BE(16) === 0 || bytes.readUInt32BE(20) === 0) {
    return { status: 415 };
  }
  return { bytes };
}
