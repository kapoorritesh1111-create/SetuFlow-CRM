'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, Bell, BellOff, ChevronRight, Hash, MessageCircle, MessageSquarePlus, Search, Sparkles, Star, UserRound } from 'lucide-react';
import { ChatThread } from '@/components/chat/chat-thread';
import { SetuChatPricingHelp } from './pricing-help';
import { SetuChatPushSettings } from './push-settings';
import { DiscountApprovalThread, useDiscountApprovalConversations } from './discount-approval-ui';
import { CHAT_CONVERSATION_ID, setuChatApprovalInboxPath, setuChatInboxPath, STARK_CHAT_ORG } from './pilot';

type Member = { id: string; name: string; role: string };
type Conversation = { id: string; channel_key?: string; conversation_type?: string; entity_type?: string; title?: string; unread_count?: number; last_message_preview?: string };
type Preference = { is_favorite: boolean; is_muted: boolean };
type Filter = 'All' | 'Unread' | 'Direct' | 'Channels' | 'Approvals';

function direct(row: Conversation) {
  return row.conversation_type === 'dm' || row.entity_type === 'guru_expert';
}

function titleFor(row: Conversation) {
  return row.title || (row.channel_key ? row.channel_key[0].toUpperCase() + row.channel_key.slice(1) : 'Conversation');
}

const actionClass = 'inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-ctl border border-line bg-surface-1 px-3 text-sm font-semibold text-content-primary hover:bg-surface-2 focus-visible:outline focus-visible:outline-2';

