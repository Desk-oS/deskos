# Operating DeskOS

## Accounts

| What | Where |
|---|---|
| Code | GitHub `Desk-oS/deskos` (private) |
| Worker | Cloudflare account `674bb377…`, script `deskos`, `https://deskos.deskos.workers.dev` |
| Database | D1 `deskos` (`7a5aa3d0-2dc3-43a3-bf51-aa030f187caf`) |
| Owner console | `/admin` (password login, 12-hour session) |
| Mail | Gmail app password, lane `gm1` (`MAILBOXES` var) |

## Scoped Cloudflare tokens

| Token | Permissions | Used by |
|---|---|---|
| `deskos-ci-deploy` | Workers Scripts Write, D1 Write, Account Settings Read, Workers Tail Read | GitHub Actions (`CLOUDFLARE_API_TOKEN`) |
| `deskos-quota-reader` | Account Analytics Read | Read-only quota checks |

The account-wide token used for setup should be rotated or deleted once these work.

## Worker secrets

| Secret | Rule | Purpose |
|---|---|---|
| `DESKOS_ADMIN_TOKEN` | 24+ chars | API access header `X-DeskOS-Admin-Token` |
| `DESKOS_OWNER_PASSWORD` | 16+ chars | Console login |
| `DESKOS_LICENSE_SECRET` | 24+ chars | Signs licences, desk keys, sessions, unsubscribe links; encrypts AI keys. **Changing it logs every desk out and makes saved AI keys unreadable.** |
| `MAILBOX_GM1_USER` / `MAILBOX_GM1_PASS` | Gmail address / 16-char app password | Sending |
| `POSTAL_ADDRESS` | Real postal address | Required in cold email; outreach stays off without it |
| `WHOP_WEBHOOK_SECRET` | From Whop | Verifies webhooks; endpoint answers 503 without it |

Without the first three the Worker fails closed (`/health` 503, pages 503).

## Switches (`wrangler.toml` vars)

| Var | Default | Effect |
|---|---|---|
| `AUTO_HUNT` | on | One OpenStreetMap hunt per day, rotating desk × country |
| `AUTO_OUTREACH` | on | Queue first touches in the daily cycle (still needs `POSTAL_ADDRESS` and a mail lane) |
| `COLD_DAILY` | 12 | First touches queued per day (the lane also caps cold mail at 12/day) |
| `WHOP_URL_PRO` / `WHOP_PLAN_PRO` | empty | Pro checkout link / plan id filter for webhooks |
| `SUPPORT_WHATSAPP` | empty | Optional support number shown in mail |

## Daily rhythm

