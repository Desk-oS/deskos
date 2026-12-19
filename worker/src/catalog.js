// Bidfold catalog: regions, desks and plans. Everything here describes what the code actually does.
import CALCS from "./calculators.json" with { type: "json" };
import COUNTRIES from "./countries.json" with { type: "json" };
import SOURCES from "./sources.json" with { type: "json" };

export const VERSION = "2.0.0";

// One brand, one company. Bidfold is the product; Coldcode SI Labs (Harare, Zimbabwe) is the company behind it.
export const BRAND = { name: "Bidfold", company: "Coldcode SI Labs", city: "Harare", country: "Zimbabwe",
  address: "Coldcode SI Labs, Harare, Zimbabwe", support: "bidfold@atomicmail.io" };

// Seven regions plus GLOBAL (notices that cover several countries). Every economy in countries.json belongs to one.
const REGION_LABELS = {
  AFRICA: "Sub-Saharan Africa",
  MENA: "Middle East and North Africa",
  EUROPE: "Europe and Central Asia",
  SOUTH_ASIA: "South Asia",
  EAST_ASIA_PACIFIC: "East Asia and Pacific",
  LATAM: "Latin America and the Caribbean",
  NORTH_AMERICA: "North America",
  GLOBAL: "Multi-country and global",
};
export const REGION_IDS = Object.keys(REGION_LABELS);
export const REGIONS = Object.fromEntries(REGION_IDS.map((id) => [id, { label: REGION_LABELS[id], countries: {} }]));
for (const c of [...COUNTRIES].sort((x, y) => x.name.localeCompare(y.name))) REGIONS[c.region].countries[c.cc] = c.name;
const CC_REGION = Object.fromEntries(COUNTRIES.map((c) => [c.cc, c.region]));
export const COUNTRY_COUNT = COUNTRIES.length;

export function regionOf(cc) {
  return CC_REGION[String(cc || "").toUpperCase()] || "";
}
export function countryName(cc) {
  const reg = regionOf(cc);
  return reg ? REGIONS[reg].countries[String(cc).toUpperCase()] : cc;
}
export function regionLabel(id) {
  return REGION_LABELS[id] || id;
}

// The public tender sources the harvester reads (harvest/harvest.py). One list for code and pages.
export { SOURCES };
export const SOURCE_IDS = SOURCES.map((s) => s.id);
// Sources that need a key (SAM.gov) are left out of the public count until the harvester has a key for them.
export const LIVE_SOURCES = SOURCES.filter((s) => !s.needs_key);
export const SOURCE_COUNT = LIVE_SOURCES.length;
export function sourceShort(id) {
  const s = SOURCES.find((x) => x.id === id);
  return s ? s.short : id === "manual" ? "Added by you" : id;
}
// Asked for and checked, but not readable without a browser or a login today. Shown on /sources so nobody has to guess.
export const SOURCES_NOT_YET = [
  ["African Development Bank", "its procurement pages sit behind a bot challenge"],
  ["Asian Development Bank", "notices only render in a browser"],
  ["Inter-American Development Bank", "notices only render in a browser"],
  ["Ghana (GHANEPS)", "search needs a form session"],
  ["Uganda (eGP)", "notices only render in a browser"],
];

