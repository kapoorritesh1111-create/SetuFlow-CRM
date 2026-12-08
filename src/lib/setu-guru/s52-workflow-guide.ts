import { canUseLearnedGuruAnswer } from './learning-knowledge';

const guides = [
  {
    title: 'Inbound to CRM',
    terms: /^(?:(?:create|convert|move|hand off)(?: an?| the| this)? inbound (?:lead|conversation|inquiry)(?: to crm| into (?:a )?crm lead)?|create a lead from (?:an|the) inbound (?:conversation|inquiry))$/,
    answer: 'Open Leads → Inbound and select the conversation. Confirm the company and packaging requirement, then choose Create Lead. If it is already linked, choose Open linked CRM lead. Keep working from Lead Detail: Overview is the starting tab and Communications holds the linked conversation.',
  },
  {
    title: 'Lead communication and follow-up',
    terms: /^(?:(?:see|view|find|open) (?:the )?(?:inbound |customer )?(?:conversation|messages|communication history)(?: after (?:conversion|handoff)| on (?:a|the) lead)?|(?:log (?:a |the )?call|schedule (?:a |the )?meeting|add (?:a |the )?follow up)(?: (?:in|from) inbound)?)$/,
    answer: 'Open the lead and select Communications to see the linked conversation. Use Notes for lead notes. To record a call or schedule the next contact while you are in Inbound, select the conversation and choose Log call, Follow-up, or Schedule meeting. Available actions depend on your role.',
  },
  {
    title: 'Quick Quote and saved quotations',
    terms: /^(?:use|open|start) (?:a |the )?quick quote$/,
    answer: 'Open Quick Quote to calculate a packaging estimate using the existing calculator. When working a known CRM lead, use its Quotes tab to see saved quotes. The Inbound and Lead Detail changes did not replace Quick Quote.',
  },
  {
    title: 'Quotation PDF and customer QR',
    terms: /^(?:get|download|preview|open) (?:a |the )?(?:customer )?(?:quote|quotation) pdf(?: with (?:the |a )?qr(?: code)?)?$/,
    answer: 'Preview PDF is for checking the layout and does not create a customer link. Once an approved customer version is available, use Share customer quote → Download approved PDF with QR. The QR opens the secure online quotation, not a payment page. Downloading is not the same as sending. The protected preview only issues customer packages for TEST records.',
  },
  {
    title: 'When a lead counts as Won',
    terms: /^(?:when does (?:a|the) lead (?:become|count as) won|when is (?:a|the) lead won)$/,
    answer: 'For Stark Packmate, converting the quote to a linked order marks the lead Won. Creating or sending a quote does not do that. Check the linked order on the lead to confirm the handoff.',
  },
  {
    title: 'Private expert questions and Teach Guru',
    terms: /^(?:ask akshay|send akshay a private question|teach guru|send guru a voice note|record a voice note in guru)$/,
    answer: 'In Setu Guru, choose Ask @Akshay, enter the question and choose Send private DM. Reopen it in Private questions. If you have Teach Guru access, record or upload a voice note, consent to transcription, and edit the text before sending it privately. A reply is not shared as knowledge unless an authorized reviewer publishes a reusable, redacted answer.',
  },
  {
    title: 'Dashboard, Analytics and Reports filters',
    terms: /^(?:filter|export|compare|drill into) (?:my |the )?(?:dashboard|analytics|reports?|report dates|date periods|report results)(?: by date| by period| by employee)?$/,
    answer: 'Open the Dashboard, Analytics or Reports view your role can access. Choose Report period and Compare with, use Filters for additional options, and apply the filters. Use an available drill-down for the underlying records. Where shown, Reports and Analytics export the filtered results your role can see.',
  },
];
export function findSprint52WorkflowGuide(question: string) {
  if (!canUseLearnedGuruAnswer(question)) return null;
  const normalized = question.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const intent = normalized.replace(/^(?:how|where) (?:do|can) i /, '');
  const guide = guides.find(({ terms }) => terms.test(intent));
  return guide ? { answer: guide.answer, citation: { title: guide.title, version: 1, source: 'sprint52_workflow' as const } } : null;
}
