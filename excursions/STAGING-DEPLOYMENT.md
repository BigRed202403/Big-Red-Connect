# Separate excursion staging Worker (initial deployment plan)

Target script: bigred-excursions-staging. This is a new, separate Worker, not a version or preview of any production Worker. The existing Cloudflare REST upload management path is retained. staging-worker-upload.json describes the initial multipart upload metadata; upload only the main module and its transitive imports. Never apply the initial migration to an existing script. Inspect actual remote script names, account plan and limits before creation. SQLite-backed Durable Objects are available on Workers Free within its limits.

Initial upload must retain EXCURSION_RIDER_ENABLED=false and blank EXCURSION_STAGING_ORIGIN. Do not attach public routes, workers.dev or preview URLs, cron, production KV, OneSignal, Square secrets or service bindings. Check and disable workers.dev and previews in the script's subdomain settings; a disabled application gate is a second protection, not an alternative to that check. Do not copy production secrets or data. Deploy only after reviewing the runtime test results and checking the account/permissions; no paid plan changes. A later, deliberately enabled test URL requires real Access owner verification, deliberate origin configuration, rate limiting and a verified operator enrollment/delivery route. Until then enrollment is unavailable by design.

The coordinator is private and isolated; public fetch routes never proxy arbitrary requests. The runtime tests seed synthetic identities directly through Miniflare test bindings, which are not remotely accessible. They exercise the actual Worker module and SQLite RPC together, not a mock store. No financial mutation, Square connectivity or production authorization is included in this milestone.

Rollback: refuse any change to existing production scripts. If the new Worker is ever enabled, first disable the application gate and remove its isolated routes; do not delete DO classes or data without review. Cloudflare code rollback does not restore stored data.

References:
- https://developers.cloudflare.com/workers/testing/miniflare/writing-tests/
- https://developers.cloudflare.com/durable-objects/reference/durable-objects-migrations/
- https://developers.cloudflare.com/durable-objects/platform/pricing/
