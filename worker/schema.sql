-- Bidfold D1 schema. Applied by CI on every deploy (idempotent); the Worker never runs DDL.
CREATE TABLE IF NOT EXISTS units (
  unit_id TEXT PRIMARY KEY,
  firm_name TEXT NOT NULL,
  email TEXT NOT NULL,
  desk TEXT NOT NULL,
  country_code TEXT NOT NULL,
  region TEXT NOT NULL,
  city TEXT NOT NULL DEFAULT '',
  plan TEXT NOT NULL DEFAULT 'free',
  licence_key TEXT NOT NULL DEFAULT '',
  licence_expires TEXT NOT NULL DEFAULT '',
  access_ver INTEGER NOT NULL DEFAULT 1,
  assets TEXT NOT NULL DEFAULT '',
  keywords TEXT NOT NULL DEFAULT '',
  ai_provider TEXT NOT NULL DEFAULT '',
  ai_key_sealed TEXT NOT NULL DEFAULT '',
  digest_on INTEGER NOT NULL DEFAULT 1,
  suspended INTEGER NOT NULL DEFAULT 0,
  source TEXT NOT NULL DEFAULT 'owner',
  last_seen TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_units_email ON units(email);
CREATE UNIQUE INDEX IF NOT EXISTS idx_units_email_desk_unique ON units(email, desk);
CREATE INDEX IF NOT EXISTS idx_units_desk ON units(desk, suspended);

CREATE TABLE IF NOT EXISTS signals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  unit_id TEXT NOT NULL,
  source TEXT NOT NULL,
  ext_id TEXT NOT NULL,
  title TEXT NOT NULL,
  org TEXT NOT NULL DEFAULT '',
  country TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL DEFAULT '',
  deadline TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL DEFAULT '',
  contact TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  score INTEGER,
  score_why TEXT NOT NULL DEFAULT '',
  next_step TEXT NOT NULL DEFAULT '',
  scored_by TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'new',
  created_at TEXT NOT NULL,
  UNIQUE(unit_id, source, ext_id)
);
CREATE INDEX IF NOT EXISTS idx_signals_unit ON signals(unit_id, created_at);

