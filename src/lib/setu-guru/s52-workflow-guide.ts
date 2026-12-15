import type { GuruAnswerActionId } from './answer-actions';

type WorkflowGuide = {
  title: string;
  matches: (question: string) => boolean;
  answer: string;
  actions?: GuruAnswerActionId[];
};

const has = (question: string, terms: RegExp) => terms.test(question);
const both = (question: string, first: RegExp, second: RegExp) => has(question, first) && has(question, second);

const guides: WorkflowGuide[] = [
  {
    title: 'Inbound inquiry versus a CRM lead',
    matches: q => both(q, /\b(?:difference|differ|same|vs|versus)\b/, /\b(?:leads?)\b/)
      && has(q, /\b(?:inbound|inquir(?:y|ies))\b/)
      && !has(q, /\b(?:report|metric|count|total|how many)\b/),
    answer: 'An inbound inquiry is a customer conversation. A CRM lead is the sales opportunity with an owner, stage, notes, and quotes. If the inquiry already has a linked lead, use it rather than creating another.',
    actions: ['inbound', 'leads'],
  },
  {
    title: 'Check whether a quote was sent',
    matches: q => both(q, /\b(?:quotes?|quotations?)\b/, /\b(?:was sent|has been sent|actually sent|went out|sent to (?:the )?customer|confirmed send|delivery receipt)\b/)
      && has(q, /^(?:how|where|what)\b/)
      && !has(q, /\b(?:this|my|latest|last|today|yesterday|specific|exact|current status)\b/),
    answer: 'Open Quotes and check send activity for the exact version. Look for a confirmed email or WhatsApp send. Approval, PDF download, a prepared share link, and a design-proof email don’t count.',
    actions: ['quotes'],
  },
  {
    title: 'When an order is ready for dispatch',
    matches: q => has(q, /\b(?:when|what|how)\b.*\b(?:orders?|dispatch)\b/)
      && has(q, /\b(?:ready for dispatch|ready to dispatch|dispatch readiness|dispatch requirements|dispatch checklist|before dispatch)\b/)
      && !has(q, /\b(?:this|our|my|latest|last|specific|exact|current|today|tomorrow)\b/),
    answer: 'Check dispatch readiness in Dispatch Board: production and packing complete, final artwork where required, payment and documents cleared, and approval recorded. An authorized operator confirms dispatch.',
    actions: ['dispatch'],
  },
  {
    title: 'Inbound Work Center: what changed',
    matches: q => both(q, /\binbound\b/, /\b(?:what(?:s| is| has| was| have been) (?:new|chang\w+|different)|chang(?:es|ed)|release|work center overview)\b/)
      && !has(q, /\b(?:reassign\w*|assignment history|status changed|why)\b/),
    answer: 'Open Inbound and pick a conversation. Reply, log a call, schedule a meeting, or add a note there. Use Details to check ownership. Once linked, continue in the CRM lead.',
    actions: ['inbound'],
  },
  {
    title: 'Inbound to CRM and existing linked leads',
    matches: q => (both(q, /\b(?:inbound|inquir\w+|conversation|chat|message|duplicate leads?)\b/, /\b(?:creat\w+|convert\w*|qualif\w+|hand ?off|link\w*|duplicate|reus\w+)\b/) &&
      (has(q, /\b(?:lead|crm|already|duplicate|existing|customer)\b/) || has(q, /\bqualif\w+\b/)))
      || both(q, /\b(?:find|open|where|existing)\b/, /\b(?:linked|converted) (?:crm )?lead\b/)
      || both(q, /\balready linked\b/, /\b(?:find|open)\b.*\b(?:existing|crm) lead\b/),
    answer: 'In Inbound, select the conversation and confirm the customer and packaging requirement. Choose Create Lead if available. Already linked? Choose Open linked CRM lead. Continue in Overview; find messages in Communications and internal notes in Notes.',
    actions: ['inbound'],
  },
  {
    title: 'Imported exhibition feedback on a lead',
    matches: q => both(q, /\b(?:exhibition|trade show|feedback columns?)\b/, /\b(?:feedback|remarks?)\b/)
      && has(q, /\b(?:lead|import\w*|columns?)\b/),
    answer: 'In CRM Leads, open the lead and check Notes → Imported / System Notes for remarks from columns I, J and K. If missing, ask the import owner to check the mapping. Keep prospect remarks on the lead, not in shared Guru knowledge.',
    actions: ['leads'],
  },
  {
    title: 'Unanswered calls, WhatsApp replies, and meetings',
    matches: q => has(q, /\b(?:call\w*|dial\w*)\b/) && has(q, /\b(?:no answer|did not answer|didnt answer|nobody picked up|did not pick up|didnt pick up|unanswered|missed call|no one answered|no one picked up)\b/)
      && !has(q, /\b(?:reports?|audit|per employee|per salesperson|comparison|count of)\b/),
    answer: 'In Inbound, select Log call → No answer. That records the attempt; it doesn’t clear WhatsApp Reply Now. Use Schedule meeting on the same inquiry without creating a lead.',
    actions: ['inbound'],
  },
  {
    title: 'Lead Notes and linked customer history',
    matches: q => (both(q, /\b(?:notes?|remarks?|comments?)\b/, /\b(?:import\w*|spreadsheet|sheet|legacy|whatsapp|inbound|leads?|convert\w*|conversation|reassign\w*)\b/)
      || both(q, /\b(?:whatsapp|messages?|communication history|conversation|phone conversation)\b/, /\b(?:after conversion|after convert\w*|formerly assigned|reassign\w*|lead detail|on (?:the |a )?lead|went|history|missing)\b/))
      && !has(q, /\b(?:24 hours?|closed window|reconnect|where can i find chat mentions)\b/),
    answer: 'Open the existing CRM lead: Communications has linked customer messages; Notes has internal, imported, and linked inquiry notes. If reassignment hid it from an assigned-only view, check your allowed scope or ask the new owner. Don’t create a duplicate.',
    actions: ['leads'],
  },
  {
    title: 'WhatsApp reply window and Reconnect',
    matches: q => both(q, /\b(?:whatsapp|interakt|reconnect|reply window)\b/, /\b(?:24 hours?|24h|closed|expired|restart|reopen|reconnect|follow up template|free text|free form)\b/)
      || (both(q, /\b(?:whatsapp|interakt)\b/, /\b(?:cant|cannot|unable to|wont let me|not able to)\b.*\b(?:reply|send)\b/)
        && !has(q, /\b(?:this|specific|error code|message id)\b/)),
    answer: 'Free-text WhatsApp replies close 24 hours after the customer’s last message. In Inbound → Reconnect, choose Restart with approved template. A new customer reply reopens chat. If the template is missing, ask an admin; if still within 24 hours, check access or the provider connection.',
    actions: ['inbound'],
  },
  {
    title: 'Launch a call, log a phone conversation, or book a meeting',
    matches: q => both(q, /\b(?:calls?|phone conversation|meetings?|follow ups?)\b/, /\b(?:log|record|document|track|start|launch|make|call|schedule|book|add|enter|where|how)\b/) &&
      !has(q, /\b(?:reports?|audit|per employee|per salesperson|comparison|count)\b/),
    answer: 'In Inbound, open the conversation and choose Schedule meeting. You can save it against the inquiry without creating a lead. Use Log call for call notes and outcomes; dialing alone doesn’t log the call.',
    actions: ['inbound'],
  },
  {
    title: 'Interakt and Setu assignment or message mismatch',
    matches: q => both(q, /\binterakt\b/, /\b(?:assignment|assignee|ownership|owner|message (?:order|sequence))\b/)
      && has(q, /\b(?:different|differs?|mismatch|not match|wrong|out of order|compare|verify)\b/),
    answer: 'Compare the same conversation’s assignee and message timestamps in Interakt and Inbound. Check the CRM lead owner separately; it can differ. Ask a manager or Support to review a mismatch before moving or recreating anything.',
    actions: ['inbound'],
  },
  {
    title: 'Lead and inbound assignment',
    matches: q => both(q, /\b(?:inbound|inquir\w*|crm|lead|leads|assignments|reassign\w*)\b/, /\b(?:reassign\w*|assign leads?|change (?:the )?(?:owner|assignee)|take ownership|manage assignments)\b/),
    answer: 'For an inquiry, use Inbound → Manage assignments if your role allows it. For a CRM ownership change, open the lead itself. They are separate assignments. Support can help with the work but is not the default for new inquiries.',
    actions: ['inbound', 'leads'],
  },
  {
    title: 'Quick Quote and saved CRM quotations',
    matches: q => /\bquick quote\b/.test(q),
    answer: 'Use Quick Quote for an estimate. For an existing lead’s saved quotation and current version, use its Quotes tab. An estimate or PDF preview is not a confirmed send.',
    actions: ['quickQuote'],
  },
  {
    title: 'Standard pricing and required quote approvals',
    matches: q => both(q, /\b(?:quotes?|quotations?|standard price|standard pricing)\b/, /\b(?:approval|approved|review|send ready|ready to send|send|share)\b/)
      && has(q, /\b(?:unchanged|not chang\w+|no (?:price |pricing )?(?:overrides?|changes?)|normal|standard|approval hold|in review|approval needed|approval required|need approval|needs approval|need.*approv|require.*approv)\b/)
      && !has(q, /\b(?:whatsapp|qr|pdf|artwork|proof|status now)\b/),
    answer: 'Unchanged standard pricing does not by itself require an extra pricing approval. Check the saved quote’s current version and approval status. Follow any listed blocker before sending; downloading the PDF does not send it.',
    actions: ['quotes'],
  },
  {
    title: 'Quotation PDF, secure QR, and revised versions',
    matches: q => both(q, /\b(?:quote|quotation|customer|buyer|draft|live|protected preview)\b/, /\b(?:qr(?: code)?|pdf|shared quote|revis\w+|replac\w+|supersed\w+)\b/)
      && !has(q, /\b(?:reports?|analytics|payment qr|pay by qr|bank)\b/),
    answer: 'Preview PDF checks the layout. For a customer copy, use Share customer quote → Download approved PDF with QR. The QR opens the secure online quotation, not a payment page. This preview issues customer packages for TEST records only.',
    actions: ['quotes'],
  },
  {
    title: 'Order handoff and the Won milestone',
    matches: q => ((has(q, /\b(?:won|converted to (?:an? )?order)\b/) && has(q, /\b(?:lead|order|quote|accepted|convert|accounted|count as)\b/))
      || both(q, /\b(?:quotes?|accepted)\b/, /\b(?:convert\w*|becomes?|hand ?off|turn\w*|create)\b.*\borders?\b/))
      && !has(q, /\b(?:only mine|current status|what is the status)\b/),
    answer: 'A linked order marks the lead Won. Creating, sending, or accepting the quote alone doesn’t. Open the accepted quote’s order handoff and verify the linked order on the lead.',
    actions: ['quotes'],
  },
  {
    title: 'Artwork and the exact proof version',
    matches: q => both(q, /\b(?:artwork|print proof|proof version|proof)\b/, /\b(?:check|verify|approve|approval|revis\w+|reject\w+|new proof|next proof)\b/),
    answer: 'In Design Queue, open the quote line and check the latest artwork and proof. Use the current approved proof before printing. If it was rejected or changed, upload and review a new version; approved customer-supplied final artwork can also satisfy readiness.',
    actions: ['design'],
  },
  {
    title: 'Owner dashboard daily review',
    matches: q => both(q, /\b(?:owner dashboard|owner review|daily review|daily check in|30 minute review)\b/,
      /\b(?:dashboard|morning|evening|review|start|approve|attention|changed|check)\b/),
    answer: 'Open Owner Review. Pick Today or Yesterday, then check inquiries, quotes, and first wins. Open the queues that need action and refresh when done. An unavailable count is not zero.',
    actions: ['owner'],
  },
  {
    title: 'Reports: dates, comparisons, and exports',
    matches: q => ((has(q, /\b(?:dashboard|analytics|reports?|last month|last year|salesperson|recorded employee)\b/) &&
      has(q, /\b(?:filters?|compare|comparison|compared|export|download|audit|evidence|drill|product family|provider|rep|salesperson|field sales|inbound performance|reporting)\b/))
      || both(q, /\b(?:inbound|field sales|salesperson)\b/, /\b(?:reports?|reporting|performance|audit|activity evidence)\b/)
      || both(q, /\b(?:rep|employee|salesperson|product family|service family)\b/, /\b(?:export|download)\b.*\b(?:excel|csv|pdf)\b/))
      && !has(q, /\b(?:all reports|all rows|unrestricted)\b/),
    answer: 'In Reports, choose the period and comparison, then apply your filters. Recorded employee is the person who did the work. For last month versus the same month last year, use Last month and Year over year. Export CSV, Excel, or PDF where available; exports reflect your access and filters.',
    actions: ['reports'],
  },
  {
    title: 'Setu Chat: Support mentions, replies, and phone alerts',
    matches: q => ((has(q, /\b(?:support group|tag support|mention support|setu chat|chat mentions?|chat replies|chat bell|chat notif\w+|chat push)\b/) &&
      has(q, /\b(?:tag|mention\w*|push|alerts?|notif\w*|support group|find|reply|sales|orders|general|iphone|android)\b/))
      || (has(q, /\b(?:iphone|android|phone|browser)\b/) && has(q, /\b(?:push|notifications?|home screen)\b/))),
    answer: 'In General, Sales, or Orders, type @Support and pick @Support group to notify configured Support and Ritesh, excluding yourself. It isn’t available in private conversations. Find replies under the notification bell → Chat. For device alerts, enable push in CRM; on iPhone, first add Setu Flow to your Home Screen.',
  },
  {
    title: 'Private expert questions and Teach Guru',
    matches: q => /\b(?:teach guru|ask akshay|private (?:question|dm)|voice note|voice recording)\b/.test(q)
      && has(q, /\b(?:akshay|guru|teach|voice)\b/),
    answer: 'Choose Ask @Akshay → Send private DM. Find replies in Private questions. If you have Teach Guru access, record or upload a voice note and review the transcription before sending. Private answers stay private unless an authorized reviewer publishes a redacted version.',
  },
];

