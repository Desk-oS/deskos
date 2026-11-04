# DeskOS

Working desks for three trades: customs/freight/IP, DMC and safari, and tender/ESG firms.
Live at **https://deskos.deskos.workers.dev** (one Cloudflare Worker + D1, free tier).

## What is real (and what is not)

| Part | Status |
|---|---|
| 30 calculators (10 per desk), browser and Excel | Real formulas, shown beside every result. Estimates, not advice. |
| Tender desk feed | Real: open notices from 13 public sources (World Bank, UNGM, UNDP, EBRD, TED, Find a Tender, Contracts Finder, eTenders ZA, PPIP Kenya, CanadaBuys, AusTender, GETS NZ, SECOP II Colombia; SAM.gov once `SAM_API_KEY` is set), harvested once a day into D1 by `harvest/harvest.py`. Contract awards and closed notices left out; no personal contact details stored. Users choose regions (free: one; Pro: any) and sources (Pro). If the harvest is over 36 h old the Worker falls back to the live World Bank API. Public list: `/sources`. |
| Customs and DMC feeds | **None yet.** The desk says so; the owner of the desk logs their own signals. |
| AI scoring | Only with the buyer's own Gemini / Groq / OpenRouter key, stored encrypted (AES-GCM). DeskOS has no model. |
| Leads | OpenStreetMap listings only (name, city, email as listed). One hunt per day. |
| Cold email | Truthful first touch offering the free desk, with unsubscribe link and postal address. Stays off until `POSTAL_ADDRESS` is set. |
| Press | `press/press.py`, right after the daily harvest: one post a day on the company accounts (Bluesky, Mastodon, Nostr, the DeskOS Discord, Facebook and Pinterest via Buffer, the desk-os Blogger blog by post-by-email through the Worker's outbox, Tumblr). A post the owner queued in the console, otherwise a country spotlight with the real open-notice count and sources. Public posts on our own accounts only; each rail starts when its key is a GitHub secret. DEV, Reddit, Medium, Quora and itch.io wait (reasons in the console). |
| Pro | Whop checkout. Not open until `WHOP_URL_PRO` and `WHOP_WEBHOOK_SECRET` are set. |

The previous DeskOS (fabricated signals, firms, telemetry) is archived and was **not** imported.

## Layout

```
worker/
  src/index.js        router, auth, Whop webhook, daily cycle, owner and desk APIs
  src/calc.js         safe expression engine (no eval) shared by Worker and browser
  src/calculators.json the 30 instruments
  src/feeds.js        notice reads, desk delivery, World Bank fallback   src/hunt.js  OpenStreetMap leads
  src/countries.json  217 economies → 7 regions  src/sources.json  the tender sources (shared with the harvester)
  src/ai.js           BYOK scoring              src/outreach.js  first touches, desk-link mail
  src/mail.js         Gmail SMTP lanes + outbox src/pdf.js       guide PDFs
  src/pages.js        HTML                      src/client.js    browser apps (served via toString)
  schema.sql          idempotent schema         seed-content.sql three honest post drafts
  assets/files/       Excel workbooks (served by Workers static assets)
  tests/              node:test suite on a node:sqlite D1 stand-in, real-browser check, quota measure
harvest/harvest.py   daily tender harvest (stdlib Python; GitHub Actions harvest.yml, 04:20 UTC)
harvest/test_harvest.py  offline fixtures for every source parser
press/press.py       daily post on the company accounts (after the harvest)   press/test_press.py  offline tests
scripts/build_workbooks.py   rebuilds the xlsx files
docs/OPERATIONS.md   docs/QUOTA.md
```

## Develop

Node 22+.

```
cd worker
npm test                                    # 38 tests
npx wrangler deploy --dry-run --outdir .bundle
node tests/browser-check.mjs .bundle/index.js   # needs Playwright + Chromium
node tests/quota-measure.mjs
```

CI (`.github/workflows/ci.yml`) runs tests and a bundle guard on every push; on `main` it applies the schema
and deploys with the scoped `deskos-ci-deploy` token. See `docs/OPERATIONS.md` for secrets and switches.
