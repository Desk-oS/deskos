# Quota budget

Target: Bidfold uses **at most 20% of each free allowance** at full tilt. Email volume is set by the Gmail lane caps.

Measured with `worker/tests/quota-measure.mjs` (100 desks, 20 on Pro, 60 OSM results, mail queued):

| Unit of work | D1 statements | Rows written | Subrequests |
|---|---|---|---|
| Daily cycle | 234 | 109 | 19 (+ up to 15 AI calls, + 2 mirror fallbacks) |
| Outbox tick with mail | 25 | 20 | 1 SMTP connection |
| Outbox tick, empty | 3 | 0 | 0 |
| Sign-up | 17 | 6 | 0 |
| Landing, guides, sample, static | 0 | 0 | 0 (sample: 1 cached feed read) |

## Worst day under the hard caps

| Resource | Free allowance | Ceiling by caps | Share |
|---|---|---|---|
| Worker requests | 100,000/day | 73 cron + traffic; caps hold write paths low | < 5% for < 4k visits/day |
| Subrequests per invocation | 50 | Daily cycle 0 feed (≤ 7 WB only when the harvest is stale) + 3 OSM + 12 MX + 15 AI ≤ 37 | 74% of the per-call limit, by design under 50 |
| D1 rows written | 100,000/day | ~110 cycle + 60 sign-ups × 6 + 52 mails × 3 + 300 AI × 2 + meters ≈ 1,500 | ~1.5% |
| D1 rows written (harvest) | 100,000/day | ~1,200 new notices × 2 (row + region index) + the same again pruned ≈ 5,000; one-time backfill ≈ 15,000 | ~5% daily, ~15% on the backfill day |
| D1 rows read | 5,000,000/day | desk delivery scans ~1 day of its regions' notices (≤ ~1,500 rows) per desk: 500 desks ≈ 0.75M; country pages ~80 rows a view | ≤ 15% at 500 desks |
| D1 storage | 5 GB | Signals pruned to 25/200/1,000/5,000 by tier, feed cache 3 days, meters 40 days, audit 120 days, mail bodies 60 days, mail rows 1 year. Completed webhook/payment markers, orders, deliverables, identities and reversals are intentionally retained | Monitor actual D1 storage; local mocks do not prove the historical ≪1% estimate |
| GitHub Actions | 2,000 min/month | ~2 min per push to main + one daily harvest of ~4 min (Kenya's portal is slow) | ~130 min/month, ~4–5 billable min/day |
| Gmail | ~500/day | 12 cold + 40 transactional/day, 10/hour | ~10% |

## Hard caps (in `src/index.js` `CAPS`)

Sign-ups 60/day and 5/IP; lost-link 5/IP; manual hunts 3/day; AI calls 300/day and 20/desk; digests 40/day;
cron scoring 15 desks; manual signal adds 50/desk/day; fresh links 3/desk/day; console login failures 10/IP/day.

Read live usage with the `deskos-quota-reader` token (Account Analytics Read) via the GraphQL analytics API.

**Retention exception:** completed replay/idempotency markers and financial/identity history are not time-pruned. Recheck the 20% storage target against real D1 metrics before deployment and as those records grow; a local row-count estimate is not production storage evidence.
