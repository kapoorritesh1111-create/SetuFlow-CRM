"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import styles from "./crm-chat-fab.module.css";
import { publishChatUnread, clearChatUnread } from "@/components/notifications/chat-unread-state";
import { ChatThread } from "@/components/chat/chat-thread";
import { DiscountApprovalThread } from "@/features/setu-chat/discount-approval-ui";
import { OPEN_SETU_CHAT_APPROVAL } from "@/lib/chat/open-approval";
import { startForegroundPoll } from "@/lib/chat/foreground-poll";
import { OPEN_CHAT_CONVERSATION } from "@/lib/chat/open-conversation";
import { CHAT_CONVERSATION_ID, setuChatInboxPath, STARK_CHAT_ORG } from "@/features/setu-chat/pilot";

interface CrmChatFabProps {
  organizationId: string;
  currentUserId: string;
  currentUserName: string;
  standalone?: boolean;
  chatPilot?: boolean;
  chatApprovalPilot?: boolean;
  orgMembers?: { id: string; name: string; role: string }[];
}

type Conv = { id: string; channel_key?: string; conversation_type: string; entity_type?: string; title?: string; unread_count?: number; last_message_at?: string; last_message_preview?: string };
type DmRecord = { id: string; name: string; initials: string; unread: number; lastMsg?: string; lastAt?: string };
type Pref = { conversation_id: string; is_favorite: boolean; is_muted: boolean };
type View = "chat" | "dm-picker" | "dm-chat" | "approval";
type Filter = "all" | "unread" | "channels" | "dms";

const CHANNELS = ["general", "sales", "orders", "approvals"];
const CHANNEL_LABELS: Record<string, string> = { general: "General", sales: "Sales", orders: "Orders", approvals: "Approvals" };
const ROLE_COLORS: Record<string, string> = { owner: "#0F6E56", admin: "#0C447C", member: "#534AB7", viewer: "#5F5E5A" };

function gi(name: string) { return name.split(" ").map((w) => w[0]).join("").slice(0, 2).toUpperCase() || "??"; }
function fmtDmTime(iso?: string) { if (!iso) return ""; const d = new Date(iso); const now = new Date(); if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }); const days = ["Sun","Mon","Tue","Wed","Thu","Fri","Sat"]; return days[d.getDay()]; }

function CloseCrmChat({ onClick }: { onClick: () => void }) {
  return <button type="button" aria-label="Close chat" className={styles.closeChat} onClick={onClick}>
    <span aria-hidden="true">×</span> Close
  </button>;
}

