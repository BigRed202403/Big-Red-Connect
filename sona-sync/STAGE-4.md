# Stage 4 — approved two-path routing

| Manual availability | Sona route |
|---|---|
| Online, within active shift | On-duty intake (all requests subject to driver confirmation) |
| Away / Limited Availability | Off-duty intake (future ride requests and existing reservation assistance only) |
| Offline | Off-duty intake |
| Cutoff reached | Off-duty intake unless Online with an explicitly owner-approved active reservation exception |

The driving (04:00 Central) and non-driving (23:00 Central) shift clocks are separate from the public/manual status. Away closes all seven Quo business-hours entries immediately without ending the shift, and retains the cutoff alarm. Returning Online within the same shift restores normal intake without moving the cutoff. The protected read-only coordinator inspection now reports routing and shiftExpiresAt separately from the manual/effective status and routing expiration.

Reservation handling: only Online can open global immediate intake. Away and Offline continue assisting existing reservations through the off-duty job. Owner-approved reservation windows can extend intake for Online beyond normal cutoff; a reservation alone does not open general intake. Offline clears previously authorized routing permission (not the reservation). No booking-source override RPC yet exists. A separate booking-specific routing feature is not required and should not be purchased.

28 local Node unit/mock tests pass. Added Online → Away → Online before cutoff, Away during active approved reservation override, and exclusive Online global routing. Verified all closed schedule entries for Away. No live Quo writes, public status changes, production activation, or subscriptions.

Command Center integration review: repository's /command-center.html redirects to the protected embedded Command Center in bigred-admin-gateway-command-center.js; the existing saveStatus function uses the owner-authenticated status PUT, and the candidate gateway already exposes protected GET /secure-admin/sona-availability. The UI currently discards the status PUT receipt and does not display sync health/mode. Next Website implementation: use the existing endpoint and optional explicit mode header; display manual status, effective cutoff and Quo sync state, suppress misleading live broadcast on expired shifts, and design a protected automatic public-status write with stale-receipt/concurrency safeguards. The currently deployed gateway differs from the repository copy, so rebase the narrow implementation against deployed source before any deployment. Actual Workers runtime and Quo credential/overnight schedule validation remain release gates. Original Quo flow remains live.