// What each plan reads from the shared notice table. Every paid package chooses regions and sources.
export const FEED = {
  free: { regions: 1, per_day: 10, sources: 0 },
  pro: { regions: REGION_IDS.length, per_day: 40, sources: "choose" },
  bid_desk: { regions: REGION_IDS.length, per_day: 80, sources: "choose" },
  complete: { regions: REGION_IDS.length, per_day: 120, sources: "choose" },
};
// How much a desk may keep in its signals list, and what each package is allowed to open.
export const SIGNAL_LIMIT = { free: 25, pro: 200, bid_desk: 1000, complete: 5000 };
export const PLAN_RANK = { free: 0, pro: 1, bid_desk: 2, complete: 3 };
export function atLeast(plan, need) {
  // Unknown plans and ranks fail closed; treating either as zero could grant a paid feature.
  if (!Object.hasOwn(PLAN_RANK, plan) || !Object.hasOwn(PLAN_RANK, need)) return false;
  return PLAN_RANK[plan] >= PLAN_RANK[need];
}
// What a package opens. One table, used by the pages, the desk API and the cron.
export const ENTITLEMENTS = {
  regions_all: "pro", sources_choose: "pro", keyword_sources: "pro", awards_year: "pro", subcontract_radar: "pro",
  readiness_pack: "pro", digest: "pro", auto_score: "pro", csv_export: "pro", byok_sources: "pro",
  // Human desk services are fulfilled by the operator after intake; the Worker does not
  // automate them. No monthly allowance is enforced by this access-control map.
  human_bid_desk_service: "bid_desk",
  human_complete_service: "complete",
};
export function can(plan, what) {
  const need = ENTITLEMENTS[what];
  return need ? atLeast(plan, need) : false;
}
// Operator fulfillment reference only (0 = not included); no endpoint reads or enforces these values.
export const ALLOWANCE = { memo: { free: 0, pro: 0, bid_desk: 1, complete: 6 }, bid_check: { free: 0, pro: 0, bid_desk: 1, complete: 6 } };

// feed: what arrives in the desk automatically. Only the tender desk has a real public feed today.
export const DESKS = {
  customs_ip: {
    id: "customs_ip",
    name: "Customs, freight and IP desk",
    audience: "clearing agents, freight forwarders, bonded warehouses and trademark practices",
    examples: ["landed duty and VAT", "demurrage exposure", "opposition deadline countdowns"],
    feed: null,
    feed_note: "There is no automatic feed for this desk yet. Log customs notices, tariff changes or gazette items you come across, and your own AI key can score them against your assets.",
    calculators: CALCS.customs_ip,
  },
  dmc_b2b: {
    id: "dmc_b2b",
    name: "DMC and safari trade desk",
    audience: "destination management companies, safari outfitters and inbound tour operators",
    examples: ["margin after operator commission", "charter seat cost and payload", "park fee and levy totals"],
    feed: null,
    feed_note: "There is no automatic feed for this desk yet. Log partner enquiries and trade leads you receive, and your own AI key can score them against your products.",
    calculators: CALCS.dmc_b2b,
  },
  tender_esg: {
    id: "tender_esg",
    name: "Tender and donor ESG desk",
    audience: "engineering, environmental and social, and donor advisory firms",
    examples: ["bill of quantities stress tests", "QCBS score simulation", "liquidated damages exposure"],
    feed: "tenders",
    feed_note: "Open tenders from every live public source (World Bank, UN agencies, UNDP, EBRD, the EU's TED, and national portals in the UK, South Africa, Kenya, Canada, Australia, New Zealand and Colombia), read once a day. The free desk follows one region, your own country first; every paid package follows the regions and sources you choose. Contract awards are left out of the tender feed.",
    calculators: CALCS.tender_esg,
  },
};

// Four packages, priced for what the product does today. All-in-one is Bidfold Complete: every feature, no exceptions.
export const PLANS = {
  free: {
    id: "free",
    name: "Bidfold Free",
    price: "$0",
    features: [
      "All 30 working calculators for your trade, in the browser and as an Excel workbook",
      "Tender desk: open tenders from every live source for one region, your own country first, up to 10 new a day",
      "Award Radar: who won public contracts in your country in the last 30 days, at what price, against how many bidders",
      "A signals list you fill yourself (up to 25 kept)",
      "Score signals with your own Gemini, Groq or OpenRouter key, 10 at a time",
      "The Monday tender email for your country",
    ],
  },
  pro: {
    id: "pro",
    name: "Bidfold Pro",
    price: "$49 a month",
    features: [
      "Everything in Free, with up to 200 signals kept",
      "Tender desk: every region you choose, the sources you choose and your keywords, up to 40 new a day",
      "Award Radar for 18 countries and a full year: sector search, the price range of the evaluated bids, and the subcontract radar (firms from abroad that just won in your country)",
      "The Tender Readiness Pack included: compliance matrix, submission planner, key-expert CV template, technical proposal skeleton",
      "Automatic daily scoring of new signals with your own AI key, a daily digest email, and CSV export",
      "Your own API keys for key-gated sources such as SAM.gov, kept sealed in your desk",
    ],
  },
  bid_desk: {
    id: "bid_desk",
    name: "Bidfold Bid Desk",
    price: "$190 a month",
    features: [
      "Everything in Pro, with up to 1,000 signals kept and up to 80 new notices a day",
      "One Bid / No-Bid Memo a month on the tender you choose",
      "One Bid Check a month: a person reads your bid pack before you submit",
      "One written sector/country award summary a month, prepared by a person from available award records. Bidfold does not know why a bid was rejected unless the buyer publishes it.",
      "A 45-minute onboarding call arranged by email in your first week; priority answers are requested by email, not a separate chat channel",
    ],
  },
  complete: {
    id: "complete",
    name: "Bidfold Complete",
    price: "$399 a month",
    features: [
      "Every software feature, every desk and every configured region/source in one package; human work is arranged by email after intake",
      "Up to six Bid / No-Bid Memos and six Bid Checks a month, requested through intake and delivered by a person; this is an agreed service allowance, not an automated quota",
      "Up to 5,000 signals kept and up to 120 new notices a day, across all three desks",
      "Sealed customer keys for SAM.gov and a compatible OCDS/JSON feed you supply. Bidfold does not connect to arbitrary portals that lack a compatible feed",
      "A quarterly strategy call arranged by email, with support through the channels listed in the guide",
    ],
  },
};

