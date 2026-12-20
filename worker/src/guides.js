// Customer guidance, video manifest and portable Markdown. HTML, PDF and Markdown share these facts.
import { AI_PROVIDERS, DESKS, FEED, LIVE_SOURCES, PLANS, PRODUCTS, SIGNAL_LIMIT } from "./catalog.js";

export const HELP_VIDEOS = [
  { id: "onboarding", desk: "", title: "Welcome to Bidfold", description: "Create a desk, learn the workspace and choose your first workflow.", file: "Bidfold-Onboarding-Guide.mp4", poster: "poster-onboarding.png" },
  { id: "tender_esg", desk: "tender_esg", title: "Tender & donor ESG desk", description: "Follow public notices, review awards, score opportunities and prepare a bid decision.", file: "Bidfold-tender_esg-Guide.mp4", poster: "poster-tender_esg.png" },
  { id: "customs_ip", desk: "customs_ip", title: "Customs, freight & IP desk", description: "Use landed-cost, duty, demurrage and IP instruments with your own rates.", file: "Bidfold-customs_ip-Guide.mp4", poster: "poster-customs_ip.png" },
  { id: "dmc_b2b", desk: "dmc_b2b", title: "DMC & safari desk", description: "Price travel with commission, park fees, payload and currency buffers in view.", file: "Bidfold-dmc_b2b-Guide.mp4", poster: "poster-dmc_b2b.png" },
].map((v) => ({ ...v, url: `/videos/${v.file}`, captions: `/videos/${v.file.replace(/\.mp4$/, ".vtt")}`, posterUrl: `/guides/shots/${v.poster}` }));

export function guideTitle(deskId) {
  return `Bidfold guide: ${DESKS[deskId].name}`;
}

