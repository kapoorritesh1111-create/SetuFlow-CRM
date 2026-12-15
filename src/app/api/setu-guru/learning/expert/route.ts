import { NextResponse } from 'next/server';
import { getGuruLearningAccess, guruRequestOriginOk } from '@/lib/setu-guru/learning-access.server';
import {
  EXPERT_USER_NAME, listGuruExpertCases, openGuruExpertCase, parseGuruExpertInput,
} from '@/lib/setu-guru/learning-expert.server';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
const headers = { 'Cache-Control': 'private, no-store' };

export async function GET() {
  const access = await getGuruLearningAccess();
  if (!access) return NextResponse.json({ available: false, isExpert: false, expertName: EXPERT_USER_NAME, cases: [] }, { headers });
  const cases = await listGuruExpertCases(access);
  if (!cases) return NextResponse.json({ error: 'Expert chat is temporarily unavailable.' }, { status: 503, headers });
  return NextResponse.json({
    available: Boolean(access.expertUserId),
    expertName: EXPERT_USER_NAME, isExpert: access.expertUserId === access.userId, cases,
  }, { headers });
}

export async function POST(request: Request) {
  if (!guruRequestOriginOk(request)) return NextResponse.json({ error: "Invalid request origin." }, { status: 403, headers });
  const access = await getGuruLearningAccess();
  if (!access) return NextResponse.json({ error: 'Expert chat is unavailable in this workspace.' }, { status: 403, headers });
  const input = parseGuruExpertInput(await request.json().catch(() => null));
  if (!input) return NextResponse.json({ error: 'Enter a valid question up to 3,000 characters.' }, { status: 400, headers });
  const result = await openGuruExpertCase(access, input);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status, headers });
  return NextResponse.json(result, { status: 201, headers });
}
