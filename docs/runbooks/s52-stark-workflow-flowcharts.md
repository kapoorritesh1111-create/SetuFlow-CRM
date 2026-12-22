# Stark Packmate · Sprint 52 workflow drafts

For Surbhi and Akshay to validate in one protected preview. Use authorized test records and synthetic messages; do not send to real customers during a rehearsal. These are workflow review drafts, not training recordings.

## Inbound · start in the conversation

```mermaid
flowchart TD
  A["Open Inbound → My Inbox or the permitted queue"] --> B["Open the inquiry: read conversation, owner and next action"]
  B --> C{"What does the customer need next?"}
  C -->|"Reply due"| D["Reply in the permitted window or use an approved reconnect template"]
  C -->|"Needs a follow-up"| E["Set owner-preserving next action and due date"]
  C -->|"Qualified"| F{"Existing CRM lead linked?"}
  F -->|Yes| G["Open the linked lead"]
  F -->|No| H["Check duplicate and ownership, then convert if authorized"]
  H --> G
  G --> I["Record outcome and schedule or complete the next action"]
  D --> I
  E --> I
```

Surbhi confirms how qualification, outbound messages and catalogues are presented to Sales. Use the thread and the current next action before opening optional details. Use only approved catalogue files when that step is available. Confirm notes, conversation and ownership survive conversion. A no-answer call is an attempt, not a connected call; do not mark WhatsApp as replied just because a call was logged.

## Outbound · keep the next action and quote traceable

```mermaid
flowchart TD
  A["Open CRM Leads or Sales Pipeline"] --> B["Find or create the correct opportunity without duplicating history"]
  B --> C["Record call or meeting outcome and set the next action"]
  C --> D{"Quote needed?"}
  D -->|Yes| E["Use Quick Quote with an approved construction and the correct pouch or roll inputs"]
  E --> F["Save the internal estimate and open the formal quote on the same lead"]
  F --> G["Check price, unit, PDF and review link; route through required approvals"]
  G --> H["Send only when authorized; verify the actual delivery record"]
  D -->|No| I["Continue the scheduled follow-up"]
  H --> I
  I --> J["Record the actual outcome when it happens"]
```

Akshay checks Dashboard → Owner Brief → underlying records for the same test periods. Keep current work queues separate from date-bounded activity. Created quotes, confirmed sends and first recorded wins are distinct measures. Record tutorials only after Surbhi and Akshay validate the actual handoffs on their own permitted roles.

## Sprint 52 · Short Quote Builder path

**Sales:** Assigned inquiry → qualify and open buyer lead → Create Quote or Resume Quote → confirm the requirement and priced line → Review & Send. For multiple drafts, pick the exact one. An unavailable explicit draft never silently opens another offer.

**Field Sales:** Permitted lead or visit → Quick Quote → save estimate → select buyer and convert → Review & Send on successful conversion. No change to how Quick Quote calculates. Changed pricing stops conversion; an interrupted transfer can be retried on the same estimate. The Basket remains available for multi-item and manual workflows.

**Review & Send:** Check line prices and tax, the buyer, saved terms and the PDF. Use the existing approval and share controls. Opening WhatsApp prepares a draft; an email provider receipt is separate from inbox delivery, and buyer acceptance is separate from sending. Neither conversion nor approval automatically sends a quote.
