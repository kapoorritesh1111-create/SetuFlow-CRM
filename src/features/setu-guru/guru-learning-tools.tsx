'use client';

import { requestChatConversation } from '@/lib/chat/open-conversation';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import {
  getGuruExpertHref, guruLearningJson, guruLearningRequest, readGuruExpertCases, readGuruLearningSummary,
  type GuruExpertCase, type GuruLearningCapabilities, type GuruKnowledgeEntry, type GuruLearningSummary,
} from './guru-learning-client';

const maxAudioBytes = 3 * 1024 * 1024;
const maxAudioMs = 2 * 60 * 1000;
const maxQuestion = 500;
const maxExpertQuestion = 3000;
const priorAnswerHeading = "\n\nPrior Guru answer for context:\n";
const safeContextRoutes = new Set(['/setu-guru','/mobile/guru','/dashboard','/leads','/leads/inbound','/quotes','/orders','/reports','/analytics']);
const maxAnswer = 4000;
const fieldClass = 'w-full min-w-0 rounded-ctl border border-line bg-surface-1 px-3 py-2 text-sm text-content-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500';
const buttonClass = 'inline-flex min-h-11 items-center justify-center rounded-ctl border border-line bg-surface-1 px-3 py-2 text-sm font-semibold text-content-primary hover:bg-brand-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500 disabled:cursor-not-allowed disabled:opacity-50';
const primaryClass = 'inline-flex min-h-11 items-center justify-center rounded-ctl bg-brand-600 px-3 py-2 text-sm font-semibold text-white hover:bg-brand-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500 disabled:cursor-not-allowed disabled:opacity-50';

type Panel = 'ask' | 'teach' | 'practice' | 'cases' | 'manage';
type AskDraft = { version: number; question: string };
type Status = { text: string; error?: boolean };

function messageOf(error: unknown, fallback: string) { return error instanceof Error ? error.message : fallback; }

