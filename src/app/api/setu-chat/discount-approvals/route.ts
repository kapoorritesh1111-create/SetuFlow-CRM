import { revalidatePath } from 'next/cache';
import { NextResponse, type NextRequest } from 'next/server';
import { getDiscountChatContext, listDiscountApprovalConversations, getDiscountApprovalThread, changeDiscountApprovalThread } from '@/features/setu-chat/discount-approval.server';

export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'private, no-store' };
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers });

export async function GET(request: NextRequest) {
  try {
    const context = await getDiscountChatContext();
    if (!context) return json({ error: 'Approval Chat unavailable.' }, 404);
    const cardId = request.nextUrl.searchParams.get('approval');
    if (!cardId) return json({ cards: await listDiscountApprovalConversations(context) });
    const card = await getDiscountApprovalThread(context, cardId);
    return card ? json({ card }) : json({ error: 'Approval conversation unavailable.' }, 404);
  } catch {
    return json({ error: 'Could not load approval conversations.' }, 503);
  }
}

export async function POST(request: NextRequest) {
  if (request.headers.get('origin') !== request.nextUrl.origin) return json({ error: 'Invalid request origin.' }, 403);
  let body: { id?: unknown; command?: unknown } | null = null;
  try { body = await request.json(); } catch { /* rejected below */ }
  const id = body?.id;
  const command = body?.command;
  if (typeof id !== 'string' || (command !== 'approve' && command !== 'reject' && command !== 'read')) return json({ error: 'Invalid approval action.' }, 400);
  try {
    const context = await getDiscountChatContext();
    if (!context) return json({ error: 'Approval Chat unavailable.' }, 404);
    const result = await changeDiscountApprovalThread(context, id, command);
    if (!result) return json({ error: 'Approval action unavailable.' }, 404);
    if (!result.ok) return json({ error: 'The saved quote or approval changed. Refresh the conversation.' }, 409);
    if (result.path) {
      revalidatePath(result.path);
      revalidatePath('/quotes/stark-discount-approvals');
    }
    return json({ ok: true });
  } catch {
    return json({ error: 'Could not save the approval action.' }, 503);
  }
}
