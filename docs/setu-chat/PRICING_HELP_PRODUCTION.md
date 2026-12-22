# SETU Chat Pricing Help rollout · Sprint 54

Pricing Help is for active Stark Packmate members. Questions without a matching approved general rule create or resume a private case for the current named Akshay account. Requesters do not need to choose “Ask Guru for review.” No ordinary DMs are indexed. A written reply, including “approved,” never changes a quote or becomes approved guidance by itself.

## What can answer automatically?

Only two quoting-unit rules are in scope: roll form per kg and finished pouches per piece. The case must have an eligible unedited question and expert reply, no later requester follow-up, and a current version of the matching lesson explicitly published by Akshay from that case in the existing Guru workflow. An edited, retired, or invalid source takes it out of use. The response is fixed general text, not an extract from an employee’s chat. Prices, freight, discounts, named customers, exceptions and other questions go to Akshay. The calculator is still authoritative for the actual quote.

## Protected rollout

1. Before any live change, verify the S52 Guru learning and expert migrations, active private Guru configuration resolving the correct named expert, the S52 Pricing Help migration, and the additive `20261222220000_s54_chat_pricing_help_approved.sql` migration in disposable PostgreSQL and on the intended target. The new RPC is service-role only. Do not seed lessons or copy real team conversations into fixtures.
2. For a protected Preview with these migrations available, keep `SETU_CHAT_PILOT_ENABLED=1` and `SETU_CHAT_PRICING_HELP_ENABLED=1` and set `SETU_CHAT_PRICING_HELP_APPROVED_ANSWERS_PREVIEW_ENABLED=1` to test the new service path. Leaving the last flag off keeps the existing direct-to-Akshay Preview path.
3. Production requires the existing Stark core Chat flag `SETU_CHAT_PRODUCTION_ENABLED=1`, and the dedicated `SETU_CHAT_PRICING_HELP_PRODUCTION_ENABLED=1`. The broader Guru Learning UI remains separately gated; if no eligible published lesson exists, every question goes to Akshay. Keep the dedicated Pricing Help flag off until migrations, exact expert identity, and protected acceptance pass. Never broaden membership, use customer examples, or make Production a fallback for Preview. Push and discount approvals are separate.
4. Hosted acceptance needs two approved QA identities and clean private test questions. Check fallback, requester/Akshay-only visibility, existing case retry, the approved-rule path with synthetic published guidance, retirement, and CRM Chat continuity. No customer quotes, messages, or external notifications. Verify the appropriate flag is off in Production until launch.
5. Roll back by turning the dedicated flag off and redeploying. Leave existing cases and Guru knowledge intact. Preview can separately disable the new RPC activation flag to go back to routing-only.

Local: run `SETU_TEST_PGLITE=/path/to/pglite/dist/index.js node --import tsx --test tests/setu-chat/pricing-help*.test.*`. The API fixture runs the route with a synthetic service boundary; the database fixture runs real SQL with synthetic inputs.
