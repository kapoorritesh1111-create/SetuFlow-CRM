import { NextResponse } from 'next/server';
import { getGuruLearningAccess, GURU_UUID, guruRequestOriginOk } from '@/lib/setu-guru/learning-access.server';
import { approvedGuruText } from '@/lib/setu-guru/learning-knowledge';

export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'private, no-store' };
const json = (value: unknown, status = 200) => NextResponse.json(value, { status, headers });

export async function GET(request: Request) {
  const access = await getGuruLearningAccess({ reportUnavailable: true }).catch(() => undefined);
  if (access === undefined) return json({error:'Guru learning is temporarily unavailable.'},503);
  if (!access) return json({ enabled:false, canTeach:false, expertAvailable:false });
  const basic = { enabled:true, canTeach:access.canPublish, canPracticeTeaching:access.canPracticeTeaching, expertAvailable:access.userId !== access.expertUserId, canReviewExpert:access.userId === access.expertUserId };
  if (new URL(request.url).searchParams.get('manage') !== '1' || !access.canPublish) return json(basic);
  const {data,error} = await (access.service as any).rpc('app_s52_guru_pilot_summary',{p_actor:access.userId});
  if(error) return json({...basic,error:'Knowledge and learning activity are temporarily unavailable.'},503);
  return json({...basic,...data});
}

export async function POST(request: Request) {
  if (!guruRequestOriginOk(request)) return json({error:'This request is not allowed.'},403);
  const access = await getGuruLearningAccess().catch(() => null);
  if (!access) return json({error:'Guru teaching is not available in this workspace.'},403);
  const body = await request.json().catch(() => null);
  if (!body || Array.isArray(body) || typeof body !== 'object') return json({error:'Enter a reusable question and answer.'},400);
  if (body.practice === true) {
    if (!access.canPracticeTeaching) return json({error:'Teaching practice is not available for this account.'},403);
    if (body.source !== 'text' || body.replacesKnowledgeId != null || body.sourceCaseId != null)
      return json({error:'Practice only accepts a new text lesson.'},400);
    const draft = approvedGuruText(body);
    if (!draft) return json({error:'Enter a reusable question and answer without customer links, emails, phone numbers or quote/order IDs.'},400);
    // Never write a practice lesson to Supabase or expose it to other users.
    return json({practice:true, question:draft.question, answer:draft.answer});
  }
  if (!access.canPublish) return json({error:'Only the designated Stark Packmate teacher can publish answers.'},403);
  const replaces = body.replacesKnowledgeId ?? null;
  if (replaces !== null && (typeof replaces !== 'string' || !GURU_UUID.test(replaces)))
    return json({error:'Select a valid answer to replace.'},400);
  const content = approvedGuruText(body);
  if (!content) return json({error:'Enter a question and answer without customer links, emails, phone numbers or quote/order IDs.'},400);
  const expertCase = body.sourceCaseId ?? null;
  if (content.source === 'expert' && ((expertCase === null && replaces === null) || (expertCase !== null && (typeof expertCase !== 'string' || !GURU_UUID.test(expertCase))))) return json({error:'Select a case with your saved expert reply.'},400);
  const {data,error} = await (access.service as any).rpc('app_s52_guru_pilot_publish',{
    p_actor:access.userId,p_question:content.question,p_answer:content.answer,p_source:content.source,p_replaces:replaces,p_source_case:content.source==='expert'?expertCase:null,
  });
  if (error?.code==='22023') return json({error:'Select a case with your saved expert reply.'},400);
  if (error || !Array.isArray(data) || !data[0]) return json({error:'Could not publish this answer. Refresh if another version was already published.'},error?.code==='40001'?409:503);
  return json(data[0],201);
}

export async function DELETE(request: Request) {
  if (!guruRequestOriginOk(request)) return json({error:'This request is not allowed.'},403);
  const access = await getGuruLearningAccess().catch(() => null);
  if (!access?.canPublish) return json({error:'Only the designated teacher can retire answers.'},403);
  const id = new URL(request.url).searchParams.get('id') ?? '';
  if (!GURU_UUID.test(id)) return json({error:'Select a valid answer to retire.'},400);
  const {data,error}=await (access.service as any).rpc('app_s52_guru_pilot_retire',{p_actor:access.userId,p_id:id});
  if(error) return json({error:'Could not retire the answer.'},503);
  return data ? json({retired:true}) : json({error:'That answer is no longer current.'},404);
}
