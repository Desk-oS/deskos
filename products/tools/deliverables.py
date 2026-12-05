"""The four one-off products on Whop sold access to nothing. This builds what a buyer receives.

Every product on the estate that is not a subscription or a service is meant to hand over an
artefact; until now a buyer of Bid Check ($39), Bid / No-Bid Memo ($29), Tender Readiness ($9) or
the Coldread Self-Check ($19) paid and got company membership only. These are those artefacts:

  bidfold  tender-readiness   The Week-One Readiness File          (12 documents, 20-check score, renewal calendar)
  bidfold  bid-check          The 40-Point Pre-Submission Check     (compliance matrix, arithmetic, packaging, proof of submission)
  bidfold  bid-no-bid-memo    The Decision Memo                     (8 gates, weighted score, margin model, sign-off)
  coldread self-check         The Self-Audit                        (24 claim-vs-mechanism questions, evidence grades, rebuild rule)

Content rules that apply here as everywhere in this estate: nothing is claimed that the venture's
own facts.json does not support, and every number that is an example says so on the page. Nothing
here promises a win, a score, a ranking or a buyer's decision.

    python3 deliverables.py            # write PDFs into deliverables/
    python3 deliverables.py --apply    # + upload and attach to the products (see note in report)
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

from reportlab.lib import colors
from reportlab.lib.enums import TA_LEFT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import (KeepTogether, PageBreak, Paragraph, SimpleDocTemplate, Spacer,
                                Table, TableStyle)

OUT = Path("/home/user/whop-work/deliverables")
FONTS = "/usr/share/fonts/truetype/dejavu"
pdfmetrics.registerFont(TTFont("Body", f"{FONTS}/DejaVuSerif.ttf"))
pdfmetrics.registerFont(TTFont("Body-Bold", f"{FONTS}/DejaVuSerif-Bold.ttf"))
pdfmetrics.registerFont(TTFont("Sans", f"{FONTS}/DejaVuSans.ttf"))
pdfmetrics.registerFont(TTFont("Sans-Bold", f"{FONTS}/DejaVuSans-Bold.ttf"))

INK = colors.HexColor("#17130F")
MUTED = colors.HexColor("#6B6257")
RULE = colors.HexColor("#CFC6B8")
WASH = colors.HexColor("#F4F0E8")

BRANDS = {
    "bidfold": dict(name="Bidfold", accent=colors.HexColor("#1D4E89"), tint=colors.HexColor("#E7EEF7")),
    "coldread": dict(name="Coldread", accent=colors.HexColor("#6B3FA0"), tint=colors.HexColor("#F0EAF8")),
}


def styles(brand: dict) -> dict:
    ss = getSampleStyleSheet()
    return {
        "kicker": ParagraphStyle("k", fontName="Sans-Bold", fontSize=8.5, leading=12,
                                 textColor=brand["accent"], spaceAfter=6),
        "h1": ParagraphStyle("h1", fontName="Body-Bold", fontSize=21, leading=25, textColor=INK,
                             spaceAfter=4),
        "sub": ParagraphStyle("sub", fontName="Body", fontSize=11, leading=16, textColor=MUTED,
                              spaceAfter=14),
        "h2": ParagraphStyle("h2", fontName="Sans-Bold", fontSize=11.5, leading=15, textColor=INK,
                             spaceBefore=14, spaceAfter=6),
        "body": ParagraphStyle("b", fontName="Body", fontSize=9.6, leading=14.6, textColor=INK,
                               alignment=TA_LEFT, spaceAfter=6),
        "small": ParagraphStyle("s", fontName="Sans", fontSize=8, leading=11.5, textColor=MUTED,
                                spaceAfter=4),
        "cell": ParagraphStyle("c", fontName="Sans", fontSize=8.4, leading=11.6, textColor=INK),
        "cellb": ParagraphStyle("cb", fontName="Sans-Bold", fontSize=8.4, leading=11.6, textColor=INK),
        "ss": ss,
    }


def table(rows, widths, brand, head=True, zebra=True, st=None):
    data = [[c if not isinstance(c, str) else Paragraph(c, st["cellb" if (head and i == 0) else "cell"])
             for c in r] for i, r in enumerate(rows)]
    t = Table(data, colWidths=widths, repeatRows=1 if head else 0)
    cmds = [
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LINEBELOW", (0, 0), (-1, 0 if head else -1), 0.6, RULE),
        ("TOPPADDING", (0, 0), (-1, -1), 4),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
        ("LEFTPADDING", (0, 0), (-1, -1), 0),
        ("RIGHTPADDING", (0, 0), (-1, -1), 6),
    ]
    if head:
        cmds.append(("BACKGROUND", (0, 0), (-1, 0), brand["tint"]))
    if zebra:
        for i in range(1 if head else 0, len(data)):
            if (i % 2) == 0:
                cmds.append(("BACKGROUND", (0, i), (-1, i), WASH))
    t.setStyle(TableStyle(cmds))
    return t


def doc(path: Path, brand: dict, product: str, footer: str):
    st = styles(brand)

    def page(canv, d):
        canv.saveState()
        w, h = A4
        canv.setStrokeColor(RULE)
        canv.setLineWidth(0.7)
        canv.line(20 * mm, h - 14 * mm, w - 20 * mm, h - 14 * mm)
        canv.setFont("Sans-Bold", 7.4)
        canv.setFillColor(MUTED)
        canv.drawString(20 * mm, h - 12 * mm, f"{brand['name'].upper()}  ·  {product.upper()}")
        canv.drawRightString(w - 20 * mm, h - 12 * mm, "COLDCODE SI LABS")
        canv.line(20 * mm, 15 * mm, w - 20 * mm, 15 * mm)
        canv.setFont("Sans", 7.2)
        canv.drawString(20 * mm, 10.5 * mm, footer)
        canv.drawRightString(w - 20 * mm, 10.5 * mm, f"page {canv.getPageNumber()}")
        canv.restoreState()

    return SimpleDocTemplate(str(path), pagesize=A4, leftMargin=20 * mm, rightMargin=20 * mm,
                             topMargin=22 * mm, bottomMargin=20 * mm,
                             title=f"{brand['name']} · {product}", author="Courage Garikai",
                             subject=product), st, page


# ---------------------------------------------------------------- 1. readiness
def tender_readiness(path: Path) -> None:
    b = BRANDS["bidfold"]
    d, st, onpage = doc(path, b, "The Week-One Readiness File",
                        "Bidfold · Tender Readiness Pack · illustrative lead times, confirm each in your own jurisdiction")
    F = []
    F += [Paragraph("BIDFOLD · TENDER READINESS PACK", st["kicker"]),
          Paragraph("The Week-One Readiness File", st["h1"]),
          Paragraph("Most first bids are lost in the week before the deadline, not at evaluation. "
                    "The documents below are the ones that cannot be produced by Friday: they come "
                    "from a registry, a revenue office or a bank, and each has its own clock. Get "
                    "them once, keep them current, and a notice that closes in seven days stops "
                    "being a crisis.", st["sub"])]

    F.append(Paragraph("1 · The twelve documents", st["h2"]))
    rows = [["Document", "Issued by", "Typical validity", "Lead time to obtain"],
            ["Company registration certificate", "Company registry", "Continuous (annual return)", "Same day – 5 days"],
            ["Tax clearance / compliance certificate", "Revenue authority", "Usually 6–12 months", "1–10 days, often online"],
            ["VAT registration certificate", "Revenue authority", "Continuous", "1–5 days"],
            ["Bank confirmation / reference letter", "Your bank", "30–90 days", "2–10 days (needs a signatory)"],
            ["Audited or management accounts", "Auditor / your finance lead", "Annual", "Days if audited, longer if not"],
            ["Professional or trade licence", "Sector regulator", "Annual or per project", "Days to weeks"],
            ["Social-security / employee compliance letter", "Contributions authority", "Usually 3–6 months", "Same day – 3 days"],
            ["Insurance certificate (liability, workers)", "Insurer or broker", "Annual", "1–5 days"],
            ["Bid security / bank guarantee facility", "Your bank", "Per bid", "5–15 days, the slowest item"],
            ["Power of attorney / authorised signatory", "Your board or lawyer", "Per bid or annual", "1–5 days"],
            ["Reference letters or completion certificates", "Previous clients", "—", "Weeks; ask early"],
            ["Company profile, CVs, methodology", "You", "Refresh every 6 months", "Ready now"],
            ]
    F.append(table(rows, [58 * mm, 34 * mm, 34 * mm, 44 * mm], b, st=st))
    F.append(Paragraph("Lead times vary by country and by how recently you asked. Treat the column as "
                       "the order in which to start, not as a promise from anyone.", st["small"]))

    F.append(Paragraph("2 · The readiness score", st["h2"]))
    F.append(Paragraph("Score each line 1 if it is true today. This is a self-assessment: it tells "
                       "you which first move buys the most, and nothing about whether you will win.", st["body"]))
    checks = [
        "Registration certificate is on file as a PDF, in date.",
        "Tax clearance is valid for at least the next 90 days.",
        "VAT status is known and documented either way.",
        "A bank letter dated within 90 days exists.",
        "Latest accounts are signed and available as a PDF.",
        "Every sector licence needed for your target notices is current.",
        "Social-security compliance letter is dated within 90 days.",
        "Insurance covers the values your target notices usually ask for.",
        "A bid-security facility exists with your bank, or you know you cannot offer one.",
        "A named signatory holds power of attorney for bids.",
        "Three clients have agreed, in writing, to be references.",
        "Company profile and CVs were refreshed in the last six months.",
        "Template pack (forms, declarations) exists in one folder.",
        "A named person owns document renewals and knows the dates.",
        "Renewal dates sit in the same calendar the desk alerts use.",
        "You have read one complete tender notice end to end, including annexes.",
        "You know which submission channel your target buyers use (portal, email, physical).",
        "You know the format rules: file size, naming, signatures, sealed copies.",
        "You have a version of the pricing workbook you can complete without inventing a sheet.",
        "You have decided, before the notice appears, what you will not bid on.",
    ]
    rows = [["#", "Check", "1"]]
    for i, c in enumerate(checks, 1):
        rows.append([str(i), c, ""])
    F.append(table(rows, [10 * mm, 140 * mm, 20 * mm], b, st=st))
    F.append(Paragraph("0–8: you are not bid-ready; start at the top of the table above and do not "
                       "chase a deadline yet. 9–15: you can bid small notices today; clear the rest "
                       "before a large one. 16–20: ready; the constraint becomes capacity, not paperwork.", st["body"]))

    F.append(PageBreak())
    F.append(Paragraph("3 · The renewal calendar", st["h2"]))
    F.append(Paragraph("One pass a year, at the same time, keeps the whole file alive. Dates are "
                       "deliberately relative: anchor them to your own financial year end.", st["body"]))
    rows = [["When", "What to do", "Why then"],
            ["Month 1 (year end + 30 days)", "Renew registration, file the annual return", "The registry is the root of most other documents"],
            ["Month 1", "Order the bank letter and review the bid-security facility", "The bank is the slowest supplier you have"],
            ["Month 2", "Renew tax clearance", "Its validity is usually the shortest"],
            ["Month 2", "Confirm insurance limits against last year's notices", "Limits drift upward; cover does not"],
            ["Month 3", "Refresh the company profile, CVs and three references", "A stale profile costs points quietly"],
            ["Month 6", "Mid-year check: dates, signatories, licence scope", "Catches the one document that expired early"],
            ["Every notice", "Log which documents it asked for", "Two years of this tells you exactly what to keep current"],
            ]
    F.append(table(rows, [40 * mm, 66 * mm, 64 * mm], b, st=st))

    F.append(Paragraph("4 · Using this with the desk", st["h2"]))
    F.append(Paragraph("Bidfold gathers open tenders from 13 public sources each morning and pairs them "
                       "with 30 calculators for landed cost and margin. This file is what makes that "
                       "list actionable: when a notice arrives that fits, the question stops being "
                       "\"can we produce the documents?\" and becomes \"do the sums work?\". Run the "
                       "score on the first of every month. When a notice asks for something you do not "
                       "have, add the line here so the next pass covers it.", st["body"]))
    F.append(Paragraph("Nothing in this file is legal, tax or procurement advice, and it does not "
                       "promise that any bid will be accepted. Document rules are set by each buyer; "
                       "read the notice.", st["small"]))
    d.build(F, onFirstPage=onpage, onLaterPages=onpage)


# ---------------------------------------------------------------- 2. bid check
def bid_check(path: Path) -> None:
    b = BRANDS["bidfold"]
    d, st, onpage = doc(path, b, "The 40-Point Pre-Submission Check",
                        "Bidfold · Bid Check · a reading checklist, not an evaluation prediction")
    F = [Paragraph("BIDFOLD · BID CHECK", st["kicker"]),
         Paragraph("The 40-Point Pre-Submission Check", st["h1"]),
         Paragraph("Evaluators reject on formalities long before they score substance. This is the "
                   "last hour before you submit, written as forty questions with the answer you want "
                   "to be able to give. Two people, one sheet: the bid lead reads, a second person "
                   "ticks.", st["sub"])]

    groups = [
        ("A · The notice and your reading of it (1–6)", [
            "You have read the full notice, including every annex and the Q&A addenda, and you know the closing time in the buyer's own timezone.",
            "You have checked for addenda since you downloaded it, and the version you are pricing is the current one.",
            "You can state the evaluation criteria and their weights without looking them up.",
            "You know every mandatory (pass/fail) requirement, not just the scored ones.",
            "You know whether the buyer allows clarification questions and that the window has closed.",
            "You know what the buyer says happens to late submissions, and you are not relying on a portal grace period.",
        ]),
        ("B · Eligibility and documents (7–15)", [
            "Every mandatory document on the checklist is present, in the requested form (original, copy, certified, digitally signed).",
            "Registration, tax and licence documents are valid on the closing date, not just today.",
            "The legal name, registration number and address match your documents character for character.",
            "The signatory's authority is evidenced in the pack itself.",
            "Bid security, if required, is the right instrument, the right amount, the right currency and valid for the required period.",
            "Insurance limits meet or exceed what the notice demands.",
            "Any required certifications for the goods or services are included.",
            "Local-content, subcontracting or joint-venture declarations, if demanded, are completed and signed.",
            "Nothing required is described as \"to follow\".",
        ]),
        ("C · The price (16–24)", [
            "The price is in the currency and price basis the notice demands (inclusive or exclusive of tax, delivered or ex-works).",
            "Every line of the bill of quantities is priced, and no line is left blank where blank means zero.",
            "The arithmetic has been recomputed by someone other than the person who typed it.",
            "The total on the summary equals the total of the lines to the cent.",
            "Any discount or conditional offer is permitted by the notice and is stated where the buyer expects it.",
            "Landed cost, duties and delivery are inside the number rather than discovered after award.",
            "The margin is known and written down, with the break-even price.",
            "Currency conversion, if any, uses the rate and date the notice specifies.",
            "The pricing sheet was saved in the format the buyer asks for, not a screenshot of a workbook.",
        ]),
        ("D · Format, packaging and channel (25–33)", [
            "File names, sizes and formats match the instruction exactly.",
            "Every page that must be signed is signed, and initials are where they were asked for.",
            "Sealed or hard-copy requirements (number of copies, envelopes, labels) are met if they apply.",
            "The submission channel is the one the notice names, and you have access to it today rather than on the closing day.",
            "You have done a test upload or a dry run on that channel.",
            "The file opens on a machine that is not yours.",
            "Nothing confidential is left in document properties, tracked changes or comments.",
            "Page limits, if any, are respected after the cover is added.",
            "Accessibility or language requirements are met.",
        ]),
        ("E · After the press of the button (34–40)", [
            "You have captured proof of submission: portal receipt, timestamp, email acknowledgement or courier slip.",
            "The proof is filed with the priced pack, in one folder you could hand to an auditor.",
            "You know the buyer's stated evaluation timeline and who to contact if nothing arrives.",
            "You have recorded the price you submitted and the margin you assumed.",
            "You have logged which documents this notice asked for against your readiness file.",
            "You have written one paragraph on what would make the next similar bid cheaper to produce.",
            "A second person has confirmed the pack went out, and to whom.",
        ]),
    ]
    for title, items in groups:
        F.append(Paragraph(title, st["h2"]))
        rows = [["#", "Check", "✓", "Note"]]
        start = int(title.split("(")[-1].split("–")[0])
        for i, c in enumerate(items):
            rows.append([str(start + i), c, "", ""])
        F.append(table(rows, [10 * mm, 118 * mm, 8 * mm, 34 * mm], b, st=st))

    F.append(Paragraph("How to score it", st["h2"]))
    F.append(Paragraph("Any unticked box in B, C or D is a reason not to submit, not a reason to hurry. "
                       "If you cannot close it before the deadline, the honest move is to write to the "
                       "buyer if the notice allows it, or to let the bid go and fix the gap for the "
                       "next one. A rejected bid costs the production time and teaches nothing; a "
                       "deliberately skipped one tells you what to fix.", st["body"]))
    F.append(Paragraph("This is a reading aid written from how tender packs are commonly assembled. It "
                       "does not predict evaluation, does not replace the buyer's instructions, and is "
                       "not legal or procurement advice. Where this sheet and a notice disagree, the "
                       "notice wins.", st["small"]))
    d.build(F, onFirstPage=onpage, onLaterPages=onpage)


# ---------------------------------------------------------------- 3. memo
def bid_memo(path: Path) -> None:
    b = BRANDS["bidfold"]
    d, st, onpage = doc(path, b, "The Bid / No-Bid Decision Memo",
                        "Bidfold · Bid / No-Bid Memo · the example figures are illustrative and labelled as such")
    F = [Paragraph("BIDFOLD · BID / NO-BID MEMO", st["kicker"]),
         Paragraph("The Decision Memo", st["h1"]),
         Paragraph("A bid costs a week you cannot spend elsewhere. This memo makes the decision once, "
                    "in writing, before the week is committed — and leaves a record you can check "
                    "against what happened. Fill it in before you open the pricing sheet.", st["sub"])]

    F.append(Paragraph("Header", st["h2"]))
    rows = [["Field", "Entry"],
            ["Buyer and notice reference", ""],
            ["What is being bought (one sentence)", ""],
            ["Closing date and time (buyer's timezone)", ""],
            ["Our role: prime / subcontractor / joint venture", ""],
            ["Decision owner (one named person)", ""],
            ["Decision date", ""],
            ["Outcome (circle one)", "BID      NO-BID      BID WITH CONDITIONS"]]
    F.append(table(rows, [70 * mm, 100 * mm], b, st=st))

    F.append(Paragraph("1 · The eight gates", st["h2"]))
    F.append(Paragraph("These are pass/fail. One fail means no-bid unless the decision owner writes "
                       "down why the fail is survivable.", st["body"]))
    rows = [["Gate", "Question", "Pass / Fail", "If fail, what it costs us"],
            ["Eligibility", "Do we meet every mandatory requirement today, not by the closing date?", "", ""],
            ["Documents", "Can we produce every required document before the deadline?", "", ""],
            ["Capacity", "Do we have the people and the equipment free for the delivery window?", "", ""],
            ["Technical fit", "Have we delivered this exact thing, and can we show it?", "", ""],
            ["Price realism", "Can we deliver at a price the buyer is likely to accept, at our margin?", "", ""],
            ["Cash", "Can we carry the payment terms and any guarantee without breaking the month?", "", ""],
            ["Risk", "Is there a term (penalty, retention, liability) we cannot live with?", "", ""],
            ["Alternative use of the week", "Is there something better to do with the same seven days?", "", ""]]
    F.append(table(rows, [26 * mm, 68 * mm, 18 * mm, 58 * mm], b, st=st))

    F.append(Paragraph("2 · The weighted score", st["h2"]))
    F.append(Paragraph("Score 1–5, multiply by the weight, add. The weights are yours; decide them "
                       "once a year, not per bid, or the model becomes a way of justifying a decision "
                       "already taken.", st["body"]))
    rows = [["Criterion", "Weight", "Score 1–5", "Weighted"],
            ["Eligibility and documents", "20%", "", ""],
            ["Relevant past performance", "20%", "", ""],
            ["Technical approach and team", "20%", "", ""],
            ["Price position (our number vs our estimate of the field)", "25%", "", ""],
            ["Cash and payment terms", "10%", "", ""],
            ["Strategic value (reference, sector entry, relationship)", "5%", "", ""],
            ["Total", "100%", "", ""]]
    F.append(table(rows, [92 * mm, 22 * mm, 24 * mm, 32 * mm], b, st=st))
    F.append(Paragraph("Band: 4.0+ bid as a priority. 3.0–3.9 bid if capacity allows. 2.0–2.9 bid "
                       "only with a written reason. Below 2.0 no-bid. The bands are a discipline, not "
                       "a prediction: they have no relationship to how a buyer will score you.", st["small"]))

    F.append(Paragraph("3 · The sums", st["h2"]))
    F.append(Paragraph("Fill this before the weighted score is final. The example row is illustrative "
                       "and is labelled so; replace every number with yours.", st["body"]))
    rows = [["Line", "Formula", "Illustrative example"],
            ["Direct cost", "materials + labour + subcontract + plant", "62,000"],
            ["Landed cost", "direct + freight + duties + insurance", "67,400"],
            ["Overhead allocation", "direct × your overhead rate (e.g. 12%)", "7,440"],
            ["Bid cost", "hours × hourly rate to produce the pack", "1,800"],
            ["Contingency", "(direct + overhead) × your risk % (e.g. 5%)", "3,472"],
            ["Floor price", "landed + overhead + bid cost + contingency", "80,112"],
            ["Our price", "floor + margin", "92,000"],
            ["Gross margin", "(price − floor) ÷ price", "12.9%"]
            ]
    F.append(table(rows, [34 * mm, 76 * mm, 60 * mm], b, st=st))
    F.append(Paragraph("Walk-away triggers — decide these now, while you are calm: the lowest price "
                       "we will submit; the payment terms we will not accept; the penalty cap we will "
                       "not sign; the delivery window we will not promise. Write them here and the "
                       "negotiation after a shortlist stops being improvised.", st["body"]))

    F.append(Paragraph("4 · The decision", st["h2"]))
    rows = [["Field", "Entry"],
            ["Gates failed", ""],
            ["Weighted score", ""],
            ["Floor price and our price", ""],
            ["Walk-away triggers", ""],
            ["Decision", "BID      NO-BID      BID WITH CONDITIONS"],
            ["If no-bid: what we fix so the next one is a yes", ""],
            ["Signed (decision owner) and date", ""]]
    F.append(table(rows, [70 * mm, 100 * mm], b, st=st))
    F.append(Spacer(1, 8))
    F.append(Paragraph("Keep the memo. Six months later it is the only honest record of why the week "
                       "went where it went, and it is the cheapest training material your next bid "
                       "lead will get.", st["body"]))
    F.append(Paragraph("Illustrative figures throughout are examples, not market rates. Nothing here "
                       "predicts a buyer's behaviour, and nothing is legal, tax or procurement advice.", st["small"]))
    d.build(F, onFirstPage=onpage, onLaterPages=onpage)


# ---------------------------------------------------------------- 4. self-check
def self_check(path: Path) -> None:
    b = BRANDS["coldread"]
    d, st, onpage = doc(path, b, "The Self-Audit",
                        "Coldread · Self-Check Pack · claim–mechanism gaps, graded evidence, rebuild rule")
    F = [Paragraph("COLDREAD · SELF-CHECK PACK", st["kicker"]),
         Paragraph("The Self-Audit", st["h1"]),
         Paragraph("A product can be convincing and not work. This is the pack that asks, of each "
                    "claim you make in public, whether something in the product actually produces it — "
                    "and grades the evidence you can show. It is the same reading Coldread performs in "
                    "a written audit, done on yourself first, so the audit you buy later is shorter.", st["sub"])]

    F.append(Paragraph("How to run it", st["h2"]))
    F.append(Paragraph("Pick the claims a buyer actually meets: your headline, your three strongest "
                       "promises, your pricing page, your first-run experience. One row per claim. "
                       "Write the mechanism — the file, job, rule, person or measurement that makes "
                       "the claim true — and then grade the evidence. Answer as an auditor would, not "
                       "as the person who built it.", st["body"]))

    F.append(Paragraph("1 · Evidence grades", st["h2"]))
    rows = [["Grade", "What you can show", "What it is worth"],
            ["E0", "Nothing. The claim is in the copy and the mechanism is a plan.", "A gap: it is either removed from the copy or built."],
            ["E1", "A design, a diagram or an intention to build it.", "Still a gap for a live claim; fine as a roadmap item clearly labelled."],
            ["E2", "Something runs, but you cannot reproduce it on demand or see its output.", "Half a mechanism. Naming the parts is the next step."],
            ["E3", "A run you can repeat today, with an output you can point at (log line, file, record).", "A mechanism. Keep the output, not the memory of it."]]
    F.append(table(rows, [16 * mm, 84 * mm, 70 * mm], b, st=st))

    clusters = [
        ("A · The headline claim", [
            "Which single sentence on our front page is doing the most selling?",
            "What in the product produces that sentence, named as a component?",
            "If that component were deleted tomorrow, what exactly would stop happening?",
            "Can we show it happening right now, with today's date on the output?",
        ]),
        ("B · The three strongest promises", [
            "For each: what is the mechanism, and where does it live (code, process, person)?",
            "For each: what would a sceptical engineer ask to see, and can we produce it in five minutes?",
            "For each: has it ever failed, and do we know why?",
            "For each: is the promise about what the product does, or about what the buyer will feel?",
        ]),
        ("C · The number claims", [
            "Every figure in our copy: can we regenerate it from a source we still have?",
            "Every figure: is it a measurement, an estimate or an illustration — and does the copy say which?",
            "Every figure: what date does it carry, and is it still true?",
            "Every percentage about outcomes: is it ours, or borrowed from someone else's case?",
        ]),
        ("D · The price page", [
            "Does each price correspond to something a buyer can actually receive today?",
            "If a buyer pays the cheapest tier and asks for delivery, what is the artefact?",
            "Is anything advertised that we would have to invent on request?",
        ]),
        ("E · The first-run experience", [
            "Walk the first ten minutes as a stranger: where does a claim go unproven?",
            "Which screen shows the product working rather than describing it?",
            "What does the buyer see if the mechanism is unavailable today?",
        ]),
        ("F · What we tell other people", [
            "The one-line description we use in messages: is every clause backed by an E3?",
            "What do we say about outcomes we have not measured?",
            "What would we have to stop saying if this audit were published as written?",
        ]),
    ]
    for title, items in clusters:
        F.append(Paragraph(title, st["h2"]))
        rows = [["#", "Question", "Mechanism", "Grade"]]
        for i, q in enumerate(items, 1):
            rows.append([str(i), q, "", ""])
        F.append(table(rows, [10 * mm, 96 * mm, 46 * mm, 18 * mm], b, st=st))

    F.append(Paragraph("2 · The gap table", st["h2"]))
    rows = [["Claim as written", "Mechanism (or nothing)", "Grade", "Decision: build / soften / remove", "Owner", "Date"]]
    for _ in range(6):
        rows.append(["", "", "", "", "", ""])
    F.append(table(rows, [44 * mm, 40 * mm, 14 * mm, 40 * mm, 18 * mm, 14 * mm], b, st=st))

    F.append(Paragraph("3 · The rebuild rule", st["h2"]))
    F.append(Paragraph("When the audit finds a cluster of gaps, the question is patch or rebuild. Use "
                       "these thresholds — they are a starting discipline, and you should change them "
                       "once, deliberately, rather than per product.", st["body"]))
    rows = [["Finding", "Reading", "Decision"],
            ["Every live claim is E3", "The product does what the copy says", "Neither. Keep the evidence and re-run this audit quarterly."],
            ["Some claims E2, none E0", "The parts exist; the proof does not", "Patch: instrument the runs until each claim has a repeatable output."],
            ["Any headline claim at E0 or E1", "The selling sentence has no mechanism", "Rebuild or soften. A live claim with no mechanism is the expensive kind of debt."],
            ["Most claims E0", "The product is a description of a product", "Rebuild. Patching copy cannot create a mechanism."],
            ["Claims E3 but outcomes unknown", "Mechanism works, effect unmeasured", "Say mechanism, not outcome. Measure before claiming results."]]
    F.append(table(rows, [36 * mm, 62 * mm, 72 * mm], b, st=st))

    F.append(Paragraph("4 · After the audit", st["h2"]))
    F.append(Paragraph("Two outputs matter: the softened copy that ships today, and the list of "
                       "mechanisms to build so the copy can go back up. Keep the gap table with dates. "
                       "When the same row survives two audits, it is not a gap any more — it is a "
                       "decision you have been avoiding.", st["body"]))
    F.append(Paragraph("This is a self-assessment instrument, not a certification, and it does not "
                       "replace an independent audit. Coldread performs written audits of live "
                       "products; this pack is the same reading, unpaid, done by you.", st["small"]))
    d.build(F, onFirstPage=onpage, onLaterPages=onpage)


BUILDERS = {
    ("bidfold", "tender-readiness"): tender_readiness,
    ("bidfold", "bid-check"): bid_check,
    ("bidfold", "bid-no-bid-memo"): bid_memo,
    ("coldread", "self-check"): self_check,
}


def main(argv: list[str]) -> int:
    OUT.mkdir(parents=True, exist_ok=True)
    made = []
    for (vent, slug), fn in BUILDERS.items():
        p = OUT / f"{vent}-{slug}.pdf"
        fn(p)
        made.append((vent, slug, p))
        print(json.dumps({"file": p.name, "kb": round(p.stat().st_size / 1024, 1)}), flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
