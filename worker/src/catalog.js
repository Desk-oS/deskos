// DeskOS catalog: regions, desks and plans. Everything here describes what the code actually does.
import CALCS from "./calculators.json" with { type: "json" };

export const VERSION = "1.1.0";

export const REGIONS = {
  LATAM: { label: "Latin America", countries: { CO: "Colombia", CL: "Chile", MX: "Mexico", PE: "Peru", BR: "Brazil", CR: "Costa Rica", PA: "Panama", UY: "Uruguay", EC: "Ecuador", AR: "Argentina" } },
  MENA: { label: "Middle East and North Africa", countries: { JO: "Jordan", MA: "Morocco", EG: "Egypt", OM: "Oman", AE: "United Arab Emirates", TN: "Tunisia", QA: "Qatar", BH: "Bahrain", LB: "Lebanon", IQ: "Iraq" } },
  SOUTH_SE_ASIA: { label: "South and Southeast Asia", countries: { VN: "Vietnam", PH: "Philippines", MY: "Malaysia", ID: "Indonesia", TH: "Thailand", LK: "Sri Lanka", PK: "Pakistan", BD: "Bangladesh", NP: "Nepal", KH: "Cambodia" } },
  EUROPE_EAST_SOUTH: { label: "Eastern and Southern Europe", countries: { RO: "Romania", PL: "Poland", GR: "Greece", PT: "Portugal", BG: "Bulgaria", RS: "Serbia", HR: "Croatia", HU: "Hungary", UA: "Ukraine", MD: "Moldova" } },
  CARIBBEAN_PACIFIC: { label: "Caribbean and Pacific", countries: { JM: "Jamaica", TT: "Trinidad and Tobago", DO: "Dominican Republic", BB: "Barbados", BS: "Bahamas", FJ: "Fiji", PG: "Papua New Guinea", MU: "Mauritius", HT: "Haiti", WS: "Samoa" } },
  AFRICA: { label: "Sub-Saharan Africa", countries: { ZA: "South Africa", BW: "Botswana", NA: "Namibia", KE: "Kenya", NG: "Nigeria", GH: "Ghana", TZ: "Tanzania", RW: "Rwanda", ZM: "Zambia", ZW: "Zimbabwe", UG: "Uganda", SN: "Senegal", ET: "Ethiopia", MZ: "Mozambique", MW: "Malawi" } },
};

export function regionOf(cc) {
  for (const [code, r] of Object.entries(REGIONS)) if (r.countries[cc]) return code;
  return "";
}
export function countryName(cc) {
  const reg = regionOf(cc);
  return reg ? REGIONS[reg].countries[cc] : cc;
}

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
    feed: "worldbank",
    feed_note: "Open World Bank procurement notices for your country (your whole region on Pro), refreshed once a day from the World Bank's public notices API. Contract awards are left out.",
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
      "Tender desk: open World Bank notices for your own country, daily",
    ],
  },
  pro: {
    id: "pro",
    name: "DeskOS Pro",
    price: "$49 a month",
    features: [
      "Everything in the free desk, with up to 200 signals kept",
      "Tender desk: World Bank notices for your whole region, filtered by your keywords",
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
    id: "pro", env: "PRO", kind: "plan", billing: "renewal", usd: 49, price: "$49 a month", name: "DeskOS Pro",
    feeling: "Stop opening ten tabs every morning. The notices that match your work come to you.",
    who: "Firms that already use the free desk and want the whole region, keyword filters and a daily email.",
    gets: PLANS.pro.features,
    when: "At once: your desk upgrades the moment Whop confirms payment.",
    promise: "Cancel in Whop at any time; you drop back to the free desk at the end of the month you paid for.",
  },
  bid_desk: {
    id: "bid_desk", env: "BID_DESK", kind: "service", billing: "renewal", usd: 190, price: "$190 a month", name: "Bid Desk",
    feeling: "Walk into Monday knowing which tenders deserve your team's weekend, and which ones to let go without regret.",
    who: "Engineering, environmental and social, and donor advisory firms that bid on public and donor-funded work.",
    gets: [
      "DeskOS Pro included for as long as Bid Desk runs",
      "A person watches the open notices for your countries and sectors every week",
      "A short written shortlist every Monday: what is open, why it fits or does not",
      "Up to 4 written bid / no-bid memos a month on the tenders you choose",
      "A setup call in the first week (the Desk Setup service, included)",
    ],
    when: "Intake form at once; first shortlist the Monday after your intake; each memo within 3 working days of your request.",
    promise: "If the first month's shortlist is not useful to you, say so before the second payment and we refund the first month.",
    intake: "bid",
    // Approved 2026-10-31 (Codex Part 3): Whop promo BIDDESK-FOUNDING, $50 off a month for 3 months, 5 codes, one per firm.
    // Shown only once the Whop checkout exists; set BIDDESK_FOUNDING = "off" when the five places are taken.
    founding: { code: "BIDDESK-FOUNDING", env: "BIDDESK_FOUNDING", text: "Founding offer for the first 5 firms: $140 a month for your first 3 months with code BIDDESK-FOUNDING at checkout, then $190." },
  },
  memo: {
    id: "memo", env: "MEMO", kind: "service", billing: "one_time", usd: 49, price: "$49 once", name: "Bid / No-Bid Memo",
    feeling: "One tender, one clear answer. Decide before the deadline decides for you.",
    who: "Any firm looking at one tender and unsure whether it is worth the effort.",
    gets: [
      "A written memo (1 to 2 pages) on one tender you send us: World Bank or any public tender with documents",
      "What the client really asks for, in plain words",
      "Eligibility and qualification check against what you tell us about your firm",
      "How proposals will be scored, the effort it will take, the risks, and a clear bid / no-bid with reasons",
    ],
    when: "Within 3 working days of a complete intake form.",
    promise: "If the memo arrives late, you get your money back and keep the memo.",
    intake: "memo",
  },
  setup: {
    id: "setup", env: "SETUP", kind: "service", billing: "one_time", usd: 75, price: "$75 once", name: "Desk Setup",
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
    id: "pack", env: "PACK", kind: "download", billing: "one_time", usd: 15, price: "$15 once", name: "Tender Readiness Pack",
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
  { id: "tenders", title: "Open World Bank tenders, by country", path: "/tenders", what: "Every open World Bank procurement notice for 65 countries, refreshed daily. No sign-up." },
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
