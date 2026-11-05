// DeskOS catalog: regions, desks and plans. Everything here describes what the code actually does.
import CALCS from "./calculators.json" with { type: "json" };
import COUNTRIES from "./countries.json" with { type: "json" };
import SOURCES from "./sources.json" with { type: "json" };

export const VERSION = "1.2.0";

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

// What each plan reads from the shared notice table. Pro and the Bid Desk choose regions and sources.
export const FEED = { free: { regions: 1, per_day: 10 }, pro: { regions: REGION_IDS.length, per_day: 40 } };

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
    feed_note: "Open tenders from 13 public sources (World Bank, UN agencies, UNDP, EBRD, the EU's TED, and national portals in the UK, South Africa, Kenya, Canada, Australia, New Zealand and Colombia), read once a day. The free desk follows one region, your own country first; Pro follows the regions and sources you choose. Contract awards are left out.",
    calculators: CALCS.tender_esg,
  },
};

// Plans. Free needs no payment. Pro is sold on Whop when WHOP_URL_PRO is set; until then the page says so.
export const PLANS = {
  free: {
    id: "free",
    name: "Free desk",
    price: "$0",
    features: [
      "Ten working calculators for your trade, in the browser and as an Excel workbook",
      "A signals list you fill yourself (up to 25 kept)",
      "Score signals with your own Gemini, Groq or OpenRouter key, 10 at a time",
      "Tender desk: open tenders from all 13 sources for one region, your own country first, up to 10 new a day",
      "Award Radar: who won public contracts in your country in the last 30 days, at what price, against how many bidders",
    ],
  },
  pro: {
    id: "pro",
    name: "DeskOS Pro",
    price: "$19 a month",
    features: [
      "Everything in the free desk, with up to 200 signals kept",
      "Tender desk: every region you choose, the sources you choose and your keywords, up to 40 new a day",
      "Award Radar for 18 countries and a full year: sector search, the price range of the evaluated bids, and the subcontract radar (foreign firms that just won in your country)",
      "Cost to bid on the notice where the portal publishes it (bid security, fee), and Kenya's AGPO reserved tenders as a keyword",
      "The Tender Readiness Pack included: compliance matrix, submission planner, key-expert CV template, technical proposal skeleton",
      "Automatic daily scoring of new signals with your own AI key",
      "A daily email when new matching notices arrive",
      "CSV export of your signals",
    ],
  },
};