export function findSprint52WorkflowGuide(question: string) {
  // This is scoped product help, never a lookup of a named record, a report
  // result, a destination for a bare mention, or authorization to take action.
  if (question.length > 500 || /https?:\/\/|[\w.+-]+@[\w.-]+\.[a-z]{2,}|(?:\+?\d[\s().-]*){10,}|\b(?:sf[- ]?[oq][- ]?|q[- ]+)\d|[₹$€]|\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b/iu.test(question)) return null;
  const q = question.toLowerCase().normalize('NFKD').replace(/[’']/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  if (
    /^(?:how (?:many|much)|show|list|count|send|apply|approve|update|delete|move|reassign|assign)\b/.test(q)
    || /\b(?:hsn|hs codes?|gst|tariffs?|tax|moq|unit price|rates? per|account number|dispatch status|order status|quote status|current status|bank details|bulk|for this (?:specific|exact))\b/.test(q)
    || /\b(?:today|last month|this month|last week|this week)\b/.test(q) && /\b(?:count|how many|how much|what were|how did.*perform)\b/.test(q)
  ) return null;
  const instructional = /^(?:how|where|what|when|why|can|could|should|do|does|after|if|is|are)\b/.test(q)
    || /^(?:ask akshay|teach guru|schedule (?:a |the )?meeting|log (?:a |the )?call|(?:open|start|use) (?:a |the )?quick quote)$/.test(q)
    || /^(?:i|we) (?:can(?:not|t)|need|want|am|think) .*\b(?:where|how|what|changed|when)\b/.test(q)
    || /^(?:i|we) (?:cannot find|cant find|cant see|dont see)\b/.test(q)
    || /^we can add (?:a )?meetings? (?:or )?phone conversations? here$/.test(q)
    || /^(?:a|the|this) (?:conversation|chat|inquiry) is already linked\b.*\bhow (?:do|can) i (?:find|open)\b/.test(q);
  if (!instructional && !/^i (?:called|tried calling)\b.*\b(?:does|can|how|should|what)\b/.test(q)) return null;
  const guide = guides.find(({ matches }) => matches(q));
  if (!guide) return null;
  let { answer, actions } = guide;
  if (guide.actions?.[0] === 'inbound' && guide.title.startsWith('Launch a call')) {
    if (!/\bmeetings?\b/.test(q) && /\b(?:call|calls|phone)\b/.test(q)) {
      answer = 'In Inbound, open the conversation and choose Log call to save notes and outcome. Call opens your dialer; it does not log the outcome.';
    } else if (!/\b(?:meetings?|calls?|phone)\b/.test(q)) {
      answer = 'In Inbound, open the conversation and choose Follow-up to set the next contact. It can stay attached to the inquiry.';
    }
  } else if (guide.title === 'Lead and inbound assignment' && /\b(?:cannot find|cant find|missing|disappear\w*)\b/.test(q)) {
    answer = 'Check your assigned-only filter in CRM Leads. If the lead was reassigned, ask the new owner or manager to confirm the same record. Don’t create a duplicate.';
    actions = ['leads'];
  } else if (guide.title.startsWith('Quotation PDF') && /\brevis\w*\b/.test(q) && !/\bqr\b/.test(q)) {
    answer = 'Open Quotes and work from a revised version. Recheck pricing and any required approvals, then share the current version. Don’t reuse the previous PDF or link.';
  } else if (guide.title.startsWith('Reports:') && /\bno response\b/.test(q)) {
    answer = 'Use the pipeline loss-reason view for recorded no-response losses. No response is not a general inquiry-status filter. Apply other filters and export where available.';
  } else if (guide.title.startsWith('Reports:') && /\b(?:audit|evidence|drill|recorded employee)\b/.test(q)) {
    answer = 'In Reports, pick a period and open Source records for the metric. Recorded employee is the person who did the work, not the current assignee. Export the filtered view where available.';
  } else if (guide.title.startsWith('Reports:') && /\banalytics\b/.test(q)) {
    actions = ['analytics'];
  }
  return { answer, actions, citation: { title: guide.title, version: 4, source: 'sprint52_workflow' as const } };
}
