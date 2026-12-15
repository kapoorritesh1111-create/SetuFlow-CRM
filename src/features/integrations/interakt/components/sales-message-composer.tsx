'use client';

import { FormEvent, useEffect, useMemo, useRef, useState, useTransition } from 'react';

import { sendStarkInteraktSalesFollowUp, sendStarkInteraktSalesText } from '@/features/integrations/interakt/sales-message-actions';

type BrochureOption = { id: string; name: string; description?: string | null; family_names?: string[]; family_slugs?: string[]; category_names?: string[] };
type Props = { rowId: string; customerName: string; companyName?: string | null; packagingType?: string | null; pouchType?: string | null; quantityText?: string | null; replyWindowOpen: boolean; canSend: boolean; compact?: boolean; brochures?: BrochureOption[] };
type Suggestion = { id: string; label: string; helper: string; message: string };
type Notice = { tone: 'success' | 'error'; message: string } | null;
type Attachment = { id: string; fileName: string; mimeType: string; fileSize: number; url: string };
type Signature = { fullName: string; phoneNumber: string; emailAddress: string; organizationName: string };

const EMOJIS = ['😊','👍','🙏','✨','✅','📎','📦','🎨','💬','❤️','👏','🙂','🤝','🚀','📞','📩'];
const clean = (value: string | null | undefined) => String(value ?? '').trim();
const normalized = (value: string | null | undefined) => clean(value).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
function brochureRecommended(brochure: BrochureOption, context: string) { const target = normalized(context); if (!target) return false; return [...(brochure.family_names ?? []), ...(brochure.family_slugs ?? []), ...(brochure.category_names ?? [])].some((value) => { const family = normalized(value); return Boolean(family && (target.includes(family) || family.includes(target))); }); }