CREATE TABLE IF NOT EXISTS feed_cache (k TEXT PRIMARY KEY, v TEXT NOT NULL, fetched_at TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS leads (
  lead_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  website TEXT NOT NULL DEFAULT '',
  desk TEXT NOT NULL,
  country_code TEXT NOT NULL,
  city TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL,
  source_url TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'new',
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_leads_status ON leads(status, created_at);
CREATE INDEX IF NOT EXISTS idx_leads_email ON leads(email);

CREATE TABLE IF NOT EXISTS dnc (entry TEXT PRIMARY KEY, reason TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS webhooks (webhook_id TEXT PRIMARY KEY, unit_id TEXT NOT NULL DEFAULT '', event TEXT NOT NULL DEFAULT '', processed_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS audit (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, event TEXT NOT NULL, unit_id TEXT NOT NULL DEFAULT '', detail TEXT NOT NULL DEFAULT '');
CREATE INDEX IF NOT EXISTS idx_audit_at ON audit(at);
CREATE TABLE IF NOT EXISTS settings (k TEXT PRIMARY KEY, v TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS meter (day TEXT NOT NULL, k TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, k)) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS rails (rail TEXT PRIMARY KEY, label TEXT NOT NULL, handle TEXT NOT NULL DEFAULT '', per_week INTEGER NOT NULL DEFAULT 3, parked INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS content (
  item_id TEXT PRIMARY KEY,
  desk TEXT NOT NULL DEFAULT '',
  channels TEXT NOT NULL DEFAULT '',
  headline TEXT NOT NULL,
  body TEXT NOT NULL,
  cta_url TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft',
  posted_at TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

-- mail (src/mail.js)
CREATE TABLE IF NOT EXISTS outbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT, to_email TEXT NOT NULL, cc_email TEXT NOT NULL DEFAULT '', subject TEXT NOT NULL, body TEXT NOT NULL,
  kind TEXT NOT NULL, ref TEXT, status TEXT NOT NULL DEFAULT 'queued', lane TEXT, attempts INTEGER NOT NULL DEFAULT 0,
  error TEXT, message_id TEXT, created_at TEXT NOT NULL, sent_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_outbox_status ON outbox(status, id);
CREATE INDEX IF NOT EXISTS idx_outbox_lane_sent ON outbox(lane, sent_at);
CREATE INDEX IF NOT EXISTS idx_outbox_to ON outbox(to_email, kind);
CREATE TABLE IF NOT EXISTS mail_suppress (email TEXT PRIMARY KEY, reason TEXT, at TEXT);
CREATE TABLE IF NOT EXISTS mail_kv (k TEXT PRIMARY KEY, v TEXT);

-- posting rails: platforms only, no handles until Bidfold has its own accounts
INSERT OR IGNORE INTO rails (rail, label) VALUES
  ('linkedin', 'LinkedIn page'), ('x', 'X'), ('facebook', 'Facebook page'), ('instagram', 'Instagram'),
  ('threads', 'Threads'), ('bsky', 'Bluesky'), ('mastodon', 'Mastodon'), ('youtube', 'YouTube'),
  ('tiktok', 'TikTok'), ('pinterest', 'Pinterest'), ('devto', 'DEV Community'), ('gbp', 'Google Business Profile');
-- rails the press (press/press.py) publishes to or reports on; per_week is the press cadence, editable in the console
INSERT OR IGNORE INTO rails (rail, label, per_week) VALUES
  ('nostr', 'Nostr', 7), ('discord', 'Discord (Bidfold server)', 7), ('tumblr', 'Tumblr', 3), ('reddit', 'Reddit', 3),
  ('medium', 'Medium', 3), ('quora', 'Quora', 3), ('itch', 'itch.io', 3), ('blogger', 'Blogger (desk-os.blogspot.com)', 3);

-- press images (press/mediakit.py renders them in the runner; served at /m/<id>.png). base64 in parts so each
-- statement stays well under D1's statement-size limit; kept, because blog posts and pins link to them for good
CREATE TABLE IF NOT EXISTS media (id TEXT NOT NULL, part INTEGER NOT NULL, mime TEXT NOT NULL, data TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY (id, part));

-- shop (src/shop.js): paid orders for services and the pack, their deliverables, and Monday-email subscribers
CREATE TABLE IF NOT EXISTS orders (
  order_id TEXT PRIMARY KEY,
  product TEXT NOT NULL,
  email TEXT NOT NULL,
  unit_id TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'paid',
  intake TEXT NOT NULL DEFAULT '',
  whop_ref TEXT,
  paid_until TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  delivered_at TEXT NOT NULL DEFAULT ''
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_ref ON orders(whop_ref);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status, created_at);
CREATE INDEX IF NOT EXISTS idx_orders_email ON orders(email, product);
-- Signed-webhook identity links let ID-only membership updates find the original customer.
-- These are purchase/security records, not desk profile data; they survive desk deletion with orders.
CREATE TABLE IF NOT EXISTS whop_identities (
  identity_id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  email TEXT NOT NULL,
  product TEXT NOT NULL DEFAULT '',
  unit_id TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_whop_identities_email ON whop_identities(email, product);
-- Financial reversal state is separate from membership access. Pending/open events never revoke a desk.
CREATE TABLE IF NOT EXISTS payment_reversals (
  reversal_id TEXT PRIMARY KEY,
  payment_id TEXT NOT NULL DEFAULT '',
  order_id TEXT NOT NULL DEFAULT '',
  product TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT '',
  final INTEGER NOT NULL DEFAULT 0,
  amount REAL,
  currency TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_payment_reversals_payment ON payment_reversals(payment_id);
CREATE INDEX IF NOT EXISTS idx_payment_reversals_order ON payment_reversals(order_id, final);
CREATE TABLE IF NOT EXISTS deliverables (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_deliverables_order ON deliverables(order_id, id);
CREATE TABLE IF NOT EXISTS subscribers (
  email TEXT PRIMARY KEY,
  country_code TEXT NOT NULL,
  keywords TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  last_sent TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  confirmed_at TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_subscribers_due ON subscribers(status, last_sent);

-- tender intelligence (harvest/harvest.py fills these once a day from its configured public sources; the Worker only reads them)
-- region is one of AFRICA, MENA, EUROPE, SOUTH_ASIA, EAST_ASIA_PACIFIC, LATAM, NORTH_AMERICA, GLOBAL (multi-country).
CREATE TABLE IF NOT EXISTS notices (
  cc TEXT NOT NULL DEFAULT '',
  deadline TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL,
  ext_id TEXT NOT NULL,
  title TEXT NOT NULL,
  org TEXT NOT NULL DEFAULT '',
  country TEXT NOT NULL DEFAULT '',
  region TEXT NOT NULL DEFAULT 'GLOBAL',
  kind TEXT NOT NULL DEFAULT '',
  method TEXT NOT NULL DEFAULT '',
  published TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL DEFAULT '',
  contact TEXT NOT NULL DEFAULT '',
  value TEXT NOT NULL DEFAULT '',
  added TEXT NOT NULL,
  PRIMARY KEY (cc, deadline, source, ext_id)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_notices_region_added ON notices(region, added);
CREATE TABLE IF NOT EXISTS source_runs (
  source TEXT PRIMARY KEY, last_run TEXT NOT NULL DEFAULT '', last_ok TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT '',
  fetched INTEGER NOT NULL DEFAULT 0, added INTEGER NOT NULL DEFAULT 0, error TEXT NOT NULL DEFAULT ''
);
-- a desk's source choice (Pro). No row, or an empty list, means every source.
CREATE TABLE IF NOT EXISTS unit_sources (unit_id TEXT PRIMARY KEY, sources TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL DEFAULT '');

-- Award Radar (harvest/awards.py): World Bank Contract Award notices for Southern and East Africa,
-- and every bidder each notice names (awarded, evaluated, rejected with the published reason).
CREATE TABLE IF NOT EXISTS awards (
  notice_id TEXT PRIMARY KEY, cc TEXT NOT NULL DEFAULT '', country TEXT NOT NULL DEFAULT '', title TEXT NOT NULL, project TEXT NOT NULL DEFAULT '',
  method TEXT NOT NULL DEFAULT '', grp TEXT NOT NULL DEFAULT '', day TEXT NOT NULL DEFAULT '', bidders INTEGER NOT NULL DEFAULT 0,
  winner TEXT NOT NULL DEFAULT '', winner_cc TEXT NOT NULL DEFAULT '', currency TEXT NOT NULL DEFAULT '', amount REAL,
  rejected INTEGER NOT NULL DEFAULT 0, admin_rejected INTEGER NOT NULL DEFAULT 0, foreign_win INTEGER NOT NULL DEFAULT 0,
  url TEXT NOT NULL DEFAULT '', added TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_awards_cc_day ON awards(cc, day);
CREATE TABLE IF NOT EXISTS award_bids (
  notice_id TEXT NOT NULL, firm_id TEXT NOT NULL, firm TEXT NOT NULL, firm_cc TEXT NOT NULL DEFAULT '', firm_country TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', currency TEXT NOT NULL DEFAULT '', amount REAL, org INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (notice_id, firm_id)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_award_bids_firm ON award_bids(firm_id);

-- Customer-owned tender source keys (BYOK, 2026-12-02). One row per desk per source; the key is sealed with
-- DESKOS_LICENSE_SECRET (AES-GCM) and is never returned to a page. `extra` holds the compatible feed URL
-- or JSON feed configuration for a customer's own OCDS/JSON portal.
CREATE TABLE IF NOT EXISTS unit_source_keys (
  unit_id TEXT NOT NULL, source TEXT NOT NULL, key_sealed TEXT NOT NULL DEFAULT '', extra TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT '', PRIMARY KEY (unit_id, source)
) WITHOUT ROWID;
