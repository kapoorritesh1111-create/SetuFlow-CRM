import type { GuruAnswerActionId } from './answer-actions';

// Screen directions never need live CRM data or a published tenant lesson.
// Match narrowly so advice does not take over an actual record lookup.
export function guruNavigationFaq(question: string): { answer: string; actions: GuruAnswerActionId[] } | null {
  const q = question.normalize('NFKC').trim().toLowerCase().replace(/[’']/g, '').replace(/[.?!]+$/g, '');
  if (q.length > 240 || !/^(?:(?:where|how)\b|(?:open|start|use|schedule|create|book)\b)/.test(q)) return null;
  if (/\b(?:quick[ -]quote)\b/.test(q)
    && /\b(?:open|create|start|use|make|find|go to|where is|where can i|how can i)\b/.test(q)
    && !/\b(?:cost|amount|sent|status|moq|pricing|approval|revise|minimum|biggest|smallest|quantity|hsn)\b/.test(q)) {
    return {
      answer: 'Open Quick Quote to start a new estimate. If you’re quoting an existing lead, open its Quotes tab to keep the quote linked to that lead.',
      actions: ['quickQuote'],
    };
  }
  if (/\b(?:create|add|start|make)\b.*\b(?:new |crm )?leads?\b/.test(q)
    && !/\b(?:notes?|meetings?|quotes?|follow ups?|inbound|conversation|inquir(?:y|ies)|convert|linked|without|bulk|import|duplicat\w*)\b/.test(q)) {
    return {
      answer: 'Open Quick Add Lead, enter the customer or company details, then save. If the customer already contacted you in Inbound, open that inquiry and use Create Lead there so the conversation stays linked. If it already has a linked lead, use that instead.',
      actions: ['newLead', 'inbound'],
    };
  }
  if (/\b(?:enter|add|write|save|record|log|put)\b.*\bnotes?\b/.test(q)
    && /\b(?:leads?|crm|inbound|inquir(?:y|ies)|conversation)\b/.test(q)
    && !/\b(?:meeting|call|import|migrat\w*|history|after conversion|lost|past)\b/.test(q)) {
    const inboundOnly = /\b(?:inbound|inquir(?:y|ies))\b/.test(q) && !/\bcrm\b/.test(q);
    return {
      answer: inboundOnly
        ? 'Open the Inbound inquiry and choose Add note for an internal note. If it already has a linked CRM lead, continue in that lead’s Notes tab.'
        : 'Open the CRM lead, select Notes, then enter and save your note. If you’re still working an unconverted inquiry, use Add note on that Inbound conversation.',
      actions: inboundOnly ? ['inbound', 'leads'] : ['leads', 'inbound'],
    };
  }
  if (/\b(?:create|schedule|book|add|arrange|set up)\b.*\bmeetings?\b/.test(q)
    && !/\b(?:today|yesterday|tomorrow|upcoming|confirm|count|for [^?]+@|latest|last|past|next week|delete|cancel|reschedule)\b/.test(q)
    && !/\b(?:did i|did we|have i|have we|was|were)\b/.test(q)) {
    const crmFirst = /\bcrm\b/.test(q) && !/\binbound\b/.test(q);
    return {
      answer: crmFirst
        ? 'Open the CRM lead and choose Schedule meeting. It appears in Tasks & Meetings. Use Inbound instead only if the inquiry hasn’t been linked to a CRM lead yet. Schedule it once.'
        : 'If the inquiry isn’t linked yet, open Inbound, select the customer conversation and choose Schedule meeting. Once it’s linked, schedule from the CRM lead instead. Schedule it once, not in both places.',
      actions: crmFirst ? ['leads','inbound'] : ['inbound','leads'],
    };
  }
  return null;
}


// This screen only exists in the Stark workspace. The server must verify
// organization access before returning these navigation instructions.
export function guruStarkMeetingNavigationFaq(question: string): ReturnType<typeof guruNavigationFaq> {
  const q = question.normalize('NFKC').trim().toLowerCase().replace(/[.!?]+$/g, '')
    .replace(/\b(?:for|on) today\b/g, 'today');
  if (!/^(?:where\b|how (?:do|can) (?:i|we) (?:find|see|view|check|open)\b)/.test(q) || q.length > 150
      || !/\bmeetings?\b/.test(q)
      || !/\b(?:due|today|overdue|upcoming|awaiting (?:an? )?outcome|pending (?:an? )?outcome)\b/.test(q)
      || /\b(?:for|with|at|from|about|name[ds]?|count|report|last|next|how many|schedule|create|book|cancel|reschedule|delete)\b/.test(q)) return null;
  if (/\b(?:overdue|awaiting (?:an? )?outcome|pending (?:an? )?outcome)\b/.test(q)) return {
    answer: 'Open Customer Meetings → Awaiting outcome for past meetings whose outcome still needs to be recorded.',
    actions: ['meetingsAwaiting'],
  };
  if (/\bupcoming\b/.test(q)) return {
    answer: 'Open Customer Meetings → Upcoming to see future customer meetings.',
    actions: ['meetings'],
  };
  return {
    answer: 'Open Customer Meetings → Today for meetings scheduled today. If the meeting has already passed and still needs an outcome, use Awaiting outcome.',
    actions: ['meetingsToday','meetingsAwaiting'],
  };
}
