# Secure dispatch gateway compatibility

The existing Cloudflare admin gateway is maintained as a deployed multi-module bundle. This patch is scoped to its dispatch-automation.js module, original production version 134b3cba-c0b5-4282-8de6-af8f472b6a8f. Do not replace the human admin gateway or unrelated modules. The patch preserves the existing service-auth policy and requires the same service token on public HTTP write requests. Account-authorized Workflow instances invoke only the allowlisted canonical booking commands over the existing private service binding, without a public HTTP roundtrip. The public Access policy and token checks remain unchanged. Mount DISPATCH_WRITES to the candidate's named PrivateDispatchWrites; BRC_PRIVATE_DISPATCH_WRITE_ENABLED is disabled unless explicitly set true. The existing DISPATCH_BOOKINGS read binding remains read-only.

## Contract (existing workflow names)

- operation=create, data={action:'quote',draft}: obtain server quote; no reservation.
- operation=create, data={action:'create',draft,requestId,estimateCents}: stable request ID and explicitly acknowledged quote required.
- operation=update, bookingId, data={action:'transition',expectedRevision,commandId,status[,paymentMethod]}: revision from active booking read, stable command ID. No fare or arbitrary vehicle override.
- operation=update, bookingId, data={action:'edit',expectedRevision,commandId,draft,estimateCents}: existing secure full edit draft; estimateCents may be null for non-route edits. Route edits may return quote_changed; re-review with correct fare before submitting. For drop-off timed route edits, use secure Command Center.

Manual create/quote draft: phone,name,pickup,dropoff,stops,scheduledFor,passengers,notes,airport,tracking,gate,luggageCount. Edit draft: name,phone,pickup,dropoff,stops,scheduledFor,passengers,luggageCount,notes,manualTimeText,tracking. Existing secure hosts validate every field. No rider ID supplied from caller. The workflow's existing advisory Conflict Guard remains and the coordinator's authoritative atomic dispatch lock cannot be overridden.

Local regression: apply the patch to the exact original dispatch-automation.js; copy new module to dispatch-automation.local.mjs, replace Cloudflare import with the Node test-only shim below, append export {writeConflictInput,dispatchWorkflowCommand}; then run node --test gateway-dispatch-write.smoke.mjs. In CI the separately named service bridge tests run normally.

Test-only shim:
```js
import {timingSafeEqual} from 'node:crypto';
crypto.subtle.timingSafeEqual=(a,b)=>timingSafeEqual(new Uint8Array(a),new Uint8Array(b));
class WorkflowEntrypoint {}
```

Do not publish the local shim or tests as production modules. No data mutation is necessary for the non-mutating live invalid-draft smoke test.
