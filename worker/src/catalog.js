// DeskOS catalog: regions, desks and plans. Everything here describes what the code actually does.
import CALCS from "./calculators.json" with { type: "json" };

export const VERSION = "1.0.0";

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
export const SIGNAL_LIMIT = { free: 25, pro: 200 };

export const AI_PROVIDERS = {
  gemini: { label: "Google Gemini", signup: "https://aistudio.google.com/app/apikey", model: "gemini-flash-latest", note: "Free tier with a Google account. Create a key in Google AI Studio." },
  groq: { label: "Groq", signup: "https://console.groq.com/keys", model: "llama-3.3-70b-versatile", note: "Free tier. Sign up, then create an API key." },
  openrouter: { label: "OpenRouter", signup: "https://openrouter.ai/keys", model: "meta-llama/llama-3.3-70b-instruct:free", note: "Free models available. Sign up, then create a key." },
};
