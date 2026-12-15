import { stripLeadWorkflowMetadata } from './lead-workflow';

type ActivityDisplaySource = {
  channel?: string | null;
  direction?: string | null;
  body?: string | null;
  summary?: string | null;
  subject?: string | null;
};

/** Remove serialized workflow annotations at the Stark activity display boundary.
 * Keep actual inbound/outbound correspondence byte-for-byte.
 */
export function starkLeadActivityDisplay(activity: ActivityDisplaySource) {
  const internal = (activity.channel || 'system').trim().toLowerCase() === 'system'
    || (activity.direction || 'internal').trim().toLowerCase() === 'internal';
  if (!internal) {
    return { body: activity.body || activity.summary || '', subject: activity.subject || null };
  }
  return {
    body: stripLeadWorkflowMetadata(activity.body) || stripLeadWorkflowMetadata(activity.summary) || '',
    subject: stripLeadWorkflowMetadata(activity.subject),
  };
}
