// Server-side only: the caller supplies its verified service-role connection.
// Public readers may use an issued token; internal reads must authorize the
// quote with normal workspace RLS before passing an exact issuance id.
import type { StarkPrintedItemCodes } from './stark-quote-render-context.server';
import { createHash, randomBytes } from 'node:crypto';

const STARK_ID = 'b97913cb-3b95-4247-8ced-ffdc0d392d2a';
const TOKEN = /^starkq1_[A-Za-z0-9_-]{43}$/;
const SHA256 = /^[a-f0-9]{64}$/;
const MAX_PDF_BYTES = 4 * 1024 * 1024;
type Row = Record<string, unknown>;
type Scope = { organizationId: string; quoteId: string; leadId: string };
export type StarkQuoteIssueSource = {
  quote: Row;
  version: Row;
  lines: Row[];
  versionLines: Row[];
  charges: Row[];
};
export type StarkQuoteIssueContext = {
  quoteVersionId: string;
  validUntil: string;
  sourceFingerprint: string;
  source: StarkQuoteIssueSource;
};
export type StarkQuoteIssuance = {
  issuanceId: string;
  quoteVersionId: string;
  validUntil: string;
  reviewToken: string;
  pdfSha256: string;
};
export type StarkQuoteIssuedPdf = Omit<StarkQuoteIssuance, 'reviewToken'> & {
  policyRevision: string;
  bytes: Uint8Array;
};

type IssuanceRpc = { rpc: (name: string, args: Row) => PromiseLike<{ data: unknown; error?: {code?: string; message?: string} | null }> };

const asRow = (value: unknown): Row | null => value && typeof value === 'object' && !Array.isArray(value) ? value as Row : null;
const requireText = (value: unknown): string => {
  if (typeof value !== 'string' || value.length === 0) throw new Error('Invalid issued quotation data.');
  return value;
};
const requireRows = (value: unknown): Row[] => {
  if (!Array.isArray(value) || value.some((row) => !asRow(row))) throw new Error('Invalid quotation snapshot.');
  return value as Row[];
};

export function isStarkQuoteIssuanceToken(value: string): boolean {
  return TOKEN.test(value);
}

function hasPdfHeader(bytes: Uint8Array) {
  return bytes.length >= 10 && bytes.length <= MAX_PDF_BYTES &&
    bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46 && bytes[4] === 0x2d;
}

export class StarkIssuedQuoteError extends Error {
  constructor(readonly status: 400 | 404 | 409 | 503, message: string) {
    super(message);
  }
}

async function call(client: unknown, name: string, params: Row): Promise<Row | null> {
  const { data, error } = await (client as IssuanceRpc).rpc(name, params);
  if (error?.code === '40001') throw new StarkIssuedQuoteError(409, 'The quote changed or is not ready to issue. Review it and try again.');
  if (error?.code === 'P0002') throw new StarkIssuedQuoteError(404, 'Quote link not found.');
  if (error?.code === '22023') throw new StarkIssuedQuoteError(400, 'Check the required quotation decision fields.');
  if (error) throw new StarkIssuedQuoteError(503, 'The issued quote service is unavailable.');
  if (!Array.isArray(data) || data.length > 1) throw new Error('Invalid issued quotation data.');
  return asRow(data[0]);
}

function scoped(scope: Scope) {
  return {
    p_organization_id: scope.organizationId, p_quote_id: scope.quoteId, p_lead_id: scope.leadId,
  };
}

export async function loadStarkQuoteIssueContext(client: unknown, scope: Scope): Promise<StarkQuoteIssueContext | null> {
  if (scope.organizationId !== STARK_ID) return null;
  const row = await call(client, 'app_s52_stark_quote_issue_context', scoped(scope));
  if (!row) return null;
  const sourceFingerprint = requireText(row.source_fingerprint);
  const snapshot = asRow(row.source_snapshot);
  const quote = asRow(snapshot?.quote);
  const version = asRow(snapshot?.version);
  const quoteVersionId = requireText(row.quote_version_id);
  if (!snapshot || !quote || !version || !SHA256.test(sourceFingerprint) ||
      quote.id !== scope.quoteId || quote.organization_id !== scope.organizationId ||
      quote.lead_id !== scope.leadId || quote.current_version_id !== quoteVersionId || version.id !== quoteVersionId) {
    throw new Error('Quotation snapshot does not match the requested quote version.');
  }
  return {
    quoteVersionId,
    validUntil: requireText(row.valid_until),
    sourceFingerprint,
    source: { quote, version, lines: requireRows(snapshot.lines), versionLines: requireRows(snapshot.versionLines), charges: requireRows(snapshot.charges) },
  };
}

