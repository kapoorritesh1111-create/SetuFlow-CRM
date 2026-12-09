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
  if (/\b(?:create|schedule|book|add|arrange|set up)\b.*\bmeetings?\b/.test(q)
    && !/\b(?:today|yesterday|tomorrow|upcoming|confirm|count|for [^?]+@|latest|last|past|next week|delete|cancel|reschedule)\b/.test(q)
    && !/\b(?:did i|did we|have i|have we|was|were)\b/.test(q)) {
    return {
      answer: 'Open Inbound, select the customer conversation, then choose Schedule meeting. Enter the date and time and save. You can also schedule from the linked CRM lead.',
      actions: ['inbound'],
    };
  }
  return null;
}
