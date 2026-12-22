# Stage 2 — protected gateway and durable cutoff candidate

Historical checkpoint. The Away/Online policy below is superseded by STAGE-3.md.

Read-only live Cloudflare inspection:
- `bigred-admin-gateway` authenticates the owner and proxies status PUT to `bigred-status-updater`. The upstream response contains `ok: true, status: {status, lastUpdated, ...}`. Neither Worker has a cron schedule.
- `quo-sms` already has the secret binding `QUO_API_KEY`, plus the existing sending configuration. No key value was fetched. Actual compatibility with the newer Quo API has not been verified.
- Production booking coordinator and other Durable Objects are present, but their alarm responsibilities must not be changed for Sona.

Candidate changes:
- Add owner-only, feature-gated gateway hook to the repository gateway source. Successful authenticated status PUTs generate trusted receipts; service-token calls do not trigger Sona. Existing status receipt fields stay unchanged; a separate `sonaSync` result distinguishes Quo success, dry-run, retry or unavailable. A protected GET /secure-admin/sona-availability reports the latest state. No status is inferred from public KV or browser storage.
- Keep the exact existing `quo-sms` public HTTP handler in quo-sms-candidate.mjs and add named private RPC plus a SQLite Durable Object per inbox. This is a candidate source bundle, not a deployed service. No existing SMS behavior changed.
- Durable state and alarms maintain original shift start, reject stale updates, close at cutoffs, retry failures, and wake for approved override windows. No override RPC is exposed pending authoritative reservation-event integration.
- Existing status Online maps to driving, Away and Offline remain off-duty. The non-driving 23:00 cutoff is tested in the coordinator, but not exposed by the existing status selector. Need confirm whether Away should become a limited-response/non-driving mode before release; no decision is silently made. Non-driving availability can be supported only through an explicit trusted mode.
- 18 Node unit/mock tests, plus Node syntax check of runtime and existing SMS candidate. Cloudflare runtime tests and actual authenticated Quo API read are not performed. The repository gateway differs from deployed code, so rebase the small change against the current deployment before uploading anything. Never upload this repository file as a replacement for the full deployed gateway.

Deployment delta for a separately approved release:
- Extend existing quo-sms main module with availability-runtime exports; include coordinator and adapter modules. Retain all existing Worker bindings and deployment settings. Add SQLite class SonaAvailabilityState with a new migration tag determined from actual deployment history; add durable namespace SONA_AVAILABILITY and public non-secret QUO_INBOX_ID (verified existing Quo inbox). No new Worker or paid service. Check current plan before enabling.
- Bind gateway service SONA_AVAILABILITY_RPC to the **named** entrypoint PrivateSonaAvailability in quo-sms. Initially all flags disabled: gateway BRC_SONA_SYNC_ENABLED, Quo Worker BRC_SONA_RPC_ENABLED, BRC_SONA_LIVE_ENABLED, BRC_SONA_EXPIRY_READY. Enable RPC + gateway only for dry-run after isolated testing. Confirm exact Quo all-null/overnight hours behavior, authorization and rollback before enabling production writes and publishing the inactive flow. Do not use the existing public SMS HTTP handler for availability.
- Confirm state cleanup if remote unavailable; failure to reach Quo is not equivalent to closed routing. Protected UI must display the independent synchronization result (the candidate gateway returns it but the existing UI has not yet been modified). Implement authoritative booking confirmation/cancellation integration; verify single-window limitations and that reservation override opens the general phone route, not just the reserving caller.
- Test in actual Workers runtime and perform a separately authorized no-write API preflight before any production setting update. No live calls, credentials, migration, binding or deployment changes were made.
