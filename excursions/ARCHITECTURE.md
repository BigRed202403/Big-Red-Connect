# Hourly private excursions — approved architecture
Decision approved December 18, 2026.
- Command Center Driver Mode: daily dispatch, approval, timers, extensions, completion, cancellation, payment/refund status and alerts.
- Command Center Admin Mode: financial records, processing fees, refunds and reconciliation, customer authorization records, configuration. Every sensitive action requires server-enforced administrative authorization, not merely a UI mode switch.
- Existing Admin page: retain as maintenance/recovery fallback; do not duplicate daily operations.
- Rider Hub: reservation, secure payment, itinerary, status and receipt.
- One authoritative booking/dispatch/payment backend. Preserve current music, Discover, alert and dispatch functions.
- Unified payment infrastructure for standard rides and hourly excursions. Standard rides retain existing fares and payment options; no mandatory excursion deposit. Optional card payment requires explicit authorization.
- All ride types: Big Red Connect absorbs processing fees. No customer surcharge regardless of funding type or payment method. No surcharge activation setting; any future change requires explicit approval and a new implementation. Admin Mode reports actual processor expenses separately from fares.
- No new recurring expenses without approval.
- Isolated branch only; no public release or live charges until explicit approval, and end-to-end testing. Insurance and general regulatory verification are outside the technical project scope; this does not establish legal or insurance compliance.