export function SetuChatInbox({ userId, userName, initialConversation, initialApproval, approvalsEnabled = false, pricingHelpEnabled = false, pushEnabled = false, messageAlertsEnabled = false }: {
  userId: string; userName: string; initialConversation?: string; initialApproval?: string; approvalsEnabled?: boolean; pricingHelpEnabled?: boolean; pushEnabled?: boolean; messageAlertsEnabled?: boolean;
}) {
  const [rows, setRows] = useState<Conversation[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const approvalFeed = useDiscountApprovalConversations(approvalsEnabled);
  const [selectedApproval, setSelectedApproval] = useState(approvalsEnabled ? initialApproval ?? '' : '');
  const [selected, setSelected] = useState(initialConversation ?? '');
  const [screen, setScreen] = useState<'inbox' | 'pricing' | 'new' | 'thread' | 'activity' | 'account' | 'approval'>(approvalsEnabled && initialApproval ? 'approval' : initialConversation ? 'thread' : 'inbox');
  const [prefs, setPrefs] = useState<Record<string, Preference>>({});
  const [prefsSaving, setPrefsSaving] = useState(false);
  const prefsVersion = useRef(0);
  const [prefsReady, setPrefsReady] = useState(false);
  const [filter, setFilter] = useState<Filter>('All');
  const [search, setSearch] = useState('');
  const [peopleSearch, setPeopleSearch] = useState('');
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const creating = useRef(false);
  const [saving, setSaving] = useState(false);
  const refreshRef = useRef<AbortController | null>(null);

  const refresh = useCallback(async () => {
    refreshRef.current?.abort();
    const controller = new AbortController();
    refreshRef.current = controller;
    try {
      const preferenceSnapshot = prefsVersion.current;
      const [res, preferences] = await Promise.all([
        fetch(`/api/chat/conversations?organization_id=${STARK_CHAT_ORG}`, { cache: 'no-store', signal: controller.signal }),
        fetch(`/api/chat/prefs?organization_id=${STARK_CHAT_ORG}`, { cache: 'no-store', signal: controller.signal })
          .then(r => r.ok ? r.json() : null).catch(() => null),
      ]);
      if (res.status === 401 || res.status === 403) { setRows([]); setReady(false); }
      if (!res.ok) throw new Error();
      const data = await res.json();
      if (controller.signal.aborted) return;
      if (data.organization_id !== STARK_CHAT_ORG || !Array.isArray(data.conversations)) {
        setRows([]); setReady(false); throw new Error();
      }
      // Preferences are independent of conversation visibility: show only rows returned by Chat.
      setPrefsReady(Array.isArray(preferences?.prefs));
      if (Array.isArray(preferences?.prefs) && preferenceSnapshot === prefsVersion.current) {
        setPrefs(Object.fromEntries(preferences.prefs.filter((p: { conversation_id: string }) => CHAT_CONVERSATION_ID.test(p.conversation_id)).map((p: Preference & { conversation_id: string }) => [p.conversation_id, p])));
      }
      setRows(data.conversations.filter((r: Conversation) => CHAT_CONVERSATION_ID.test(r.id) && (direct(r) || Boolean(r.channel_key))));
      setReady(true);
      setError('');
    } catch {
      if (!controller.signal.aborted) setError('Could not refresh your chats. Check your connection or sign in again.');
    }
  }, []);

  useEffect(() => {
    function foreground() { if (document.visibilityState === 'visible') void refresh(); }
    foreground();
    const timer = window.setInterval(foreground, 15000);
    document.addEventListener('visibilitychange', foreground);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', foreground); refreshRef.current?.abort(); };
  }, [refresh]);

  useEffect(() => {
    if (navigator.serviceWorker) void navigator.serviceWorker.register('/setu-chat/sw.js', { scope: '/setu-chat/' }).catch(() => {});
    const controller = new AbortController();
    void fetch('/api/chat/context', { cache: 'no-store', signal: controller.signal })
      .then(r => r.ok ? r.json() : null)
      .then(data => {
        if (controller.signal.aborted || data?.organization_id !== STARK_CHAT_ORG || data?.user_id !== userId) return;
        setMembers((Array.isArray(data.members) ? data.members : []).filter((member: Member) => member.id !== userId && member.role !== 'inactive' && CHAT_CONVERSATION_ID.test(member.id)));
      }).catch(() => {});
    return () => controller.abort();
  }, [userId]);

  const open = useCallback((id: string) => {
    if (!CHAT_CONVERSATION_ID.test(id)) return;
    setSelected(id);
    setScreen('thread');
    window.history.replaceState(window.history.state, '', setuChatInboxPath(id));
  }, []);

  function openApproval(id: string) {
    if (!approvalsEnabled || !CHAT_CONVERSATION_ID.test(id)) return;
    setSelectedApproval(id);
    setScreen('approval');
    window.history.replaceState(window.history.state, '', setuChatApprovalInboxPath(id));
  }

  function show(next: 'inbox' | 'pricing' | 'new' | 'activity' | 'account') {
    setScreen(next);
    setSelected('');
    window.history.replaceState(window.history.state, '', setuChatInboxPath());
    if (next === 'inbox') void refresh();
  }

  async function startDm(member: Member) {
    if (creating.current) return;
    creating.current = true;
    setSaving(true);
    try {
      const response = await fetch('/api/chat/dm', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ organization_id: STARK_CHAT_ORG, recipient_id: member.id, recipient_name: member.name }),
      });
      const data = await response.json();
      if (!response.ok || typeof data.conversation_id !== 'string' || !CHAT_CONVERSATION_ID.test(data.conversation_id)) throw new Error();
      await refresh();
      open(data.conversation_id);
      setPeopleSearch('');
    } catch {
      setError('Could not open the direct message. Please try again.');
    } finally {
      creating.current = false;
      setSaving(false);
    }
  }

  async function togglePreference(id: string, key: keyof Preference) {
    if (prefsSaving || !prefsReady || !rows.some(row => row.id === id)) return;
    setPrefsSaving(true);
    try {
      const current = prefs[id] ?? { is_favorite: false, is_muted: false };
      const next = !current[key];
      const response = await fetch('/api/chat/prefs', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ organization_id: STARK_CHAT_ORG, conversation_id: id, [key]: next }),
      });
      if (!response.ok) throw new Error();
      prefsVersion.current += 1;
      setPrefs(prev => ({...prev, [id]: { ...current, [key]: next }}));
    } catch {
      setError('Could not save that chat preference. Please try again.');
    } finally {
      setPrefsSaving(false);
    }
  }

  const active = rows.find(row => row.id === selected);
  const query = search.trim().toLowerCase();
  const visible = rows.filter(row => {
    if (filter === 'Approvals') return false;
    if (filter === 'Unread' && !(row.unread_count && row.unread_count > 0)) return false;
    if (filter === 'Direct' && !direct(row)) return false;
    if (filter === 'Channels' && direct(row)) return false;
    return !query || titleFor(row).toLowerCase().includes(query);
  }).sort((a, b) => Number(Boolean(prefs[b.id]?.is_favorite)) - Number(Boolean(prefs[a.id]?.is_favorite)));
  const people = members.filter(member => member.name.toLowerCase().includes(peopleSearch.trim().toLowerCase()));
  const filters: Filter[] = approvalsEnabled ? ['All', 'Unread', 'Direct', 'Channels', 'Approvals'] : ['All', 'Unread', 'Direct', 'Channels'];
  const visibleApprovals = approvalFeed.cards.filter(card =>
    (filter === 'All' || filter === 'Direct' || filter === 'Approvals' || (filter === 'Unread' && card.unread))
    && (!query || `quote ${card.quoteNumber}`.toLowerCase().includes(query))
  ).sort((a, b) => Number(b.canDecide) - Number(a.canDecide) || Number(b.unread) - Number(a.unread));
  const unreadApprovals = approvalFeed.cards.filter(card => card.unread).length;
  const unread = rows.reduce((count, row) => count + (row.unread_count || 0), 0);

  return <main className="flex h-dvh min-h-0 flex-col overflow-hidden bg-surface-2 text-content-primary">
    <header className="shrink-0 border-b border-line bg-brand-950 px-4 py-3 text-white">
      <div className="mx-auto flex max-w-screen-2xl items-center gap-3">
        <span className="grid size-11 shrink-0 place-items-center rounded-card bg-brand-600 text-white" aria-hidden><MessageCircle size={22} /></span>
        <div className="min-w-0 flex-1"><h1 className="truncate text-lg font-bold">SETU Chat</h1><p className="truncate text-xs text-white/80">Stark Packmate · Private team chat</p></div>
        <span className="hidden max-w-40 truncate text-sm text-white/80 sm:block">{userName}</span>
        <a href="/dashboard" className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-ctl border border-white/30 px-2.5 text-sm font-semibold text-white hover:bg-white/10 focus-visible:outline focus-visible:outline-2">
          <ArrowLeft size={16} aria-hidden /> Back to CRM
        </a>
      </div>
    </header>
    {error && <div role="status" className="shrink-0 border-b border-line bg-surface-1 px-4 py-2 text-sm">{error} <button type="button" onClick={refresh} className="ml-2 font-semibold underline">Refresh</button></div>}
    <div className="mx-auto flex min-h-0 w-full max-w-screen-2xl flex-1 overflow-hidden bg-surface-1">
      <aside aria-label="Conversations" className={`${screen === 'inbox' ? 'flex' : 'hidden'} w-full min-w-0 flex-col md:flex md:w-80 md:shrink-0 md:border-r md:border-line`}>
        <div className="shrink-0 space-y-3 border-b border-line p-4">
          <div className="flex items-center justify-between gap-2"><h2 className="font-bold">Chats{unread + unreadApprovals > 0 ? ` · ${unread + unreadApprovals} unread` : ''}</h2>
            <button className={actionClass} onClick={() => show('new')} type="button"><MessageSquarePlus size={17} aria-hidden /> New chat</button>
          </div>
          <label className="flex min-h-11 items-center gap-2 rounded-ctl border border-line px-3"><Search size={17} aria-hidden />
            <input className="min-w-0 flex-1 bg-transparent text-sm" aria-label="Find a conversation" placeholder="Find a conversation" value={search} onChange={e => setSearch(e.target.value)} />
          </label>
          {pricingHelpEnabled && <button type="button" onClick={() => show('pricing')} className="flex min-h-12 w-full items-center gap-3 rounded-card border border-line bg-surface-2 px-3 text-left" aria-current={screen === 'pricing' ? 'page' : undefined}>
            <Sparkles size={18} aria-hidden /><span className="flex-1 text-sm font-semibold">Pricing Help</span><ChevronRight size={16} aria-hidden />
          </button>}
          <div aria-label="Filter conversations" className="flex flex-wrap gap-2">{filters.map(item =>
            <button type="button" key={item} aria-pressed={filter === item} onClick={() => setFilter(item)}
              className={`min-h-11 rounded-ctl border border-line px-2.5 text-sm ${filter === item ? 'bg-surface-2 font-bold' : 'bg-surface-1'}`}>{item}</button>)}</div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto" aria-live="polite">
          {filter === 'Approvals' && approvalFeed.loading ? <p className="px-4 py-6 text-sm text-content-secondary">Loading approvals…</p> : null}
          {filter === 'Approvals' && approvalFeed.error ? <p role="status" className="px-4 py-6 text-sm text-content-secondary">Approval requests could not be refreshed. <button type="button" className="underline" onClick={() => void approvalFeed.refresh()}>Retry</button></p> : null}
          {!ready && !error && filter !== 'Approvals' && <p className="px-4 py-6 text-sm text-content-secondary">Loading conversations…</p>}
          {(filter === 'Approvals' ? !approvalFeed.loading && !approvalFeed.error : ready) && !visible.length && !visibleApprovals.length && <p className="px-4 py-6 text-sm text-content-secondary">{filter === 'Unread' && !query ? 'You’re all caught up.' : filter === 'Approvals' ? 'No quote approvals match.' : 'No conversations match.'}</p>}
          {visibleApprovals.map(card => <button type="button" key={card.id} onClick={() => openApproval(card.id)} aria-current={screen === 'approval' && card.id === selectedApproval ? 'true' : undefined}
            className="flex min-h-16 w-full items-center gap-3 border-b border-line px-4 py-3 text-left hover:bg-surface-2">
            <span className="min-w-0 flex-1"><strong className="block truncate text-sm">Quote {card.quoteNumber}</strong><span className="block truncate text-xs text-content-secondary">{card.status === 'approved' ? 'Approved' : card.status === 'rejected' ? 'Rejected' : card.canDecide ? 'Needs your decision' : 'Pending review'}{card.version !== null ? ` · Version ${card.version}` : ''}</span></span>
            {card.unread && <span className="text-xs font-semibold text-content-secondary">New</span>}<ChevronRight aria-hidden size={16} />
          </button>)}
          {visible.map(row => <button type="button" key={row.id} onClick={() => open(row.id)} aria-current={row.id === selected ? 'true' : undefined}
            className={`flex min-h-16 w-full items-center gap-3 border-b border-line px-4 py-3 text-left hover:bg-surface-2 ${row.id === selected ? 'bg-surface-2' : ''}`}>
            <span className="grid size-10 shrink-0 place-items-center rounded-card bg-surface-2" aria-hidden>{row.entity_type === 'guru_expert' ? <Sparkles size={17} /> : direct(row) ? <MessageCircle size={17}/> : <Hash size={17} />}</span>
            <span className="min-w-0 flex-1"><strong className="block truncate text-sm">{titleFor(row)}</strong><span className="block truncate text-xs text-content-secondary">{row.last_message_preview || 'Open conversation'}</span></span>
            {prefs[row.id]?.is_favorite && <Star size={14} aria-label="Favorite" />}{prefs[row.id]?.is_muted && <BellOff size={14} aria-label="Muted" />}{row.unread_count ? <span className="shrink-0 rounded-ctl bg-brand-600 px-2 py-1 text-xs font-semibold text-white" aria-label={`${row.unread_count} unread`}>{row.unread_count}</span> : <ChevronRight size={16} aria-hidden />}
          </button>)}
        </div>
      </aside>
      <section className={`${screen === 'inbox' ? 'hidden md:flex' : 'flex'} min-h-0 min-w-0 flex-1 flex-col`} aria-label="Conversation workspace">
        {screen !== 'inbox' && <div className="flex shrink-0 items-center gap-2 border-b border-line px-3 py-2">
          <button className={actionClass} onClick={() => show('inbox')} type="button" aria-label="Back to messages"><ArrowLeft size={18} aria-hidden /></button>
          <h2 className="min-w-0 truncate font-bold">{screen === 'pricing' ? 'Pricing Help' : screen === 'activity' ? 'Activity' : screen === 'approval' ? 'Quote approval' : screen === 'account' ? 'You' : screen === 'new' ? 'New chat' : active ? titleFor(active) : 'Conversation'}</h2>
          {screen === 'thread' && active && prefsReady && <div className="ml-auto flex gap-2">
            <button type="button" className={actionClass} aria-label="Favorite conversation" aria-pressed={Boolean(prefs[active.id]?.is_favorite)} disabled={prefsSaving} onClick={() => void togglePreference(active.id, 'is_favorite')}><Star size={16} aria-hidden /></button>
            <button type="button" className={actionClass} aria-label="Mute conversation" aria-pressed={Boolean(prefs[active.id]?.is_muted)} disabled={prefsSaving} onClick={() => void togglePreference(active.id, 'is_muted')}><BellOff size={16} aria-hidden /></button>
          </div>}
        </div>}
        {screen === 'inbox' && <div className="m-auto max-w-sm p-6 text-center"><MessageCircle size={36} className="mx-auto mb-3" aria-hidden /><p className="font-semibold">Pick a conversation to get started</p><p className="mt-2 text-sm text-content-secondary">{pricingHelpEnabled ? 'Ask the team a question, or open Pricing Help to ask Akshay privately.' : 'Open a conversation or start a new chat with a teammate.'}</p></div>}
        {screen === 'thread' && (active
          ? <div className="min-h-0 flex-1"><ChatThread conversationId={active.id} organizationId={STARK_CHAT_ORG} currentUserId={userId} currentUserName={userName} compact /></div>
          : <p role="status" className="p-5 text-sm text-content-secondary">{ready ? 'This conversation is not in your inbox. Refresh or return to Messages.' : 'Loading conversation…'}</p>)}
        {screen === 'new' && <div className="min-h-0 flex-1 overflow-y-auto p-4">
          <input aria-label="Find a teammate" placeholder="Find a teammate" value={peopleSearch} onChange={e => setPeopleSearch(e.target.value)} className="mb-3 min-h-11 w-full rounded-ctl border border-line bg-surface-1 px-3 text-sm" />
          {people.length === 0 && <p className="p-3 text-sm">No teammates to show.</p>}
          {people.map(member => <button key={member.id} type="button" className="flex min-h-12 w-full items-center justify-between border-b border-line px-3 text-left text-sm hover:bg-surface-2" onClick={() => void startDm(member)} disabled={saving}>{member.name}<ChevronRight size={16} aria-hidden /></button>)}
        </div>}
        {screen === 'approval' && selectedApproval && <div className="min-h-0 flex-1 overflow-auto"><DiscountApprovalThread cardId={selectedApproval} onChange={approvalFeed.refresh} /></div>}
        {screen === 'activity' && <div className="min-h-0 flex-1 overflow-auto p-4">
          <p className="mb-3 text-sm text-content-secondary">Unread conversations</p>
          {approvalFeed.error && <p role="status" className="p-3 text-sm">Approval requests could not be refreshed. <button type="button" className="underline" onClick={() => void approvalFeed.refresh()}>Retry</button></p>}
          {approvalFeed.cards.filter(card => card.unread).map(card => <button key={card.id} type="button" onClick={() => openApproval(card.id)} className="flex min-h-12 w-full items-center gap-2 border-b border-line px-3 text-left text-sm"><span className="flex-1">Quote {card.quoteNumber}</span><span>Approval request</span><ChevronRight aria-hidden size={16} /></button>)}
          {unread === 0 && !approvalFeed.cards.some(card => card.unread) && ready && <p className="p-3 text-sm">You’re all caught up.</p>}
          {rows.filter(row => Boolean(row.unread_count)).map(row => <button key={row.id} type="button" onClick={() => open(row.id)} className="flex min-h-12 w-full items-center gap-2 border-b border-line px-3 text-left text-sm"><span className="flex-1">{titleFor(row)}</span><span>{row.unread_count} unread</span><ChevronRight aria-hidden size={16} /></button>)}
        </div>}
        {screen === 'account' && <div className="min-h-0 flex-1 overflow-auto p-5">
          <p className="font-semibold">{userName}</p><p className="mt-1 text-sm text-content-secondary">Stark Packmate</p>
          {(messageAlertsEnabled || (approvalsEnabled && pushEnabled)) && <SetuChatPushSettings userId={userId} expanded={messageAlertsEnabled} />}
          <div className="mt-5 rounded-card border border-line p-4"><h3 className="font-semibold">Install SETU Chat</h3><p className="mt-1 text-sm text-content-secondary">On iPhone, open Share in Safari and choose Add to Home Screen. On desktop and Android, use your browser’s Install app option if available.</p></div>
        </div>}
        {pricingHelpEnabled && screen === 'pricing' && <div className="min-h-0 flex-1">
          <SetuChatPricingHelp userId={userId} onOpenConversation={async id => { await refresh(); open(id); }} />
        </div>}
      </section>
    </div>
    <nav aria-label="SETU Chat navigation" className="flex shrink-0 justify-center gap-3 border-t border-line bg-surface-1 p-2 [padding-bottom:max(0.5rem,env(safe-area-inset-bottom))]">
      <button className={actionClass} aria-current={['inbox', 'new', 'thread', 'pricing', 'approval'].includes(screen) ? 'page' : undefined} type="button" onClick={() => show('inbox')}><MessageCircle size={18} aria-hidden /> Chats</button>
      <button className={actionClass} aria-current={screen === 'activity' ? 'page' : undefined} type="button" onClick={() => show('activity')}><Bell size={18} aria-hidden /> Activity</button>
      <button className={actionClass} aria-current={screen === 'account' ? 'page' : undefined} type="button" onClick={() => show('account')}><UserRound size={18} aria-hidden /> You</button>
    </nav>
  </main>;
}
