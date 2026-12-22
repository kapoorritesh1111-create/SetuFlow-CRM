# SETU Chat · Sprint 52 protected pilot

SETU Chat is a separate installable app in the same CRM codebase and Stark organization. It uses the same conversations and accounts, not separate Chat credentials. Quick Quote, customer delivery, Mail and Meet stay unchanged. Review in the protected Sprint 52 preview before enabling any Chat features outside it.

## Preview setup and hold points

1. Confirm the exact Sprint 52 commit in the Setu Flow CRM project and retain Deployment Protection. Verify feature flags are scoped to Preview only. The protected Chat app requires `VERCEL_ENV=preview` and `SETU_CHAT_PILOT_ENABLED=1`. Test with two named active Stark members in separate sessions, including the designated pricing approver. Support and other organizations are not test substitutes for that approver.
2. Core Chat can be hosted on Preview without database changes. Leave `SETU_CHAT_PRICING_HELP_ENABLED` and `SETU_CHAT_DISCOUNT_APPROVALS_ENABLED` unset until their schema is approved and verified. Treat the approval, learning, and notification stores as additive pilot schema. Validate each migration and rollback in disposable PostgreSQL first, then explicitly approve the target before applying. Do not apply a rollback that deletes decisions or evidence: turn off feature flags first, preserve records, then choose data disposition separately.
3. Keep phone push opt-in, same-preview-origin only, and generic on the lock screen. Audit on a physical installed iPhone and Android: alert routes to the exact request after sign-in; no push permission still leaves the request visible in Chat. Verify no duplicate notices or changes to existing CRM/Mail notification subscriptions.
4. Pricing Help defaults to routing questions to Akshay privately. Guru does not index all conversations, learn discounts or customer-specific rates, or auto-answer from unvetted chat. Exact prices are always produced by the appropriate approved calculator, not a chat reply. No automatic cross-customer quoting.
5. Validate request visibility (requester and designated reviewer only), exact quote version, stale/change path, revoked reviewer, double-tap/retry, and existing approval preservation. Commercial approval never sends a quote to a customer. Keep unrelated approval paths unchanged until they have their own exact-version acceptance evidence.
6. Record named hosted mobile and desktop sign-in, DM/channel history, thread replies, reactions, attachments, mentions, favorite, mute, unread state, and correct organization scoping. In desktop CRM open and close Chat next to Quote Builder and confirm the unsaved draft, scroll and existing approval state survive. On mobile, the same conversation uses a full-screen sheet. Do not broaden tenant access or enable dependent integrations with the core rollout.

## Production core only

- Set `SETU_CHAT_PRODUCTION_ENABLED=1` in the Setu Flow CRM **Production** environment and deploy that configuration. Do not change Preview flags. The default is off.
- Open `https://www.setuflowcrm.com/setu-chat/sign-in` with an active Stark Packmate account. The same account and conversations are shared with the CRM dock; the application and home-screen icon are separate from CRM and Mail. Active Stark membership is required; switching an unrelated Support session into the customer workspace does not grant it.
- Core uses existing authenticated Chat APIs and storage. No new database migrations, secrets, provider changes, or production release of Pricing Help, Chat discount approvals, or mobile push are part of core. Existing CRM approvals remain independent.
- Check the link in a fresh browser, verify normal sign-in and MFA return to the expected conversation, validate the separate install scope/icon, then verify a named active test member can see only its existing conversations. Test sends need a designated QA conversation; never use a customer thread.
- Roll back by restoring the previous known deployment or setting `SETU_CHAT_PRODUCTION_ENABLED=0` and redeploying. This does not remove existing CRM conversations.

## Local checks

- `node --import tsx --test tests/chat/setu-chat-pilot.test.ts tests/chat/guru-expert-api.test.cjs tests/chat/mobile-chat-*.test.*`
- Compile application tokens with Tailwind, then run `SETU_CHAT_FIXTURE_CSS=… CHROMIUM_EXECUTABLE_PATH=… node tests/fixtures/setu-chat-pilot-browser.cjs`.
- Check the CRM dock browser fixture with the installed Chrome/Chromium.
- Synthetic fixtures are not hosted-browser, live data, physical-device, or provider delivery evidence.