// Everything DeskOS sells. Checkout is Whop: WHOP_URL_<ENV> is the checkout link, WHOP_PLAN_<ENV> the plan id(s).
// kind: plan = self-serve subscription; service = a person delivers it; download = files at once.
// Services are delivered by the DeskOS owner, by hand, inside the stated time. Nothing here is automatic advice.
export const PRODUCTS = {
  pro: {
    id: "pro", env: "PRO", kind: "plan", billing: "renewal", usd: 19, price: "$19 a month", name: "DeskOS Pro",
    feeling: "Stop pricing blind. See who won, at what price, before you set yours.",
    who: "Small consulting firms and suppliers that bid on public and donor-funded work and want award prices, more regions and a daily email.",
    gets: PLANS.pro.features,
    when: "At once: your desk upgrades the moment Whop confirms payment.",
    promise: "Cancel in Whop at any time; you drop back to the free desk at the end of the month you paid for.",
  },
  bid_desk: {
    id: "bid_desk", env: "BID_DESK", kind: "service", billing: "renewal", usd: 69, price: "$69 a month", name: "Bid Desk",
    feeling: "A second pair of experienced eyes on every bid that matters, for less than one lost bid security.",
    who: "Small engineering, environmental and social, and advisory firms and suppliers that bid on public and donor-funded work.",
    gets: [
      "DeskOS Pro included for as long as Bid Desk runs (Award Radar, the Pack, every region)",
      "One Bid / No-Bid Memo a month on the tender you choose ($29 on its own)",
      "One Bid Check a month: a person checks your bid pack before you submit ($39 on its own)",
      "The subcontract radar for your countries: foreign firms that just won and will need local partners",
      "A monthly win/loss report for your sector and countries: who won, at what prices, and why other bids fell",
    ],
    when: "Intake form at once; your first report within 5 working days; each memo within 3 and each Bid Check within 2 working days of a complete request.",
    promise: "If the first month is not useful to you, say so before the second payment and we refund the first month.",
    intake: "bid",
    // Approved 2026-11-05: founding price $49 a month for life for the first 5 firms (Whop promo, $20 off every renewal).
    // Shown only once the Whop checkout exists; set BIDDESK_FOUNDING = "off" when the five places are taken.
    founding: { code: "BIDDESK49", env: "BIDDESK_FOUNDING", text: "Founding offer for the first 5 firms: $49 a month for as long as you stay, with code BIDDESK49 at checkout." },
  },
  memo: {
    id: "memo", env: "MEMO", kind: "service", billing: "one_time", usd: 29, price: "$29 once", name: "Bid / No-Bid Memo",
    feeling: "One tender, one clear answer. Decide before the deadline decides for you.",
    who: "Any firm looking at one tender and unsure whether it is worth the effort.",
    gets: [
      "A written memo (1 to 2 pages) on one tender you send us: any public or donor-funded tender with documents",
      "What the client really asks for, in plain words",
      "Eligibility and qualification check against what you tell us about your firm",
      "How proposals will be scored, the effort it will take, the risks, and a clear bid / no-bid with reasons",
      "What similar contracts in that country went for, and how many firms bid, from the award notices",
    ],
    when: "Within 3 working days of a complete intake form.",
    promise: "If the memo arrives late, you get your money back and keep the memo.",
    intake: "memo",
  },
  bid_check: {
    id: "bid_check", env: "BID_CHECK", kind: "service", billing: "one_time", usd: 39, price: "$39 once", name: "Bid Check",
    feeling: "Find the missing signature before the evaluation committee does.",
    who: "Any firm about to submit a bid or proposal for a public or donor-funded tender.",
    gets: [
      "A person reads your bid pack against the tender's own instructions and data sheet",
      "Completeness and eligibility: every form, certificate, power of attorney and signature the tender asks for",
      "Bid security and validity: amount, wording, issuer and dates against what the tender requires",
      "Key-expert CVs against the funder's format and the terms of reference, and the methodology against what will be scored",
      "A written list of what to fix, most serious first",
    ],
    when: "Within 2 working days of a complete intake form (send it at least 3 working days before the deadline).",
    promise: "If the list arrives late, you get your money back and keep the list.",
    intake: "check",
  },
  setup: {
    id: "setup", env: "SETUP", kind: "service", billing: "one_time", usd: 39, price: "$39 once", name: "Desk Setup",
    feeling: "Forty-five minutes, and your desk works the way your firm works.",
    who: "Firms that want DeskOS running properly from day one without reading a guide.",
    gets: [
      "A 45-minute video or WhatsApp call at a time you choose",
      "Your desk, keywords, assets and AI key set up with you",
      "The calculators and Excel workbook walked through with your own numbers",
      "A written summary of what we set and what to do next",
    ],
    when: "Call within 5 working days of your intake form.",
    promise: "If the call does not happen within 5 working days for reasons on our side, you get your money back.",
    intake: "setup",
  },
  pack: {
    id: "pack", env: "PACK", kind: "download", billing: "one_time", usd: 9, price: "$9 once", name: "Tender Readiness Pack",
    feeling: "The four documents that stop the 2 a.m. scramble before a submission.",
    who: "Anyone preparing a proposal for a public or donor-funded tender.",
    gets: [
      "Compliance matrix workbook: every requirement, owner and status in one place",
      "Submission planner: works backwards from your deadline, with a clarifications log",
      "Key expert CV template with an adequacy-for-the-assignment table",
      "Technical proposal skeleton with prompts for every section",
    ],
    when: "Download links by email the moment Whop confirms payment.",
    promise: "If a file does not open, reply and we send it again or refund you.",
  },
};
export const PRODUCT_IDS = Object.keys(PRODUCTS);

// Free things anyone can take, no card: the flowers.
export const FREEBIES = [
  { id: "tenders", title: "Open tenders, by country", path: "/tenders", what: "Open tenders from 13 public sources for 217 countries and territories, read once a day. No sign-up." },
  { id: "weekly", title: "The Monday tender email", path: "/tenders#weekly", what: "One email a week with the open notices for your country. Confirm once, leave with one click." },
  { id: "scorecard", title: "Bid / No-Bid Scorecard (Excel)", path: "/files/DeskOS-bid-no-bid-scorecard.xlsx", what: "Twelve honest questions that tell you whether a tender deserves your best people." },
  { id: "checklist", title: "Tender readiness checklist", path: "/free/tender-checklist", what: "What to have ready before the notice you want appears." },
  { id: "landed", title: "Landed cost cheat sheet", path: "/free/landed-cost", what: "Duty, VAT, demurrage: the order of the sums, so no cost ambushes your margin." },
  { id: "safari", title: "Safari quote margin cheat sheet", path: "/free/safari-margin", what: "Commission, park fees, levies and currency: price a trip so the profit survives it." },
  { id: "calculators", title: "30 working calculators", path: "/start", what: "Ten for each trade, in the browser and in Excel, with the formula beside every result." },
];
export const SIGNAL_LIMIT = { free: 25, pro: 200 };

export const AI_PROVIDERS = {
  gemini: { label: "Google Gemini", signup: "https://aistudio.google.com/app/apikey", model: "gemini-flash-latest", note: "Free tier with a Google account. Create a key in Google AI Studio." },
  groq: { label: "Groq", signup: "https://console.groq.com/keys", model: "llama-3.3-70b-versatile", note: "Free tier. Sign up, then create an API key." },
  openrouter: { label: "OpenRouter", signup: "https://openrouter.ai/keys", model: "meta-llama/llama-3.3-70b-instruct:free", note: "Free models available. Sign up, then create a key." },
};
