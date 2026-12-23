# Sprint 54 multi-meeting architecture checkpoint
Not enabled or deployed. The old singleton rehearsal is intentionally unchanged.
The new additive candidate supports concurrent independent Calendar events in
different or the same tenants; host is the verified active event owner with an
enabled SETU Mail grant. One organizer plus up to four separately invited guest
sessions, one-use invitation hashes, no raw credentials stored, independent
waiting/admitted/revoked states. Each transcript attempt has an independent
durable dispatch, room and worker run, host acknowledgement and per-guest
notice record; start doesn't wait for guests. Closing a room freezes stop
revision rather than discarding an active capture, and digest-bound save
reservation permits an identical retry. No media files stored.

## Source and verification
- `supabase/templates/s54_multi_meet_candidate.sql`: isolated private schema,
  additive only, privileged RPCs; not applied.
- `/api/workspace/meet-rooms/[eventId]`: exact production origins, active
  workspace member, fresh account assurance, service-only DB RPC with actual
  resolved actor/org. Only open/status are mounted. Both production environment
  gates must be true; leave OFF. Existing CRM/Calendar and guest rehearsal are
  unaffected.
- `tests/workspace/multi-meet-pg.test.mjs`: real PGlite and boundary route test,
  verifies tenant denial, competing attempts, four guests, one-use credentials,
  silent guests, per-attempt notice, separate worker claims, closure of room 1
  leaves room 2 capturing, same digest/Drive receipt retry.

## Remaining before broad production release
This is a storage/authorization and host metadata milestone, NOT a working
five-person meeting. The actual managed worker still has bounded pilot
capture constraints and unverified hosted registration. It must switch to
per-event/attempt capability, longer bounded lease renewal, provider-observed
participant/track binding, safe mute/reconnect revocation, actual immutable
stop/speaker snapshots, and scheduled cleanup/reconciliation for abandoned
dispatches. Integrate the production Calendar meeting creation and invitation
delivery (distinct random 256-bit proofs, verified sender, no URL logs), guest
browser lobby and session cookie, separate exact guest host, normal LiveKit
room creation/tokens with 5-person room limit, kick/close provider operations;
connect each worker's digest-validated result to private Drive/Guru (never
trust a client-supplied Drive UUID). The new worker RPC is service-role only
and must be called only by an exact per-attempt capability-verifying gateway;
the new DB guest RPC requires server hashing, rate limiting, TLS cookie
rotation, and safe authorization/session boundary. No direct browser access.
No guest or worker endpoint mounted on production route and no secret
configuration or provider deployment changed. Do not broadly enable the old
pilot or either production gate before complete hosted end-to-end acceptance.

## Ordinary provider gateway checkpoint
`supabase/templates/s54-multi-meet-gateway` adds an executable ordinary call
gateway candidate, with LiveKit SDK grant acquisition, HMAC-tagged normal room
creation and verified maxParticipants=5, separate host and admitted guest JWTs,
one-use invite exchange for per-guest session, exact room and tenant binding,
provider removal/closure and fresh DB authority before token delivery. The
actual application host endpoint now forwards to the fixed separate gateway
function `setu-workspace-meet-v3` using Vercel workload OIDC (not browser
credentials). The edge entry validates the existing two Vercel projects and
exact approved production deployment IDs; no deployment performed. Gateway
requires both opt-in provider verification and room gates to be true. SQL
additionally requires explicit user Mail product access, not a role/owner
whitelist. User becomes organizer only for their own event.
Real PGlite + real LiveKit SDK JWT creation and cryptographic verification
tested two independent concurrent five-participant rooms, with local fake
RoomService only (no network, no real audio). Lobby denied join until admitted,
one-use invitation, tenant replay rejected, revoked participant denied and
room-specific close left other participants unaffected. Guest project backend
must implement secure cookie exchange and the guest browser UI; host invitation
sender intentionally not exposed until Calendar delivery integration. Provider
reconciliation when removal/close fails remains a prerequisite. The worker and
Drive/Guru capture integration remains gated until tested independently.