function useLocalVoiceNote(active: boolean, setStatus: (status: Status) => void) {
  const [audio, setAudio] = useState<File | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  const [openingMicrophone, setOpeningMicrophone] = useState(false);
  const [recordSupported, setRecordSupported] = useState(false);
  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const timeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  const generation = useRef(0);
  const requesting = useRef(false);

  function releaseCapture(keepRecording: boolean) {
    const current = recorder.current;
    if (!keepRecording) {
      generation.current += 1;
      requesting.current = false;
      if (current) { current.ondataavailable = null; current.onstop = null; current.onerror = null; }
    }
    if (timeout.current) { clearTimeout(timeout.current); timeout.current = null; }
    if (current && current.state !== 'inactive') {
      try { current.stop(); } catch { /* Hardware can disappear while recording. */ }
    }
    stream.current?.getTracks().forEach((track) => track.stop());
    recorder.current = null;
    stream.current = null;
  }

  useEffect(() => {
    setRecordSupported(typeof window.MediaRecorder === 'function' && Boolean(navigator.mediaDevices?.getUserMedia));
  }, []);

  useEffect(() => {
    if (!active) { setAudio(null); setOpeningMicrophone(false); setRecording(false); }
    return () => releaseCapture(false);
  }, [active]);

  useEffect(() => {
    if (!audio) { setUrl(null); return; }
    const next = URL.createObjectURL(audio);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [audio]);

  function useFile(file: File | null) {
    if (!file?.size) return;
    if (file.size > maxAudioBytes) { setStatus({ text: 'Choose a voice note no larger than 3 MB.', error: true }); return; }
    setAudio(file);
    setStatus({ text: 'Voice note ready. Check it before transcription.' });
  }

  async function start() {
    if (!active || !recordSupported || requesting.current || recorder.current) return;
    const ticket = ++generation.current;
    requesting.current = true;
    setOpeningMicrophone(true);
    let input: MediaStream | undefined;
    try {
      input = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (ticket !== generation.current) { input.getTracks().forEach((track) => track.stop()); return; }
      stream.current = input;
      const next = new MediaRecorder(input);
      recorder.current = next;
      const chunks: Blob[] = [];
      let length = 0;
      next.ondataavailable = (event) => {
        if (!event.data.size || ticket !== generation.current) return;
        length += event.data.size;
        if (length <= maxAudioBytes) chunks.push(event.data);
        else releaseCapture(true);
      };
      next.onerror = () => {
        if (ticket !== generation.current) return;
        releaseCapture(false);
        setRecording(false);
        setStatus({ text: 'Recording stopped unexpectedly. Try recording again or upload an audio file.', error: true });
      };
      next.onstop = () => {
        if (ticket !== generation.current) return;
        const mime = chunks[0]?.type || next.mimeType || 'audio/webm';
        const extension = mime.includes('mp4') ? 'm4a' : mime.includes('ogg') ? 'ogg' : mime.includes('wav') ? 'wav' : 'webm';
        releaseCapture(true);
        setRecording(false);
        if (length > maxAudioBytes) { setStatus({ text: 'The recording ran past 3 MB. Try a shorter note.', error: true }); return; }
        if (!chunks.length) { setStatus({ text: 'No audio was recorded. Check microphone access or upload an audio file.', error: true }); return; }
        useFile(new File(chunks, `guru-voice-note.${extension}`, { type: mime }));
      };
      next.start(250);
      setAudio(null);
      setRecording(true);
      setStatus({ text: 'Recording locally. Stop when ready, or recording ends at two minutes.' });
      timeout.current = setTimeout(() => releaseCapture(true), maxAudioMs);
    } catch {
      if (ticket !== generation.current) return;
      input?.getTracks().forEach((track) => track.stop());
      recorder.current = null;
      stream.current = null;
      setStatus({ text: 'Microphone access was unavailable. Check your permission, upload a note, or type the lesson.', error: true });
    } finally {
      if (ticket === generation.current) { requesting.current = false; setOpeningMicrophone(false); }
    }
  }

  return { audio, url, useFile, clear: () => setAudio(null), recordSupported, recording, openingMicrophone, start, stop: () => releaseCapture(true) };
}

function GuruTeachingPractice({ id }: { id: string }) {
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState('');
  const [draft, setDraft] = useState<{ question: string; answer: string } | null>(null);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  async function preview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setDraft(null); setStatus('');
    try {
      const out = await guruLearningRequest('', guruLearningJson({practice:true, source:'text', question, answer}));
      if (out.practice !== true || typeof out.question !== 'string' || typeof out.answer !== 'string')
        throw new Error('Could not validate the practice lesson.');
      setDraft({question:out.question, answer:out.answer});
      setStatus('Practice lesson validated. Nothing was published.');
    } catch (error) {
      setStatus(messageOf(error, 'Could not validate the practice lesson.'));
    } finally {setBusy(false);}
  }
  return (
    <form id={id} className="mt-3 space-y-3 border-t border-line pt-3" onSubmit={preview}>
      <p className="text-sm text-content-secondary">Try a text lesson here. It stays on this screen and won’t change what other users see. Akshay can publish reviewed text or voice lessons in Teach Guru.</p>
      <label className="block space-y-1 text-sm">Practice question
        <textarea className={fieldClass} rows={2} maxLength={maxQuestion} value={question} onChange={(e) => {setQuestion(e.target.value); setDraft(null); setStatus('');}} />
      </label>
      <label className="block space-y-1 text-sm">Practice answer
        <textarea className={fieldClass} rows={4} maxLength={maxAnswer} value={answer} onChange={(e) => {setAnswer(e.target.value); setDraft(null); setStatus('');}} />
      </label>
      <p className="text-sm text-content-secondary">Name the product, recommend the pouch and explain the tradeoff. If the answer depends on fill weight, finish, or dimensions, ask for that detail. Leave out customer details and quote numbers.</p>
      <button type="submit" className={primaryClass} disabled={busy || question.trim().length < 8 || answer.trim().length < 10}>{busy ? 'Checking…' : 'Preview lesson'}</button>
      {status && <p role="status" className="text-sm">{status}</p>}
      {draft && <div className="space-y-1 rounded-ctl border border-line p-3 text-sm" aria-label="Practice answer preview">
        <p className="font-semibold">{draft.question}</p>
        <p className="whitespace-pre-wrap">{draft.answer}</p>
      </div>}
    </form>
  );
}