// Everything Bidfold sells. Checkout is Whop: WHOP_URL_<ENV> is the checkout link, WHOP_PLAN_<ENV> the plan id(s).
// kind: plan = self-serve subscription; service = a person delivers it; download = files at once.
// sell: false keeps a legacy product resolvable for old members without selling it again on the site.
export const PRODUCTS = {
  free: {
    id: "free", env: "FREE", kind: "plan", billing: "none", usd: 0, price: "$0", name: "Bidfold Free", sell: false,
    feeling: "Start here. Every calculator, the open tenders and the award prices, no card.",
    who: "Any small firm that bids or quotes and wants to stop doing the sums at midnight.",
    gets: PLANS.free.features,
    when: "At once: your desk link arrives by email.",
    promise: "No card, no trial clock. The paid packages add regions, depth and a person.",
    path: "/start",
  },
  pro: {
    id: "pro", env: "PRO", kind: "plan", billing: "renewal", usd: 49, price: "$49 a month", name: "Bidfold Pro",
    feeling: "Stop pricing blind. See who won, at what price, before you set yours.",
    who: "Small consulting firms and suppliers that bid on public and donor-funded work and want award prices, more regions and a daily email.",
    gets: PLANS.pro.features,
    when: "At once: your desk upgrades the moment Whop confirms payment.",
    promise: "Cancel in Whop. Cancel-at-period-end keeps access until the paid period ends; a past-due membership scheduled for cancellation ends immediately. Other cancellations and expiry follow Whop’s membership state.",
  },
  bid_desk: {
    id: "bid_desk", env: "BID_DESK", kind: "plan", billing: "renewal", usd: 190, price: "$190 a month", name: "Bidfold Bid Desk",
    feeling: "A second pair of experienced eyes on every bid that matters, for less than one lost bid security.",
    who: "Small engineering, environmental and social, and advisory firms and suppliers that bid on public and donor-funded work every month.",
    gets: PLANS.bid_desk.features,
    when: "Intake form at once; your first report within 5 working days; each memo within 3 and each Bid Check within 2 working days of a complete request.",
    promise: "If the first month is not useful to you, say so before the second payment and we refund the first month.",
    intake: "bid",
  },
  complete: {
    id: "complete", env: "COMPLETE", kind: "plan", billing: "renewal", usd: 399, price: "$399 a month", name: "Bidfold Complete",
    feeling: "Everything Bidfold can do, on every desk, with a person a message away. Nothing held back.",
    who: "Firms that bid for a living, work several markets at once, and want their own compatible sources and weekly human review.",
    gets: PLANS.complete.features,
    when: "Intake form at once; onboarding call within 5 working days; memos within 3 and Bid Checks within 2 working days of a complete request.",
    promise: "If the first month is not useful to you, say so before the second payment and we refund it, no argument.",
    intake: "complete",
  },
  // Legacy one-off services. Kept so old Whop purchases still resolve and deliver, never sold on the site again:
  // the same work is now inside Bid Desk and Complete.
  memo: {
    id: "memo", env: "MEMO", kind: "service", billing: "one_time", usd: 29, price: "$29 once", name: "Bid / No-Bid Memo", sell: false,
    feeling: "One tender, one clear answer.", who: "A firm looking at one tender.", gets: ["A written bid / no-bid memo on one tender."],
    when: "Within 3 working days of a complete intake form.", promise: "Included in Bid Desk and Complete.", intake: "memo",
  },
  bid_check: {
    id: "bid_check", env: "BID_CHECK", kind: "service", billing: "one_time", usd: 39, price: "$39 once", name: "Bid Check", sell: false,
    feeling: "Find the missing signature before the evaluator does.", who: "A firm about to submit.", gets: ["A person reads your bid pack against the tender."],
    when: "Within 2 working days of a complete intake form.", promise: "Included in Bid Desk and Complete.", intake: "check",
  },
  setup: {
    id: "setup", env: "SETUP", kind: "service", billing: "one_time", usd: 39, price: "$39 once", name: "Desk Setup", sell: false,
    feeling: "Forty-five minutes, and your desk works the way your firm works.", who: "A firm that wants help on day one.", gets: ["A 45-minute call to set up your desk."],
    when: "Within 5 working days of your intake form.", promise: "Included in Bid Desk and Complete.", intake: "setup",
  },
  pack: {
    id: "pack", env: "PACK", kind: "download", billing: "one_time", usd: 9, price: "$9 once", name: "Tender Readiness Pack", sell: false,
    feeling: "The four documents that stop the 2 a.m. scramble.", who: "Anyone preparing a proposal.", gets: ["Compliance matrix, submission planner, key-expert CV template, proposal skeleton."],
    when: "Included in Pro, Bid Desk and Complete.", promise: "Included in Pro and above.",
  },
};
export const SELLABLE = Object.keys(PRODUCTS).filter((id) => PRODUCTS[id].sell !== false);

