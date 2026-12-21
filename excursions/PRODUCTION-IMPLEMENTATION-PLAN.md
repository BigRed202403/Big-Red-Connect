# Production implementation plan — 2026-12-21
Status: OWNER APPROVED — 2026-12-21. Scope frozen until production acceptance. Existing architecture and approved scope remain authoritative. STAGING-DEPLOYMENT.md remains the execution checkpoint.

## Ordered phases and exit gates
1. Financial foundation (Instant primarily): verify storage tests; reconcile legacy reservations/settlements, global receipt identity, refunds, atomic persistence. Gate: financial integrity tests.
2. Booking/payment integration (Instant + targeted Medium): authenticated owner manual excursions, required $60 excursion reservation, optional standard reservation, mixed/partial tender, Square verification, owner-confirmed cash/Venmo/Cash App, separate tips. Gate: complete lifecycle tests.
3. Unified UI (Instant primarily): existing Rider Hub, Admin, Command Center and request pages; shared terminology/components, mobile-first, no redesign. Gate: mobile layouts and controls verified.
4. System integration (targeted Medium): authentication, Maps, Quo verification-message auto disposition (only verified login messages; suppress routine owner alerts where supported; preserve normal rider messages and active conversations), OneSignal, Square, dispatch, PWA, regular ride regressions, rollback. Gate: required tests pass.
5. Controlled production deployment (targeted Medium + Instant): verify configuration, preserve records, deploy tested release, controlled activation, endpoint health. Gate: healthy production and rollback available.
6. Acceptance/closeout (Instant + owner): real-device tests including quiet Quo verification and normal-message delivery, authorized production payment lifecycle, resolve release blockers, update checkpoint. Gate: all required workflows operational.

## Usage strategy
Target 80% of work in Instant, 20% higher effort; not a measured consumption forecast. Proposed higher-effort allowance allocation: financial 20%, booking 25%, UI 5%, system tests 20%, deployment 15%, reserve 15%. Actual allowance and consumption not directly observable. Prepare inputs in Instant, batch related tasks, avoid repeated reviews and routine approval stops. High/Extra High exceptional only.

## Scope freeze
Existing approved features only: simple rider requests, secure authentication, fare/reservation clarity, itinerary/status/receipt; manual standard/excursion creation, dispatch, approval, timing/alerts; reservation, mixed tender, tips, cancellation/refunds. Existing stack, UI and navigation, no additional paid services. Optional changes deferred to post-launch; release blockers fixed now.

## Production acceptance
Both ride types requestable and manually creatable; reservation, mixed payments, tips, accurate rider balances, synchronized driver views, timing/alerts, notifications, cancellation/refunds, existing functionality, consistent mobile UI, automated and real-device acceptance tests, verified rollback. No live test charge without appropriate authorization. No production activation solely on isolated test success.

## Starting checkpoint
563/563 previously verified tests; shared payment store and tests committed; workflow 50839154637 last observed running. Verify result before integration. No new production deployment in this planning step.
