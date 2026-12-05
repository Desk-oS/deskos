# What a Bidfold buyer receives

Every paid Bidfold product promised something in its own copy and handed over nothing. This
directory is that something: the files, the generator that rebuilds each of them, and the map from
product to file. Nothing here is a marketing asset — if a product page mentions a file, the file is
in this tree.

| Product | Price | Files the buyer gets | Why these |
|---|---|---|---|
| **Bidfold Free Desk** | $0 | `worker/assets/files/Bidfold-*-workbook.xlsx` (3 pillar workbooks, 30 calculators) | the free tier advertises all 30 calculators in the browser *and* as Excel; those workbooks already lived in `worker/assets/files` and are unchanged |
| **Bidfold Pro** | $19/mo | the three pillar workbooks + `calculators/bidfold-30-tender-calculators.xlsx` | Pro promises the "complete Readiness Suite"; the money workbook is the half the pillar books do not cover (landed cost, labour on-costs, retention, FX, tax, LDs, floor price) |
| **Bidfold Bid Desk** | $69/mo | everything in Pro, plus `packs/*.pdf` and `templates/*` | the desk adds human memos and checks; the packs are the reading instruments those services are delivered with, so a desk subscriber can do the first pass themselves |
| **Bidfold Complete** | $399/mo | everything above | the page says "every tool, feed, workbook, setup and human bid review in one package" |
| **Bidfold Everything Included** | $1,000/mo | everything above | the page states the human allowance (2 memos + 2 checks/month, one desk re-run) and folds every one-off in |
| **Bidfold Bid Check** | $39 | `packs/bidfold-bid-check.pdf` | a 40-point pre-submission reading sheet; the paid service is a person doing the reading and returning written findings |
| **Bidfold Bid / No-Bid Memo** | $29 | `packs/bidfold-bid-no-bid-memo.pdf` | the analyst's own framework — gates, weighted score, margin arithmetic — so the buyer can form a view while the memo is written |
| **Bidfold Tender Readiness Pack** | $9 | `packs/bidfold-tender-readiness.pdf` + `templates/*` (2 × Excel, 2 × Word) | the page promised "a compliance matrix, a submission planner, a key expert CV template and a technical proposal skeleton, in Excel and Word". None of those four existed until now. |
| **Bidfold Desk Setup** | $39 | nothing downloadable | it is a service: the desk configured for the buyer's sectors and regions, confirmed in writing |

## The files

**`calculators/bidfold-30-tender-calculators.xlsx`** — 31 sheets: an index and thirty live
calculators (landed cost, unit-rate build-up, labour on-costs, plant utilisation, wastage, overhead
recovery, preliminaries, contingency, bid security, retention, break-even, margin vs markup,
escalation, FX, tax treatment, discount impact, variation rates, daywork, subcontract vs
self-perform, mobilisation, import clearing, defects provision, liquidated damages, cost of delay,
gang size, idle plant, bid cost, price-to-win, rebates, win-price floor). Every sheet prints its own
formula in words beside the live calculation, because a number you cannot explain to a buyer's
auditor is not a number you can defend.

**`packs/`** — the three reading instruments (pre-submission check, decision memo, readiness file).

**`templates/`** — the four files the Tender Readiness page always promised:
- `bidfold-compliance-matrix.xlsx` — one row per requirement, status dropdowns, live status counts, filter to *Missing* before submitting;
- `bidfold-submission-planner.xlsx` — every internal due date worked back from the closing date typed into D4 (`WORKDAY.INTL`);
- `bidfold-key-expert-cv.docx` — the CV in the order funders ask for it;
- `bidfold-technical-proposal-skeleton.docx` — sections in the order evaluators score them.

**`tools/`** — the generators. `bidfold_calculators.py`, `deliverables.py`, `templates.py`. Each is
the only place its file's content lives, so a correction is made once and rebuilt:

```
python3 products/tools/bidfold_calculators.py     # -> calculators/bidfold-30-tender-calculators.xlsx
python3 products/tools/deliverables.py            # -> packs/*.pdf
python3 products/tools/templates.py               # -> templates/*
```

They need `openpyxl`, `python-docx` and `reportlab`.

## Delivery

The files are handed over inside Whop, in each company's private **Purchases** experience — visible
to buyers (every purchase makes a member) and to nobody else. The mechanics, and the one limitation
of Whop's API here (files cannot be attached to a post with a company key; a private file's URL
expires in 24 hours), are documented in `docs/DELIVERY.md` at the repo root.

## Rules that hold for every file in this tree

1. No invented facts. Tags, sources, prices and capability claims come from the product page or the
   venture's own `facts.json`.
2. Every example number is labelled illustrative on the face of the sheet.
3. Tax, duty, retention, LD rates and rebates are **inputs**, never asserted defaults — they differ
   by country and by notice, and a bid priced on a borrowed rate is a bid priced wrong.
4. Nothing promises a win, a score, a ranking or a buyer's decision.