// The all-in-one promise, in one line, for pages and emails.
export const ALL_IN_ONE = "Bidfold Complete";

export const PRODUCT_IDS = Object.keys(PRODUCTS);

// Free things anyone can take, no card: the flowers.
export const FREEBIES = [
  { id: "tenders", title: "Open tenders, by country", path: "/tenders", what: "Open tenders from 13 public sources for 217 countries and territories, read once a day. No sign-up." },
  { id: "weekly", title: "The Monday tender email", path: "/tenders#weekly", what: "One email a week with the open notices for your country. Confirm once, leave with one click." },
  { id: "scorecard", title: "Bid / No-Bid Scorecard (Excel)", path: "/files/Bidfold-bid-no-bid-scorecard.xlsx", what: "Twelve honest questions that tell you whether a tender deserves your best people." },
  { id: "checklist", title: "Tender readiness checklist", path: "/free/tender-checklist", what: "What to have ready before the notice you want appears." },
  { id: "landed", title: "Landed cost cheat sheet", path: "/free/landed-cost", what: "Duty, VAT, demurrage: the order of the sums, so no cost ambushes your margin." },
  { id: "safari", title: "Safari quote margin cheat sheet", path: "/free/safari-margin", what: "Commission, park fees, levies and currency: price a trip so the profit survives it." },
  { id: "calculators", title: "30 working calculators", path: "/calculators", what: "Ten for each trade, working in the browser with the formula beside every result, and in Excel." },
  { id: "hub", title: "Everything free, in one place", path: "/free", what: "The calculators, the cheat sheets, the scorecard, the Monday email and the open-tender pages." },
];

export const AI_PROVIDERS = {
  gemini: { label: "Google Gemini", signup: "https://aistudio.google.com/app/apikey", model: "gemini-flash-latest", note: "Free tier with a Google account. Create a key in Google AI Studio." },
  groq: { label: "Groq", signup: "https://console.groq.com/keys", model: "llama-3.3-70b-versatile", note: "Free tier. Sign up, then create an API key." },
  openrouter: { label: "OpenRouter", signup: "https://openrouter.ai/keys", model: "meta-llama/llama-3.3-70b-instruct:free", note: "Free models available. Sign up, then create a key." },
};
