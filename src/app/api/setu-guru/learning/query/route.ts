import { readGuruRecordFaqIntent } from '@/lib/setu-guru/guru-record-faq-intent';
import { getGuruRecordFaqAnswer } from '@/lib/setu-guru/guru-record-faq.server';
import { guruNavigationFaq, guruStarkMeetingNavigationFaq } from '@/lib/setu-guru/navigation-faq';
import { classifyFilteredLeadCount } from '@/lib/setu-guru/lead-count-intent';
import { getStarkCommercialAnswer } from '@/lib/setu-guru/stark-commercial-answer.server';
import { isStarkCommercialQuestion } from '@/lib/setu-guru/stark-commercial-intent';
import { findSprint52WorkflowGuide } from '@/lib/setu-guru/s52-workflow-guide';
import { NextResponse } from 'next/server';
import { getGuruLearningAccess, guruRequestOriginOk } from '@/lib/setu-guru/learning-access.server';
import { isSetuGuruOrgSearchQuestion } from '@/lib/setu-guru/guru-response-policy';
import { canUseLearnedGuruAnswer, guruLearningTopic, isLearnedPackagingApplicationQuestion } from '@/lib/setu-guru/learning-knowledge';

export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'private, no-store' };
const json = (value: unknown, status = 200) => NextResponse.json(value, { status, headers });

export async function POST(request: Request) {
  if (!guruRequestOriginOk(request)) return json({},403);
  const body=await request.json().catch(()=>null);
  const question=typeof body?.question==='string'?body.question.trim():'';
  if (question.length<4 || question.length>500) return json({});
  // Record questions are read-only, handled by the viewer's authenticated RLS
  // client, never by publishing RPCs or generic workspace search.
  const record = readGuruRecordFaqIntent(question);
  if (record) {
    if (process.env.VERCEL_ENV !== 'preview' && process.env.SETU_GURU_LEARNING_ENABLED !== '1') return json({});
    const result = await getGuruRecordFaqAnswer(record).catch(() => ({
      answer: 'I couldn’t verify that record right now. Try again or open the lead in CRM.',
    }));
    return json({ ...result, citation: { title: 'CRM', version: 1, source: 'crm_record' } });
  }
  if (classifyFilteredLeadCount(question)) return json({});
  const access=await getGuruLearningAccess().catch(()=>null);
  if (!access) return json({});
  const navigation = guruNavigationFaq(question) ?? guruStarkMeetingNavigationFaq(question);
  if (navigation) return json({ ...navigation, citation: { title: 'Setu Flow navigation', version: 1, source: 'sprint52_workflow' } });
  const commercial = isStarkCommercialQuestion(question);
  const workflow = commercial ? undefined : findSprint52WorkflowGuide(question);
  // Allow a reviewed application lesson before generic catalog guidance only
  // for narrow advice questions. Price, MOQ and live limits remain governed.
  const eligible = !isSetuGuruOrgSearchQuestion(question) &&
    (commercial ? isLearnedPackagingApplicationQuestion(question) : canUseLearnedGuruAnswer(question));
  if (eligible) {
    try {
      const {data,error}=await (access.service as any).rpc('app_s52_guru_pilot_answer',{
        p_actor:access.userId,p_question:question,p_topic:guruLearningTopic(question),
      }).abortSignal(AbortSignal.timeout(workflow ? 1200 : 2200));
      const row=Array.isArray(data)?data[0]:null;
      if (!error && row) return json({answer:row.answer,citation:{title:row.title,version:row.version,knowledgeId:row.knowledge_id}});
    } catch {
      // The built-in procedural guide remains available during a failed lookup.
    }
  }
  if (commercial) return json(await getStarkCommercialAnswer(access, question) ?? {});
  return json(workflow ?? {});
}
