# Admin finance integration (disabled)
 
The Command Center contains a hidden finance panel and a false ADMIN_FINANCE_ENABLED constant. No finance network request or module import occurs while false. The existing local Driver/Admin view preference is not authentication.

Before enabling in a protected staging environment:

- Bind RESERVATION_LOCK to BookingCoordinator and use the same BIG_RED instance for dispatch and finance. Do not create a second ledger.
- Route same-origin GET /secure-admin/finance to the trusted Worker gateway at /internal/admin/finance. Preserve pagination only; resolve administrator identity from verified server session, never from browser mode, request headers supplied by the browser, or local storage.
- Keep the coordinator binding private. Deny unauthorized callers, disallow cross-origin reads, disable caching, and verify protected routing before exposing the UI.
- Serve the version-matched /excursions/admin-finance-host.mjs, admin-finance-panel.mjs and admin-finance-panel.css assets with correct MIME types.
- Verify on iPad: Driver Mode never loads finance; Admin Mode loads only with server authorization; leaving Admin Mode clears the panel; denied/expired sessions show no records; page navigation and refresh work; existing dispatch, music and alerts are unaffected.
- No collection or refund actions are exposed by this panel. Actual Square processing fees and payout reconciliation are not yet implemented.

Rollback: keep or restore ADMIN_FINANCE_ENABLED=false and remove the protected finance route if needed. Do not delete booking or payment records. No production deployment or live payment activation is authorized by this integration.
