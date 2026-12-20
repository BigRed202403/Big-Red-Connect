# Production integration checkpoint — 2026-12-20

Branch: feature/hourly-private-excursions. Production main and live Cloudflare routes are unchanged by this integration batch.

Original verified baseline: b37ffebf99e4c0a88f7a88cbc21b757d3d7bb113, Actions 50580067132, 470 unit + 11 runtime tests passed (481 total). Earlier failed runs 50578906636 and 50579570100 were superseded by corrected successful runs.

Earlier verified checkpoint: 168f2dc416640bc5fcb5f806f1f37855fea28fcf, Actions 50633302288, 475 unit + 11 runtime tests passed (486 total). Notification template correction 2512547 superseded failed run 50633162859. Follow-up adds notifications on verified final balance and refund completion, with targeted tests passing.

Latest verified baseline: 54ea903d440f3883627db7aa01f2fa669c111430, Actions 50637620861, 481 unit + 11 runtime tests passed (492 total). Standard fare acceptance and settlement bridge plus driver controls completed. Standard card checkout batch adds rider/owner hosted balance and read-only recovery, protected rider receipt panel, and explicit disabled release gate. Verify its Actions result before proceeding.

## Implemented, gated
- Private transactional rider identity and session; standard ride server quotes and shared dispatch reservation locks; verified snapshot/fence migration plan, not executed on customer data.
- Owner-assisted booking and fallback console edit, canonical reviewed phone association only; unassigned manual/history records remain driver-only. Existing production UI remains unchanged until release.
- General hourly excursion quote/request, owner review and hold, operational timing, hosted reservation and balance, cancellation/verified refunds and reconciliation. Synthetic payment path verified; no real Square transactions.
- Notification outbox: transactional enqueue for standard rider requests/status/cancellation and excursion requests/status/cancellation, generic messages, canonical recipient aliases, current profile consent required for rider push, bounded retry with stable UUID, stale expiry, disabled by default. Provider acceptance is not delivery. No real OneSignal call made. Existing app and admin_driver_live alias are intended for controlled acceptance.

## Remaining release work
1. Verify latest Actions. Owner-only aggregate notification health is visible in Command Center when enabled. Confirm existing Command Center alert handling, actual targeted push/notification preferences and SMS workflow behavior. Standard settlement bridge and hosted card checkout are now implemented in the new private coordinator; verify physical mobile receipt/checkout UX, existing Square credentials and actual owner-approved production acceptance. Accepted legacy dispatch-only bookings with no verified financial terms must be explicitly reconciled in migration review, not silently assigned fares. Also verify owner manual-edit UX.
2. Confirm actual deployment module package, Cloudflare Access owner, origins, reviewed identity/booking migration fence/drain, legacy write isolation, provider settings and cost caps. Configure secrets only in approved runtime; never put credentials in code or logs.
3. Run isolated production-composition and physical mobile acceptance; reconcile real migration source and approved maintenance window before route switch. No production gate flips, real migration, or payment activation until readiness evidence.
4. Existing Square hosted payment activation remains separately approved; keep payment and refund gates false until approved. No additional expense authorized.
5. Rollback before accepting new secure writes: leave route unchanged or restore prior route and leave release flags false. After secure writes, freeze and reconcile authoritative data before any rollback; never reopen old writes blindly.

Read the latest GitHub commit and Actions result before resuming. This document is a checkpoint, not a claim that the features are live.

## Migration readiness — 2026-12-20
Verified baseline 39b06ea676689aa8e0b2216da65ceaa8cc4e5aea, Actions 50638847548: 485 unit + 11 runtime tests passed (496 total). Read-only Cloudflare inventory: 137 closed bookings (80 cancelled, 55 completed, 2 declined), zero active at lookup; 15 profiles with valid canonical ID/phone shape, no duplicate phones. Both legacy services use the same profile namespace. Counts are point-in-time, not fenced evidence. No names, phones, addresses or raw records logged or committed.
Owner-only migration preview/execute now accepts only aggregate digest confirmation, requires independent operational fence/drain evidence plus exact profile and booking digests, refuses active rides, seeds private profile records idempotently without approving identity, imports closed history as driver-only, and never activates routes. Source KV bindings LEGACY_PROFILE_SOURCE and LEGACY_BOOKINGS_SOURCE must be attached only during approved migration. Keep legacy snapshot unchanged. Historical booking account linkage requires explicit reviewed identity association; do not infer from legacy phone. Before cutover verify all legacy ingress, including direct workers.dev and service bindings, blocked and drained. Preserve broad /secure-admin/* gateway for status, music and other operations; use narrower exact routes for secure booking/payment/pages. Existing live Square credentials and owner physical acceptance remain pending. Follow latest workflow and record actual deployment/fence evidence prior to executing.
