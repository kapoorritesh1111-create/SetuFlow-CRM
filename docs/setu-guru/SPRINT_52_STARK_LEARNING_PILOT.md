# Sprint 52: Stark Packmate Guru learning pilot

SMC: S52-ENH-030 through S52-ENH-034. This extends the existing Guru and Setu Chat. It does not train or update a model and does not change pricing, HSN, approval, lead assignment, or order rules.

## Pilot behavior

- Employees explicitly ask Akshay from Guru. A request creates one reserved, in-app Setu Chat direct conversation. Only its two active participants can read or reply. Retrying the same request does not duplicate the notification. Existing ordinary chat is outside the pilot.
- The configured expert can send a typed reply or convert a voice note to text, edit it, and send it. The voice endpoint requires explicit consent; it sends only the selected recording to the transcription provider. Guru does not retain the recording or unsubmitted transcript. Provider retention is governed by the workspace's provider arrangement, not by the app. Legacy public chat attachments are disabled in these expert conversations.
- The expert explicitly prepares a reusable, de-identified answer and publishes it. A published expert answer keeps its private case reference on the server only. The original DM, any private context, and discarded transcript are never added to the search index. Publishing a replacement retires only the previously current version; retiring an answer removes it from future search.
- Desktop and mobile look for a published procedural answer first only when safe. The pilot uses a bounded full-text match and a small packaging glossary, not foundation-model retraining. Governed/current questions stay with existing live tools. Sources cite the approved question and version.
- The teacher sees coarse question-answer coverage by topic and selected packaging workflow event counts for 30 days. The learning tally stores day, topic, outcome, and count only, with a rolling 90-day retention policy enforced when recording new events. It does not read all private messages, record raw questions, or track individuals.

## Release / verification

- Apply the three migrations in timestamp order only in the approved database. The isolated QA database uses synthetic people and content. Confirm the configured expert is an active Stark member and set the tenant pilot row only after migration verification.
- Hosted feature access requires the active Stark workspace and the enabled pilot row. The app is gated to Vercel preview unless explicitly enabled for production; existing production behavior is not switched on by the database migration. Production release requires separate approval.
- Operational rollback: disable the pilot row. Retain version and private-case history; reverse migrations refuse to delete or weaken protection on in-use pilot data.
- Verify same-org and cross-org visibility, expert authorization, no automatic publication, explicit recipient confirmation, duplicate protection, typed and recorded reply paths, old Chat, and both desktop and mobile. A single protected preview must also preserve the integrated Sprint 52 quote, Quick Quote, inbound, lead, Owner, Reports and Analytics paths.
