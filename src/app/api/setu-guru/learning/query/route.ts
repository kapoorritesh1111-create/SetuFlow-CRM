import { findSprint52WorkflowGuide } from '@/lib/setu-guru/s52-workflow-guide';
import { NextResponse } from 'next/server';
import { getGuruLearningAccess, guruRequestOriginOk } from '@/lib/setu-guru/learning-access.server';
import { canUseLearnedGuruAnswer, guruLearningTopic } from '@/lib/setu-guru/learning-knowledge';

export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'private, no-store' };
const json = (value: unknown, status = 200) => NextResponse.json(value, { status, headers });

export async function POST(request: Request) {
  if (!guruRequestOriginOk(request)) return json({},403);
  const body=await request.json().catch(()=>null);
  const question=typeof body?.question==='string'?body.question.trim():'';
  if (question.length<4 || question.length>500 || !canUseLearnedGuruAnswer(question)) return json({});
  const access=await getGuruLearningAccess().catch(()=>null);
  if (!access) return json({});
  const workflow = findSprint52WorkflowGuide(question);
  if (workflow) return json(workflow);
  const {data,error}=await (access.service as any).rpc('app_s52_guru_pilot_answer',{
    p_actor:access.userId,p_question:question,p_topic:guruLearningTopic(question),
  });
  const row=Array.isArray(data)?data[0]:null;
  if (error || !row) return json({});
  return json({answer:row.answer,citation:{title:row.title,version:row.version,knowledgeId:row.knowledge_id}});
}