## Multi-room managed worker candidate checkpoint
The new gateway mounts transcript start/status/stop/input and a separate
capability-authenticated worker callback. Dispatch occurs only after durable
per-attempt DB reservation and exact private room attach. First authenticated
worker state proves readiness before any publisher lease. Each input is bound
to provider-observed call participant SID, derived connection epoch,
acknowledgment, fresh private microphone publication, and room/run. Muted
guests never mint publisher credentials. Worker receives only exact grants,
with final digest-bound private Drive verification; Drive production adapter
requires the multi-user quota RPC and the existing owner entitlement RPC.
Named production worker entry is `crm-v3-agent-job.mjs`, agent
`setu-transcribe-v3`, slot purpose marker `multi-meet-v3-verified`, callback
`setu-workspace-meet-v3/crm-transcript-worker`. Existing Preview worker is
unchanged except provider helper now accepts an explicit mode; no re-registration.
New transcript gates require worker verification and Drive multi-user enablement.
No provider or deployment changes have been made.

Local actual SQL + HTTP gateway + managed worker entry test (synthetic media,
ASR, Drive backend; actual digest and owner-only storage/Guru logic) passed for
two different five-person room records, with four late guests, acknowledgments,
muted guest microphone, host speech, Stop after local publisher disappearance,
private save/reopen and Guru review/no-send. The separately tested real SDK JWT
room/guest grant path remains independent. Tests run serially because the
inherited worker 500ms fresh-authority window failed once under concurrent
local PostgreSQL fixture startup, then passed standalone. This is real
hosted latency risk, not evidence of a robust production deployment.

**Still not production ready:** inherited 85-second capture duration remains
explicit, storage is capped at 128KiB and worker fresh-authority polls must
pass across real network with up to five publishers. Implement durable
long-duration chunking/lease renewal and actual hosted provider registration
and cleanup, then test complete real call flow. No direct UI/Calendar
invite delivery or standalone guest cookie/lobby page is wired to this
new gateway yet. Do not turn on any of the new production flags. The
transcript adapter is ready for the separate Drive agent quota migration,
not applied. No claim that two real concurrent calls ran.

Follow-up local verification: the first room saved host-only speech while all
four late guests acknowledged/muted; the second saved both organizer and one
late guest speaker after acknowledgment, while remaining guests were muted.
Both used distinct provider run, room, attempt, and private Drive objects.

## Guest browser / Calendar / longer bounded capture
Calendar entry is `MultiMeetScheduler` (Meet now and Schedule), POST
`/api/workspace/calendar/meet-v3` creates a private owned event (`mail_private:true`)
and distinct recipient links for 0–4 guests, existing verified sender + quota
+ click-tracking-disabled check, no bearer in event or per-recipient ICS.
`/meet/event/[id]` GET is the host room page; `/api/workspace/meet-rooms/[id]`
POST handles same-origin authenticated host operations. Guest source is a
complete separate Next application materialized with
`node supabase/templates/s54-multi-meet-gateway/build-guest-source.mjs /tmp/new-guest-source`.
It contains only dedicated `/join/[id]` GET and `/api/meet/[eventId]` POST,
no CRM credentials or generic access. Proof is in the link fragment, scrubbed
immediately, only explicit lobby submit redeems it into event-specific
Secure/HttpOnly/SameSite cookie. Browser tests: independent desktop host and
mobile guest profiles, schedule, room open, lobby denied until Admit, host
Start transcript, guest OK, Stop, guest Leave and host End. Mock media and backend
only; separate actual SQL/provider SDK/worker/Calendar route tests cover
the service logic. Fresh guest Next production build/typecheck passed locally.
Host and guest share source components; no second implementation. No external
email or provider requests in final passing fixture.

