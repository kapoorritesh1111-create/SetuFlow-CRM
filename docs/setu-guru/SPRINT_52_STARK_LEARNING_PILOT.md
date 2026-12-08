# Sprint 52: Stark Packmate Guru learning pilot

SMC: S52-ENH-030 through S52-ENH-034. This extends the existing Guru and Setu Chat. It does not train or update a model and does not change pricing, HSN, approval, lead assignment, or order rules.

## Pilot behavior

- Employees explicitly ask Akshay from Guru. A request creates one reserved, in-app Setu Chat direct conversation. Only its two active participants can read or reply. Retrying the same request does not duplicate the notification. The asker can optionally add a reviewed Guru answer to the editable private draft before explicitly sending it. Existing ordinary chat is outside the pilot.
- The configured expert can send a typed reply or convert a voice note to text, edit it, and send it. The voice endpoint requires explicit consent; it sends only the selected recording to the transcription provider. Guru does not retain the recording or unsubmitted transcript. Provider retention is governed by the workspace's provider arrangement, not by the app. Legacy public chat attachments are disabled in these expert conversations.
- The expert explicitly prepares a reusable, de-identified answer and publishes it. A published expert answer keeps its private case reference on the server only. The original DM, any private context, and discarded transcript are never added to the search index. Publishing a replacement retires only the previously current version; retiring an answer removes it from future search.
- Desktop and mobile look for a published procedural answer first only when safe. The pilot uses a bounded full-text match and a small packaging glossary, not foundation-model retraining. Governed/current questions stay with existing live tools. Sources cite the approved question and version.
- The teacher sees coarse question-answer coverage by topic and selected packaging workflow event counts for 30 days. The learning tally stores day, topic, outcome, and count only, with a rolling 90-day retention policy enforced when recording new events. Question coverage counts approved-answer lookup results, not all Guru responses; a miss can still be answered by the built-in workflow guide. The tally does not read private messages, record raw questions, or track individuals.

## Release / verification

- Apply the three migrations in timestamp order only in the approved database. The isolated QA database uses synthetic people and content. Confirm the configured expert is an active Stark member and set the tenant pilot row only after migration verification.
- Hosted feature access requires the active Stark workspace and the enabled pilot row. The app is gated to Vercel preview unless explicitly enabled for production; existing production behavior is not switched on by the database migration. Production release requires separate approval.
- Operational rollback: disable the pilot row. Retain version and private-case history; reverse migrations refuse to delete or weaken protection on in-use pilot data.
- Verify same-org and cross-org visibility, expert authorization, no automatic publication, explicit recipient confirmation, duplicate protection, typed and recorded reply paths, old Chat, and both desktop and mobile. A single protected preview must also preserve the integrated Sprint 52 quote, Quick Quote, inbound, lead, Owner, Reports and Analytics paths.

## Versioned workflow guide

The Stark pilot distinguishes the built-in Sprint 52 workflow guide from explicitly published Stark knowledge. Guide answers explain how to use the app, not actual customer records, current commercial facts, or permission decisions. Example questions:

- How do I create a lead from an inbound conversation?
- Where do I see messages after conversion?
- How do I schedule a meeting?
- How can I start a Quick Quote?
- Where can I download a quote PDF with a QR code?
- When is a lead Won?
- How do I filter reports by date?
- How do I teach Guru?

Existing calculators, live data, and secured actions remain authoritative. Private expert replies and edited voice transcripts do not become reusable answers automatically.

### Stark Packmate Chat notifications

In General, Sales, or Orders, type `@Support` and choose **@Support group** to notify the two approved team accounts: Support and Ritesh. For a one-to-one mention, choose the individual instead. This option never adds people to a conversation and does not send a notification to the sender. It is not available in private DMs or Guru expert threads.

Look in the CRM notification bell under **Chat**, or open Chat to see unread conversations and replies. To receive device alerts, open the CRM bell and choose **Enable push** on each device. On an iPhone, first add Setu Flow to the Home Screen and open that icon. SETU Mail push is separate. Private Guru expert replies remain in-app; they do not send device push.

## Sales question coverage

The workflow guide now recognises natural phrasing about what changed in Inbound, how to log a call or book a meeting, where notes and WhatsApp history went after conversion or reassignment, Reconnect after the reply window closes, and how to distinguish ready-to-send quotes, customer PDFs and revisions. It also covers report filters and exports, Chat alerts, and artwork proofs. It does not retrieve a person's private chat history or automatically publish their questions.

Product families, allowed forms, published minimums and available construction options are checked against the active Stark packaging configuration and scoped to eligible quoting roles. The guide points to the approved Quick Quote calculator for exact estimates. It will not infer a customer-facing rate, silently apply an override, or surface internal costing data. Manual-price product families remain manual. A first-Won question with a supported date uses the Reports definition and time zone; incomplete or unverified filtered requests open the matching report instead of showing an unrelated total.