export function SalesMessageComposer({ rowId, customerName, companyName, packagingType, pouchType, quantityText, replyWindowOpen, canSend, compact = false, brochures = [] }: Props) {
  const suggestions = useMemo<Suggestion[]>(() => {
    const name = clean(customerName) || 'there'; const company = clean(companyName); const packaging = clean(pouchType) || clean(packagingType); const quantity = clean(quantityText); const requirement = [packaging, quantity].filter(Boolean).join(' · '); const context = requirement || 'your packaging requirement';
    return [
      { id: 'advance', label: 'Acknowledge & move forward', helper: 'Best when the main requirement is already captured', message: `Hi ${name}, thank you for sharing your requirement${company ? ` for ${company}` : ''}. I have noted ${context}. We can help you take this forward. Please share the pouch dimensions and artwork if available, and I’ll guide you on pricing and next steps.` },
      { id: 'quote-details', label: 'Ask for quote details', helper: 'Collect the details that improve pricing accuracy', message: `Hi ${name}, thanks for sharing the requirement for ${context}. To work out the right structure and pricing, please send the pouch size (width × height × gusset, if applicable), preferred material/finish, and delivery city. If your artwork is ready, you can share it here as well.` },
      { id: 'sample', label: 'Paid sample / prototype', helper: 'Useful for small runs such as 10 pcs', message: `Hi ${name}, we can also evaluate a paid sample or prototype run, even for a small quantity. Please share the required pouch size, artwork/logo, and preferred material or finish. We’ll confirm feasibility, pricing and lead time before you proceed.` },
      { id: 'general-info', label: 'General enquiry', helper: 'For customers asking “Can I get more info?”', message: `Hi ${name}, thank you for reaching out to Stark Packmate. We’d be happy to help. Please tell me what product you are packing, the packaging or pouch type you need, and your approximate quantity. If you already have artwork or a reference image, you can send it here too.` },
      { id: 'follow-up', label: 'Professional follow-up', helper: 'For a warm enquiry that has gone quiet', message: `Hi ${name}, just following up on your packaging requirement${requirement ? ` for ${requirement}` : ''}. We have your initial details and can help you move toward pricing whenever you’re ready. Please share the size or artwork if available, and we’ll take it from there.` },
    ];
  }, [customerName, companyName, packagingType, pouchType, quantityText]);

  const productContext = clean(pouchType) || clean(packagingType);
  const defaultSelectedId = (clean(packagingType) || clean(pouchType)) ? 'advance' : 'general-info';
  const initial = suggestions[defaultSelectedId === 'advance' ? 0 : 3]?.message ?? '';
  const [availableBrochures, setAvailableBrochures] = useState<BrochureOption[]>(brochures);
  const [brochureId, setBrochureId] = useState('');
  const [brochureTouched, setBrochureTouched] = useState(false);
  const [attachment, setAttachment] = useState<Attachment | null>(null);
  const [uploading, setUploading] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [signature, setSignature] = useState<Signature | null>(null);
  const [isSending, startSending] = useTransition();
  const [isFollowingUp, startFollowingUp] = useTransition();
  const [message, setMessage] = useState(initial);
  const [selectedId, setSelectedId] = useState(defaultSelectedId);
  const [draftRowId, setDraftRowId] = useState(rowId);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const contextChanged = draftRowId !== rowId;

  useEffect(() => {
    let active = true;
    void fetch('/api/profile/signature', { cache: 'no-store' })
      .then((response) => response.ok ? response.json() : null)
      .then((payload) => { if (active && payload?.signature) setSignature(payload.signature as Signature); })
      .catch(() => undefined);
    return () => { active = false; };
  }, [rowId]);

  useEffect(() => {
    if (brochures.length) { setAvailableBrochures(brochures); return; }
    let active = true;
    void fetch('/api/catalog-brochures', { cache: 'no-store' }).then((response) => response.ok ? response.json() : { brochures: [] }).then((payload) => { if (active && Array.isArray(payload.brochures)) setAvailableBrochures(payload.brochures); }).catch(() => undefined);
    return () => { active = false; };
  }, [brochures]);

  useEffect(() => {
    if (draftRowId === rowId) return;
    setDraftRowId(rowId); setMessage(initial); setSelectedId(defaultSelectedId); setBrochureId(''); setBrochureTouched(false); setAttachment(null); setEmojiOpen(false); setNotice(null);
  }, [defaultSelectedId, draftRowId, initial, rowId]);

  const orderedBrochures = useMemo(() => [...availableBrochures].sort((a, b) => Number(brochureRecommended(b, productContext)) - Number(brochureRecommended(a, productContext))), [availableBrochures, productContext]);
  const recommended = orderedBrochures.find((brochure) => brochureRecommended(brochure, productContext)) ?? null;
  const selectedSuggestion = suggestions.find((suggestion) => suggestion.id === selectedId) ?? null;
  const selectedBrochure = orderedBrochures.find((brochure) => brochure.id === brochureId) ?? null;

  useEffect(() => {
    if (!brochureTouched && !brochureId && recommended?.id) setBrochureId(recommended.id);
  }, [brochureId, brochureTouched, recommended]);

  function insertEmoji(emoji: string) {
    const element = textareaRef.current; const start = element?.selectionStart ?? message.length; const end = element?.selectionEnd ?? message.length;
    const next = `${message.slice(0, start)}${emoji}${message.slice(end)}`; setMessage(next); setSelectedId(''); setNotice(null);
    requestAnimationFrame(() => { if (element) { element.focus(); element.setSelectionRange(start + emoji.length, start + emoji.length); } });
  }

  async function stageAttachment(file: File) {
    setUploading(true); setNotice(null);
    try {
      const data = new FormData(); data.set('file', file); data.set('intakeId', rowId);
      const response = await fetch('/api/interakt/attachments', { method: 'POST', body: data }); const payload = await response.json();
      if (!response.ok || !payload?.attachment?.id) throw new Error(payload?.error || 'Attachment upload failed.');
      setAttachment(payload.attachment as Attachment);
    } catch (error) { setAttachment(null); setNotice({ tone: 'error', message: error instanceof Error ? error.message : 'Attachment upload failed.' }); }
    finally { setUploading(false); if (fileRef.current) fileRef.current.value = ''; }
  }

  function submitMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (contextChanged) { setNotice({ tone: 'error', message: 'Customer changed. Review the refreshed reply before sending.' }); return; }
    setNotice(null); const formData = new FormData(event.currentTarget); if (attachment?.id) formData.set('attachmentId', attachment.id);
    startSending(() => { void sendStarkInteraktSalesText(formData).then((result) => { setNotice({ tone: result.ok ? 'success' : 'error', message: result.message }); if (result.ok) setAttachment(null); }).catch(() => setNotice({ tone: 'error', message: 'The WhatsApp message could not be sent. Please try again.' })); });
  }

  function submitFollowUp(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (contextChanged) { setNotice({ tone: 'error', message: 'Customer changed. Review the selected inquiry before sending.' }); return; }
    setNotice(null); const formData = new FormData(event.currentTarget);
    startFollowingUp(() => { void sendStarkInteraktSalesFollowUp(formData).then((result) => setNotice({ tone: result.ok ? 'success' : 'error', message: result.message })).catch(() => setNotice({ tone: 'error', message: 'The approved WhatsApp follow-up could not be sent. Please try again.' })); });
  }

  if (contextChanged) return <div className="rounded-card border border-info-border bg-info-bg px-4 py-4" role="status" aria-live="polite"><p className="text-small font-bold text-info-fg">Preparing reply for {clean(customerName) || 'selected customer'}…</p><p className="mt-1 text-caption leading-4 text-info-fg">The previous customer draft is being cleared before messaging is enabled.</p></div>;

  const noticeClass = notice?.tone === 'success' ? 'border-success-border bg-success-bg text-success-fg' : 'border-danger-border bg-danger-bg text-danger-fg';
  const whatsappStatusClass = replyWindowOpen ? 'border-success-border bg-success-bg text-success-fg' : 'border-info-border bg-info-bg text-info-fg';
  const whatsappHelp = replyWindowOpen ? 'WhatsApp allows a free-form reply within 24 hours of the customer’s latest message. Setu has prepared the recommended draft below; you can edit it freely before sending.' : 'The 24-hour free-form reply window is closed. Use an approved WhatsApp template below to reopen the conversation.';
  const replyButtonClass = 'rounded-ctl border border-brand-700 bg-brand-700 px-3 py-2.5 text-small font-bold text-white transition hover:bg-brand-800 focus-visible:shadow-focus-ring disabled:cursor-not-allowed disabled:opacity-50';
  const sendLabel = isSending ? 'Sending WhatsApp…' : attachment && brochureId ? 'Send WhatsApp + brochure + attachment' : attachment ? 'Send WhatsApp + attachment' : brochureId ? 'Send WhatsApp + brochure' : 'Send WhatsApp';

  return <div className="space-y-3">
    {notice ? <div role="status" className={`rounded-card border px-3 py-2.5 text-small ${noticeClass}`}><div className="flex items-start justify-between gap-3"><div><p className="font-bold">{notice.tone === 'success' ? 'Message sent' : 'Could not send message'}</p><p className="mt-1 leading-5">{notice.message}</p></div><button type="button" onClick={() => setNotice(null)} className="shrink-0 text-caption font-bold">Dismiss</button></div></div> : null}
    <div className="flex items-center justify-between gap-2"><p className="text-caption font-bold text-content-secondary">WhatsApp</p><span className={`inline-flex items-center gap-1 rounded-pill border px-2 py-1 text-caption font-bold ${whatsappStatusClass}`}>{replyWindowOpen ? 'Free reply window open' : 'Approved template required'}<span className="cursor-help font-semibold" title={whatsappHelp} aria-label={whatsappHelp}>ⓘ</span></span></div>

    {replyWindowOpen ? <form onSubmit={submitMessage} className="space-y-3">
      <input type="hidden" name="rowId" value={rowId} /><input type="hidden" name="draftRowId" value={draftRowId} /><input type="hidden" name="brochureId" value={brochureId} />


      <div className={compact ? 'grid grid-cols-[minmax(0,1fr)_minmax(6rem,34%)] items-end gap-2 sm:grid-cols-[minmax(0,1fr)_auto]' : ''}>
        <label className="block text-caption font-bold uppercase text-content-muted">Your message<textarea ref={textareaRef} name="message" maxLength={4096} rows={compact ? 2 : 5} value={message} onChange={(event) => { setMessage(event.target.value); setSelectedId(''); setNotice(null); }} placeholder="Type your WhatsApp reply…" className="mt-1 w-full resize-y rounded-ctl border border-line bg-surface-1 px-3 py-2.5 text-small font-medium leading-5 text-content-primary outline-none placeholder:text-content-faint focus:border-brand-500 focus-visible:shadow-focus-ring" /></label>
        {compact ? <button type="submit" disabled={!canSend || (!message.trim() && !attachment && !brochureId) || isSending || uploading || contextChanged} className={replyButtonClass}>{sendLabel}</button> : null}
      </div>
      {compact && (attachment || selectedBrochure) ? <p className="break-words text-caption text-content-secondary">Included: {[attachment?.fileName, selectedBrochure?.name].filter(Boolean).join(' · ')}</p> : null}


      <details open={!compact} className="rounded-card border border-line px-3 py-2">
        <summary className="cursor-pointer text-caption font-semibold text-content-brand">Reply suggestions &amp; signature</summary>
        <div className="mt-2 space-y-2">
      <div className="rounded-card border border-line bg-surface-2 px-3 py-2.5"><div className="flex flex-wrap items-center justify-between gap-2"><div className="min-w-0"><p className="text-caption font-bold uppercase text-content-brand">✨ {selectedSuggestion ? 'Setu recommended reply' : 'Custom reply'}</p><p className="mt-0.5 text-small font-bold text-content-primary">{selectedSuggestion?.label || 'Edited by you'}</p><p className="mt-0.5 text-caption leading-4 text-content-muted">{selectedSuggestion?.helper || 'Your edits are preserved. Choose another reply style only if you want to replace this draft.'}</p></div><label className="shrink-0 text-caption font-bold uppercase text-content-brand">Change reply<select value={selectedId} onChange={(event) => { const nextId = event.target.value; setSelectedId(nextId); const next = suggestions.find((suggestion) => suggestion.id === nextId); if (next) setMessage(next.message); setNotice(null); }} className="mt-1 block h-9 max-w-full rounded-ctl border border-line bg-surface-1 px-2.5 text-caption font-semibold normal-case text-content-primary outline-none focus:border-brand-500 focus-visible:shadow-focus-ring">{!selectedSuggestion ? <option value="">Custom reply</option> : null}{suggestions.map((suggestion) => <option key={suggestion.id} value={suggestion.id}>{suggestion.label}</option>)}</select></label></div></div>
      <div className="rounded-card border border-info-border bg-info-bg px-3 py-2.5 text-small text-content-secondary">
        <p className="text-caption font-bold uppercase tracking-wide text-info-fg">Signature included when sent</p>
        {signature ? <div className="mt-1 space-y-0.5 leading-5"><p className="font-bold text-content">{signature.fullName}</p>{signature.phoneNumber ? <p>Phone: {signature.phoneNumber}</p> : null}{signature.emailAddress ? <p>Email: {signature.emailAddress}</p> : null}<p>{signature.organizationName}</p></div> : <p className="mt-1 text-caption text-content-muted">Loading sender profile…</p>}
      </div>
        </div>
      </details>


      <div className="rounded-card border border-line bg-surface-2 p-2.5"><div className="flex flex-wrap gap-2"><button type="button" onClick={() => setEmojiOpen((value) => !value)} className="rounded-ctl border border-line bg-surface-1 px-3 py-2 text-small font-bold text-content-secondary">😀 Emoji</button><button type="button" disabled={uploading} onClick={() => fileRef.current?.click()} className="rounded-ctl border border-line bg-surface-1 px-3 py-2 text-small font-bold text-content-secondary disabled:opacity-50">{uploading ? 'Uploading…' : '📎 Attach file'}</button><input ref={fileRef} type="file" className="hidden" accept="image/jpeg,image/png,image/webp,application/pdf,.doc,.docx,.xls,.xlsx,.csv" onChange={(event) => { const file = event.target.files?.[0]; if (file) void stageAttachment(file); }} /></div>{emojiOpen ? <div className="mt-2 flex flex-wrap gap-1.5 rounded-ctl border border-line bg-surface-1 p-2">{EMOJIS.map((emoji) => <button key={emoji} type="button" onClick={() => insertEmoji(emoji)} className="h-9 w-9 rounded-ctl text-lg hover:bg-surface-2">{emoji}</button>)}</div> : null}{attachment ? <div className="mt-2 flex items-center justify-between gap-3 rounded-ctl border border-success-border bg-success-bg px-3 py-2"><div className="min-w-0"><p className="truncate text-small font-bold text-success-fg">📎 {attachment.fileName}</p><p className="text-caption text-success-fg">Ready to send · {(attachment.fileSize / 1024 / 1024).toFixed(1)} MB</p></div><button type="button" onClick={() => setAttachment(null)} className="text-caption font-bold text-success-fg">Remove</button></div> : null}</div>

      {orderedBrochures.length ? <div className="rounded-card border border-line bg-surface-2 px-3 py-2.5"><div className="flex flex-wrap items-start justify-between gap-3"><div className="min-w-0"><p className="text-caption font-bold uppercase text-content-brand">📚 Brochure</p>{recommended ? <p className="mt-1 text-small font-bold text-content-primary">✨ Recommended for this requirement: {recommended.name}</p> : <p className="mt-1 text-caption text-content-muted">Choose a brochure when it helps the conversation.</p>}{selectedBrochure ? <p className="mt-1 text-caption font-semibold text-success-fg">Attached: {selectedBrochure.name}</p> : null}</div><label className="shrink-0 text-caption font-bold uppercase text-content-muted">Change<select value={brochureId} onChange={(event) => { setBrochureTouched(true); setBrochureId(event.target.value); setNotice(null); }} className="mt-1 block h-9 max-w-full rounded-ctl border border-line bg-surface-1 px-2.5 text-caption font-semibold normal-case text-content-primary"><option value="">No brochure</option>{orderedBrochures.map((brochure) => <option key={brochure.id} value={brochure.id}>{brochureRecommended(brochure, productContext) ? 'Recommended · ' : ''}{brochure.name}</option>)}</select></label></div></div> : null}

      <div className="flex items-center justify-between gap-2"><p className="text-caption text-content-faint">Review the customer name, attachment, brochure and sender signature before sending.</p><span className="text-caption font-bold text-success-fg">{message.length}/4096</span></div>
      {!compact ? <button type="submit" disabled={!canSend || (!message.trim() && !attachment && !brochureId) || isSending || uploading || contextChanged} className={`w-full ${replyButtonClass}`}>{sendLabel}</button> : null}
    </form> : null}

    <details className="rounded-card border border-line bg-surface-2 px-3 py-2" open={!replyWindowOpen}><summary className="cursor-pointer text-caption font-bold text-content-secondary">Use approved follow-up</summary><div className="mt-2"><p className="mb-2 text-caption leading-4 text-content-muted">Use Stark Packmate’s approved qualification follow-up template. The sender profile signature is included automatically.</p><form onSubmit={submitFollowUp}><input type="hidden" name="rowId" value={rowId} /><input type="hidden" name="draftRowId" value={draftRowId} /><input type="hidden" name="messagePreset" value="qualification_follow_up" /><button type="submit" disabled={!canSend || isFollowingUp || contextChanged} className="w-full rounded-ctl border border-info-border bg-surface-1 px-3 py-2 text-small font-bold text-info-fg transition hover:bg-info-bg focus-visible:shadow-focus-ring disabled:cursor-not-allowed disabled:opacity-50">{isFollowingUp ? 'Sending approved follow-up…' : 'Send approved follow-up'}</button></form></div></details>
  </div>;
}
