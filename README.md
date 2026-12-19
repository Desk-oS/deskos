# Bidfold

Working desks for three trades: customs/freight/IP, DMC and safari, and tender/ESG firms.
Live target: **https://deskos.bidfold.workers.dev** (one Cloudflare Worker + D1).

## What is real (and what is not)

| Part | Status |
|---|---|
| 30 calculators (10 per desk), browser and Excel | Real formulas, shown beside every result. Estimates, not advice. |
| Tender desk feed | Real: open notices from 13 public sources (World Bank, UNGM, UNDP, EBRD, TED, Find a Tender, Contracts Finder, eTenders ZA, PPIP Kenya, CanadaBuys, AusTender, GETS NZ, SECOP II Colombia; SAM.gov once `SAM_API_KEY` is set), harvested once a day into D1 by `harvest/harvest.py`. Contract awards and closed notices are left out. Free follows one region; paid packages choose regions and sources. If the harvest is over 36 h old the Worker falls back to the live World Bank API. Public list: `/sources`. |
| Customs and DMC feeds | **None yet.** The desk says so; the customer logs their own signals. |
| AI scoring | Only with the buyer's own Gemini / Groq / OpenRouter key, stored encrypted (AES-GCM). Bidfold has no model of its own. |
| Leads | OpenStreetMap listings only (name, city, email as listed). Automatic and manual hunts are capped. |
| Cold email | Truthful first touch offering the free desk, with unsubscribe link and postal address. It requires the outreach switch, `POSTAL_ADDRESS`, and a mail lane. |
| Press | `press/press.py`, right after the daily harvest: a post the owner queued in the console, otherwise a country spotlight with real open-notice counts and sources. Each rail starts only when its key is configured. |
| Packages | Free `$0`, Pro `$49/month`, Bid Desk `$190/month`, Complete `$399/month`. Checkout and plan/variant IDs are configured through Whop; legacy one-off products remain resolvable for old orders but are not offered as new sales. |

The previous DeskOS (fabricated signals, firms, telemetry) is archived and was **not** imported.

## Layout

```
worker/
  src/index.js        router, auth, Whop webhooks, daily cycle, owner and desk APIs
  src/calc.js         safe expression engine (no eval) shared by Worker and browser
  src/calculators.json the 30 instruments
  src/feeds.js        notice reads, desk delivery, World Bank fallback
  src/hunt.js         OpenStreetMap leads
  src/countries.json  217 economies → 7 regions
  src/sources.json    tender sources shared with the harvester
  src/ai.js           BYOK scoring
  src/outreach.js     first touches and desk-link mail
  src/mail.js         Gmail SMTP lanes + outbox
  src/pdf.js          guide PDFs
  src/pages.js        HTML
  src/client.js       browser apps (served via toString)
  schema.sql          idempotent schema
  seed-content.sql    honest post drafts
  assets/files/       Excel workbooks (served by Workers static assets)
  tests/              node:test suite on a node:sqlite D1 stand-in,
                      real-browser check, and quota measure
harvest/              daily tender and award harvests + offline fixtures
press/                daily publishing + offline tests
products/             source files and generators for downloadable artefacts
scripts/              workbook and pack builders
docs/                 operations, delivery and quota notes
```

## Develop

Node 22+.

```
cd worker
npm test
npx wrangler deploy --dry-run --outdir .bundle
node tests/browser-check.mjs .bundle/index.js   # needs Playwright + Chromium
node tests/quota-measure.mjs
```

CI (`.github/workflows/ci.yml`) runs tests and a bundle guard on every push. On `main` it applies the schema/seeds, deploys with the scoped CI token, and smokes the live health endpoint. See `docs/OPERATIONS.md` for secrets and switches. Do not push to `main` accidentally: that branch deploys.
