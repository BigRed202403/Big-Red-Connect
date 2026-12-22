# Stage 3 — independent shift mode and manual availability

Historical checkpoint: STAGE-4.md supersedes the routing mapping and global reservation-override rules below.

Staging only. No production settings, Workers, Quo flow, pricing, subscriptions or booking records changed.

| Manual status | Within active shift | After cutoff / no active shift |
|---|---|---|
| online | On-duty intake, driver must confirm | Off-duty intake |
| away | Limited availability, driver must confirm | Off-duty intake |
| offline | Off-duty immediately | Off-duty |

Driving cutoff: 04:00 Central. Non-driving cutoff: 23:00 Central. No automatic restart; confirmed, explicitly owner-approved reservation contact windows are separately modeled. Offline supersedes earlier approved routing windows without canceling or changing an existing reservation. A later owner-approved exception may reopen a limited window. Off-duty Sona can take future requests and assist existing reservations. The reservation override RPC remains intentionally unwired.

Existing protected status receipt adapter infers driving on starting a fresh Online shift, non-driving on starting fresh Away; within the same shift status changes preserve mode and original expiration. An explicit authenticated status PUT header X-BRC-Sona-Operating-Mode: driving or non-driving may start a different operating mode. Offline clears the shift. The mode header is not yet wired to a dedicated Command Center control. Changing status after cutoff cannot silently extend the shift; a deliberate Offline then new active status or explicit different mode is required. The owner can manually stop even before cutoff. The coordinator reports both manualStatus and effectiveStatus; effective automatic cutoff is not yet written back to the public status Worker or reflected in the existing UI.

Quo's saved candidate flow has **two** routes (on-duty/off-duty), not three. Online and Away use the same on-duty route; there is no verified distinct limited-availability voice messaging or ring behavior. No immediate pickup or booking is to be promised in either case. To offer different limited messaging, first verify a supported routing mechanism without additional subscription; do not claim it is implemented.

25 local Node tests pass, including 01:00 online to away retaining 04:00 cutoff, 23:00 non-driving cutoff, explicit mode changes, manual early offline, stale receipts, restart, reservation approval and cancellation, and simulated API failure. These are unit/mock tests only. No Cloudflare runtime test, live Quo access or production deployment.

Remaining: rebase the gateway patch against deployed source, wire protected mode selector and effective/public availability semantics, test durable runtime and existing credentials read-only, validate Quo schedule behavior and subscriptions, then seek separate activation authorization and test/rollback. Do not publish live routing until all gates are satisfied.
