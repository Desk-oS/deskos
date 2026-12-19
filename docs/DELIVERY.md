# Delivering paid files

## Current Bidfold Worker route

The current Tender Readiness Pack is **not** delivered through a public Whop CDN URL. `scripts/build_pack.py` embeds the four Office files as base64 in `worker/src/packfiles.js`. The Worker serves those bytes in two ways:

1. **Pro and higher desks:** `/os/<desk>/pack/<file>` requires the normal authenticated desk cookie and the `readiness_pack` entitlement. Responses are `private, no-store`.
2. **Legacy download orders:** `/order/<order>/file/<file>?t=<token>` requires the order’s signed bearer token, a `download` product, and an order that is not cancelled or refunded. A final reversal closes the matched one-time order and therefore its file route. The link is a bearer capability: forwarding it before closure forwards access; it is not per-session identity authorization.

The files under `products/` are legacy source artefacts. They are not automatically deployed or served by the Worker. Rebuild and review the current embedded pack with `scripts/build_pack.py`, then run the Worker tests; do not assume that editing a file under `products/` changes what buyers receive.

Human memos, Bid Checks, setup and review calls are separate operator-fulfilled services. A PDF worksheet in `products/packs/` is not evidence that one of those services was performed.

## Legacy Whop private-experience note

An older delivery route used a private Whop experience containing links to files uploaded with public visibility. That route must not be treated as access control:

- A stable public CDN URL remains fetchable by anyone who obtains it, including someone to whom a buyer forwards it.
- Hiding the link inside a private experience is obscurity, not authorization.
- A private upload’s expiring signed URL is not a durable post link.

Do not use that legacy public-URL pattern for new paid delivery. If old posts still exist, replace them with a Whop dashboard file attachment or an edge/app route that authorizes the caller and obtains a fresh signed URL, then remove the public links. Verify the current Whop API capabilities before relying on this historical note; the Worker route above is the repository’s implemented behavior.