export async function issueStarkQuote(
  client: unknown,
  input: Scope & { actorId: string; quoteVersionId: string; sourceFingerprint: string; policyRevision: string; itemCodes?: StarkPrintedItemCodes; render: (token: string) => Promise<Uint8Array> },
): Promise<StarkQuoteIssuance> {
  if (input.organizationId !== STARK_ID || !SHA256.test(input.sourceFingerprint) ||
      !input.policyRevision.trim() || input.policyRevision.length > 100) throw new Error('Invalid Stark quote issuance request.');
  const token = 'starkq1_' + randomBytes(32).toString('base64url');

  // The renderer must draw commercial facts from the captured context, not by
  // reloading the editable quote. The RPC rechecks that exact source fingerprint
  // after rendering, and the winning artifact is reused if issuance races.
  const pdf = Buffer.from(await input.render(token));
  if (!hasPdfHeader(pdf)) throw new Error('The issued quote renderer did not return a valid PDF.');
  const itemCodes = input.itemCodes && Object.keys(input.itemCodes).length ? input.itemCodes : undefined;
  const row = await call(client, itemCodes ? 'app_s52_stark_quote_issue_pdf_with_item_codes' : 'app_s52_stark_quote_issue_pdf', {
    ...scoped(input),
    p_actor_id: input.actorId,
    p_quote_version_id: input.quoteVersionId,
    p_source_fingerprint: input.sourceFingerprint,
    p_policy_revision: input.policyRevision,
    ...(itemCodes ? {p_item_codes:itemCodes} : {}),
    p_review_token: token,
    p_pdf_bytes: '\\x' + pdf.toString('hex'),
  });
  if (!row) throw new Error('Quote issuance was not confirmed.');
  const reviewToken = requireText(row.review_token);
  const pdfSha256 = requireText(row.pdf_sha256);
  if (!isStarkQuoteIssuanceToken(reviewToken) || !SHA256.test(pdfSha256) ||
      (reviewToken === token && pdfSha256 !== createHash('sha256').update(pdf).digest('hex')) ||
      row.quote_version_id !== input.quoteVersionId) {
    throw new Error('Issued quotation failed integrity verification.');
  }
  return {
    issuanceId: requireText(row.issuance_id), quoteVersionId: input.quoteVersionId, reviewToken, pdfSha256,
    validUntil: requireText(row.valid_until),
  };
}

export async function readStarkQuotePdf(
  client: unknown,
  input: { quoteId: string; token: string } | { quoteId: string; organizationId: string; issuanceId: string },
): Promise<StarkQuoteIssuedPdf | null> {
  if ('token' in input ? !isStarkQuoteIssuanceToken(input.token) : input.organizationId !== STARK_ID || !input.issuanceId) return null;
  const row = await call(client, 'app_s52_stark_quote_read_issued_pdf', {
    p_quote_id: input.quoteId,
    p_review_token: 'token' in input ? input.token : null,
    p_organization_id: 'organizationId' in input ? input.organizationId : null,
    p_issuance_id: 'issuanceId' in input ? input.issuanceId : null,
  });
  if (!row) return null;
  const pdfHex = requireText(row.pdf_hex);
  const pdfSha256 = requireText(row.pdf_sha256);
  if (pdfHex.length > MAX_PDF_BYTES * 2 || !/^(?:[0-9a-f]{2})+$/.test(pdfHex)) throw new Error('Invalid issued quotation bytes.');
  const bytes = Buffer.from(pdfHex, 'hex');
  if (!hasPdfHeader(bytes) || !SHA256.test(pdfSha256) || createHash('sha256').update(bytes).digest('hex') !== pdfSha256) {
    throw new Error('Issued quotation failed integrity verification.');
  }
  return {
    issuanceId: requireText(row.issuance_id), quoteVersionId: requireText(row.quote_version_id), pdfSha256,
    validUntil: requireText(row.valid_until), policyRevision: requireText(row.policy_revision), bytes,
  };
}

