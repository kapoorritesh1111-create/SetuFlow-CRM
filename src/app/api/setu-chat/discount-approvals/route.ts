import { revalidatePath } from 'next/cache';
import { NextResponse, type NextRequest } from 'next/server';
import { readDiscountApprovalAction } from '@/features/setu-chat/discount-approval-contract';
import { getDiscountChatContext, listDiscountApprovalConversations, getDiscountApprovalThread, changeDiscountApprovalThread } from '@/features/setu-chat/discount-approval.server';

export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'private, no-store' };
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers });

export async function GET(request: NextRequest) {
  try {
    const context = await getDiscountChatContext();
    if (!context) return json({ error: 'Approval Chat unavailable.' }, 404);
    const cardId = request.nextUrl.searchParams.get('approval');
    if (cardId === null) return json({ cards: await listDiscountApprovalConversations(context) });
    const card = await getDiscountApprovalThread(context, cardId);
    return card ? json({ card }) : json({ error: 'Approval conversation unavailable.' }, 404);
  } catch {
    return json({ error: 'Could not load approval conversations.' }, 503);
  }
}

export async function POST(request: NextRequest) {
  if (request.headers.get('origin') !== request.nextUrl.origin) return json({ error: 'Invalid request origin.' }, 403);
  const contentType = request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();
  if (contentType !== 'application/json') return json({ error: 'Invalid approval action.' }, 415);
  const action = readDiscountApprovalAction(await request.json().catch(() => null));
  if (!action) return json({ error: 'Invalid approval action.' }, 400);
  const { id, command } = action;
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