export function CrmChatFab({ organizationId, currentUserId, currentUserName, orgMembers = [], standalone = false, chatPilot = false, chatApprovalPilot = false }: CrmChatFabProps) {
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [isMobile, setIsMobile] = useState(false);
  const pilot = chatPilot && organizationId === STARK_CHAT_ORG;
  const approvalsEnabled = pilot && chatApprovalPilot;
  const docked = pilot && !isMobile;
  const singlePane = isMobile || docked;
  const [tucked, setTucked] = useState(false);
  const [unreadReady, setUnreadReady] = useState(false);
  const [activeChannel, setActiveChannel] = useState("general");
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [view, setView] = useState<View>("chat");
  const [cardId, setCardId] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [dmTarget, setDmTarget] = useState<{ name: string; convId: string } | null>(null);
  const [dmSearch, setDmSearch] = useState("");
  const [convs, setConvs] = useState<Conv[]>([]);
  const [activeDms, setActiveDms] = useState<DmRecord[]>([]);
  const [prefs, setPrefs] = useState<Pref[]>([]);
  const [presence, setPresence] = useState<Record<string, boolean>>({});
  const [mobileShowList, setMobileShowList] = useState(true);
  const [deepLinkedConversationId, setDeepLinkedConversationId] = useState<string | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const launcherRef = useRef<HTMLButtonElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const closeChat = useCallback(() => {
    setOpen(false); setView("chat"); setExpanded(false); setMobileShowList(true); setDeepLinkedConversationId(null); setCardId(null);
    const origin = returnFocusRef.current;
    returnFocusRef.current = null;
    requestAnimationFrame(() => (origin?.isConnected ? origin : launcherRef.current)?.focus({ preventScroll: true }));
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape" && !event.defaultPrevented) closeChat(); };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, closeChat]);


  const unreadCounts: Record<string, number> = {};
  convs.forEach((c) => { if (c.channel_key && (c.unread_count ?? 0) > 0) unreadCounts[c.channel_key] = c.unread_count!; });
  const totalUnread = Object.values(unreadCounts).reduce((a, b) => a + b, 0) + activeDms.reduce((a, b) => a + b.unread, 0);
  useEffect(() => {
    if (unreadReady) publishChatUnread(organizationId, currentUserId, totalUnread);
  }, [unreadReady, organizationId, currentUserId, totalUnread]);
  useEffect(() => () => clearChatUnread(organizationId, currentUserId), [organizationId, currentUserId]);

  const getPref = (convId?: string) => prefs.find((p) => p.conversation_id === convId);
  const isFav = (key: string) => { const c = convs.find((x) => x.channel_key === key); return c ? (getPref(c.id)?.is_favorite ?? false) : false; };
  const isMuted = (key: string) => { const c = convs.find((x) => x.channel_key === key); return c ? (getPref(c.id)?.is_muted ?? false) : false; };

  // Preserve workspace presence; standalone Home stays read-only until Chat opens.
  useEffect(() => {
    if (!organizationId || (standalone && !open)) return;
    const controller = new AbortController();
    const beat = () => fetch("/api/chat/presence", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ organization_id: organizationId }), signal: controller.signal });
    const stop = startForegroundPoll(beat, 60000);
    return () => { stop(); controller.abort(); };
  }, [organizationId, standalone, open]);

  // Online-status display is only visible when Chat is open.
  useEffect(() => {
    if (!organizationId || !open) return;
    const controller = new AbortController();
    const load = () => fetch(`/api/chat/presence?organization_id=${organizationId}`, { cache: "no-store", signal: controller.signal }).then((r) => r.ok ? r.json() : null).then((d) => { if (!controller.signal.aborted && d) setPresence(d.presence ?? {}); });
    const stop = startForegroundPoll(load, 30000);
    return () => { stop(); controller.abort(); };
  }, [organizationId, standalone, open]);

  // Conversations + DMs polling (NO realtime — safe from subscribe crash)
  useEffect(() => {
    if (!organizationId) return;
    const controller = new AbortController();
    const load = () => fetch(`/api/chat/conversations?organization_id=${organizationId}`, { cache: "no-store", signal: controller.signal })
      .then((r) => r.ok ? r.json() : (r.status === 401 || r.status === 403) ? { unauthorized: true } : null)
      .then((d) => {
        if (controller.signal.aborted) return;
        if (pilot && d && (d.unauthorized || d.organization_id !== organizationId)) {
          setConvs([]); setActiveDms([]); setActiveConvId(null); setDmTarget(null);
          setDeepLinkedConversationId(null);
          if (view !== "approval") { setView("chat"); setMobileShowList(true); }
          return;
        }
        if (!d || !Array.isArray(d.conversations)) return;
        const rows = d.conversations as Conv[];
        if (!standalone && rows.length === 0) { fetch("/api/chat/conversations", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ organization_id: organizationId, provision_defaults: true }) }).catch(() => {}); }
        setConvs(rows);
        setUnreadReady(true);
        const dms = rows.filter((c) => (c.conversation_type === "dm" || c.entity_type === "guru_expert") && c.title);
        setActiveDms(dms.map((c) => ({ id: c.id, name: c.title ?? "Team Member", initials: gi(c.title ?? "TM"), unread: c.unread_count ?? 0, lastMsg: c.last_message_preview, lastAt: c.last_message_at })));
        const linked = deepLinkedConversationId ? rows.find((c) => c.id === deepLinkedConversationId) : null;
        if (linked) {
          const conversationId = linked.id;
          setActiveConvId(conversationId);
          if (linked.conversation_type === "dm" || linked.entity_type === "guru_expert") {
            setView("dm-chat");
            setDmTarget({ name: linked.title ?? "Team Member", convId: linked.id });
          } else {
            setView("chat");
            if (linked.channel_key) setActiveChannel(linked.channel_key);
          }
          setDeepLinkedConversationId(null);
        } else if (deepLinkedConversationId) {
          setDeepLinkedConversationId(null);
          setMobileShowList(true);
        } else {
          const ch = rows.find((c) => c.channel_key === activeChannel);
          if (ch && view === "chat") setActiveConvId(ch.id);
        }
      })
      .catch(() => {});
    const stop = startForegroundPoll(load, open ? 5000 : 15000);
    return () => { stop(); controller.abort(); };
  }, [organizationId, activeChannel, view, open, deepLinkedConversationId, standalone, pilot]);

  useEffect(() => {
    const narrow = window.matchMedia("(max-width: 767px)");
    const syncViewport = () => setIsMobile(narrow.matches);
    syncViewport();
    narrow.addEventListener("change", syncViewport);
    return () => narrow.removeEventListener("change", syncViewport);
  }, []);

  useEffect(() => {
    if (!isMobile || open) return;
    let anchor = Math.max(0, window.scrollY);
    const onScroll = () => {
      const next = Math.max(0, window.scrollY);
      if (next < 32 || anchor - next > 24) { setTucked(false); anchor = next; }
      else if (next - anchor > 64) { setTucked(true); anchor = next; }
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [isMobile, open]);

  useEffect(() => {
    function openConversation(conversationId: string) {
      setOpen(true);
      // Resolve only a conversation visible to this signed-in user.
      setView("chat");
      setCardId(null);
      setDmTarget(null);
      setActiveConvId(null);
      setDeepLinkedConversationId(conversationId);
      setMobileShowList(false);
    }
    const openFromUrl = () => {
      const params = new URLSearchParams(window.location.search);
      if (params.get("chat") !== "open") return;
      const conversationId = params.get("conversation_id");
      if (conversationId) openConversation(conversationId);
      else { setOpen(true); setMobileShowList(true); }
    };
    const openInPlace = (event: Event) => {
      const conversationId = (event as CustomEvent<{ conversationId?: unknown }>).detail?.conversationId;
      if (!organizationId || !currentUserId || typeof conversationId !== "string" ||
          !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(conversationId)) return;
      event.preventDefault();
      returnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      openConversation(conversationId);
      requestAnimationFrame(() => panelRef.current?.focus({ preventScroll: true }));
    };
    openFromUrl();
    window.addEventListener("popstate", openFromUrl);
    window.addEventListener(OPEN_CHAT_CONVERSATION, openInPlace);
    return () => {
      window.removeEventListener("popstate", openFromUrl);
      window.removeEventListener(OPEN_CHAT_CONVERSATION, openInPlace);
    };
  }, [organizationId, currentUserId]);

  useEffect(() => {
    if (!approvalsEnabled || !currentUserId) return;
    const openApproval = (event: Event) => {
      if (event.defaultPrevented) return;
      const id = (event as CustomEvent<{ cardId?: unknown }>).detail?.cardId;
      if (typeof id !== "string" || !CHAT_CONVERSATION_ID.test(id)) return;
      event.preventDefault();
      returnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setCardId(id);
      setView("approval");
      setDeepLinkedConversationId(null);
      setActiveConvId(null);
      setDmTarget(null);
      setMobileShowList(false);
      setOpen(true);
      requestAnimationFrame(() => panelRef.current?.focus({ preventScroll: true }));
    };
    window.addEventListener(OPEN_SETU_CHAT_APPROVAL, openApproval);
    return () => window.removeEventListener(OPEN_SETU_CHAT_APPROVAL, openApproval);
  }, [approvalsEnabled, currentUserId]);

  const approvalCard = approvalsEnabled && view === "approval" ? cardId : null;

  // Prefs polling
  useEffect(() => {
    if (!organizationId) return;
    fetch(`/api/chat/prefs?organization_id=${organizationId}`, { cache: "no-store" }).then((r) => r.json()).then((d) => setPrefs(d.prefs ?? [])).catch(() => {});
  }, [organizationId]);

  function switchChannel(key: string) { setView("chat"); setDmTarget(null); setActiveChannel(key); setActiveConvId(null); const ch = convs.find((c) => c.channel_key === key); if (ch) setActiveConvId(ch.id); if (singlePane) setMobileShowList(false); }

  async function openDm(memberId: string, memberName: string) {
    setView("dm-chat"); setDmTarget({ name: memberName, convId: "" }); setDmSearch("");
    if (singlePane) setMobileShowList(false);
    try {
      const res = await fetch("/api/chat/dm", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ organization_id: organizationId, recipient_id: memberId, recipient_name: memberName }) });
      const data = await res.json();
      if (data.conversation_id) { setDmTarget({ name: memberName, convId: data.conversation_id }); setActiveConvId(data.conversation_id); }
    } catch {}
  }

  async function togglePref(convId: string, field: "is_favorite" | "is_muted") {
    const cur = getPref(convId);
    const value = !(cur?.[field] ?? false);
    setPrefs((p) => { const ex = p.find((x) => x.conversation_id === convId); if (ex) return p.map((x) => x.conversation_id === convId ? { ...x, [field]: value } : x); return [...p, { conversation_id: convId, is_favorite: field === "is_favorite" ? value : false, is_muted: field === "is_muted" ? value : false }]; });
    try { await fetch("/api/chat/prefs", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ organization_id: organizationId, conversation_id: convId, [field]: value }) }); } catch {}
  }

  if (!organizationId || !currentUserId) return null;

  const membersList = orgMembers.filter((m) => m.id !== currentUserId).map((m) => ({ ...m, initials: gi(m.name), color: ROLE_COLORS[m.role?.toLowerCase()] ?? "#5F5E5A", online: !!presence[m.id] }));
  const filteredMembers = membersList.filter((m) => m.name.toLowerCase().includes(dmSearch.toLowerCase()));
  const onlineCount = membersList.filter((m) => m.online).length;
  const headerTitle = approvalCard ? "Approval request" : view === "dm-chat" && dmTarget ? dmTarget.name : view === "dm-picker" ? "Direct Messages" : `#${activeChannel}`;
  const headerSub = approvalCard ? "Private discount review" : view === "dm-chat" ? "Direct Message" : view === "dm-picker" ? "Select a team member" : `${membersList.length + 1} members${onlineCount > 0 ? ` · ${onlineCount} online` : ""}`;

  const favChannels = CHANNELS.filter((k) => isFav(k));
  const normalChannels = CHANNELS.filter((k) => !isFav(k) && !isMuted(k));
  const mutedChannels = CHANNELS.filter((k) => isMuted(k));

  function channelRow(key: string, inFav?: boolean) {
    const isActive = view === "chat" && activeChannel === key;
    const uc = unreadCounts[key] ?? 0;
    if (filter === "unread" && uc === 0) return null;
    if (filter === "dms") return null;
    const convId = convs.find((c) => c.channel_key === key)?.id;
    return <div key={key} onClick={() => switchChannel(key)} style={{ display: "flex", alignItems: "center", gap: 8, padding: "7px 12px", cursor: "pointer", background: isActive ? "#f1f5f9" : "transparent", borderLeft: isActive ? "2px solid #279491" : "2px solid transparent" }}><span style={{ fontSize: 14, color: "#94a3b8", width: 18, textAlign: "center" }}>#</span><span style={{ flex: 1, fontSize: 13, color: "#1e293b", fontWeight: uc > 0 ? 700 : 400, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{CHANNEL_LABELS[key] || key}</span>{uc > 0 && <span style={{ background: "#ef4444", color: "#fff", fontSize: 9, fontWeight: 700, padding: "1px 6px", borderRadius: 99 }}>{uc}</span>}{!inFav && convId && <button type="button" onClick={(e) => { e.stopPropagation(); void togglePref(convId, "is_favorite"); }} style={{ border: "none", background: "transparent", cursor: "pointer", padding: 0, color: isFav(key) ? "#d97706" : "#d1d5db", fontSize: 12 }}>⭐</button>}</div>;
  }

  function dmRow(dm: DmRecord) {
    if (filter === "unread" && dm.unread === 0) return null;
    if (filter === "channels") return null;
    const mid = membersList.find((m) => m.name === dm.name)?.id;
    const isOnline = mid ? !!presence[mid] : false;
    return <div key={dm.id} onClick={() => { setView("dm-chat"); setDmTarget({ name: dm.name, convId: dm.id }); setActiveConvId(dm.id); if (singlePane) setMobileShowList(false); }} style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 12px", cursor: "pointer" }}><div style={{ width: 28, height: 28, borderRadius: "50%", background: "#279491", color: "#fff", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 10, fontWeight: 700, flexShrink: 0, position: "relative" }}>{dm.initials}<span style={{ position: "absolute", bottom: -1, right: -1, width: 9, height: 9, borderRadius: "50%", border: "2px solid #fff", background: isOnline ? "#16a34a" : "#94a3b8" }} /></div><div style={{ flex: 1, minWidth: 0 }}><div style={{ fontSize: 12, fontWeight: dm.unread > 0 ? 700 : 400, color: "#1e293b" }}>{dm.name}</div>{dm.lastMsg && <div style={{ fontSize: 11, color: dm.unread > 0 ? "#1F487C" : "#94a3b8", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{dm.lastMsg}</div>}</div>{dm.unread > 0 ? <span style={{ background: "#ef4444", color: "#fff", fontSize: 9, fontWeight: 700, padding: "1px 6px", borderRadius: 99 }}>{dm.unread}</span> : <span style={{ fontSize: 10, color: "#94a3b8" }}>{fmtDmTime(dm.lastAt)}</span>}</div>;
  }

  // Show sidebar in expanded mode for ALL views (including DM)
  // Mobile: single-pane flow (list, then thread) instead of desktop's
  // permanent side-by-side split, which doesn't fit a phone width.
  const showSidebar = singlePane ? mobileShowList : expanded;
  const currentConversation = view === "dm-chat" ? dmTarget?.convId : view === "chat" ? activeConvId : null;
  const appLink = approvalCard ? "/setu-chat/inbox?approval=" + encodeURIComponent(approvalCard) : pilot && !deepLinkedConversationId && currentConversation &&
    CHAT_CONVERSATION_ID.test(currentConversation) && convs.some((row) => row.id === currentConversation)
      ? setuChatInboxPath(currentConversation) : undefined;

  return <>
    {!open && <button ref={launcherRef} type="button" className={styles.launcher}
      aria-label={totalUnread > 0 ? `Chat, ${totalUnread} unread` : "Chat"} data-chat-tucked={tucked || undefined}
      onClick={() => { setOpen(true); setMobileShowList(true); setTucked(false); }}>
      <svg className={styles.launcherIcon} viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path strokeLinejoin="round" d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5 8.9 8.9 0 0 1-3.4-.7L4 21l1.6-4.8A8.5 8.5 0 1 1 21 11.5Z"/></svg>
      <span className={styles.launcherText}>Chat</span>
      {totalUnread > 0 && <span className={styles.unreadBadge} aria-hidden="true">{totalUnread > 99 ? "99+" : totalUnread}</span>}
    </button>}
    {open && !docked && <div onClick={closeChat} style={{ position: "fixed", inset: 0, zIndex: 9989 }} />}
    {open && <div ref={panelRef} className={docked ? `crm-chat-panel ${styles.crmDock}` : "crm-chat-panel"} role={docked ? "region" : "dialog"} aria-label="Chat conversations" tabIndex={-1} style={docked ? undefined : isMobile ? { position: "fixed", top: "env(safe-area-inset-top, 0px)", right: 0, bottom: 0, left: 0, width: "100%", height: "auto", maxWidth: "100%", maxHeight: "none", borderRadius: 0, overflow: "hidden", background: "#fff", zIndex: 9990, display: "flex", flexDirection: "column" } : { position: "fixed", bottom: 16, left: 56, width: expanded ? "min(900px,calc(100vw - 72px))" : "min(420px,calc(100vw - 72px))", height: expanded ? "calc(100vh - 32px)" : "min(580px,calc(100vh - 100px))", maxWidth: "calc(100vw - 72px)", maxHeight: "calc(100vh - 32px)", borderRadius: expanded ? 12 : 20, overflow: "hidden", background: "#fff", border: "1px solid #dbe7ea", boxShadow: "0 20px 60px rgba(15,39,68,.2)", zIndex: 9990, display: "flex", transition: "width 200ms ease, height 200ms ease" }}>

      {/* SIDEBAR (expanded mode — all views including DM — or the mobile list pane) */}
      {showSidebar && <div style={{ width: singlePane ? "100%" : 220, minHeight: 0, borderRight: singlePane ? "none" : "1px solid #e2e8f0", display: "flex", flexDirection: "column", flexShrink: 0 }}>
        <div style={{ padding: "10px 12px", background: "#0f2744", color: "#fff", display: "flex", alignItems: "center", justifyContent: "space-between" }}><span style={{ fontWeight: 700, fontSize: 14 }}>Chat</span><button type="button" onClick={() => { setView("dm-picker"); if (singlePane) setMobileShowList(false); }} style={{ border: "none", background: "rgba(255,255,255,.1)", color: "#fff", borderRadius: 8, padding: "4px 8px", cursor: "pointer", fontSize: 12, fontFamily: "inherit" }}>+ DM</button>{singlePane && <CloseCrmChat onClick={closeChat} />}</div>
        <div style={{ display: "flex", gap: 2, padding: "6px 8px", borderBottom: "1px solid #e2e8f0" }}>{(["all","unread","channels","dms"] as Filter[]).map((f) => <button key={f} type="button" onClick={() => setFilter(f)} style={{ flex: 1, border: "none", borderRadius: 6, padding: "5px 4px", fontSize: 10, fontWeight: 700, cursor: "pointer", fontFamily: "inherit", textAlign: "center", background: filter === f ? "#e1f5ee" : "transparent", color: filter === f ? "#085041" : "#94a3b8", textTransform: "capitalize" }}>{f}</button>)}</div>
        <div style={{ flex: 1, overflowY: "auto" }}>
          {filter !== "dms" && favChannels.length > 0 && <><div style={{ fontSize: 10, fontWeight: 700, color: "#94a3b8", padding: "8px 12px 4px", textTransform: "uppercase", letterSpacing: ".04em" }}>⭐ Favorites</div>{favChannels.map((k) => channelRow(k, true))}</>}
          {filter !== "dms" && <><div style={{ fontSize: 10, fontWeight: 700, color: "#94a3b8", padding: "8px 12px 4px", textTransform: "uppercase", letterSpacing: ".04em" }}>Channels</div>{normalChannels.map((k) => channelRow(k))}</>}
          {filter !== "channels" && activeDms.length > 0 && <><div style={{ fontSize: 10, fontWeight: 700, color: "#94a3b8", padding: "8px 12px 4px", textTransform: "uppercase", letterSpacing: ".04em", borderTop: "1px solid #f1f5f9" }}>Direct messages</div>{activeDms.map(dmRow)}</>}
          {filter !== "dms" && mutedChannels.length > 0 && <><div style={{ fontSize: 10, fontWeight: 700, color: "#94a3b8", padding: "8px 12px 4px", textTransform: "uppercase", letterSpacing: ".04em", borderTop: "1px solid #f1f5f9", opacity: .5 }}>Muted</div>{mutedChannels.map((k) => <div key={k} style={{ opacity: .5 }}>{channelRow(k)}</div>)}</>}
        </div>
      </div>}

      {/* MAIN PANEL */}
      {(!singlePane || !mobileShowList) && <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column", minWidth: 0, overflow: "hidden" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "10px 14px", background: "linear-gradient(135deg,#0f2744,#1F487C)", color: "#fff", flexShrink: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
            {singlePane && <button type="button" aria-label="Back to conversations" onClick={() => { if (approvalCard) { setCardId(null); setView("chat"); } setMobileShowList(true); }} style={{ border: "none", background: "rgba(255,255,255,.1)", color: "#fff", borderRadius: 8, padding: "4px 8px", cursor: "pointer", fontSize: 12, marginRight: 4 }}>←</button>}
            {!singlePane && (view === "dm-chat" || view === "dm-picker") && <button type="button" onClick={() => setView("chat")} style={{ border: "none", background: "rgba(255,255,255,.1)", color: "#fff", borderRadius: 8, padding: "4px 8px", cursor: "pointer", fontSize: 12, marginRight: 4 }}>←</button>}
            <div style={{ width: 32, height: 32, borderRadius: 10, background: view === "dm-chat" ? "#279491" : "rgba(255,255,255,.12)", display: "grid", placeItems: "center", fontSize: 14, color: "#fff", fontWeight: 700 }}>{view === "dm-chat" ? gi(dmTarget?.name ?? "DM") : "#"}</div>
            <div className={styles.threadHeading}><div style={{ fontWeight: 700, fontSize: 14 }}>{headerTitle}</div><div style={{ fontSize: 10, opacity: .6 }}>{headerSub}</div></div>
          </div>
          <div style={{ display: "flex", gap: 4 }}>
            {appLink && <a href={appLink} className={styles.openInChat} aria-label="Open SETU Chat in a new tab" target="_blank" rel="noopener noreferrer">Open app <span className={styles.newTabHint}>(new tab)</span></a>}
            {!singlePane && <button type="button" onClick={() => setExpanded(!expanded)} style={{ border: "none", background: "rgba(255,255,255,.1)", color: "#fff", borderRadius: 8, padding: "4px 8px", cursor: "pointer", fontSize: 13 }}>{expanded ? "↙" : "↗"}</button>}
            <CloseCrmChat onClick={closeChat} />
          </div>
        </div>

        {/* compact tabs (non-expanded) */}
        {!showSidebar && !docked && !approvalCard && <div style={{ display: "flex", gap: 2, padding: "6px 10px", borderBottom: "1px solid #e2e8f0", overflowX: "auto", flexShrink: 0, background: "#f8fafc", alignItems: "center" }}>
          {CHANNELS.map((k) => <button key={k} type="button" onClick={() => switchChannel(k)} style={{ border: view === "chat" && activeChannel === k ? "1px solid #279491" : "1px solid transparent", borderRadius: 8, padding: "5px 10px", fontSize: 11, fontWeight: 700, cursor: "pointer", background: view === "chat" && activeChannel === k ? "rgba(39,148,145,.08)" : "transparent", color: view === "chat" && activeChannel === k ? "#279491" : "#64748b", whiteSpace: "nowrap", fontFamily: "inherit" }}># {CHANNEL_LABELS[k]}{unreadCounts[k] ? <span style={{ background: "#ef4444", color: "#fff", fontSize: 8, fontWeight: 700, padding: "1px 5px", borderRadius: 99, marginLeft: 3 }}>{unreadCounts[k]}</span> : null}</button>)}
          <button type="button" onClick={() => setView(view === "dm-picker" ? "chat" : "dm-picker")} style={{ marginLeft: "auto", border: view === "dm-picker" || view === "dm-chat" ? "1px solid #279491" : "1px solid transparent", borderRadius: 8, padding: "5px 10px", fontSize: 11, fontWeight: 700, cursor: "pointer", background: view === "dm-picker" || view === "dm-chat" ? "rgba(39,148,145,.08)" : "transparent", color: view === "dm-picker" || view === "dm-chat" ? "#279491" : "#64748b", fontFamily: "inherit" }}>DM{activeDms.reduce((a, b) => a + b.unread, 0) > 0 && <span style={{ background: "#ef4444", color: "#fff", fontSize: 8, fontWeight: 700, padding: "1px 5px", borderRadius: 99, marginLeft: 4 }}>{activeDms.reduce((a, b) => a + b.unread, 0)}</span>}</button>
        </div>}

        {/* content */}
        <div style={{ flex: 1, minHeight: 0, overflow: "hidden" }}>
          {approvalCard && <DiscountApprovalThread key={approvalCard} cardId={approvalCard} />}
          {view === "dm-picker" && <div style={{ height: "100%", display: "flex", flexDirection: "column", background: "#fff" }}>
            <div style={{ padding: "12px 14px", borderBottom: "1px solid #f1f5f9", flexShrink: 0 }}><input type="text" placeholder="Search team members..." value={dmSearch} onChange={(e) => setDmSearch(e.target.value)} autoFocus style={{ width: "100%", border: "1px solid #e2e8f0", borderRadius: 12, padding: "10px 14px", fontSize: 13, fontFamily: "inherit", outline: "none", background: "#f8fafc" }} /></div>
            <div style={{ flex: 1, overflowY: "auto", padding: "8px 10px" }}>
              {activeDms.length > 0 && <><div style={{ fontSize: 10, fontWeight: 700, color: "#94a3b8", padding: "8px 6px 6px", textTransform: "uppercase", letterSpacing: ".08em" }}>Active conversations</div>{activeDms.map((dm) => { const mid = membersList.find((m) => m.name === dm.name)?.id; const isOnline = mid ? !!presence[mid] : false; return <button key={dm.id} type="button" onClick={() => { setView("dm-chat"); setDmTarget({ name: dm.name, convId: dm.id }); setActiveConvId(dm.id); if (singlePane) setMobileShowList(false); }} style={{ display: "flex", alignItems: "center", gap: 12, width: "100%", padding: 10, border: "none", background: dm.unread > 0 ? "#eff6ff" : "none", cursor: "pointer", borderRadius: 14, fontFamily: "inherit", textAlign: "left" }}><div style={{ width: 36, height: 36, borderRadius: "50%", background: "#279491", color: "#fff", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 12, fontWeight: 700, flexShrink: 0, position: "relative" }}>{dm.initials}<span style={{ position: "absolute", bottom: -1, right: -1, width: 10, height: 10, borderRadius: "50%", border: "2px solid #fff", background: isOnline ? "#16a34a" : "#94a3b8" }} /></div><div style={{ flex: 1, minWidth: 0 }}><div style={{ fontWeight: dm.unread > 0 ? 700 : 400, fontSize: 13, color: "#1e293b" }}>{dm.name}</div>{dm.lastMsg && <div style={{ fontSize: 11, color: dm.unread > 0 ? "#1F487C" : "#94a3b8", marginTop: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{dm.lastMsg}</div>}</div>{dm.unread > 0 ? <span style={{ background: "#ef4444", color: "#fff", fontSize: 10, fontWeight: 700, borderRadius: 999, padding: "2px 7px" }}>{dm.unread}</span> : null}</button>; })}</>}
              <div style={{ fontSize: 10, fontWeight: 700, color: "#94a3b8", padding: "8px 6px 6px", textTransform: "uppercase", letterSpacing: ".08em" }}>Team members</div>
              {filteredMembers.map((m) => <button key={m.id} type="button" onClick={() => openDm(m.id, m.name)} style={{ display: "flex", alignItems: "center", gap: 12, width: "100%", padding: "12px 10px", border: "none", background: "none", cursor: "pointer", borderRadius: 14, fontFamily: "inherit", textAlign: "left" }}><div style={{ width: 40, height: 40, borderRadius: "50%", background: m.color, color: "#fff", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 14, fontWeight: 700, flexShrink: 0, position: "relative" }}>{m.initials}<span style={{ position: "absolute", bottom: 0, right: 0, width: 10, height: 10, borderRadius: "50%", border: "2px solid #fff", background: m.online ? "#16a34a" : "#94a3b8" }} /></div><div style={{ flex: 1 }}><div style={{ fontWeight: 400, fontSize: 14, color: "#1e293b" }}>{m.name}</div><div style={{ fontSize: 11, color: m.online ? "#16a34a" : "#94a3b8", marginTop: 1 }}>{m.online ? "Online" : "Away"}</div></div></button>)}
              {filteredMembers.length === 0 && <div style={{ padding: "32px 16px", textAlign: "center", color: "#94a3b8", fontSize: 13 }}>{dmSearch ? `No members match "${dmSearch}"` : "No other team members found"}</div>}
            </div>
          </div>}
          {view === "dm-chat" && dmTarget?.convId ? <ChatThread key={dmTarget.convId} conversationId={dmTarget.convId} organizationId={organizationId} currentUserId={currentUserId} currentUserName={currentUserName} compact /> : view === "dm-chat" ? <div style={{ padding: 24, textAlign: "center", color: "#94a3b8", fontSize: 13 }}>Opening conversation...</div> : null}
          {view === "chat" && activeConvId ? <ChatThread key={activeConvId} conversationId={activeConvId} organizationId={organizationId} currentUserId={currentUserId} currentUserName={currentUserName} compact /> : view === "chat" && !activeConvId ? <div style={{ padding: 24, textAlign: "center", color: "#94a3b8", fontSize: 13 }}>Loading #{activeChannel}...</div> : null}
        </div>
      </div>}
    </div>}
  </>;
}

export default CrmChatFab;