Production duration candidate now bounds a meeting to 4 hours, one continuous
transcript capture to 30 minutes (actual free-tier runtime limits remain
unverified); old preview 85-second boundary preserved. Before cap expiry
worker gets a durable automatic Stop, and a bound input renews its 19-second
private publication authorization every eight seconds only while exact room,
call SID, connection epoch, private participant SID and track remain verified.
No renewal on muted or disconnected source. Worker no longer retains one
interval object for every fresh audio frame; estimated time offsets retained.
Existing 128KiB/1,000-line text limit remains; oversized transcript fails rather
than silently truncating. Full-duration real provider/recognizer throughput and
network-authority latency still unverified, and 30-minute duration is not a
claim of a 30-minute live test.

Private Meetings UI: `PrivateMeetings production={true}` uses POST
`/api/workspace/drive/meeting-transcripts-v3`, per-user Mail entitlement,
Drive quota, actual owner-only reopen and explicit reviewed Guru summary/analysis.
No guest or direct send path. Requires core Drive agent migration already
approved separately. Generic Calendar update/delete/invite paths must not
alter v3 event scope/recipient proofs; parent integration fences them.

## Exact release configuration (candidate only; all gates OFF)
- Vercel CRM project `prj_j3kkTnBcjXKyLLEw9IEMXBfVzfFG`, existing canonical
  CRM + standalone Mail hosts. For Calendar + Meet host UI, set only public
  `LIVEKIT_URL` to the existing project wss endpoint, and matching exact
  `SETU_WORKSPACE_MEET_GUEST_ORIGIN` (production guest host). No API secret/key
  is needed in Vercel. `SETU_WORKSPACE_MEET_RESEND_DOMAIN_IDS` JSON maps verified
  sender domain to existing Resend domain ID; existing Resend API key remains.
  `SETU_WORKSPACE_MEET_ROOMS_ENABLED` and
  `SETU_WORKSPACE_MEET_PROVIDER_VERIFIED` both true only after actual room
  acceptance. Transcription additionally requires
  `SETU_WORKSPACE_TRANSCRIBE_V3_ENABLED`,
  `SETU_WORKSPACE_TRANSCRIBE_V3_WORKER_VERIFIED`,
  `SETU_WORKSPACE_DRIVE_MULTIUSER_ENABLED`; Guru provider name explicit via
  `SETU_WORKSPACE_TRANSCRIPT_GURU_PROVIDER`.
- Existing guest project `prj_btTU8MGEhRoFZ7aQRDR7uA4JyraY`, no Git link.
  Team canonical guest origin currently
  `https://setu-meet-guest-ritesh-kapoors-projects-96baac81.vercel.app`,
  latest protected deployment `dpl_3xVqUB6rL118P6rUodDbsuDeMwLM` is **not** this
  candidate. Need fresh reviewed source deployment plus approved separate guest
  public entry; existing SSO protection cannot be silently loosened.
  Guest Vercel only needs public `LIVEKIT_URL`, exact
  `SETU_WORKSPACE_MEET_GUEST_ORIGIN`, `SETU_WORKSPACE_MEET_GUEST_ENABLED`,
  optional same transcription-v3 flags. No Supabase or LiveKit secret.
- Existing Supabase project, deploy reviewed additive `s54_multi_meet_candidate.sql`
  only with applied Drive multi-user migration and new function
  `setu-workspace-meet-v3`. Reuse existing function secrets
  `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`,
  built-in `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`. Exact fresh approved
  deployments `SETU_WORKSPACE_MEET_CRM_DEPLOYMENT_ID`,
  `SETU_WORKSPACE_MEET_GUEST_DEPLOYMENT_ID`. Same gates in Edge environment;
  `SETU_WORKSPACE_MEET_PROVIDER_VERIFIED` and transcription flags remain OFF
  pending real evidence. No keys copied into client/CI.
- Existing LiveKit managed worker currently not verified. Deploy candidate
  `crm-v3-agent-job.mjs` and production-specific selective input/entry with
  exact `setu-transcribe-v3` name and `multi-meet-v3-verified` marker only
  after approved actual agent registration. Reuse current private worker CI
  credentials; no rotations. Actual live dispatch, registration, provider
  authority latency, join/notice/mute/renew/reconnect/leave, private persistence
  and Guru review need witnessed synthetic hosted acceptance before enabling.
