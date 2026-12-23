# Sona production activation — December 22, 2026 (America/Chicago)

Activated with Dan's explicit approval while Command Center was Offline and showed zero active rides. No new key, paid plan, subscription, external call or SMS was used. Existing secret bindings and other production modules preserved. The booking Worker reached 64-variable free-plan limit, so its private read-only lookup uses existing standardReady guard and caller-side Sona RPC/override flags; the protected actual Command Center page gets UI flags from the existing PrivateRouting service, without adding a text/secret variable or new service binding to that Worker.

## Active verified versions
| Worker | Active version |
| --- | --- |
| quo-sms | 7aeb5e68-cd2f-41e1-a610-6dc71da2e221 |
| bigred-admin-gateway | b84dc5ef-1cb4-46e8-94a8-b430a226e8a2 |
| bigred-secure-production-candidate | 2df02fd5-ad3b-4c5f-a087-eded593b203b |
| bigred-status-updater | 761dfd4f-84ce-4947-9820-6d9a9fb90fba |

Quo active flow: Sona availability routing (WD8ec5f4c4689e4eeeb4b9c006f61a7190). Original Sona call flow (WD7c19c99710244cc793b58af5ff0ca73d) kept inactive as rollback; no deletion. Business hours enforced, America/Chicago, all seven days closed. Original hours snapshot: disabled, all seven days 1930–2000. Existing call recording settings unchanged.

## Evidence
- Existing Cloudflare Quo key read verified against exact Big Red inbox with current API version. The original fetch options failed; portable AbortController timeout and manual redirect handling succeeded. Redirects are never followed.
- Actual Quo PATCH and GET round trips verified all seven null days plus split overnight windows (2359 and 0000–0400) while enforcement was disabled; original saved disabled hours restored and independently verified.
- Isolated SQLite Durable Object alarm fired in actual Workers runtime. Temporary release-test route and fixture methods removed from active code.
- Actual owner Command Center rendered both modes and reservation selector; canonical read-only lookup returned no eligible confirmed reservations. An existing Offline save proved dry-run receipt and then live synchronization. Quo confirmed Live flow and enforced closed hours. Final protected health: manual/effective Offline, lastSync updated, off-duty, no reservation exception. Public status endpoint confirmed Offline. No customer-facing test call, no deliberate false Online broadcast.
- 56 previous local tests passed; additional targeted mock checks passed for revised redirect handling, confirmed vs unverified public Online projection, expiration, and explicit same-mode new shift renewal after expiry. No actual confirmed reservation fixture existed; owner should verify Online/Away and the first real cutoff on next operating night.

## Operator
Use protected Command Center Status, GPS & Alerts. Select Driving (4 AM cutoff) or Non-driving (11 PM cutoff) when starting a shift; then save On the Road, Limited Availability, or Offline. Explicit mode selection can renew an expired shift; ordinary toggles within a shift preserve cutoff. Away and Offline use off-duty job. Existing approved reservation exceptions only open general intake when manually Online; confirm selector eligibility. Legacy independent status writers are not Sona authority: use protected Command Center for status changes. Public projection refuses unverified Online. Conservative split schedule has a possible one-minute routing gap near midnight. No customer-facing live tests performed.

## Safe rollback
If issue, while Offline: first republish original Quo Sona call flow; restore disabled business hours 1930–2000 all days. Disable gateway controls and public status projection using gateway 8f138400-fe25-40f2-84dd-db835df7309d and status f75022f0-1406-48d8-870d-0d0eac2eb76d; revert SMS to d9529edf-d383-46cf-9e99-654a33103ad5 (routing flags false, SQLite namespace remains intact, existing SMS preserved). Booking 2df02fd5 page enhancement reads disabled gateway flag and hides controls; booking baseline 7f56e474-85b6-4e88-808d-0cfe37d2f309 remains available if needed. Original baseline gateway d6ca9e6d-8d24-4bc8-ad4f-7f3f6194d16f, original status cca0b672-2f00-4be7-bbdf-a71007530aa0, original SMS 9896777e-5e91-4747-889a-26f2b1280be0 recorded; preferentially retain new namespace, do not delete data or migrations. Recheck all current live versions before rollback.