export function GuruLearningTools({ capabilities, route, lastQuestion, lastReviewedAnswer, requestedAsk, fitAskPanel = false, onAskModeChange, onOpenChat }: {
  capabilities: GuruLearningCapabilities & { accessError?: boolean; retryAccess?: () => void };
  route: string;
  lastQuestion?: string;
  lastReviewedAnswer?: string;
  requestedAsk?: AskDraft | null;
  fitAskPanel?: boolean;
  onAskModeChange?: (active: boolean) => void;
  onOpenChat?: () => void;
}) {
  const { enabled, canTeach, canPracticeTeaching, expertAvailable, canReviewExpert } = capabilities;
  const canOpenCases = expertAvailable || canReviewExpert;
  const canShareContext = safeContextRoutes.has(route);
  const id = useId();
  const askRef = useRef<HTMLTextAreaElement | null>(null);
  const askOptionsRef = useRef<HTMLDetailsElement | null>(null);
  const requestId = useRef<{ key: string; id: string } | null>(null);
  const requestPending = useRef(false);
  const replyRequestId = useRef<{key: string; id: string} | null>(null);
  const previousAsk = useRef<number | undefined>(undefined);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [question, setQuestion] = useState('');
  const [includeRoute, setIncludeRoute] = useState(false);
  const [lessonQuestion, setLessonQuestion] = useState('');
  const [lessonAnswer, setLessonAnswer] = useState('');
  const [lessonSource, setLessonSource] = useState<'text' | 'voice' | 'expert'>('text');
  const [reusable, setReusable] = useState(false);
  const [sourceCaseId, setSourceCaseId] = useState<string | null>(null);
  const [replaces, setReplaces] = useState<GuruKnowledgeEntry | null>(null);
  const [activeReply, setActiveReply] = useState<GuruExpertCase | null>(null);
  const [shownReply, setShownReply] = useState<{entry: GuruExpertCase; answer: string; href: string} | null>(null);
  const [summary, setSummary] = useState<GuruLearningSummary | null>(null);
  const [retireId, setRetireId] = useState<string | null>(null);
  const [audioConsent, setAudioConsent] = useState(false);
  const [cases, setCases] = useState<GuruExpertCase[]>([]);
  const [status, setStatus] = useState<Status | null>(null);
  const [busy, setBusy] = useState<false | 'ask' | 'voice' | 'publish' | 'manage' | 'retire' | 'reply'>(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const voice = useLocalVoiceNote(enabled && panel === 'teach', setStatus);
  const askActive = enabled && expertAvailable && !capabilities.accessError && panel === 'ask';
  const historyActive = askActive || panel === 'cases';

  useEffect(() => { onAskModeChange?.(askActive); }, [askActive, onAskModeChange]);

  useEffect(() => {
    if (!enabled || !expertAvailable || !requestedAsk || requestPending.current || previousAsk.current === requestedAsk.version) return;
    previousAsk.current = requestedAsk.version;
    setQuestion(requestedAsk.question.slice(0, maxExpertQuestion));
    setStatus(null);
    setPanel('ask');
    const frame = requestAnimationFrame(() => { askRef.current?.focus(); askRef.current?.scrollIntoView({ block: 'nearest' }); });
    return () => cancelAnimationFrame(frame);
  }, [enabled, expertAvailable, requestedAsk]);

  useEffect(() => {
    if (!enabled || !canOpenCases || !historyActive) return;
    const controller = new AbortController();
    let inFlight = false;
    async function loadHistory(initial = false) {
      if (inFlight) return;
      inFlight = true;
      if (initial) setHistoryLoading(true);
      try {
        const data = await guruLearningRequest('/expert', { signal: controller.signal });
        if (data.available === false && data.isExpert !== true) {
          if (!controller.signal.aborted) setCases([]);
          throw new Error('Private questions are unavailable for this account.');
        }
        if (!controller.signal.aborted) {
          setCases(readGuruExpertCases(data));
          setHistoryError(null);
        }
      } catch (error) {
        if (!controller.signal.aborted) setHistoryError(messageOf(error, 'Could not load your private questions.'));
      } finally {
        inFlight = false;
        if (!controller.signal.aborted) setHistoryLoading(false);
      }
    }
    void loadHistory(true);
    const poll = window.setInterval(() => {
      if (document.visibilityState === 'visible') void loadHistory();
    }, 15000);
    return () => { controller.abort(); window.clearInterval(poll); };
  }, [enabled, canOpenCases, historyActive, refresh]);

  useEffect(() => {
    if (!enabled || !canTeach || panel !== 'manage') return;
    const controller = new AbortController();
    setBusy('manage');
    void guruLearningRequest('?manage=1', { signal: controller.signal }).then((data) => {
      if (!controller.signal.aborted) setSummary(readGuruLearningSummary(data));
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) {
        setSummary(null);
        setStatus({ text: messageOf(error, 'Could not load Guru knowledge.'), error: true });
      }
    }).finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => { controller.abort(); };
  }, [enabled, canTeach, panel, refresh]);

  useEffect(() => {
    if (enabled) return;
    requestId.current = null;
    replyRequestId.current = null;
    setActiveReply(null);
    setShownReply(null);
    setPanel(null);
    setQuestion('');
    setLessonQuestion('');
    setLessonAnswer('');
    setCases([]);
    setHistoryError(null);
    setHistoryLoading(false);
    setIncludeRoute(false);
    setLessonSource('text');
    setSourceCaseId(null);
    setReplaces(null);
    setSummary(null);
    setRetireId(null);
    setReusable(false);
    setAudioConsent(false);
    setStatus(null);
    setBusy(false);
  }, [enabled]);

  if (capabilities.accessError) return (
    <section aria-label="Guru learning access" className="my-3 flex flex-wrap items-center gap-2 rounded-panel border border-line bg-surface-1 p-3">
      <p role="status" className="text-xs text-content-secondary">Couldn’t check access to Guru learning.</p>
      <button type="button" className={buttonClass} onClick={capabilities.retryAccess}>Retry learning access</button>
    </section>
  );
  if (!enabled || (!canTeach && !canPracticeTeaching && !canOpenCases)) return null;

  function setMode(next: Panel) {
    const active = panel !== next;
    setStatus(null);
    setShownReply(null);
    if (busy === 'manage') setBusy(false);
    setRetireId(null);
    if (active && next === 'ask' && !question.trim()) setQuestion(lastQuestion?.slice(0, maxExpertQuestion) ?? '');
    if (panel === 'teach' && (next !== 'teach' || !active)) {
      setAudioConsent(false);
      if (activeReply) {
        setActiveReply(null); setLessonQuestion(''); setLessonAnswer(''); setLessonSource('text'); setSourceCaseId(null); setReusable(false);
      }
    }
    setPanel(active ? next : null);
    if (active && next === 'ask') requestAnimationFrame(() => askRef.current?.focus());
  }

  function openChat(href: string) {
    const link = getGuruExpertHref(href);
    const conversationId = link && new URLSearchParams(link.split('?')[1]).get('conversation_id');
    if (conversationId && requestChatConversation(conversationId)) { onOpenChat?.(); return; }
    setStatus({ text: 'Setu Chat is unavailable here. Your private questions are still listed here.', error: true });
  }

  async function sendExpert(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = question.trim();
    if (!expertAvailable || requestPending.current || text.length < 5) return;
    requestPending.current = true;
    setBusy('ask');
    setStatus(null);
    const contextPath = includeRoute && canShareContext ? route : undefined;
    const key = JSON.stringify([text, contextPath]);
    try {
      const previous = requestId.current;
      const pending = previous?.key === key ? previous : { key, id: window.crypto.randomUUID() };
      requestId.current = pending;
      const data = await guruLearningRequest('/expert', guruLearningJson({ requestId: pending.id, question: text, contextPath }));
      const [sent] = readGuruExpertCases({ cases: [{ caseId: data.caseId, href: data.href, question: text, status: 'asked' }] });
      if (!sent) throw new Error('Could not verify the DM link. Check Private questions before sending again.');
      setCases((current) => [sent, ...current.filter((entry) => entry.caseId !== sent.caseId)].slice(0, 30));
      setRefresh((value) => value + 1);
      setStatus({ text: 'Sent privately to Akshay. His reply will appear in this history.' });
      setQuestion('');
      setIncludeRoute(false);
      if (askOptionsRef.current) askOptionsRef.current.open = false;
      requestId.current = null;
    } catch (error) {
      setStatus({ text: messageOf(error, 'Could not send this question. Please try again.'), error: true });
    } finally { setBusy(false); requestPending.current = false; }
  }

  async function transcribe() {
    if (!canTeach || !voice.audio || !audioConsent || requestPending.current) return;
    requestPending.current = true;
    setBusy('voice');
    setStatus(null);
    const form = new FormData();
    form.set('audio', voice.audio, voice.audio.name);
    form.set('consent', 'true');
    try {
      const data = await guruLearningRequest('/voice', { method: 'POST', body: form });
      if (typeof data.transcript !== 'string' || !data.transcript.trim()) throw new Error('There was no transcript to review. Try a clearer note or type the lesson.');
      setLessonAnswer(data.transcript);
      setLessonSource('voice');
      setSourceCaseId(null);
      setReusable(false);
      setStatus({ text: activeReply ? 'Transcript ready. Review the reply before sending it privately.' : 'Transcript ready. Check packaging terms and remove any customer details before publishing.' });
      setAudioConsent(false);
      voice.clear();
    } catch (error) {
      setStatus({ text: messageOf(error, 'The voice note could not be transcribed.'), error: true });
    } finally { setBusy(false); requestPending.current = false; }
  }

  async function publish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canTeach || !reusable || requestPending.current
      || lessonQuestion.trim().length < 8 || lessonAnswer.trim().length < 10 || lessonAnswer.trim().length > maxAnswer) return;
    requestPending.current = true;
    setBusy('publish');
    setStatus(null);
    try {
      const result = await guruLearningRequest('', guruLearningJson({ question: lessonQuestion.trim(), answer: lessonAnswer.trim(), source: lessonSource, ...(sourceCaseId ? {sourceCaseId} : {}), ...(replaces ? {replacesKnowledgeId: replaces.id} : {}) }));
      if (typeof result.id !== 'string' || typeof result.version !== 'number') throw new Error('Could not confirm publication. Check the knowledge entry before retrying.');
      setLessonQuestion('');
      setLessonAnswer('');
      setLessonSource('text');
      setSourceCaseId(null);
      setReplaces(null);
      setReusable(false);
      setAudioConsent(false);
      voice.clear();
      setStatus({ text: `Published to Stark Packmate’s Guru knowledge (version ${result.version}).` });
    } catch (error) {
      setStatus({ text: messageOf(error, 'Could not publish the lesson.'), error: true });
    } finally { setBusy(false); requestPending.current = false; }
  }

  function beginReply(entry: GuruExpertCase) {
    if (!canTeach || !canReviewExpert) return;
    replyRequestId.current = null;
    setActiveReply(entry);
    setShownReply(null);
    setLessonQuestion(entry.question);
    setLessonAnswer('');
    setLessonSource('text');
    setReplaces(null);
    setSourceCaseId(null);
    setAudioConsent(false);
    setReusable(false);
    setBusy(false);
    setPanel('teach');
    setStatus(null);
    voice.clear();
  }

  async function sendReply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const answer = lessonAnswer.trim();
    if (!canTeach || !canReviewExpert || !activeReply || requestPending.current || answer.length < 2 || answer.length > maxAnswer) return;
    requestPending.current = true;
    setBusy('reply');
    setStatus(null);
    const key = JSON.stringify([activeReply.caseId, answer]);
    try {
      const previous = replyRequestId.current;
      const pending = previous?.key === key ? previous : { key, id: window.crypto.randomUUID() };
      replyRequestId.current = pending;
      const data = await guruLearningRequest('/expert/reply', guruLearningJson({caseId:activeReply.caseId, requestId:pending.id, answer}));
      const href = getGuruExpertHref(data.href);
      if (!href) throw new Error('Could not verify the reply link. Check the conversation before trying again.');
      setShownReply({entry:activeReply,answer,href});
      setActiveReply(null);
      setLessonQuestion('');
      setLessonAnswer('');
      setLessonSource('text');
      setAudioConsent(false);
      voice.clear();
      replyRequestId.current = null;
      setStatus({text:'Private reply sent to the original asker. It has not been published to Guru.'});
    } catch(error) {
      setStatus({text:messageOf(error,'Could not send the private reply.'),error:true});
    } finally { setBusy(false); requestPending.current = false; }
  }

  function prepareExpertLesson(entry: GuruExpertCase) {
    if (!canTeach || !entry.answer) return;
    setActiveReply(null);
    setShownReply(null);
    setLessonQuestion(entry.question.split(priorAnswerHeading)[0].slice(0, maxQuestion));
    setLessonAnswer(entry.answer);
    setLessonSource('expert');
    setSourceCaseId(entry.caseId);
    setReplaces(null);
    setReusable(false);
    setBusy(false);
    setPanel('teach');
    setStatus({ text: 'Private reply copied into an editable draft. Nothing is shared until you publish.' });
  }

  function revise(entry: GuruKnowledgeEntry) {
    setActiveReply(null);
    setShownReply(null);
    setLessonQuestion(entry.question);
    setLessonAnswer(entry.answer);
    setLessonSource(entry.source);
    setSourceCaseId(null);
    setReplaces(entry);
    setReusable(false);
    setBusy(false);
    setPanel('teach');
    setStatus({ text: `Editing version ${entry.version}. The current version stays live until you publish.` });
  }

  async function retire(entry: GuruKnowledgeEntry) {
    if (!canTeach || requestPending.current || retireId !== entry.id) return;
    requestPending.current = true;
    setBusy('retire');
    setStatus(null);
    try {
      const result = await guruLearningRequest(`?id=${encodeURIComponent(entry.id)}`, { method: 'DELETE' });
      if (result.retired !== true) throw new Error('Could not confirm retirement.');
      setRetireId(null);
      setSummary((current) => current ? {...current, knowledge: current.knowledge.filter((row) => row.id !== entry.id)} : null);
      setStatus({ text: 'Answer retired. Guru will no longer use it for future replies.' });
    } catch (error) {
      setStatus({ text: messageOf(error, 'Could not retire the answer.'), error: true });
    } finally { setBusy(false); requestPending.current = false; }
  }

  const locked = Boolean(busy && busy !== 'manage') || voice.recording || voice.openingMicrophone;
  return (
    <section aria-label="Stark Packmate Guru learning" className={`my-3 min-w-0 rounded-panel border border-line bg-surface-1 p-3 text-content-primary ${askActive && fitAskPanel ? "flex min-h-0 flex-1 flex-col" : ""}`}>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        {expertAvailable && <button type="button" className={buttonClass} aria-expanded={panel === 'ask'} aria-controls={`${id}-ask`} disabled={locked} onClick={() => setMode('ask')}>Ask @Akshay</button>}
        {canOpenCases && <button type="button" className={buttonClass} aria-expanded={panel === 'cases'} aria-controls={`${id}-cases`} disabled={locked} onClick={() => setMode('cases')}>Private questions</button>}
        {canTeach && <button type="button" className={buttonClass} aria-expanded={panel === 'manage'} aria-controls={`${id}-manage`} disabled={locked} onClick={() => setMode('manage')}>Guru knowledge</button>}
        {canPracticeTeaching && <button type="button" className={buttonClass} aria-expanded={panel === 'practice'} aria-controls={`${id}-practice`} disabled={locked} onClick={() => setMode('practice')}>Practice teaching</button>}
        {canTeach && <button type="button" className={buttonClass} aria-expanded={panel === 'teach'} aria-controls={`${id}-teach`} disabled={locked} onClick={() => setMode('teach')}>Teach Guru</button>}
      </div>

      {askActive && (
        <div id={`${id}-ask`} className="mt-3 flex min-h-0 flex-1 flex-col border-t border-line pt-3">
          <div className="mb-2 flex shrink-0 flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">Your conversation with Akshay</h3>
            <button type="button" className={buttonClass} disabled={historyLoading} onClick={() => setRefresh((value) => value + 1)}>Refresh replies</button>
          </div>
          <div role="region" aria-label="Private question history" tabIndex={0} className={`min-h-0 space-y-2 overflow-y-auto overscroll-contain ${fitAskPanel ? 'flex-1' : 'max-h-56'}`}>
            {historyError && <p role="status" className="text-sm text-danger-fg">{historyError}</p>}
            {historyLoading && !cases.length && <p role="status" className="text-sm text-content-muted">Loading private questions…</p>}
            {!historyLoading && !cases.length && !historyError && <p className="text-sm text-content-muted">Your private questions and Akshay’s replies will appear here.</p>}
            {cases.map((entry) => (
              <article key={entry.caseId} className="break-words rounded-ctl border border-line p-3 text-sm">
                <p className="whitespace-pre-wrap font-semibold">{entry.question}</p>
                <p className="mt-1 text-xs text-content-muted">{entry.status === 'answered' ? 'Akshay replied' : 'Waiting for Akshay’s reply'}</p>
                {entry.answer && <p className="mt-2 whitespace-pre-wrap">{entry.answer}</p>}
                <button type="button" className={`mt-2 ${buttonClass}`} disabled={locked} onClick={() => openChat(entry.href)}>Open Setu Chat</button>
              </article>
            ))}
          </div>
          <form onSubmit={sendExpert} className="mt-3 shrink-0 space-y-2 border-t border-line bg-surface-1 pt-2">
            <label className="block text-sm font-semibold" htmlFor={`${id}-ask-question`}>Your question for Akshay</label>
            <div className="flex min-w-0 items-end gap-2">
              <textarea ref={askRef} dir="auto" id={`${id}-ask-question`} className={`max-h-24 resize-none ${fieldClass}`} value={question} rows={2} maxLength={maxExpertQuestion} required readOnly={busy === 'ask'} onChange={(event) => setQuestion(event.target.value)} />
              <button type="submit" className={`shrink-0 ${primaryClass}`} aria-label="Send private DM" disabled={locked || question.trim().length < 5}>{busy === 'ask' ? 'Sending…' : 'Send'}</button>
            </div>
            <details ref={askOptionsRef} className="text-xs text-content-muted">
              <summary className="cursor-pointer">Options &amp; privacy</summary>
              <p className="mt-1">Only what you enter here is sent. Guru does not publish this chat.</p>
              {lastReviewedAnswer && question.trim() && !question.includes(priorAnswerHeading) && question.trim().length + priorAnswerHeading.length < maxExpertQuestion && (
                <button type="button" className={`mt-2 ${buttonClass}`} disabled={locked} onClick={() => {
                  const draft = question.trim() + priorAnswerHeading + lastReviewedAnswer;
                  setQuestion(draft.slice(0, maxExpertQuestion));
                }}>Add the last reviewed Guru answer to this draft</button>
              )}
              {canShareContext && <label className="mt-2 flex items-start gap-2"><input type="checkbox" className="mt-1" checked={includeRoute} disabled={locked} onChange={(event) => setIncludeRoute(event.target.checked)} /> Include a link to this workspace page</label>}
            </details>
          </form>
        </div>
      )}

      {panel === 'cases' && canOpenCases && (
        <div id={`${id}-cases`} className="mt-3 space-y-3 border-t border-line pt-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">Private questions</h3>
            <button type="button" className={buttonClass} disabled={historyLoading} onClick={() => setRefresh((value) => value + 1)}>Refresh replies</button>
          </div>
          <p className="text-xs text-content-muted">In Setu Chat, reply directly to the original question so Guru can match the answer.</p>
          {historyLoading && <p role="status" className="text-sm text-content-muted">Loading private questions…</p>}
          {!historyLoading && !cases.length && !historyError && <p className="text-sm text-content-muted">No private questions yet.</p>}
          {historyError && <p role="status" className="text-sm text-danger-fg">{historyError}</p>}
          {cases.map((entry) => (
            <article key={entry.caseId} className="break-words rounded-ctl border border-line p-3 text-sm">
              <p className="font-semibold">{entry.question}</p>
              <p className="mt-1 text-xs text-content-muted">{entry.status === 'answered' ? 'Akshay replied' : 'Waiting for Akshay’s reply'}</p>
              {entry.answer && <p className="mt-2 whitespace-pre-wrap">{entry.answer}</p>}
              <div className="mt-2 flex flex-wrap gap-2">
                <button type="button" className={buttonClass} onClick={() => openChat(entry.href)}>Open Setu Chat</button>
                {canTeach && canReviewExpert && <button type="button" className={buttonClass} onClick={() => beginReply(entry)}>Reply by text or voice</button>}
                {canTeach && entry.answer && <button type="button" className={buttonClass} onClick={() => prepareExpertLesson(entry)}>Use as Guru answer</button>}
              </div>
            </article>
          ))}
        </div>
      )}

      {panel === 'manage' && canTeach && (
        <div id={`${id}-manage`} className="mt-3 space-y-3 border-t border-line pt-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">Guru knowledge</h3>
            <button type="button" className={buttonClass} disabled={Boolean(busy)} onClick={() => { setStatus(null); setRefresh((value) => value + 1); }}>Refresh knowledge</button>
          </div>
          {busy === 'manage' && <p role="status" className="text-sm text-content-muted">Loading Guru knowledge…</p>}
          {summary && <>
            <details className="rounded-ctl border border-line p-3 text-sm">
              <summary className="cursor-pointer font-semibold">Learning signals (last 30 days)</summary>
              <p className="mt-2 text-xs text-content-muted">Counts only. Question topics show matches in approved lessons, not every Guru reply. Private questions and customer conversations are not shown here.</p>
              {summary.activity.length > 0 && <ul aria-label="Guru question topics" className="mt-2 space-y-1">{summary.activity.map((row) => <li key={`${row.topic}-${row.outcome}`}>{row.topic.replaceAll('_', ' ')} · {row.outcome.replaceAll('_', ' ')}: {row.count}</li>)}</ul>}
              {summary.workflow.length > 0 && <ul aria-label="Workflow signals" className="mt-2 space-y-1">{summary.workflow.map((row) => <li key={row.event}>{row.event.replaceAll('_', ' ')}: {row.count}</li>)}</ul>}
              {!summary.activity.length && !summary.workflow.length && <p className="mt-2 text-content-muted">No signals yet.</p>}
            </details>
            {!summary.knowledge.length && <p className="text-sm text-content-muted">No answers have been published yet.</p>}
            {summary.knowledge.map((entry) => (
              <article key={entry.id} className="space-y-2 break-words rounded-ctl border border-line p-3 text-sm">
                <div><p className="font-semibold">{entry.question}</p><p className="text-xs text-content-muted">Version {entry.version} · {entry.source === 'expert' ? 'Expert reply' : entry.source === 'voice' ? 'Voice lesson' : 'Written lesson'}</p></div>
                <details><summary className="cursor-pointer">Read current answer</summary><p className="mt-1 whitespace-pre-wrap">{entry.answer}</p></details>
                {retireId === entry.id ? <>
                  <p>Retire this answer from future Guru replies?</p>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" className={buttonClass} disabled={locked} onClick={() => void retire(entry)}>{busy === 'retire' ? 'Retiring…' : 'Confirm retirement'}</button>
                    <button type="button" className={buttonClass} disabled={locked} onClick={() => setRetireId(null)}>Keep answer</button>
                  </div>
                </> : <div className="flex flex-wrap gap-2">
                  <button type="button" className={buttonClass} disabled={Boolean(busy)} onClick={() => revise(entry)}>Publish a new version</button>
                  <button type="button" className={buttonClass} disabled={Boolean(busy)} onClick={() => setRetireId(entry.id)}>Retire answer</button>
                </div>}
              </article>
            ))}
          </>}
        </div>
      )}

      {panel === 'practice' && canPracticeTeaching && <GuruTeachingPractice id={`${id}-practice`} />}
      {panel === 'teach' && canTeach && (
        <form id={`${id}-teach`} className="mt-3 space-y-3 border-t border-line pt-3" onSubmit={activeReply ? sendReply : publish}>
          {!activeReply && <p className="text-sm text-content-secondary">For a packaging lesson, include the product, recommended pouch or material, the reason, and any condition that changes the answer. Check the transcript before publishing.</p>}
          <div>
            <h3 className="text-sm font-semibold">{activeReply ? 'Reply privately' : replaces ? 'Revise Guru knowledge' : 'Teach Guru'}</h3>
            <p className="mt-1 text-xs text-content-muted">{activeReply ? 'Type a reply or record/upload a voice note. Review the transcript before sending this private DM.' : 'Type a lesson, record up to two minutes, or upload a voice note. Nothing is published until you review the answer.'}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {voice.recordSupported && <button type="button" className={buttonClass} aria-pressed={voice.recording} disabled={Boolean(busy) || voice.openingMicrophone} onClick={() => { if (voice.recording) voice.stop(); else { setAudioConsent(false); void voice.start(); } }}>
              {voice.recording ? 'Stop recording' : voice.openingMicrophone ? 'Opening microphone…' : 'Record voice note'}
            </button>}
            <label className="block w-full text-sm font-semibold" htmlFor={`${id}-audio`}>Upload voice note <span className="font-normal text-content-muted">(up to 3 MB)</span></label>
            <input id={`${id}-audio`} className="w-full min-w-0 text-sm file:mr-2 file:rounded-ctl file:border file:border-line file:bg-surface-1 file:px-3 file:py-2 file:text-content-primary" type="file" accept="audio/*,video/mp4,.webm,.mp4,.m4a,.ogg,.mp3,.wav,.flac" disabled={locked} onChange={(event) => { voice.useFile(event.target.files?.[0] ?? null); setAudioConsent(false); event.currentTarget.value = ''; }} />
          </div>
          {voice.audio && (
            <div className="space-y-2 rounded-ctl border border-line p-3">
              <p className="break-all text-sm font-semibold">{voice.audio.name}</p>
              {voice.url && <audio aria-label="Preview voice note" src={voice.url} controls className="w-full" />}
              <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={audioConsent} disabled={Boolean(busy)} onChange={(event) => setAudioConsent(event.target.checked)} /> Send this audio to OpenAI for transcription. Setu Guru does not retain the audio.</label>
              <div className="flex flex-wrap gap-2">
                <button type="button" className={buttonClass} onClick={() => void transcribe()} disabled={locked || !audioConsent}>{busy === 'voice' ? 'Transcribing…' : 'Transcribe voice note'}</button>
                <button type="button" className={buttonClass} onClick={() => { voice.clear(); setAudioConsent(false); }} disabled={locked}>Remove audio</button>
              </div>
            </div>
          )}
          {shownReply && <div className="flex flex-wrap gap-2 rounded-ctl border border-info-border bg-info-bg p-2">
            <button type="button" className={buttonClass} onClick={() => openChat(shownReply.href)}>Open Setu Chat</button>
            <button type="button" className={buttonClass} onClick={() => prepareExpertLesson({...shownReply.entry, answer: shownReply.answer})}>Draft a reusable answer</button>
          </div>}
          {activeReply ? <p className="break-words rounded-ctl border border-line p-3 text-sm"><strong>Original question:</strong> {activeReply.question}</p> : <label className="block space-y-1 text-sm font-semibold">
            <span>Reusable question</span>
            <input className={fieldClass} maxLength={maxQuestion} value={lessonQuestion} required onChange={(event) => { setLessonQuestion(event.target.value); setReusable(false); }} />
          </label>}
          <label className="block space-y-1 text-sm font-semibold">
            <span>{activeReply ? 'Your private reply' : 'Answer others can reuse'}</span>
            <textarea className={fieldClass} dir="auto" rows={5} value={lessonAnswer} required onChange={(event) => { setLessonAnswer(event.target.value); setReusable(false); }} />
          </label>
          {lessonAnswer.trim().length > maxAnswer && <p className="text-xs text-danger-fg">Edit the answer down to {maxAnswer.toLocaleString()} characters or fewer before {activeReply ? 'sending' : 'publishing'}.</p>}
          {activeReply ? <div className="flex flex-wrap gap-2">
            <button type="submit" className={primaryClass} disabled={locked || lessonAnswer.trim().length < 2 || lessonAnswer.trim().length > maxAnswer}>{busy === 'reply' ? 'Sending…' : 'Send private reply'}</button>
            <button type="button" className={buttonClass} disabled={locked} onClick={() => { setActiveReply(null); setLessonQuestion(''); setLessonAnswer(''); setLessonSource('text'); setSourceCaseId(null); setReusable(false); setMode('cases'); }}>Cancel reply</button>
          </div> : <>
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={reusable} onChange={(event) => setReusable(event.target.checked)} /> I reviewed the answer for accuracy and removed customer details, private information, and one-off prices.</label>
          {replaces && <button type="button" className={buttonClass} disabled={locked} onClick={() => { setReplaces(null); setLessonQuestion(''); setLessonAnswer(''); setLessonSource('text'); setSourceCaseId(null); setReusable(false); setMode('manage'); }}>Cancel revision</button>}
          <button type="submit" className={primaryClass} disabled={locked || !reusable || lessonQuestion.trim().length < 8 || lessonAnswer.trim().length < 10 || lessonAnswer.trim().length > maxAnswer}>{busy === 'publish' ? 'Publishing…' : replaces ? 'Publish new version' : 'Publish to Guru'}</button>
          </>}
        </form>
      )}

      {status && <p role={status.error ? 'alert' : 'status'} className={`mt-3 shrink-0 break-words rounded-ctl px-3 py-2 text-sm ${status.error ? 'bg-danger-bg text-danger-fg' : 'bg-info-bg text-info-fg'}`}>{status.text}</p>}
    </section>
  );
}