export type StarkIssuedDecision = 'approved' | 'rejected' | 'revision_requested';
export type StarkIssuedReview = {
  quoteId: string;
  quoteNumber: string | null;
  quoteVersionId: string;
  versionNo: number;
  validUntil: string;
  state: StarkIssuedDecision | 'open' | 'expired' | 'superseded';
  decisionAt: string | null;
  signerName: string | null;
  policyRevision: string;
};

const optionalText = (value: unknown) => typeof value === 'string' && value ? value : null;
const reviewStates = new Set<unknown>(['approved', 'rejected', 'revision_requested', 'open', 'expired', 'superseded']);

export async function readStarkIssuedQuoteReview(client: unknown, input: { token: string }): Promise<StarkIssuedReview | null> {
  if (!isStarkQuoteIssuanceToken(input.token)) return null;
  const row = await call(client, 'app_s52_stark_quote_issued_review', { p_review_token: input.token });
  if (!row) return null;
  if (!reviewStates.has(row.state) || typeof row.version_no !== 'number' || !Number.isInteger(row.version_no) || row.version_no < 1) {
    throw new Error('Invalid issued quotation state.');
  }
  return {
    quoteId: requireText(row.quote_id), quoteNumber: optionalText(row.quote_number), quoteVersionId: requireText(row.quote_version_id),
    versionNo: row.version_no, validUntil: requireText(row.valid_until), state: row.state as StarkIssuedReview['state'],
    decisionAt: optionalText(row.decision_at), signerName: optionalText(row.signer_name), policyRevision: requireText(row.policy_revision),
  };
}

export async function recordStarkIssuedQuoteEmail(client: unknown, input: {
  quoteId: string; issuanceId: string; actorId: string; recipient: string; providerId: string;
}): Promise<void> {
  if (!input.providerId.trim()) throw new Error('Email provider receipt was missing.');
  const row = await call(client, 'app_s52_stark_quote_record_email', {
    p_quote_id: input.quoteId, p_issuance_id: input.issuanceId, p_actor_id: input.actorId,
    p_recipient: input.recipient, p_provider_id: input.providerId,
  });
  if (row?.issuance_id !== input.issuanceId) throw new Error('Quote email evidence was not confirmed.');
}

export async function recordStarkIssuedQuoteDecision(client: unknown, input: {
  token: string; decision: StarkIssuedDecision; signerName: string; acceptedTerms: boolean; comment: string;
}) {
  if (!isStarkQuoteIssuanceToken(input.token)) throw new StarkIssuedQuoteError(404, 'Quote link not found.');
  const row = await call(client, 'app_s52_stark_quote_record_decision', {
    p_review_token: input.token, p_decision: input.decision, p_signer_name: input.signerName,
    p_accepted_terms: input.acceptedTerms, p_comment: input.comment,
  });
  if (!row || row.decision !== input.decision || typeof row.created !== 'boolean' ||
      (input.decision === 'approved' && (!row.order_id || !row.contract_id))) {
    throw new StarkIssuedQuoteError(503, 'The customer decision and handoff could not be confirmed.');
  }
  return {
    decision: input.decision, reviewedAt: requireText(row.reviewed_at), quoteId: requireText(row.quote_id),
    quoteVersionId: requireText(row.quote_version_id), leadId: requireText(row.lead_id),
    orderId: optionalText(row.order_id), contractId: optionalText(row.contract_id),
    notifyUserId: optionalText(row.notify_user_id), created: row.created,
  };
}

/** Requires prior quote authorization through the normal workspace/RLS reader. */
export async function readLatestStarkQuotePdf(client: unknown, input: {
  quoteId: string; organizationId: string; quoteVersionId: string;
}): Promise<StarkQuoteIssuedPdf | null> {
  if (input.organizationId !== STARK_ID || !input.quoteVersionId) return null;
  const row = await call(client, 'app_s52_stark_quote_latest_issued_id', {
    p_quote_id: input.quoteId, p_organization_id: input.organizationId, p_quote_version_id: input.quoteVersionId,
  });
  if (!row) return null;
  return readStarkQuotePdf(client, { quoteId: input.quoteId, organizationId: input.organizationId, issuanceId: requireText(row.issuance_id) });
}
