# Sprint 54: Stark Chat rollout

Production core Chat stays live throughout. Release and validate each additional feature independently. Preview configuration is not permission to enable Production.

| Area | Production requires | Acceptance |
| --- | --- | --- |
| Pricing Help | Core Chat, `SETU_CHAT_PRICING_HELP_PRODUCTION_ENABLED=1`, private Guru learning and Pricing Help migrations, and the currently configured Stark expert | A general answer can come only from active approved expert knowledge supported by the release. Anything unknown goes to the expert in a private thread; customer-specific prices and discounts never become general guidance. A retry does not make a second case. |
| Quote approvals | Core Chat, `SETU_CHAT_DISCOUNT_APPROVALS_PRODUCTION_ENABLED=1`, and the private approval-card migration | The submitted quote version appears only to the people authorized for it. The designated approver must explicitly choose Approve or Reject on the card. A typed chat reply is not authorization. A changed quote requires a new review. Approval is not quote issuance or buyer acceptance. |
| Device alerts | Core Chat, Chat approvals, `SETU_CHAT_PUSH_PRODUCTION_ENABLED=1`, the Chat-only subscription migrations, the exact production Chat origin, and existing push configuration | Installed iPhone and Android opt in independently. The alert is generic and opens the exact private card. No push is sent to users or devices that did not opt in. CRM and Mail subscriptions are unchanged. |

## Before switching on any production flag

1. Run the Chat browser and database fixtures using a disposable database, and verify the exact migrations intended for the required feature. Review narrowly scoped schema changes separately before touching the shared production database.
2. Test a request and response using two authorized identities and a synthetic quote or question in a protected environment. For push use consented, controlled devices. Do not use a customer thread as a test.
3. Preserve existing CRM review/approval behavior with Chat integrations off. Check that the CRM dock closes in place, with drafts and the current page intact.
4. Apply only the reviewed schema needed for the feature being released; verify the tables/functions and named expert/approver for Stark. Build with production flags off first. Enable only features with recorded acceptance.
5. After enabling a feature, verify the signed-in production workflow. Check both unauthorized members and participants who have lost eligibility are denied through normal application checks; no data or notification reaches another workspace.
6. If a release needs rollback, disable the feature flag and redeploy or restore the previous working deployment. Keep private decisions, cases, and audit records intact. Do not drop populated tables as an operational rollback.

Do not duplicate provider credentials or paste values in logs or release records. A working core login, unit tests, and emulated browsers do not prove physical-device push or production quote approvals.

## Migration and regression inventory

Review in this order; only apply a migration if its version and required objects are both absent on the approved target. A mismatch is a blocker to investigate, not a reason to rerun DDL blindly.

- `20261221203000_s52_chat_discount_approval_cards.sql`
- `20261221211506_setu_chat_push_subscriptions.sql`
- `20261221211701_s52_chat_pricing_help.sql`
- `20261222220000_s54_chat_pricing_help_approved.sql`
- `20261223090000_s54_setu_chat_push_production_origin.sql`

Set both `S52_PGLITE_MODULE` and `SETU_TEST_PGLITE` to the disposable PGlite ESM entry for SQL-backed tests. Run the Chat, Pricing Help, and Stark named discount tests. Browser fixtures should cover the CRM dock, standalone Chat, and structured approval on desktop and mobile. Use a physical device before claiming notification delivery.
