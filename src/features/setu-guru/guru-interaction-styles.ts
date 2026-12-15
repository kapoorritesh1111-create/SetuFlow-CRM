// Keep color pairs together so dark mode never inverts just one side.
const keyboardFocus = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 dark:focus-visible:outline-brand-300';

export const guruAnswerActionClass =
  'inline-flex min-h-11 max-w-full items-center rounded-ctl border border-content-muted bg-surface-1 px-3 py-2 text-left text-sm font-semibold text-content-primary transition hover:bg-surface-2 ' + keyboardFocus;

export const guruComposerFieldClass =
  'min-h-11 min-w-0 flex-1 rounded-ctl border border-content-muted bg-surface-2 px-3 py-2 text-sm text-content-primary caret-current placeholder:text-content-secondary placeholder:opacity-100 ' + keyboardFocus;

export const guruSendButtonClass =
  'grid h-11 w-11 shrink-0 place-items-center rounded-ctl border border-brand-700 bg-brand-700 font-semibold text-white enabled:hover:bg-brand-800 dark:border-brand-300 disabled:cursor-not-allowed disabled:border-line-strong disabled:bg-surface-3 disabled:text-content-secondary ' + keyboardFocus;