- **04:20 UTC** GitHub Actions `harvest.yml`: `harvest/harvest.py` reads every source in `worker/src/sources.json`, keeps open notices, writes them to D1 `notices` (INSERT OR IGNORE, per-source caps), records each source in `source_runs`, prunes closed notices, and stores `harvest_last` + `harvest_counts` in `settings`. Sources are fetched four at a time; slow national portals (eTenders ZA, PPIP Kenya) get 150 seconds and keep what arrived (newest days first). A failing source is recorded and skipped; the run fails only if no source works. `--only` runs keep the other sources' last results in the console. Console → Overview → Tender harvest shows each source. First load: run the workflow by hand with **backfill** ticked. `SAM_API_KEY` (free, from a SAM.gov account) adds US federal notices.
- **Right after the harvest** (same job, seconds) `press/press.py --live` posts one item: the oldest post queued in the console (Posting → *Queue for auto-post*), otherwise today's country spotlight (countries with 10+ open notices, rotating daily; real count, sources and the `/tenders/<cc>` link). A rail posts when its secret exists, it is not parked, and its *Posts a week* pace says it is due; it never gets the same item twice. State: D1 settings `press_ledger` and `press_last` (shown on the Posting tab). One failing rail never stops the others, but it turns the run red so GitHub emails the owner. Switch the whole press off with the repo variable `DESKOS_PRESS=off`. Test post: run *harvest* by hand with *skip harvest* ticked and *press* = `test`.

  | Rail | GitHub secret (variable) | Notes |
  |---|---|---|
  | Bluesky | `DESKOS_BSKY_ID`, `DESKOS_BSKY_PASS` (app password) | link card |
  | Mastodon | `DESKOS_MASTODON_TOKEN` (`DESKOS_MASTODON_INSTANCE`, default mastodon.social) | hashtags |
  | Nostr | `DESKOS_NOSTR_NSEC` | kind-1 note to 5 relays; ok if any relay accepts |
  | Discord | `DESKOS_DISCORD_WEBHOOK` | the DeskOS server channel |
  | Facebook page | `DESKOS_BUFFER_KEY` | Buffer account deskos@; posts at once (shareNow) |
  | Pinterest | `DESKOS_BUFFER_KEY` (`DESKOS_PINBOARD`, default the "Tender Intelligence" board `1121959394610546924`; `DESKOS_PIN_IMAGE`) | pin with a DeskOS card from `/press/pin-<n>.png` (`press/make_cards.py`), title and link to the country page. Buffer's channel data lists no boards, so the board id is set here |
  | Blogger | `DESKOS_BLOGGER_EMAIL` (the blog's post-by-email address; anyone holding it can post, so it is a secret) | desk-os.blogspot.com. The press queues an HTML post in the D1 outbox (kind `press`: transactional cap, no footer, no unsubscribe header) and the Worker's Gmail lane mails it within 20 minutes; the subject is the title. The next run reports a failed send. Spotlights list the 8 soonest-closing notices, each linked |
  | Tumblr | `DESKOS_TUMBLR_CONSUMER_KEY`, `_CONSUMER_SECRET`, `DESKOS_TUMBLR_TOKEN`, `_TOKEN_SECRET` | desk-os.tumblr.com, OAuth 1.0a text post with tags. The user token comes from a one-time authorisation: `python3 press/oauth1.py tumblr-start <state-file>` prints a link for the owner (logged in as desk-os) to allow; `tumblr-finish <state-file> '<address you landed on>'` prints the token pair |

  **Images (owner rule: every post on every rail carries one).** `press/mediakit.py` renders a card per post in the runner
  (Pillow, fonts in `press/fonts`): a *stat* card for country spotlights (the real count, sources and the soonest-closing
  notices) or a *headline* card for queued posts, in the shape each rail wants (wide 1200x630: Bluesky link card, Discord,
  blog header; square 1080: Mastodon, Nostr, Facebook, Tumblr; pin 1000x1500: Pinterest). Cards are stored in D1 `media`
  and served by the Worker at `/m/<id>.png` (immutable). If rendering or hosting fails, the post uses the static brand
  card `/press/card-<shape>.png` (`press/make_cards.py`) so it still ships with an image. Colours and wordmark come from
  `press/brand.json`, so the engine moves to another business by swapping that file.

  **Search.** Each spotlight carries an SEO title with the country, date, count and sources, a keyword-led description,
  and per-platform hashtags (Bluesky 2 as tag facets, Facebook 3, Pinterest 4, Mastodon 5 CamelCase, Nostr t-tags,
  Tumblr up to 20 tags). The blog post (Blogger, Tumblr caption) is a 500-900 word article: answer first, key facts,
  the 10 soonest notices, top buyers, how to use the list, and an FAQ, with dates, sources and links for answer engines.
  Forced test posts (`--force`) never move the cadence clock.

  Not automated, and why: DEV (needs an API key from Settings → Extensions), Reddit (API app approval; promo posts break subreddit rules), Medium (no new API tokens), Quora (no API), itch.io (read-only API), X (owner rule). Buffer's Mastodon channel is left unused so Mastodon never gets a post twice.
- **05:00 UTC** daily cycle: each tender desk gets up to 10 (free, one region, own country first) or 40 (Pro: chosen regions, sources and keywords) new notices by one INSERT … SELECT from `notices`; if the harvest is older than 36 h, the World Bank API is used instead (one request per region, cached for the day) → Pro scoring with each buyer's own key (max 15 desks) → Pro digests → one OSM hunt → first touches → licence expiry → pruning.
- **Award leads** (`harvest/awards.py`, in the daily harvest job): World Bank award notices for 18 countries go into `awards` / `award_bids` and the Award Radar pages. Each local firm named as a bidder becomes a `wb_award` lead. Its email is, in order: the address the firm gave in its own bid, printed next to its name in the notice (`note.h = notice`, about 12% of firms); an OpenStreetMap listing (Nominatim, 1 request a second); its own website, guessed from its name and accepted only if the homepage shows the firm's name and country as visible text (`note.h = guess`); then a web search. Run addresses in notices are trimmed (`tidy_email`); government and World Bank addresses are dropped. Firms with no address stay `no_email` and appear in the console's LinkedIn list. The first email names the tender and never mentions a rejection; the send queue still skips duplicates, do-not-contact entries and domains without mail servers.
- **Every 20 minutes** the outbox drains within lane caps (Gmail: 12 cold, 40 transactional per day, 10 per hour).
- If Gmail pushes back (quota, auth), the lane pauses itself and the console Mail tab shows why; press **Resume**.

## Whop setup (when ready)

1. Create a DeskOS Pro product in Whop ($19/month; prices in worker/src/catalog.js) and copy its checkout URL to `WHOP_URL_PRO`, its plan id to `WHOP_PLAN_PRO`.
2. Webhook URL: `https://deskos.deskos.workers.dev/hook/whop`, events: payment succeeded, membership valid/invalid, refund, dispute.
3. Put the webhook secret in `WHOP_WEBHOOK_SECRET`.

Buyers are matched by email to their desk; a buyer without a desk gets Pro as soon as they create one.

## Data rights

- Unsubscribe links add the address to DNC and mail suppression immediately.
- Desk deletion from the console removes the desk and its signals.
- `/api/export` (console) downloads a JSON backup; AI keys stay encrypted in it.
