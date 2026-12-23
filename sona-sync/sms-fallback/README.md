# Availability-aware Overnight Dispatch SMS — production activated (2026-12-23 America/Chicago)

Status: **deployed and live off-duty SMS verified**; owner confirmed handset delivery and no extra reply to a subsequent future-scheduling request. This supersedes staged-policy status. Implementation checkpoint: `79b1c8c1776cb358ae905a5bc1e305f97c2e43ab`.

## Active production versions (100%)
| Worker | Active version | Prior rollback version |
| --- | --- | --- |
| quo-sms | 7c7b85fc-99ba-4f95-844f-6e95eb417824 | 7aeb5e68-cd2f-41e1-a610-6dc71da2e221 |
| bigred-admin-gateway | 1e7f0959-ee0c-4e15-8ac4-e3f284a02ecd | b84dc5ef-1cb4-46e8-94a8-b430a226e8a2 |
| bigred-secure-production-candidate | b1f8df7e-c9c1-43bb-af81-921fd215e293 | 2df02fd5-ad3b-4c5f-a087-eded593b203b |

Immediate kill switch: deploy quo-sms version 7b463924-36b4-4280-8293-c1ba93eab111 (identical integration code; both SMS flags false). If desired, restore Quo Sona Messaging After hours only after custom sends disabled. For complete code rollback then revert booking, gateway, and quo-sms to prior versions above. Keep all Durable Object namespaces and existing bindings intact.

## Verified rollout
- 69/69 consolidated tests passed before deployment: policy, signed ingress, mocked Quo history and sends, reservation exclusions, claim/replay, SQLite canonical schema, actual coordinator fixture and exact anchored production transforms. No customer-facing SMS sent by the test suite.
- Downloaded exact active version modules (not latest uploads). The inactive temporary Sona release-test route was not reintroduced. Uploaded all three versions disabled, checked all original bindings/runtime settings were preserved, no modules removed, only intended modules changed. Cloudflare compiled and registered new named RPC handlers. Deployed at 100% with both SMS flags false.
- Owner-protected live availability health reloaded and returned Offline, routing off-duty, lastSync updated, no reservation override. Quo open inbox showed Inbox cleared. Native Sona Messaging was explicitly changed from After hours to Never; UI subsequently showed Activate rather than Manage. No voice flow or notification changes.
- Activated quo-sms with only two plain-text flags changed to true: BRC_SMS_FALLBACK_ENABLED and BRC_SMS_SOLE_RESPONDER_VERIFIED. All eight modules byte-identical to disabled candidate, existing bindings and runtime preserved. Cloudflare confirmed active version at 100%.
- No new services, credentials, subscriptions, migrations, or public endpoints. No blanket notification suppression.

## Behavior and operating limits
Online: ordinary text intake remains manual and no automated fallback. Away/Limited and Offline: eligible explicit new ride inquiries may receive once per continuous off-duty period: “Thank you for contacting Big Red Connect! We're currently unavailable for immediate pickups. To request a future ride, please visit BigRedConnectOKC.com. You may also leave us a message, and we'll respond when we're available. This is an automated reply.” Existing availability cutoffs (driving 4 AM, non-driving 11 PM, confirmed reservation override) are unchanged. Existing driver approval required for rides.

Verification messages use original path. Existing/active or confirmed bookings, payments, opt-outs, ambiguous texts, and recent outbound threads are excluded. Uncertain state or lookup fails closed, including unresolved identity in the presence of an active excursion. Duplicate and replay protection is persistent; ambiguous sends are not retried. API acceptance is not carrier delivery confirmation. Native Sona voice remains separate. Routine Quo notifications remain active.

## Remaining acceptance
On Dec 23, 2026 at 5:18:51 AM Central, Dan sent a controlled immediate-ride inquiry. Quo recorded the exact approved automated outbound reply at 5:18:53 AM Central (1.969 seconds later); one outbound message observed. Dan confirmed handset receipt. At 5:20:21 AM Central he sent a subsequent future-scheduling request; Quo recorded the incoming message and no additional automated outbound reply, also confirmed on his handset. Live follow-up suppression verified; identical repeated immediate request and Online behavior covered by consolidated automated tests, not separately exercised with live traffic. Owner can use a separate test phone with no recent outgoing Quo conversation or existing reservation, while Command Center is Offline, to send “I need a ride now”; expected single reply, no duplicate on repeat, no auto-response while Online, and no interference with verification/reservations. Do not claim verified live SMS delivery until observed. If issue, use kill-switch version above before restoring native messaging.

## Wording refinement — December 23
Owner approved clearer off-duty wording to set expectations for delayed human replies. Changed only FALLBACK_TEXT; 69/69 regression tests passed, all other seven modules byte-identical and bindings/runtime settings unchanged. New quo-sms version 7c7b85fc-99ba-4f95-844f-6e95eb417824 verified at 100%; immediate wording-only rollback f869f6c9-d293-431b-982e-ee1f9d0d1a1a. Prior live tests refer to previous wording; no new live SMS sent, avoiding duplicate claims or unnecessary customer traffic. New wording is 254 GSM-7 characters, typically two concatenated segments instead of one; actual carrier/Quo billing may vary.