export function guideBlocks(deskId, env = {}) {
  const d = DESKS[deskId];
  const support = [env.SUPPORT_EMAIL && `email ${env.SUPPORT_EMAIL}`, env.SUPPORT_WHATSAPP && `WhatsApp ${env.SUPPORT_WHATSAPP}`].filter(Boolean).join(" or ") || "reply to any Bidfold email";
  const b = [];
  b.push({ p: `Bidfold gives ${d.audience} a free web desk with ten working calculators, a signals list and optional AI scoring that runs on your own AI key. This guide explains every part, what is automatic and what is not.` });

  b.push({ h: "1. Get your desk", id: "start" });
  b.push({ li: "Go to the Bidfold home page, choose this desk, and enter your firm name, email and country." });
  b.push({ li: "Bidfold emails you a private link. That link is your login: bookmark it and do not share it. No password is needed." });
  b.push({ li: "Lost the link? Use ‘Email me my desk link’. If you think someone else has it, open your desk, go to Plan and press ‘Send me a fresh link’: the old one stops working." });
  b.push({ li: "The first email can take a little time to arrive. Check spam and confirm that you entered the same address you can access now." });

  b.push({ h: "2. Take the workspace tour", id: "tour" });
  b.push({ p: "The sidebar keeps every part of your desk one click away. On a small screen it becomes a horizontal navigation bar. Your firm, desk, country and plan remain visible at the top." });
  b.push({ li: "Signals is your working list: open opportunities or items you added yourself, with deadline, country, notes, status and optional AI score." });
  b.push({ li: "Calculators contains ten instruments for this desk. Assets and keywords describes your firm. Sources and keys controls feed preferences and any customer-supplied source credentials." });
  b.push({ li: "Plan shows your current package and desk-link controls. Downloads contains the Excel workbook and guides. Help Centre keeps this reference, videos and support beside your work." });

  b.push({ h: "3. The ten calculators", id: "calculators" });
  b.push({ p: "Open Calculators. Input fields are on the left of each result panel; results update as you type. Enter percentages as percentages (15 means 15%). Each result shows the formula it uses." });
  for (const c of d.calculators) b.push({ li: `${c.id} ${c.title}: ${c.what}` });
  b.push({ p: "The same calculators are in the Excel workbook under Downloads. They are planning estimates: check rates, rules and contract terms for your own jurisdiction before relying on a figure." });

  b.push({ h: "4. Signals and daily workflow", id: "signals" });
  b.push({ p: d.feed_note });
  if (d.feed) {
    b.push({ li: `Sources: ${LIVE_SOURCES.map((x) => x.name).join("; ")}. The full list, what each covers and what is not covered yet: /sources.` });
    b.push({ li: "Each notice shows its source and links to the original notice page, with the buyer, deadline and available documents." });
    b.push({ li: "Choose regions at the top of Signals. The free desk follows one region, your own country first; Pro and above follow as many regions as you like and let you untick sources you do not need. ‘Multi-country and global’ is for programmes that cover several countries." });
    b.push({ li: `New notices arrive once a day: ${Object.values(PLANS).map((p) => `${FEED[p.id].per_day} on ${p.name}`).join(", ")}, newest first. Notices whose deadline has passed and contract awards are never added.` });
    b.push({ li: "On Pro and above, put keywords in Assets and keywords (for example: solar, water, ESIA, supervision) and only notices that mention one of them are added." });
    b.push({ li: "Some sources publish in their own language (SECOP II in Colombia is in Spanish; TED titles are in English)." });
  } else {
    b.push({ li: "This desk has no automatic feed. Its signals list starts empty; add tenders, shipments, enquiries or other work items yourself." });
  }
  b.push({ li: "Add your own signals with ‘Add a signal’: a title, organisation, country, deadline, link and notes. Only manually added signals show a Delete button." });
  b.push({ li: "Move each item through New, Reviewing, Pursuing, Submitted, Won, Lost or Skipped. The status is your workflow record; it does not prove that a buyer received anything." });
  b.push({ li: `Signal storage: ${Object.values(PLANS).map((p) => `${SIGNAL_LIMIT[p.id]} on ${p.name}`).join(", ")}. The oldest feed items are removed first; items you added yourself are never removed automatically.` });

  if (d.feed) {
    b.push({ h: "5. Award Radar", id: "awards" });
    b.push({ p: "Award Radar is separate from the open-tender feed. It lists World Bank-financed contract awards: winner, signed price, date and number of bidders." });
    b.push({ li: "Free desks see their own country for the last 30 days. Pro and above open 18 countries, a full year, sector search, evaluated bid price ranges and the subcontract radar." });
    b.push({ li: "An evaluated price range is not necessarily the final signed price. Open the original award notice before using a figure in a decision." });
  }

  b.push({ h: "6. Assets, keywords and notifications", id: "profile" });
  b.push({ li: "Describe services, routes, sectors, registrations and relevant experience under ‘What we offer’. Your AI provider uses this context when you request scoring." });
  b.push({ li: "Keywords are comma separated. On packages with keyword filtering they also control which feed notices are added; leave the field empty to allow all matching notices." });
  b.push({ li: "If your package includes digest email, tick ‘Email me when new matching notices arrive’ and save. A saved preference is not proof that a particular message was delivered." });

  b.push({ h: "7. AI scoring with your own key", id: "ai" });
  b.push({ p: "Bidfold does not pay for or supply an AI model. If you add your own key, Bidfold sends the title, organisation, country, type, deadline and notes of up to ten unscored signals, plus your assets and keywords, to your provider and saves the score (0 to 100), a short reason and a next step it returns. Without a key nothing is scored." });
  for (const p of Object.values(AI_PROVIDERS)) b.push({ li: `${p.label}: ${p.note} Sign up: ${p.signup}` });
  b.push({ li: "Paste the key in AI key and press Save, then Test. Your key is stored encrypted and is only used for your own desk. Press Remove at any time to delete it." });
  b.push({ li: "Return to Signals and press ‘Score unscored with my AI key’. Scores come from the model and can be wrong. Read the original notice before acting." });
  b.push({ li: "If scoring fails, check the provider, key status and your provider account quota. Do not paste the private key into a support request." });

  b.push({ h: "8. Sources and your own keys", id: "sources" });
  b.push({ p: "Bidfold supplies the public sources listed on /sources. If your package includes customer-supplied sources and you already have a key for another supported source, add it under Sources and keys." });
  b.push({ li: "Source keys are sealed with your desk secret, never shown again and only used by your desk. Complete also supports a compatible customer-supplied OCDS/JSON feed." });
  b.push({ li: "Use Test to check a saved source and Fetch now for an explicit refresh. A successful test describes that moment; later provider limits and source changes still apply." });
  b.push({ li: "No key of your own? The configured public sources keep running. Nothing on the desk requires you to buy an AI or source key." });

  b.push({ h: "9. Plans and services", id: "plans" });
  for (const p of Object.values(PLANS)) b.push({ li: `${p.name} (${p.price}): ${p.features.join("; ")}.` });
  for (const p of Object.values(PRODUCTS).filter((x) => x.sell === false && x.id !== "free")) b.push({ li: `${p.name}: no longer sold separately. Existing paid orders and their private order links still work.` });
  b.push({ p: "Paid packages are bought on Whop. Use the same email address as your desk so they upgrade automatically. Pro emails a licence key; Bid Desk and Complete send a private order and intake link. If checkout is not open yet, the Plan tab says so." });

  b.push({ h: "10. Downloads and portable guides", id: "downloads" });
  b.push({ li: "Download the desk workbook for the same ten calculators, a signals log and an assets sheet." });
  b.push({ li: "This guide is available as an interactive HTML page, PDF and Markdown file. The Help Centre also includes captioned MP4 walkthroughs and annotated screenshots." });
  b.push({ li: "Packages that include the Tender Readiness Pack show its files under Downloads. Files on a private desk or order page require that private session." });

  b.push({ h: "11. Your data and private link", id: "data" });
  b.push({ li: "Bidfold stores your firm name, email, country, signals, assets and keywords, and (if you add one) your AI key, encrypted." });
  b.push({ li: "Treat the desk link like a password. Never include its token, an AI key, a source key or a private document in a support message." });
  b.push({ li: "Ask for deletion at any time. Bidfold deletes your desk, its signals, feed/source choices and saved source keys. Purchase, delivery, webhook-replay, Whop-identity and payment-reversal records are retained for accounting, dispute handling and payment security; membership-access settings tied to the deleted desk are removed." });

  b.push({ h: "12. Troubleshooting", id: "troubleshooting" });
  b.push({ li: "No notices: confirm the region, source choices, keywords and plan limit. A daily read can legitimately find nothing new; check /sources and the original publisher." });
  b.push({ li: "Desk link expired: request the latest link with your account email. Asking for a fresh link from Plan invalidates the old one." });
  b.push({ li: "Calculator result looks wrong: check units, percentages, dates and your own rates, then compare the visible formula and the Excel workbook." });
  b.push({ li: "AI did not score: confirm that a key is saved, Test succeeds, unscored signals remain and your provider account has quota. Never send the key to support." });
  b.push({ li: "Email has not arrived: check spam and the address used, then wait before requesting repeated messages. Include the approximate time and type of email when asking for help." });

  b.push({ h: "13. Help", id: "help" });
  b.push({ p: `Questions or problems: ${support}. Include the screen, the action you took, the approximate time and what you expected. The support form opens a pre-filled email for you to review and send; it does not claim to deliver a ticket by itself.` });
  return b;
}

