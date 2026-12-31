# Big Red Social Publisher future scheduling integration

Applied to the deployed `bigred-social-publisher-staging` Worker on 2026-10-30.

The repository did not contain the deployed Worker module set, so this directory records the new module and the exact integration edits without replacing the existing application architecture.

## `review-store.mjs`

In `ReviewStore.openWindow`, remove the legacy requirement that a new 14-day window begin after `END`. `dateInfo(start)` remains the calendar/lower-bound validator, so arbitrary future windows are accepted without a monthly code change.

```diff
- dateInfo(start);assert(start>END&&typeof actor==='string'&&actor.length>3,'future-review-window-required');
+ dateInfo(start);assert(typeof actor==='string'&&actor.length>3,'future-review-window-required');
```

## `review-import.mjs`

Permit the private import path to omit an asset ID. After validating and hashing the bytes, generate a Publisher-native content ID (`seasonal-<48 hex>`). The Drive ID remains provenance only.

```diff
- if(!a||!/^[A-Za-z0-9_-]{1,120}$/.test(a.id)||!['image/jpeg','image/png'].includes(a.mime))throw Error('invalid-asset-import');
+ if(!a||(a.id!=null&&!/^[A-Za-z0-9_-]{1,120}$/.test(a.id))||!['image/jpeg','image/png'].includes(a.mime))throw Error('invalid-asset-import');
- const sha256=await digest(data),key='review-image:'+sha256;
+ const sha256=await digest(data),key='review-image:'+sha256,id=a.id||a.kind+'-'+sha256.slice(0,48);
- return ledger.reviewCommand('install-asset',{asset:{...a,sha256,key,bytes:data.byteLength}},'private-staging-import');
+ return ledger.reviewCommand('install-asset',{asset:{...a,id,sha256,key,bytes:data.byteLength}},'private-staging-import');
```

## `worker.mjs`

- Import `importFutureDrafts` from `future-import.mjs`.
- Add the production-only `import-future` Durable Object command.
- Add the private queue commands `production-import-review-asset` and `production-import-future-batch`.
- Verify every referenced private image before committing the atomic draft batch.

Production setting `AUTHORIZED_END` is intentionally blank. The existing start date, approval hash validation, unapproved-content block, duplicate-date checks, durable delivery locks, and cron scheduler remain in force.

## 2026-12-31 — Published history and PWA branding

- Production Worker: `bigred-social-publisher-staging`. Prior active rollback version `70b89e2c`; saved inactive first candidate `2209e34e`; tested and deployed active version `3755c809` (verified in the Cloudflare version selector). Only `ui-assets.mjs` and `review-http.mjs` were changed; retained original Worker architecture, access checks, mutation controls, delivery ledger, cron and scheduling settings.
- UI: existing successful delivery rows (PUBLISHED and RECONCILED_PUBLISHED) moved to a native bottom disclosure titled Previously published posts, with count and collapsed default. Non-success delivery records, readiness and publishing status remain at top; refresh updates list contents without replacing the disclosure element. Existing queue filters and locked published-record inspector remain intact.
- PWA: production-only manifest, same-origin authenticated manifest fetch with crossorigin=use-credentials, private/no-store response, CSP manifest-src self, favicon and Apple touch icon use the original /Official%20Logo.png?v=711ae130. Official Logo.png repository blob `711ae13052a6b5b2093c6f80e212c69a79a68505`; PNG header verified 1254 × 1254. Versioned logo URLs, no broad cache purge or auth relaxation.
- Exact source SHA-256: ui-assets.mjs `4caac331f3668beca1bcd26ef35d2fdb2ccdac3a3843eb9e4fcbb6d943a0d3b4`; review-http.mjs `e6a39b24b3ea9db5f4a9b187e95ca42a686f0647d16d8adeb3dd5dcd125887b5`. Both module and decoded embedded script syntax checks passed. 11 isolated synthetic route/DOM fixture checks passed; local Chromium executable unavailable and embedded Cloudflare preview blocked by existing frame restrictions. Independently verified live authenticated browser after deployment: 60 history records at bottom, collapsed by default, expands/collapses and stays expanded on Refresh, 17 upcoming posts and auto publish ON before and after, no error message, manifest JSON and 1254 × 1254 live logo load. No posts created, approved, sent, or changed by tests; no live publishing mutations. iOS installed icon refresh is physical acceptance only; re-add home-screen shortcut if iOS retains an older icon.
- Rollback: redeploy previous Worker version `70b89e2c` at 100% if needed. No data rollback required.
