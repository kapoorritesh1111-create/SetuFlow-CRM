type WorkflowGuide = {
  title: string;
  matches: (question: string) => boolean;
  answer: string;
};

const has = (question: string, terms: RegExp) => terms.test(question);
const both = (question: string, first: RegExp, second: RegExp) => has(question, first) && has(question, second);

const guides: WorkflowGuide[] = [
  {
    title: 'Inbound inquiry versus a CRM lead',
    matches: q => both(q, /\b(?:difference|differ|same|vs|versus)\b/, /\b(?:leads?)\b/)
      && has(q, /\b(?:inbound|inquir(?:y|ies))\b/)
      && !has(q, /\b(?:report|metric|count|total|how many)\b/),
    answer: 'An inbound inquiry is the incoming customer conversation you qualify and reply to in Leads → Inbound. A CRM lead is the opportunity you work on after qualification, with its own owner, stage, Notes, Communications, Quotes, and Tasks. If the inquiry already has a linked CRM lead, open that lead rather than creating another. Its conversation remains available in Communications.',
  },
  {
    title: 'Check whether a quote was sent',
    matches: q => both(q, /\b(?:quotes?|quotations?)\b/, /\b(?:was sent|has been sent|actually sent|went out|sent to (?:the )?customer|confirmed send|delivery receipt)\b/)
      && has(q, /^(?:how|where|what)\b/)
      && !has(q, /\b(?:this|my|latest|last|today|yesterday|specific|exact|current status)\b/),
    answer: 'Open the saved quote and check the send activity for the exact version. A confirmed email or WhatsApp send is separate from creating, approving, previewing, or downloading a quote. If you are checking a total, use Confirmed quote sends on the Owner Dashboard and open its source records. Do not count a prepared share link or a design-proof email as a quote send.',
  },
  {
    title: 'When an order is ready for dispatch',
    matches: q => has(q, /\b(?:when|what|how)\b.*\b(?:orders?|dispatch)\b/)
      && has(q, /\b(?:ready for dispatch|ready to dispatch|dispatch readiness|dispatch requirements|dispatch checklist|before dispatch)\b/)
      && !has(q, /\b(?:this|our|my|latest|last|specific|exact|current|today|tomorrow)\b/),
    answer: 'Open Orders → the linked order, then check its dispatch readiness in Dispatch Board. Verify the current production and packing state, final artwork where required, any applicable payment, document and compliance requirements, and the recorded approval. If a blocker is still open, resolve it in the relevant workspace first. The authorized operator confirms release or dispatch; Guru does not change the order. For the status of a specific order, use its order number.',
  },
  {
    title: 'Inbound Work Center: what changed',
    matches: q => both(q, /\binbound\b/, /\b(?:what(?:s| is| has| was| have been) (?:new|chang\w+|different)|chang(?:es|ed)|release|work center overview)\b/)
      && !has(q, /\b(?:reassign\w*|assignment history|status changed|why)\b/),
    answer: 'Open Leads → Inbound. The inbox now starts from the conversation: choose an inquiry to see its history, next action, and customer context. Use the reply, follow-up, and Reconnect queues to find work, and Details to check ownership or lead information. Call, Log call, Follow-up, Schedule meeting, and Add note are available where your access allows. The linked CRM lead remains the place to continue with Notes, Communications, Quotes, and Tasks after conversion.',
  },
  {
    title: 'Inbound to CRM and existing linked leads',
    matches: q => (both(q, /\b(?:inbound|inquir\w+|conversation|chat|message|duplicate leads?)\b/, /\b(?:creat\w+|convert\w*|qualif\w+|hand ?off|link\w*|duplicate|reus\w+)\b/) &&
      (has(q, /\b(?:lead|crm|already|duplicate|existing|customer)\b/) || has(q, /\bqualif\w+\b/)))
      || both(q, /\b(?:find|open|where|existing)\b/, /\b(?:linked|converted) (?:crm )?lead\b/)
      || both(q, /\balready linked\b/, /\b(?:find|open)\b.*\b(?:existing|crm) lead\b/),
    answer: 'Open Leads → Inbound and select the conversation. Confirm the company and packaging requirement, then choose Create Lead if you have access. If the conversation is already linked, use Open linked CRM lead instead of making a duplicate. After conversion, open the lead and use Overview as the starting tab, Communications for the linked conversation, and Notes for internal notes.',
  },
  {
    title: 'Imported exhibition feedback on a lead',
    matches: q => both(q, /\b(?:exhibition|trade show|feedback columns?)\b/, /\b(?:feedback|remarks?)\b/)
      && has(q, /\b(?:lead|import\w*|columns?)\b/),
    answer: 'On desktop, go to Leads and open the delegated lead you can access. In Notes, check Imported / System Notes for the exhibition feedback from columns I, J and K, if it was included in the import. If the feedback is absent, ask the import owner to check the source and mapping. Keep prospect feedback on its lead, not in the shared Guru knowledge base.',
  },
  {
    title: 'Unanswered calls, WhatsApp replies, and meetings',
    matches: q => has(q, /\b(?:call\w*|dial\w*)\b/) && has(q, /\b(?:no answer|did not answer|didnt answer|nobody picked up|did not pick up|didnt pick up|unanswered|missed call|no one answered|no one picked up)\b/)
      && !has(q, /\b(?:reports?|audit|per employee|per salesperson|comparison|count of)\b/),
    answer: 'Use Log call → No answer. It records a call attempt, not a connected customer conversation. Logging a call does not clear WhatsApp Reply Now or mark a WhatsApp message as replied. To arrange a meeting, open the same Inbound inquiry and choose Schedule meeting, or Follow-up → Meeting → Arrange meeting in CRM, if available to your role. The meeting can stay linked to the inquiry; it does not automatically create a CRM lead.',
  },
  {
    title: 'Lead Notes and linked customer history',
    matches: q => (both(q, /\b(?:notes?|remarks?|comments?)\b/, /\b(?:import\w*|spreadsheet|sheet|legacy|whatsapp|inbound|leads?|convert\w*|conversation|reassign\w*)\b/)
      || both(q, /\b(?:whatsapp|messages?|communication history|conversation|phone conversation)\b/, /\b(?:after conversion|after convert\w*|formerly assigned|reassign\w*|lead detail|on (?:the |a )?lead|went|history|missing)\b/))
      && !has(q, /\b(?:24 hours?|closed window|reconnect|where can i find chat mentions)\b/),
    answer: 'Open the existing CRM lead. Communications contains its linked customer conversation and reply tools. Notes contains internal lead notes, linked inquiry notes, and remarks saved during import. Calls and other work appear with the relevant activity or task. If a reassignment changed your assigned-only view, check your allowed Leads scope or ask the manager or new owner to confirm the same record. Do not recreate it. If an import did not include the remark or history was not backfilled, confirm the source instead of assuming it was deleted.',
  },
  {
    title: 'WhatsApp reply window and Reconnect',
    matches: q => both(q, /\b(?:whatsapp|interakt|reconnect|reply window)\b/, /\b(?:24 hours?|24h|closed|expired|restart|reopen|reconnect|follow up template|free text|free form)\b/)
      || (both(q, /\b(?:whatsapp|interakt)\b/, /\b(?:cant|cannot|unable to|wont let me|not able to)\b.*\b(?:reply|send)\b/)
        && !has(q, /\b(?:this|specific|error code|message id)\b/)),
    answer: 'Use Reconnect in Inbound, or open the linked lead → Communications → WhatsApp. Free-text replies are available for 24 hours after the customer’s latest message. When the window closes, use Restart with approved template if available. A new customer reply reopens normal messaging and attachments. If the window is still open but Reply is missing, check your access and connection or ask Support to verify the provider. If the approved Interakt template is not configured, ask an administrator to configure it; do not bypass the restriction.',
  },
  {
    title: 'Launch a call, log a phone conversation, or book a meeting',
    matches: q => both(q, /\b(?:calls?|phone conversation|meetings?|follow ups?)\b/, /\b(?:log|record|document|track|start|launch|make|call|schedule|book|add|enter|where|how)\b/) &&
      !has(q, /\b(?:reports?|audit|per employee|per salesperson|comparison|count)\b/),
    answer: 'In Leads → Inbound, select the conversation. Call opens the device dialer when a number is present; it does not itself log the outcome. Use Log call for the outcome and notes, Follow-up for the next contact, or Schedule meeting for an appointment. Schedule meeting can save against the inquiry without creating a CRM lead. Follow-up → Meeting → Arrange meeting in CRM opens the meeting form for the same inquiry. From Lead Detail, the Call and Schedule meeting actions and Tasks tab are also available where your role allows.',
  },
  {
    title: 'Interakt and Setu assignment or message mismatch',
    matches: q => both(q, /\binterakt\b/, /\b(?:assignment|assignee|ownership|owner|message (?:order|sequence))\b/)
      && has(q, /\b(?:different|differs?|mismatch|not match|wrong|out of order|compare|verify)\b/),
    answer: 'Compare the same inbound conversation in Interakt and Setu, then check the linked CRM lead separately. Compare the recorded assignee and the last visible assignment time, or compare message timestamps if the order looks different. An inbound assignee and the CRM lead owner are not necessarily the same. Missing or mismatched history does not prove a record was deleted. Ask an authorized manager or Support to review the exact record before reassigning or recreating anything.',
  },
  {
    title: 'Lead and inbound assignment',
    matches: q => both(q, /\b(?:inbound|inquir\w*|crm|lead|leads|assignments|reassign\w*)\b/, /\b(?:reassign\w*|assign leads?|change (?:the )?(?:owner|assignee)|take ownership|manage assignments)\b/),
    answer: 'Check whether you are assigning an inbound inquiry or the CRM lead: the two have separate ownership controls. In Leads → Inbound, use Manage assignments if your role exposes it; open the matching CRM lead for a CRM ownership change. Use an eligible assignee and verify the saved owner in each applicable view. If a lead disappears from an assigned-only list, check the scope and follow up with the new owner or manager. New inbound routing and manual CRM reassignment are not interchangeable; Support access to work does not make Support the default inbound destination. If the controls are missing, ask an authorized manager to verify rather than creating or moving a duplicate.',
  },
  {
    title: 'Quick Quote and saved CRM quotations',
    matches: q => /\bquick quote\b/.test(q),
    answer: 'Open Quick Quote to calculate a packaging estimate using the existing calculator. When working with a CRM lead, start from its Quotes tab to find the saved quotation and link work to the right lead. An estimate or PDF preview is not proof of a sent quote. Check the saved quote and its current version before creating another one; the Inbound and Lead Detail changes did not replace Quick Quote.',
  },
  {
    title: 'Standard pricing and required quote approvals',
    matches: q => both(q, /\b(?:quotes?|quotations?|standard price|standard pricing)\b/, /\b(?:approval|approved|review|send ready|ready to send|send|share)\b/)
      && has(q, /\b(?:unchanged|not chang\w+|no (?:price |pricing )?(?:overrides?|changes?)|normal|standard|approval hold|in review|approval needed|approval required|need approval|needs approval|need.*approv|require.*approv)\b/)
      && !has(q, /\b(?:whatsapp|qr|pdf|artwork|proof|status now)\b/),
    answer: 'Unchanged standard pricing does not by itself require an extra pricing approval. Check the saved quote’s actual approval requirement, current version, and share readiness; an In review label alone is not proof of a pricing hold. If a price override or another governed requirement triggers approval, follow the named blocker and approval flow. Preparing or downloading a customer version still does not send it.',
  },
  {
    title: 'Quotation PDF, secure QR, and revised versions',
    matches: q => both(q, /\b(?:quote|quotation|customer|buyer|draft|live|protected preview)\b/, /\b(?:qr(?: code)?|pdf|shared quote|revis\w+|replac\w+|supersed\w+)\b/)
      && !has(q, /\b(?:reports?|analytics|payment qr|pay by qr|bank)\b/),
    answer: 'Use Preview PDF to check the layout; it does not create a customer link. When the saved customer version is ready, use Share customer quote → Download approved PDF with QR. The QR opens the secure online quotation, not a payment page. Preparing or downloading the package is separate from sending it. The protected preview can issue customer packages only for TEST records; it does not issue a customer QR for an ordinary live quote. If the buyer needs a change, work from a revised version, recheck any pricing or approval requirements, and share the current version rather than reusing an older PDF or link.',
  },
  {
    title: 'Order handoff and the Won milestone',
    matches: q => ((has(q, /\b(?:won|converted to (?:an? )?order)\b/) && has(q, /\b(?:lead|order|quote|accepted|convert|accounted|count as)\b/))
      || both(q, /\b(?:quotes?|accepted)\b/, /\b(?:convert\w*|becomes?|hand ?off|turn\w*|create)\b.*\borders?\b/))
      && !has(q, /\b(?:only mine|current status|what is the status)\b/),
    answer: 'For Stark Packmate, converting the quote to a linked order marks the lead Won. Creating, sending, or even accepting a quote does not count as Won before the linked order exists. Open the accepted quote’s order handoff and check the resulting linked order on the lead; avoid creating a duplicate order or manually marking the stage simply to change the report.',
  },
  {
    title: 'Artwork and the exact proof version',
    matches: q => both(q, /\b(?:artwork|print proof|proof version|proof)\b/, /\b(?:check|verify|approve|approval|revis\w+|reject\w+|new proof|next proof)\b/),
    answer: 'Open Design Queue and confirm the customer, quote line, artwork file, and proof version. For Design Team work, the customer or authorized reviewer must decide on the latest proof. If it is rejected or the design changes, upload a new version and review that version rather than relying on the original approval. Customer-provided final artwork can satisfy readiness if it is complete and not rejected. Printing requires the applicable final design evidence.',
  },
  {
    title: 'Owner dashboard daily review',
    matches: q => both(q, /\b(?:owner dashboard|owner review|daily review|daily check in|30 minute review)\b/,
      /\b(?:dashboard|morning|evening|review|start|approve|attention|changed|check)\b/),
    answer: 'An owner or admin can start on Dashboard, or Mobile Home → Open owner command center. In the 30-minute owner review, choose Today or Yesterday to check recorded inquiries, quotations created, and first wins. Then open the current approval, reply, overdue follow-up, meeting, order, or dispatch queues. Review the exact record and take action there only if your role permits. Return and refresh to see what is still open. An unavailable count is not zero, and Today and Yesterday are reporting days, not time since your last visit.',
  },
  {
    title: 'Reports: dates, comparisons, and exports',
    matches: q => ((has(q, /\b(?:dashboard|analytics|reports?|last month|last year|salesperson|recorded employee)\b/) &&
      has(q, /\b(?:filters?|compare|comparison|compared|export|download|audit|evidence|drill|product family|provider|rep|salesperson|field sales|inbound performance|reporting)\b/))
      || both(q, /\b(?:inbound|field sales|salesperson)\b/, /\b(?:reports?|reporting|performance|audit|activity evidence)\b/)
      || both(q, /\b(?:rep|employee|salesperson|product family|service family)\b/, /\b(?:export|download)\b.*\b(?:excel|csv|pdf)\b/))
      && !has(q, /\b(?:all reports|all rows|unrestricted)\b/),
    answer: 'Open the Reports or Analytics view your role can access. Select Report period and Compare with (for last month vs. the same month last year, choose Last month and Year over year). Under Filters, use Inbound provider, Recorded employee, Product family on quote, or the relevant stage where available, then apply. Recorded employee means the event actor, not the current assignee. For an audit, open Source records and select the relevant Inbound inquiries, CRM opportunities, Quotations, or First wins view. Export CSV, Excel, or PDF where provided; exports preserve your scope, and some filters or views permit summary-only output. No response is not a general inquiry-status filter; use the pipeline loss-reason view for recorded no-response losses.',
  },
  {
    title: 'Setu Chat: Support mentions, replies, and phone alerts',
    matches: q => ((has(q, /\b(?:support group|tag support|mention support|setu chat|chat mentions?|chat replies|chat bell|chat notif\w+|chat push)\b/) &&
      has(q, /\b(?:tag|mention\w*|push|alerts?|notif\w*|support group|find|reply|sales|orders|general|iphone|android)\b/))
      || (has(q, /\b(?:iphone|android|phone|browser)\b/) && has(q, /\b(?:push|notifications?|home screen)\b/))),
    answer: 'In General, Sales, or Orders, type @Support and choose @Support group from the picker; that targets the configured Support and Ritesh accounts, excluding the sender. Choose a person for a one-to-one mention. The group is not available in private conversations and does not grant access to a thread. Open the CRM notification bell → Chat or look at unread conversations. For device alerts, use Enable push in CRM on each device; on iPhone, first add Setu Flow to the Home Screen and open it there. SETU Mail push is separate, and private Guru expert replies stay in-app.',
  },
  {
    title: 'Private expert questions and Teach Guru',
    matches: q => /\b(?:teach guru|ask akshay|private (?:question|dm)|voice note|voice recording)\b/.test(q)
      && has(q, /\b(?:akshay|guru|teach|voice)\b/),
    answer: 'In Setu Guru, choose Ask @Akshay, enter the question, and choose Send private DM. Reopen it in Private questions. With Teach Guru access, record or upload a voice note, consent to transcription, and edit the text before sending it privately. A private reply is not shared as knowledge unless the authorized reviewer publishes a reusable, redacted answer.',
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
  return guide ? { answer: guide.answer, citation: { title: guide.title, version: 3, source: 'sprint52_workflow' as const } } : null;
}
