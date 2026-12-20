# Production integration checkpoint — 2026-12-20

Branch: feature/hourly-private-excursions. Production main and live Cloudflare routes are unchanged by this integration batch.

Last verified baseline: b37ffebf99e4c0a88f7a88cbc21b757d3d7bb113, Actions 50580067132, 470 unit + 11 runtime tests passed (481 total). Earlier failed runs 50578906636 and 50579570100 were superseded by corrected successful runs.

## Implemented, gated
- Private transactional rider identity and session; standard ride server quotes and shared dispatch reservation locks; verified snapshot/fence migration plan, not executed on customer data.
- Owner-assisted booking and fallback console edit, canonical reviewed phone association only; unassigned manual/history records remain driver-only. Existing production UI remains unchanged until release.
- General hourly excursion quote/request, owner review and hold, operational timing, hosted reservation and balance, cancellation/verified refunds and reconciliation. Synthetic payment path verified; no real Square transactions.
- Notification outbox: transactional enqueue for standard rider requests/status/cancellation and excursion requests/status/cancellation, generic messages, canonical recipient aliases, current profile consent required for rider push, bounded retry with stable UUID, stale expiry, disabled by default. Provider acceptance is not delivery. No real OneSignal call made. Existing app and admin_driver_live alias are intended for controlled acceptance.

## Remaining release work
1. Verify notification batch Actions; add owner-visible delivery/review monitoring, confirm existing Command Center alert handling, actual targeted push/notification preferences and SMS workflow behavior; separately verify standard settlement bridge and owner manual-edit UX.
2. Confirm actual deployment module package, Cloudflare Access owner, origins, reviewed identity/booking migration fence/drain, legacy write isolation, provider settings and cost caps. Configure secrets only in approved runtime; never put credentials in code or logs.
3. Run isolated production-composition and physical mobile acceptance; reconcile real migration source and approved maintenance window before route switch. No production gate flips, real migration, or payment activation until readiness evidence.
4. Existing Square hosted payment activation remains separately approved; keep payment and refund gates false until approved. No additional expense authorized.
5. Rollback before accepting new secure writes: leave route unchanged or restore prior route and leave release flags false. After secure writes, freeze and reconcile authoritative data before any rollback; never reopen old writes blindly.

Read the latest GitHub commit and Actions result before resuming. This document is a checkpoint, not a claim that the features are live.