export function generalHelpBlocks(env = {}) {
  const support = env.SUPPORT_EMAIL || "reply to any Bidfold email";
  return [
    { h: "Start here · your private desk", id: "general-start", p: "Create a free desk with your firm name, work email and country. Bidfold emails a private link; that link is your login. Bookmark the latest link and never post it publicly.", li: null },
    { h: "Signals · what is automatic", id: "general-signals", p: "Only the tender desk has an automatic feed, using the named public sources on /sources. Customs and DMC desks have no automatic feed yet; you log their signals yourself. A status change is your record, not proof of delivery to a buyer." },
    { h: "Calculators · visible arithmetic", id: "general-calculators", p: "All 30 calculators work in the browser and as Excel workbooks. Enter percentages as percentages, check units and dates, and read the formula beside the result. Outputs are estimates, not legal, tax, customs or financial advice." },
    { h: "AI · your provider, your key", id: "general-ai", p: "Bidfold has no model of its own. Optional scoring uses your Gemini, Groq or OpenRouter key. Keys are stored encrypted; without a key nothing is scored. Model scores and suggested next steps can be wrong." },
    { h: "Plans · checkout and access", id: "general-plans", p: "Free needs no card. Paid packages use Whop and the same email as your desk for automatic access. Checkout, renewal and cancellation state come from Whop; a displayed price or button is not proof of payment." },
    { h: "Privacy · retention and deletion", id: "general-data", p: "Bidfold does not sell your data. Desk deletion removes the desk, signals, feed/source choices and saved source keys. Limited purchase, delivery, webhook-replay, identity and payment-reversal records remain for accounting, disputes and payment security." },
    { h: "Troubleshooting · useful evidence", id: "general-troubleshooting", p: `For faster help, include the screen, action, approximate time, expected result and any non-sensitive error text. Never include a private-link token, password, AI key or source key. Contact ${support}.` },
  ];
}

