// Customer guide content, one per desk. Rendered as HTML (/guides/<desk>) and PDF (/guides/<desk>.pdf).
import { AI_PROVIDERS, DESKS, FEED, LIVE_SOURCES, PLANS, PRODUCTS, SIGNAL_LIMIT } from "./catalog.js";

export function guideTitle(deskId) {
  return `Bidfold guide: ${DESKS[deskId].name}`;
}

export function guideBlocks(deskId, env = {}) {
  const d = DESKS[deskId];
  const support = [env.SUPPORT_EMAIL && `email ${env.SUPPORT_EMAIL}`, env.SUPPORT_WHATSAPP && `WhatsApp ${env.SUPPORT_WHATSAPP}`].filter(Boolean).join(" or ") || "reply to any Bidfold email";
  const b = [];
  b.push({ p: `Bidfold gives ${d.audience} a free web desk with ten working calculators, a signals list and AI scoring that runs on your own AI key. This guide explains every part and what it does not do.` });

  b.push({ h: "1. Get your desk" });
  b.push({ li: "Go to the Bidfold home page, choose this desk, and enter your firm name, email and country." });
  b.push({ li: "Bidfold emails you a private link. That link is your login: bookmark it and do not share it." });
  b.push({ li: "Lost the link? Use \"Email me my desk link\" on the home page. If you think someone else has it, open your desk and press \"Send me a fresh link\": the old one stops working." });

  b.push({ h: "2. The ten calculators" });
  b.push({ p: "Open the Calculators tab. Yellow fields are inputs; results update as you type. Percentages are entered as percentages (15 means 15%). Each result shows the formula it uses." });
  for (const c of d.calculators) b.push({ li: `${c.id} ${c.title}: ${c.what}` });
  b.push({ p: "The same calculators are in the Excel workbook under Downloads. They are planning estimates: check rates, rules and contract terms for your own jurisdiction before relying on a figure." });

  b.push({ h: "3. Signals" });
  b.push({ p: d.feed_note });
  if (d.feed) {
    b.push({ li: `Sources: ${LIVE_SOURCES.map((x) => x.name).join("; ")}. The full list, what each covers and what is not covered yet: /sources.` });
    b.push({ li: "Each notice shows its source and links to the original notice page, with the buyer, the deadline and the documents." });
    b.push({ li: "Choose regions at the top of the Signals tab. The free desk follows one region, your own country first; Pro follows as many regions as you like and lets you untick sources you do not need. \"Multi-country and global\" is for programmes that cover several countries." });
    b.push({ li: `New notices arrive once a day: up to ${FEED.free.per_day} a day on the free desk and ${FEED.pro.per_day} on Pro, newest first. Notices whose deadline has passed and contract awards are never added.` });
    b.push({ li: "On Pro, put keywords in Assets and keywords (for example: solar, water, ESIA, supervision) and only notices that mention one of them are added." });
    b.push({ li: "Some sources publish in their own language (SECOP II in Colombia is in Spanish; TED titles are in English)." });
  }
  b.push({ li: "Add your own signals with \"Add a signal\": a title, the organisation, a deadline, a link and notes." });
  b.push({ li: `Free desks keep up to ${SIGNAL_LIMIT.free} signals; Pro keeps up to ${SIGNAL_LIMIT.pro}. The oldest feed items are removed first; items you added yourself are never removed automatically.` });

  b.push({ h: "4. AI scoring with your own key" });
  b.push({ p: "Bidfold does not pay for or supply an AI model. If you add your own key, Bidfold sends the title, organisation, country, type, deadline and your notes of up to ten unscored signals, plus your assets and keywords, to your provider and saves the score (0 to 100), a short reason and a next step it returns. Without a key nothing is scored." });
  for (const p of Object.values(AI_PROVIDERS)) b.push({ li: `${p.label}: ${p.note} Sign up: ${p.signup}` });
  b.push({ li: "Paste the key in the AI key tab and press Save, then Test. Your key is stored encrypted and is only used for your own desk. Press Remove at any time to delete it." });
  b.push({ li: "Scores come from the model and can be wrong. Read the notice before acting." });

  b.push({ h: "5. Plans and services" });
  for (const p of Object.values(PLANS)) b.push({ li: `${p.name} (${p.price}): ${p.features.join("; ")}.` });
  for (const p of Object.values(PRODUCTS).filter((x) => x.id !== "pro")) b.push({ li: `${p.name} (${p.price}): ${p.gets.join("; ")}. When: ${p.when}` });
  b.push({ p: "Pro is bought on Whop. Use the same email address as your desk so it upgrades automatically; Bidfold also emails you a licence key you can paste in the Plan tab. If Pro checkout is not open yet, the Plan tab says so." });

  b.push({ h: "6. Your data" });
  b.push({ li: "Bidfold stores your firm name, email, country, the signals in your desk, your assets and keywords, and (if you add one) your AI key, encrypted." });
  b.push({ li: "Ask for deletion at any time and your desk and everything in it is deleted." });

  b.push({ h: "7. Help" });
  b.push({ p: `Questions or problems: ${support}.` });
  return b;
}
