import type { GuruRecordAnswerLink } from '@/lib/setu-guru/record-answer-link';
import { guruAnswerActions } from '@/lib/setu-guru/answer-actions';
import { guruAnswerActionClass } from './guru-interaction-styles';

export function GuruAnswerLinks({ actions, mobile, recordLinks }: { actions: unknown; mobile?: boolean; recordLinks?: GuruRecordAnswerLink[] }) {
  const links = recordLinks?.length ? recordLinks : guruAnswerActions(actions, mobile);
  if (!links.length) return null;
  return <div className="mt-2 flex flex-wrap gap-2">
    {links.map(({ href, label }) =>
      <a key={href} className={`${guruAnswerActionClass} underline underline-offset-2`} href={href}>{label}</a>
    )}
  </div>;
}