export function faqEntries() {
  return [
    ["Is the free desk a demo?", "No. It is a real desk with real storage and the features listed on the package page. The separate /sample pages are explicitly labelled fictional and read-only."],
    ["Which desks receive automatic notices?", "Only the tender and donor ESG desk has an automatic feed. Customs/freight/IP and DMC/safari desks provide calculators and a manual signals log; they say so in the interface."],
    ["Does Bidfold supply an AI model?", "No. Scoring happens only when you add your own provider key. Bidfold sends the stated signal and profile context to that provider, and the returned score can be wrong."],
    ["Why is a tender missing?", "Check region, source and keyword choices, plan limits and the daily read time. Source outages can also omit notices. Every displayed notice links to its original publisher."],
    ["What do calculator results mean?", "They are planning estimates from the formula shown. Your rates, jurisdiction, contract and provider terms decide the real figure."],
    ["How do I recover or rotate my desk link?", "Use ‘Email me my desk link’ to recover access. Inside Plan, ‘Send me a fresh link’ invalidates the old link and emails a new one to the desk address."],
    ["Can I export my work?", "Packages with CSV export show Export CSV on Signals. Every desk offers its Excel workbook; guide HTML, PDF and Markdown are public."],
    ["What should I send support?", "Send the screen, action, approximate time, expected outcome and non-sensitive error text. Never send a private-link token, password, AI key, source key or private document."],
  ];
}

export function guideMarkdown(deskId, env = {}) {
  const d = DESKS[deskId];
  const lines = [`# ${guideTitle(deskId)}`, "", `Audience: ${d.audience}`, "", `Formats: [Interactive HTML](/guides/${deskId}) · [PDF](/guides/${deskId}.pdf) · [Video](/videos/Bidfold-${deskId}-Guide.mp4) · [Excel workbook](/files/Bidfold-${deskId}-workbook.xlsx)`, ""];
  for (const b of guideBlocks(deskId, env)) {
    if (b.h) lines.push(`## ${b.h}`, "");
    else if (b.li) lines.push(`- ${b.li}`);
    else if (b.p) lines.push(b.p, "");
  }
  lines.push("## Frequently asked questions", "");
  for (const [q, a] of faqEntries()) lines.push(`### ${q}`, "", a, "");
  return lines.join("\n").replace(/\n{3,}/g, "\n\n") + "\n";
}
