import { guruAnswerActions } from '@/lib/setu-guru/answer-actions';

export function GuruAnswerLinks({ actions, mobile }: { actions: unknown; mobile?: boolean }) {
  const links = guruAnswerActions(actions, mobile);
  if (!links.length) return null;
  return <div className="mt-2 flex flex-wrap gap-2">
    {links.map(({ href, label }) =>
      <a key={href} className="inline-flex min-h-11 items-center rounded-ctl border border-line bg-surface-1 px-3 py-2 text-sm font-semibold text-brand-700 underline" href={href}>{label}</a>
    )}
  </div>;
}
