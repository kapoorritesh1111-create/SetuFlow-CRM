import { isSetuGuruPricingDefaultQuestion, shouldUseLiveResearch } from './guru-response-policy';
export const LEARNING_SOURCES = ['text','voice','expert'] as const;
export type LearningSource = typeof LEARNING_SOURCES[number];

export function canUseLearnedGuruAnswer(question: string) {
  // Knowledge can explain a procedure, but may not replace governed data,
  // live state, existing research, explicit page help, or actions.
  if (shouldUseLiveResearch(question) || isSetuGuruPricingDefaultQuestion(question)) return false;
  return !/\b(?:hsn|hs.code|gst|tax|tariffs?|dut(?:y|ies)|moqs?|minimum order|unit price|prices?|pricing|rate per|margins?|discounts?|payments?|invoices?|bank|waive|waiver|approval state|quote compliance|quote blockers?|packing lists?|coa|dispatch status|shipment status|order status|quote status|current status|latest order|mark as won|how many|list all|find (?:a |my )?(?:lead|buyer|supplier|product)|page help|what can you do|this page)\b|\b(?:sf-[oq]-|q-\d)|[@₹$€]/iu.test(question);
}

// Product-to-packaging guidance may use a tenant-approved lesson, but may
// not replace current dimensional limits, quote math, or production approval.
export function isLearnedPackagingApplicationQuestion(question: string) {
  if (!canUseLearnedGuruAnswer(question) ||
      /\b(?:costs?|estimat\w*|rates?|calculat\w*|stock|inventory|food.safe|food.contact|certif\w*|compliance|approv\w*|largest|biggest|smallest|limits?|max(?:imum)?|min(?:imum)?)\b/i.test(question) ||
      !/\b(?:pouch(?:es)?|laminates?|packaging|gussets?|bags?)\b/i.test(question)) return false;
  if (/\b(?:air[ -]?fresheners?|hygroscopic|moisture[ -]?sensitive|moisture[ -]?absorbing|(?:absorbs?|attracts?) moisture)\b/i.test(question)) return true;
  if (/\b(?:clear|transparent|frosted|hazy|matt(?:e)?|gloss(?:y)?)\b/i.test(question) && /\bwindows?\b/i.test(question)) return true;
  return /\b(?:gussets?)\b/i.test(question) && /\b(?:custom|tool(?:ing)?)\b/i.test(question);
}

// A deliberately coarse operational category. Never persist the original
// question, a fingerprint, user ID, or identifying text in shared metrics.
export function guruLearningTopic(text: string) {
  if (/\b(?:pouch|seal|rolls?|film|material|laminat|packag|artwork|labels?|bags?|gusset|zipper)\w*/i.test(text)) return 'packaging';
  if (/\b(?:leads?|inbound|interakt|assign|follow.?up|meetings?|calls?)\b/i.test(text)) return 'inbound';
  if (/\b(?:quotes?|quotations?|orders?|handoff|production|dispatch)\b/i.test(text)) return 'quotations_orders';
  return 'other';
}

export function approvedGuruText(body: Record<string, unknown>) {
  const question = typeof body.question === 'string' ? body.question.trim() : '';
  const answer = typeof body.answer === 'string' ? body.answer.trim() : '';
  const source = body.source;
  if (question.length < 8 || question.length > 500 || answer.length < 10 || answer.length > 4000 ||
      !LEARNING_SOURCES.includes(source as LearningSource)) return null;
  if (/[\w.+-]+@[\w.-]+\.\w{2,}|(?:\+?\d[\s().-]*){10,}|https?:\/\/|\b(?:Q-\d+|SF-[OQ]-[\d-]+)\b/iu.test(question+'\n'+answer)) return null;
  return { question, answer, source: source as LearningSource };
}
