import { NextResponse } from 'next/server';
import { getGuruLearningAccess, guruRequestOriginOk, GURU_UUID } from '@/lib/setu-guru/learning-access.server';
import { postGuruExpertReply } from '@/lib/setu-guru/learning-expert.server';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
const headers = { 'Cache-Control': 'private, no-store' };

export async function POST(request: Request) {
  if (!guruRequestOriginOk(request)) return NextResponse.json({ error: 'Invalid request origin.' }, { status: 403, headers });
  const access = await getGuruLearningAccess();
  if (!access?.canPublish || access.expertUserId !== access.userId) {
    return NextResponse.json({ error: 'Only the case expert can send this private reply.' }, { status: 403, headers });
  }
  const input = await request.json().catch(() => null);
  const answer = typeof input?.answer === 'string' ? input.answer.replace(/\r\n/g, '\n').trim() : '';
  if (!input || !GURU_UUID.test(String(input.caseId)) || !GURU_UUID.test(String(input.requestId))
      || answer.length < 2 || answer.length > 5000 || /[\u0000-\u0008\u000b-\u001f\u007f]/.test(answer)) {
    return NextResponse.json({ error: 'Enter a valid edited reply of 2–5,000 characters.' }, { status: 400, headers });
  }
  const result = await postGuruExpertReply(access, { caseId: input.caseId, requestId: input.requestId, answer });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status, headers });
  return NextResponse.json(result, { status: 201, headers });
}
