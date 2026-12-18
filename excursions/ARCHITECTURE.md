# Hourly private excursions — approved architecture
Decision approved December 18, 2026.
- Command Center Driver Mode: daily dispatch, approval, timers, extensions, completion, cancellation, payment/refund status and alerts.
- Command Center Admin Mode: financial records, processing fees, refunds and reconciliation, customer authorization records, configuration. Every sensitive action requires server-enforced administrative authorization, not merely a UI mode switch.
- Existing Admin page: retain as maintenance/recovery fallback; do not duplicate daily operations.
- Rider Hub: reservation, secure payment, itinerary, status and receipt.
- One authoritative booking/dispatch/payment backend. Preserve current music, Discover, alert and dispatch functions.
- No card surcharge, no new recurring expenses without approval.
- Isolated branch only; no public release or live charges until explicit approval, regulatory/insurance verification and end-to-end testing.
