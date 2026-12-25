'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { calendarRecipientSeparators, resolveCalendarPeople, type CalendarPeopleValue } from '@/lib/calendar/people-editor';

type RecipientSuggestion = { email: string; name: string | null; company: string | null; source: 'contact' | 'crm' | 'history' };
type Props = {
  value: CalendarPeopleValue;
  onChange: (value: CalendarPeopleValue) => void;
  placeholder: string;
  ariaLabel: string;
  otherEmails: string[];
  disabled?: boolean;
};

export function CalendarPeopleInput({ value, onChange, placeholder, ariaLabel, otherEmails, disabled = false }: Props) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [suggestions, setSuggestions] = useState<RecipientSuggestion[]>([]);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [notice, setNotice] = useState<{ text: string; invalid?: boolean } | null>(null);
  const [focused, setFocused] = useState(false);
  const search = value.draft.trim();
  const visible = focused && suggestions.length > 0;

  useEffect(() => {
    setSuggestions([]);
    setActiveIndex(-1);
    if (disabled || !focused || search.length < 1 || search.length > 80 || calendarRecipientSeparators.test(search) ||
      (search.includes('@') && search.includes('.'))) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(`/api/mail/recipient-suggestions?q=${encodeURIComponent(search)}`, { cache: 'no-store', signal: controller.signal });
        const payload = await response.json();
        if (!controller.signal.aborted && response.ok) setSuggestions(Array.isArray(payload.suggestions) ? payload.suggestions : []);
      } catch { /* Direct email entry stays available if contacts cannot load. */ }
    }, 140);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [search, disabled, focused]);

  function add(text = value.draft) {
    const result = resolveCalendarPeople({ emails: value.emails, draft: text }, otherEmails);
    onChange({ emails: result.emails, draft: [...result.invalid, ...result.crossRole].join(', ') });
    setNotice(result.invalid.length ? { text: 'Enter a valid email address, or choose a contact.', invalid: true } :
      result.crossRole.length ? { text: 'That email is in the other attendee list. Remove it there to move it.', invalid: true } :
      result.duplicate.length ? { text: 'That email is already added.' } :
      result.emails.length > value.emails.length ? { text: `${result.emails.length} ${result.emails.length === 1 ? 'attendee' : 'attendees'} added to this list.` } : null);
    setSuggestions([]);
  }

  return <div className="min-w-0 w-full space-y-1.5">
    <label htmlFor={id} className="block text-xs font-semibold text-content-secondary">{ariaLabel}</label>
    {value.emails.length > 0 && <ul aria-label={`${ariaLabel} added`} className="flex min-w-0 flex-wrap gap-1.5">
      {value.emails.map(email => <li key={email} className="inline-flex min-w-0 max-w-full items-center gap-1 rounded-ctl border border-line bg-surface-2 py-1 pl-2 text-xs font-semibold text-content-primary">
        <span className="min-w-0 break-all">{email}</span>
        {disabled ? <span className="pr-2" /> : <button type="button" aria-label={`Remove ${email} from ${ariaLabel.toLowerCase()}`}
          className="min-h-8 min-w-8 shrink-0 rounded-ctl text-content-secondary hover:bg-surface-3 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500"
          onClick={() => { onChange({ ...value, emails: value.emails.filter(item => item !== email) }); setNotice(null); input.current?.focus(); }}>×</button>}
      </li>)}
    </ul>}
    {disabled ? <p className="text-xs text-content-muted">Use Forward invitation from the event to add guests.</p> :
      <>
        <div className="flex min-w-0 items-stretch gap-2">
          <div className="relative min-w-0 flex-1">
            <input ref={input} id={id} type="text" inputMode="email" autoComplete="off" autoCapitalize="none" spellCheck={false}
              role="combobox" aria-autocomplete="list" aria-expanded={visible}
              aria-controls={visible ? `${id}-options` : undefined} aria-activedescendant={visible && activeIndex >= 0 ? `${id}-option-${activeIndex}` : undefined}
              aria-describedby={`${id}-help${notice ? ` ${id}-notice` : ''}`} aria-invalid={notice?.invalid || undefined}
              value={value.draft} placeholder={placeholder}
              className="block min-h-11 w-full min-w-0 rounded-ctl border border-line bg-surface-1 px-3 py-2 text-sm text-content-primary placeholder:text-content-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500"
              onFocus={() => setFocused(true)} onBlur={() => { setFocused(false); setActiveIndex(-1); }}
              onChange={event => {
                const change = event.nativeEvent as InputEvent;
                if (change.data && !change.isComposing && calendarRecipientSeparators.test(change.data)) add(event.target.value);
                else { onChange({ ...value, draft: event.target.value }); setNotice(null); }
              }}
              onPaste={event => {
                const text = event.clipboardData.getData('text');
                if (!calendarRecipientSeparators.test(text)) return;
                event.preventDefault();
                const start = event.currentTarget.selectionStart ?? value.draft.length;
                const end = event.currentTarget.selectionEnd ?? start;
                add(value.draft.slice(0, start) + text + value.draft.slice(end));
              }}
              onKeyDown={event => {
                if (event.nativeEvent.isComposing) return;
                if (event.key === 'ArrowDown' && visible) { event.preventDefault(); setActiveIndex(i => (i + 1) % suggestions.length); return; }
                if (event.key === 'ArrowUp' && visible) { event.preventDefault(); setActiveIndex(i => i > 0 ? i - 1 : suggestions.length - 1); return; }
                if (event.key === 'Escape' && visible) { event.preventDefault(); event.stopPropagation(); setSuggestions([]); return; }
                if (event.key === 'Enter' || event.key === ',' || event.key === ';') {
                  event.preventDefault();
                  add(event.key === 'Enter' && visible && activeIndex >= 0 ? suggestions[activeIndex]?.email : undefined);
                }
              }} />
            {visible && <ul id={`${id}-options`} role="listbox" aria-label="Matching contacts"
              className="absolute inset-x-0 top-full z-20 mt-1 max-h-48 overflow-auto rounded-ctl border border-line bg-surface-1 shadow-lg">
              {suggestions.map((item, index) => <li key={item.email} id={`${id}-option-${index}`} role="option" aria-selected={index === activeIndex}
                className={`cursor-pointer break-all px-3 py-2 text-sm text-content-primary hover:bg-surface-2 ${index === activeIndex ? 'bg-surface-2' : ''}`}
                onPointerDown={event => event.preventDefault()} onClick={() => add(item.email)}>
                {item.name ? <span className="block font-semibold">{item.name}</span> : null}
                <span className="block">{item.email}</span>
                {item.company ? <span className="block text-xs text-content-muted">{item.company}</span> : null}
              </li>)}
            </ul>}
          </div>
          <button type="button" aria-label={`Add to ${ariaLabel.toLowerCase()}`} disabled={!search}
            className="min-h-11 shrink-0 rounded-ctl border border-line bg-surface-1 px-3 text-sm font-semibold text-content-primary hover:bg-surface-2 disabled:opacity-50"
            onClick={() => { add(); input.current?.focus(); }}>Add</button>
        </div>
        <p id={`${id}-help`} className="text-xs text-content-muted">Press Enter or Add. Separate multiple addresses with a comma or semicolon.</p>
      </>}
    {notice && <p id={`${id}-notice`} role="status" className={`text-xs ${notice.invalid ? 'text-danger-fg' : 'text-content-secondary'}`}>{notice.text}</p>}
  </div>;
}
