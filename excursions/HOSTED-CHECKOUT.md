# Admin-assisted reservation checkout (sandbox foundation)
The new server-only Square Checkout adapter creates a fixed $60 reservation order, allows no tipping or shipping, validates the Sandbox-only link and independently retrieves the order and completed payment. A different payer may pay for the booked rider: the authoritative local booking-to-Square-order mapping, not buyer identity, establishes the deposit's linkage. No saved card consent follows from a link payment. The private SQLite intent journal stores only booking reference, idempotency key, provider identifiers, checkout URL and payment reference; no PAN, CVV or browser tokens.

The workflow is deliberately not mounted or bound to the remote staging Worker. Before linking it to booking confirmation, add an atomic coordinator check for current approved hold and exclusive payment channel (saved card OR hosted checkout); use immutable booking-derived references and idempotency keys; reconcile ambiguous creation without blind retry; validate late paid or duplicated order outcomes and enqueue verified refund/review obligations atomically. Extend payment source metadata and fee reconciliation for hosted-order verification instead of saved-card customer/reference verification. Test payment link lifecycle (including link reuse or deletion, expiration and payment discovery) against actual Square Sandbox; current adapter fails closed on unexpected URLs/orders/amounts. The same-order payment must be independently verified, not a client assertion or redirect. Owner-authorized contact and send flow are still outstanding. No customer-facing or admin route is enabled. No broad data access or live calls.

References:
- https://developer.squareup.com/reference/square/checkout-api/create-payment-link
- https://developer.squareup.com/docs/checkout-api/square-order-checkout
- https://developer.squareup.com/docs/checkout-api/optional-checkout-configurations
- https://developer.squareup.com/reference/square/objects/Order
- https://developer.squareup.com/reference/square/objects/Payment
