"use client";

import { readGuruRecordFaqIntent } from '@/lib/setu-guru/guru-record-faq-intent';
import type { GuruRecordAnswerLink } from '@/lib/setu-guru/record-answer-link';
import { guruNavigationFaq } from '@/lib/setu-guru/navigation-faq';
import { useState, useRef, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { canCloseGuruToPreviousScreen } from '@/features/mobile/lib/guru-return';
import { GuruAvatar } from '@/components/ui/guru-avatar';
import { askGuruKnowledge, getGuruExpertMention, isStarkPilotGuidance, CRM_RECORD_UNAVAILABLE, STARK_COMMERCIAL_UNAVAILABLE, useGuruLearningCapabilities, waitingForGuruAccess, type GuruKnowledgeCitation } from '@/features/setu-guru/guru-learning-client';
import { GuruLearningTools } from '@/features/setu-guru/guru-learning-tools';
import { isStarkCommercialQuestion, resolveStarkFaqTurn } from '@/lib/setu-guru/stark-commercial-intent';
import { isSetuGuruOrgSearchQuestion } from '@/lib/setu-guru/guru-response-policy';

import { GuruAnswerLinks } from '@/features/setu-guru/guru-answer-links';
import { guruAnswerActionClass, guruComposerFieldClass, guruSendButtonClass } from '@/features/setu-guru/guru-interaction-styles';
import { formatGuruAnswerText, guruLegacyActionIds, inferGuruAnswerActions, type GuruAnswerActionId } from '@/lib/setu-guru/answer-actions';

interface Message { role: 'user' | 'assistant'; content: string; citation?: GuruKnowledgeCitation; actions?: GuruAnswerActionId[]; recordLinks?: GuruRecordAnswerLink[]; countReportHref?: string; }
const route = '/mobile/guru';

export default function MobileGuruPage() {
  const router = useRouter();
  function closeGuru() {
    if (canCloseGuruToPreviousScreen(window)) router.back();
    else router.replace('/mobile');
  }
  const pilot = useGuruLearningCapabilities(true);
  const [requestedAsk, setRequestedAsk] = useState<{version: number; question: string} | null>(null);
  const [messages, setMessages] = useState<Message[]>([
    { role: 'assistant', content: "Hi! I'm Setu Guru. I can help with your leads, pipeline, quotes, and pricing. What do you need?" }
  ]);
  const [input, setInput] = useState('');
  const waitingForPilot = waitingForGuruAccess(pilot.checkingAccess, input);
  const [loading, setLoading] = useState(false);
  const [voiceState, setVoiceState] = useState<'idle' | 'listening' | 'unavailable'>('idle');
  const voiceRef = useRef<{ stop: () => void } | null>(null);
  useEffect(() => () => { voiceRef.current?.stop(); }, []);

  function toggleVoice() {
    if (voiceState === 'listening') { voiceRef.current?.stop(); setVoiceState('idle'); return; }
    const browser = window as typeof window & { SpeechRecognition?: new () => any; webkitSpeechRecognition?: new () => any };
    const SpeechRecognition = browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
    if (!SpeechRecognition) { setVoiceState('unavailable'); return; }
    const recognition = new SpeechRecognition();
    recognition.lang = navigator.language || 'en-US';
    recognition.continuous = false;
    recognition.interimResults = false;
    recognition.onresult = (event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => {
      const transcript = Array.from(event.results).map((result) => result[0]?.transcript ?? '').join(' ').trim();
      if (transcript) setInput((previous) => [previous.trim(), transcript].filter(Boolean).join(' '));
    };
    recognition.onerror = () => setVoiceState('unavailable');
    recognition.onend = () => { voiceRef.current = null; setVoiceState((value) => value === 'listening' ? 'idle' : value); };
    try { recognition.start(); voiceRef.current = recognition; setVoiceState('listening'); }
    catch { setVoiceState('unavailable'); }
  }
  const bottomRef = useRef<HTMLDivElement>(null);

  async function send() {
    if (!input.trim() || loading || waitingForPilot) return;
    const question = input.trim();
    setInput('');
    const mention = pilot.expertAvailable ? getGuruExpertMention(question) : null;
    if (mention !== null) {
      setRequestedAsk({version: Date.now(), question: mention});
      return;
    }
    const faqQuestion = resolveStarkFaqTurn(question, [...messages].reverse().find(m => m.role === 'user')?.content);
    setMessages(m => [...m, { role: 'user', content: question }]);
    const navigation = guruNavigationFaq(question);
    if (navigation) {
      setMessages(m => [...m, { role: 'assistant', content: navigation.answer, actions: navigation.actions }]);
      requestAnimationFrame(() => bottomRef.current?.scrollIntoView({ block: 'nearest' }));
      return;
    }
    setLoading(true);
    try {
      const useLiveData = isSetuGuruOrgSearchQuestion(question);
      const recordIntent = readGuruRecordFaqIntent(question);
      if (recordIntent || (pilot.enabled && (!useLiveData || isStarkPilotGuidance(faqQuestion)))) {
        const learned = await askGuruKnowledge(faqQuestion, route);
        if (learned) {
          setMessages(m => [...m, { role: 'assistant', content: learned.answer, citation: learned.citation, actions: learned.actions, recordLinks: learned.recordLinks }]);
          return;
        }
      }
      if (recordIntent) {
        setMessages(m => [...m, { role: 'assistant', content: CRM_RECORD_UNAVAILABLE }]);
        return;
      }
      if (pilot.enabled && isStarkCommercialQuestion(faqQuestion)) {
        setMessages(m => [...m, { role: 'assistant', content: STARK_COMMERCIAL_UNAVAILABLE, actions: ['quickQuote'] }]);
        return;
      }
      const res = await fetch('/api/setu-guru/org-search', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question, route, pageText: '', mode: useLiveData ? undefined : 'page_help' }),
      });
      if (!res.ok) throw new Error('Guru request failed');
      const data = await res.json();
      const countReportHref = data.mode === 'lead_count' && typeof data.actionHref === 'string'
        && /^\/(?:reports(?:[?#]|$)|leads(?:[?#]|$))/.test(data.actionHref) ? data.actionHref : undefined;
      const content = typeof data.answer === 'string' && data.answer.trim() ? formatGuruAnswerText(data.answer) : 'I couldn’t find an answer. Try a more specific question.';
      setMessages(m => [...m, { role: 'assistant', content, countReportHref, actions: countReportHref ? [] : [...guruLegacyActionIds(data.actions ?? [data.nextAction]), ...inferGuruAnswerActions(content)] }]);
    } catch {
      setMessages(m => [...m, { role: 'assistant', content: 'Connection error. Please try again.' }]);
    } finally {
      setLoading(false);
      setTimeout(() => bottomRef.current?.scrollIntoView({ behavior: 'smooth' }), 100);
    }
  }

  const [expertMode, setExpertMode] = useState(false);
  const quickPrompts = [
    'What should I work on today?',
    'Which leads are overdue?',
    'How do I advance a deal?',
    'What is the priority score?',
  ];

  return (
    <div data-mobile-guru className="flex flex-col min-h-[calc(100dvh-160px)]">
      <div className="mb-2 flex justify-end">
        <button type="button" onClick={closeGuru} aria-label="Close Setu Guru" className="inline-flex min-h-11 items-center gap-2 rounded-ctl border border-line bg-surface-1 px-3 text-sm font-semibold text-content-primary">
          <span aria-hidden="true">×</span> Close
        </button>
      </div>
      {/* Header */}
      <section className="rounded-hero bg-[linear-gradient(145deg,#0c172d,#1a3a7c)] p-5 text-white shadow-xl flex items-center gap-3 mb-4">
        <GuruAvatar size="lg" showOnlineDot />
        <div>
          <p className="text-xs font-black uppercase tracking-[.18em] text-sky-200">AI Assistant</p>
          <h1 className="text-xl font-black">Setu Guru</h1>
        </div>
      </section>

      <GuruLearningTools capabilities={pilot} route={route} requestedAsk={requestedAsk} onAskModeChange={setExpertMode}
        lastQuestion={[...messages].reverse().find((message) => message.role === 'user')?.content}
        lastReviewedAnswer={messages.slice(messages.map((message) => message.role).lastIndexOf('user') + 1)
          .find((message) => message.citation && !('source' in message.citation))?.content} />

      {!expertMode && <>
      {pilot.enabled && !pilot.canTeach ? <p className="mb-3 text-xs text-content-muted">This account can ask Guru questions. Teach Guru is available to approved knowledge publishers.</p> : null}

      {/* Quick prompts */}
      {messages.length === 1 && (
        <div className="grid grid-cols-2 gap-2 mb-4">
          {quickPrompts.map(p => (
            <button key={p} type="button" onClick={() => { setInput(p); }}
              className="rounded-2xl bg-white/90 p-3 text-left text-xs font-semibold text-slate-700 shadow-sm active:scale-[.97] transition border border-slate-200/80 hover:border-sky-200 hover:bg-sky-50">
              {p}
            </button>
          ))}
        </div>
      )}

      {/* Messages */}
      <div className="flex-1 space-y-3 mb-4">
        {messages.map((m, i) => (
          <div key={i} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'} gap-2`}>
            {m.role === 'assistant' && <GuruAvatar size="sm" className="mt-1 flex-shrink-0" />}
            <div className={`max-w-[85%] rounded-panel px-4 py-3 text-sm leading-relaxed shadow-sm ${m.role === 'user' ? 'rounded-br-md bg-brand-700 text-white' : 'rounded-bl-md border border-line bg-surface-1 text-content-primary'}`}>
              <p className="whitespace-pre-wrap">{m.content}</p>
              {m.countReportHref && <a className={`mt-2 ${guruAnswerActionClass} underline underline-offset-2`} href={m.countReportHref}>Open matching report or records</a>}
              <GuruAnswerLinks actions={m.actions} recordLinks={m.recordLinks} mobile />
            </div>
          </div>
        ))}
        {loading && (
          <div className="flex gap-2">
            <GuruAvatar size="sm" className="mt-1 flex-shrink-0" />
            <div className="rounded-panel rounded-bl-md border border-line bg-surface-1 px-4 py-3">
              <div className="flex gap-1">{[0,1,2].map(i => <div key={i} className="h-2 w-2 rounded-full bg-blue-400 animate-bounce" style={{animationDelay:`${i*0.15}s`}} />)}</div>
            </div>
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      {/* Review dictated text before sending; voice never submits autonomously. */}
      {voiceState === 'unavailable' ? <p role="status" className="mb-2 text-xs text-slate-600 dark:text-slate-300">Microphone transcription is unavailable. Use your phone keyboard microphone or type your question.</p> : null}
      {waitingForPilot && <p role="status" className="mb-2 text-xs text-content-muted">Checking access to workspace guidance…</p>}
      <div className="sticky bottom-0 flex items-center gap-2 rounded-ctl border border-line bg-surface-1 p-2">
        <input aria-label="Ask Setu Guru" value={input} onChange={e => setInput(e.target.value)}
          onKeyDown={e => e.key === 'Enter' && send()}
          placeholder="Ask Setu Guru anything…"
          className={guruComposerFieldClass} />
        <button type="button" onClick={toggleVoice} aria-pressed={voiceState === 'listening'} aria-label={voiceState === 'listening' ? 'Stop dictation' : 'Dictate question'} className={`w-11 shrink-0 justify-center px-0 ${guruAnswerActionClass}`}>{voiceState === 'listening' ? '■' : '🎙'}</button>
        <button type="button" aria-label="Send message" onClick={send} disabled={loading || waitingForPilot || !input.trim()}
          className={`text-lg ${guruSendButtonClass}`}>
          →
        </button>
      </div>
      </>}
    </div>
  );
}
