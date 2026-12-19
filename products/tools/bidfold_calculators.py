"""Bidfold's 30 tender calculators, as one working workbook.

The Bid Desk has advertised "30 working calculators for tender sums, each showing its formula"
since it launched. Nothing behind that sentence existed. This builds it: thirty sheets, each with
its inputs, a live calculation, the formula written out in words, and a note saying what the number
is and is not.

Rules kept throughout:
  * every sheet is driven by cells, never a typed result - change an input and the answer moves;
  * the formula is printed on the sheet as well as implemented, because a bid number you cannot
    explain to a buyer's auditor is not a number you can defend;
  * worked examples carry illustrative figures and say so in the sheet;
  * no jurisdiction-specific rates are asserted. Duty, VAT, levies and retention are inputs, since
    they differ by country and by notice.

    python3 products/tools/bidfold_calculators.py   # write into products/calculators/
"""
from __future__ import annotations

import json
from pathlib import Path

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

OUT = Path(__file__).resolve().parents[1] / "calculators"
ACCENT = "1D4E89"
INK = "17130F"
IN_FILL = PatternFill("solid", fgColor="FFF3C4")     # yellow = you type here
OUT_FILL = PatternFill("solid", fgColor="E7EEF7")    # blue = the answer
THIN = Side(style="thin", color="CFC6B8")
BOX = Border(left=THIN, right=THIN, top=THIN, bottom=THIN)
TITLE = Font(bold=True, size=15, color=ACCENT, name="Calibri")
SUB = Font(italic=True, size=9.5, color="6B6257", name="Calibri")
HEAD = Font(bold=True, size=9.5, color="FFFFFF", name="Calibri")
BOLD = Font(bold=True, size=10, name="Calibri")
BODYC = Font(size=10, name="Calibri")
MONO = Font(size=9.5, name="Consolas", color="3A3A3A")


def money(cell):
    cell.number_format = '"$"#,##0.00'
    cell.fill = OUT_FILL
    cell.font = BOLD
    cell.border = BOX


def pct(cell):
    cell.number_format = "0.0%"
    cell.fill = OUT_FILL
    cell.font = BOLD
    cell.border = BOX


def num(cell):
    cell.number_format = "#,##0.00"
    cell.fill = OUT_FILL
    cell.font = BOLD
    cell.border = BOX


def build(ws, spec: dict) -> None:
    ws.sheet_view.showGridLines = False
    ws.column_dimensions["A"].width = 3
    ws.column_dimensions["B"].width = 46
    ws.column_dimensions["C"].width = 16
    ws.column_dimensions["D"].width = 15
    ws.column_dimensions["E"].width = 64

    ws["B1"] = spec["title"]
    ws["B1"].font = TITLE
    ws["B2"] = spec["purpose"]
    ws["B2"].font = SUB

    row = 4
    ws.cell(row=row, column=2, value="INPUTS — type in the yellow cells").font = BOLD
    ws.cell(row=row, column=2).fill = PatternFill("solid", fgColor="FFF3C4")
    row += 1
    for label, value, unit, note in spec["inputs"]:
        ws.cell(row=row, column=2, value=label).font = BODYC
        c = ws.cell(row=row, column=3, value=value)
        money(c) if unit == "currency" else num(c)
        if unit == "%":
            pct(c)
        ws.cell(row=row, column=4, value=unit).font = Font(size=9, color="6B6257", name="Calibri")
        ws.cell(row=row, column=5, value=note).font = SUB
        row += 1

    row += 1
    ws.cell(row=row, column=2, value="WORKING").font = BOLD
    row += 1
    for label, formula, fmt, note in spec["calc"]:
        ws.cell(row=row, column=2, value=label).font = BODYC
        c = ws.cell(row=row, column=3, value=formula)
        {"money": money, "pct": pct, "num": num, "hours": num}.get(fmt, num)(c)
        c.alignment = Alignment(horizontal="right")
        ws.cell(row=row, column=5, value=note).font = SUB
        row += 1

    row += 1
    ws.cell(row=row, column=2, value="THE FORMULA, IN WORDS").font = BOLD
    row += 1
    c = ws.cell(row=row, column=2, value=spec["words"])
    c.font = MONO
    c.alignment = Alignment(wrap_text=True, vertical="top")
    ws.merge_cells(start_row=row, start_column=2, end_row=row, end_column=5)
    ws.row_dimensions[row].height = 46

    row += 2
    c = ws.cell(row=row, column=2, value=spec["caution"])
    c.font = SUB
    c.alignment = Alignment(wrap_text=True, vertical="top")
    ws.merge_cells(start_row=row, start_column=2, end_row=row, end_column=5)
    ws.row_dimensions[row].height = 40



def build(ws, spec: dict) -> None:
    ws.sheet_view.showGridLines = False
    ws.column_dimensions["A"].width = 3
    ws.column_dimensions["B"].width = 46
    ws.column_dimensions["C"].width = 16
    ws.column_dimensions["D"].width = 15
    ws.column_dimensions["E"].width = 64

    ws["B1"] = spec["title"]
    ws["B1"].font = TITLE
    ws["B2"] = spec["purpose"]
    ws["B2"].font = SUB

    addr: dict[str, str] = {}
    row = 4
    ws.cell(row=row, column=2, value="INPUTS — type in the yellow cells").font = BOLD
    ws.cell(row=row, column=2).fill = PatternFill("solid", fgColor="FFF3C4")
    row += 1
    for key, label, value, unit, note in spec["inputs"]:
        ws.cell(row=row, column=2, value=label).font = BODYC
        c = ws.cell(row=row, column=3, value=value)
        money(c) if unit == "currency" else num(c)
        if unit == "%":
            pct(c)
        ws.cell(row=row, column=4, value=unit).font = Font(size=9, color="6B6257", name="Calibri")
        ws.cell(row=row, column=5, value=note).font = SUB
        addr[key] = f"$C${row}"
        row += 1

    row += 1
    ws.cell(row=row, column=2, value="WORKING").font = BOLD
    row += 1
    for key, label, template, fmt, note in spec["calc"]:
        ws.cell(row=row, column=2, value=label).font = BODYC
        formula = template
        for k in sorted(addr, key=len, reverse=True):
            formula = formula.replace("{" + k + "}", addr[k])
        c = ws.cell(row=row, column=3, value="=" + formula)
        {"money": money, "pct": pct, "num": num, "hours": num}.get(fmt, num)(c)
        c.alignment = Alignment(horizontal="right")
        ws.cell(row=row, column=5, value=note).font = SUB
        addr[key] = f"$C${row}"
        row += 1

    row += 1
    ws.cell(row=row, column=2, value="THE FORMULA, IN WORDS").font = BOLD
    row += 1
    c = ws.cell(row=row, column=2, value=spec["words"])
    c.font = MONO
    c.alignment = Alignment(wrap_text=True, vertical="top")
    ws.merge_cells(start_row=row, start_column=2, end_row=row, end_column=5)
    ws.row_dimensions[row].height = 46

    row += 2
    c = ws.cell(row=row, column=2, value=spec["caution"])
    c.font = SUB
    c.alignment = Alignment(wrap_text=True, vertical="top")
    ws.merge_cells(start_row=row, start_column=2, end_row=row, end_column=5)
    ws.row_dimensions[row].height = 40


# Each input is (key, label, value, unit, note). Each calculation is (key, label, template, fmt, note)
# where the template refers to inputs and earlier calculations by key — never by row number, because
# a row number guessed in a spec is a formula that quietly reads the wrong cell.
def sheet_specs() -> list[dict]:
    S = []

    def add(title, purpose, inputs, calc, words, caution):
        S.append(dict(title=title, purpose=purpose, inputs=inputs, calc=calc, words=words,
                      caution=caution))

    add("1 · Landed cost",
        "What a delivered unit actually costs before you put a price on it.",
        [("sup", "Supplier price per unit", 100.0, "currency", "Ex-works or FOB, whichever your quote is"),
         ("fre", "Freight per unit", 12.0, "currency", ""),
         ("ins", "Insurance per unit", 1.5, "currency", ""),
         ("duty", "Import duty rate", 0.15, "%", "As your notice and tariff book state"),
         ("clr", "Clearing and handling per unit", 4.0, "currency", ""),
         ("inl", "Inland transport per unit", 6.0, "currency", "")],
        [("landed", "Landed cost per unit", "{sup}+{fre}+{ins}+({sup}*{duty})+{clr}+{inl}", "money",
          "Supplier + freight + insurance + duty on the supplier price + clearing + inland"),
         ("dutypaid", "Duty paid per unit", "{sup}*{duty}", "money", ""),
         ("logshare", "Logistics share of landed cost", "({fre}+{ins}+{clr}+{inl})/{landed}", "pct",
          "If this is high, the number is a shipping problem")],
        "landed = supplier + freight + insurance + (supplier × duty rate) + clearing + inland transport",
        "Duty is calculated on the supplier price here. Some jurisdictions assess it on CIF. Set the duty "
        "cell to whichever base your notice and tariff book specify before you price anything.")

    add("2 · Unit rate build-up",
        "The one sheet every priced schedule needs: what makes up one unit of work.",
        [("lab", "Labour cost per unit", 40.0, "currency", ""),
         ("mat", "Material cost per unit", 55.0, "currency", ""),
         ("plnt", "Plant cost per unit", 18.0, "currency", ""),
         ("sub", "Subcontract cost per unit", 10.0, "currency", ""),
         ("waste", "Wastage allowance", 0.05, "%", "On materials"),
         ("oh", "Overhead recovery rate", 0.12, "%", "On direct cost"),
         ("risk", "Risk allowance", 0.05, "%", "On direct cost"),
         ("marg", "Target margin", 0.15, "%", "On the selling price")],
        [("direct", "Direct cost per unit", "{lab}+{mat}+{plnt}+{sub}", "money",
          "Labour + material + plant + subcontract"),
         ("wcost", "Wastage cost", "{mat}*{waste}", "money", "Applied to material only"),
         ("ohrec", "Overheads recovered", "({direct}+{wcost})*{oh}", "money", ""),
         ("riskall", "Risk allowance", "({direct}+{wcost})*{risk}", "money", ""),
         ("cost", "Cost per unit before margin", "{direct}+{wcost}+{ohrec}+{riskall}", "money", ""),
         ("rate", "Rate at the target margin", "{cost}/(1-{marg})", "money",
          "Divide by (1 − margin): margin is on the selling price, not the cost")],
        "rate = (labour + material + plant + subcontract + wastage + overheads + risk) ÷ (1 − margin)",
        "Markup and margin are not the same thing. A 15% markup on 100 is a price of 115 and a margin "
        "of 13%. The last working row divides rather than multiplies for that reason.")

    add("3 · Labour rate with on-costs",
        "The hourly rate you should actually charge for a person, including everything the wage slips do not show.",
        [("wage", "Basic hourly wage", 4.0, "currency", "As paid, per hour worked"),
         ("hrs", "Paid hours per week", 45.0, "hours", ""),
         ("soc", "Employer social contributions", 0.14, "%", "On wage bill"),
         ("leave", "Leave and public holidays", 0.08, "%", "Paid hours not worked"),
         ("ppe", "Training and PPE per hour", 0.25, "currency", ""),
         ("supv", "Supervision ratio", 0.10, "%", "Supervisor cost as a share of the gang"),
         ("nonprod", "Non-productive time", 0.12, "%", "Waiting, moving, rework")],
        [("base", "Cost per productive hour (wage only)", "{wage}*(1+{soc})*(1+{leave})", "money", ""),
         ("ppe2", "Add training and PPE", "{base}+{ppe}", "money", ""),
         ("sup2", "Add supervision", "{ppe2}*(1+{supv})", "money", ""),
         ("allin", "All-in cost per productive hour", "{sup2}/(1-{nonprod})", "money",
          "Dividing by (1 − non-productive share) turns paid hours into productive hours")],
        "all-in rate = ((wage × (1 + contributions) × (1 + leave)) + training + PPE) × (1 + supervision ratio) ÷ (1 − non-productive share)",
        "Non-productive time is the line bidders forget. If 12% of paid hours are waiting and moving, "
        "the gang costs 1 ÷ 0.88 more per productive hour, not 12% more.")

    add("4 · Plant and equipment rate",
        "Owning or hiring a machine is only half the cost; the other half is it standing still.",
        [("price", "Purchase price", 120000.0, "currency", "Leave 0 if the machine is hired"),
         ("hire", "Hire rate per day", 0.0, "currency", "Leave 0 if owned"),
         ("days", "Days on site", 60.0, "days", ""),
         ("util", "Utilisation", 0.65, "%", "Share of site days the machine actually works"),
         ("fuel", "Fuel per worked hour", 9.0, "currency", ""),
         ("oper", "Operator per worked hour", 6.0, "currency", ""),
         ("maint", "Maintenance as share of capital per year", 0.08, "%", ""),
         ("resid", "Residual value share", 0.25, "%", "Of purchase price")],
        [("dep", "Depreciation over the job", "IF({hire}>0,0,{price}*(1-{resid}))", "money", "Owned plant only"),
         ("hirecost", "Hire cost over the job", "IF({hire}>0,{hire}*{days},0)", "money", "Hire plant only: rate × days"),
         ("whours", "Worked hours", "{days}*{util}", "hours", "Days × utilisation"),
         ("fuelop", "Fuel and operator", "{whours}*({fuel}+{oper})", "money", ""),
         ("maintcost", "Maintenance share", "{price}*{maint}*{days}/365", "money", "Pro-rated to the days on site"),
         ("perhour", "Cost per worked hour", "({dep}+{hirecost}+{fuelop}+{maintcost})/{whours}", "money",
          "The number to put in the unit rate")],
        "cost per worked hour = (depreciation or hire + fuel + operator + maintenance) ÷ (days × utilisation)",
        "Utilisation is the whole calculation. Dropping it from 65% to 50% raises the hourly cost by "
        "30% on the same machine, and that difference is invisible in a bid until the job is over.")

    add("5 · Material wastage allowance",
        "Ordering exactly to the drawing is how you run short on the last day.",
        [("net", "Net quantity required", 1000.0, "units", "As measured"),
         ("cut", "Cutting and handling loss", 0.05, "%", ""),
         ("dmg", "Damage and rejection", 0.02, "%", ""),
         ("trans", "Breakage in transit", 0.01, "%", ""),
         ("unit", "Unit price", 12.0, "currency", "")],
        [("order", "Quantity to order", "{net}*(1+{cut})*(1+{dmg})*(1+{trans})", "num",
          "Compounded, not added: losses apply to what is left"),
         ("wcost", "Wastage cost", "({order}-{net})*{unit}", "money", ""),
         ("share", "Wastage as share of order value", "({order}-{net})/{order}", "pct", "")],
        "order quantity = net quantity × (1 + cutting loss) × (1 + damage) × (1 + transit breakage)",
        "Losses compound. Adding 5% + 2% + 1% gives 8%; compounding gives 8.2%. On a large material "
        "order the difference is real money, and the compounding version is the honest one.")

    add("6 · Overhead recovery",
        "The percentage that has to sit on every direct cost so the lights stay on.",
        [("oh", "Annual overhead total", 240000.0, "currency", "Rent, admin, insurance, management, IT, vehicles"),
         ("direct", "Annual direct cost you expect to recover", 1600000.0, "currency", "Realistic turnover at cost, not the dream"),
         ("covered", "Overhead already covered by other work", 0.0, "currency", "")],
        [("unrec", "Unrecovered overhead", "{oh}-{covered}", "money", ""),
         ("rate", "Recovery rate", "{unrec}/{direct}", "pct", "Applied to every direct cost line"),
         ("per1000", "Overhead per 1,000 of direct cost", "{rate}*1000", "money", "")],
        "recovery rate = (annual overhead − overhead already covered) ÷ annual direct cost",
        "Use the turnover you expect, not the turnover you would like. A rate calculated on optimistic "
        "volume under-recovers in a quiet year, which is exactly the year it matters.")

    add("7 · Preliminaries percentage",
        "Site setup, supervision and running costs that belong to the project, not to any one line item.",
        [("est", "Site establishment", 18000.0, "currency", "Offices, fencing, services, signage"),
         ("supv", "Site supervision per month", 6000.0, "currency", ""),
         ("months", "Duration", 5.0, "months", ""),
         ("running", "Site running costs per month", 3500.0, "currency", "Power, water, security, cleaning"),
         ("works", "Direct works value", 400000.0, "currency", "The priced schedule without preliminaries"),
         ("demo", "Demobilisation", 4000.0, "currency", "")],
        [("total", "Preliminaries total", "{est}+({supv}*{months})+({running}*{months})+{demo}", "money", ""),
         ("share", "Preliminaries as share of works", "{total}/{works}", "pct", ""),
         ("permonth", "Preliminaries per month", "{total}/{months}", "money",
          "What the site costs before a single unit is built")],
        "preliminaries = establishment + (supervision × months) + (running costs × months) + demobilisation",
        "Preliminaries are where a short programme quietly becomes an expensive one: they scale with "
        "time, so an extension of time is rarely cost-neutral even when the buyer grants it.")

    add("8 · Contingency and risk allowance",
        "A single number for the things you know are uncertain, kept honest by naming them.",
        [("base", "Base estimated cost", 500000.0, "currency", ""),
         ("known", "Known-unknown allowance", 0.05, "%", "Quantities, rates, access"),
         ("design", "Design and scope risk", 0.03, "%", "Interpretation of the specification"),
         ("pricerisk", "Price risk (materials, FX, labour)", 0.04, "%", ""),
         ("sched", "Schedule risk", 0.02, "%", "")],
        [("risk", "Total risk allowance", "{base}*({known}+{design}+{pricerisk}+{sched})", "money", ""),
         ("withrisk", "Cost including risk", "{base}+{risk}", "money", ""),
         ("share", "Risk as share of bid", "{risk}/{withrisk}", "pct", ""),
         ("onemonth", "Allowance for one named event", "{base}*0.02", "money",
          "Illustrative: a 2% event allowance — replace with your own named event")],
        "risk allowance = base cost × (known-unknown + design + price + schedule)",
        "A percentage nobody can explain is not a contingency, it is a hope. Name the events behind "
        "each line in your bid file; if an event happens, you will need that note to justify the claim.")

    add("9 · Bid security and guarantee cost",
        "The price of being allowed to bid, and of being trusted after you win.",
        [("bidamt", "Bid security amount", 25000.0, "currency", "As the notice states, usually a % of the bid"),
         ("bidrate", "Bid security rate per year", 0.045, "%", "Bank or insurer charge for the facility"),
         ("days", "Days the security is held", 120.0, "days", "Often longer than the validity the notice admits"),
         ("bondamt", "Performance bond amount", 50000.0, "currency", "Usually 10% of the contract value"),
         ("bondrate", "Performance bond rate per year", 0.05, "%", ""),
         ("months", "Contract duration for the bond", 12.0, "months", ""),
         ("bidvalue", "Bid value (to express the cost as a share)", 500000.0, "currency", "")],
        [("bidcost", "Bid security cost", "{bidamt}*{bidrate}*{days}/365", "money", "Amount × rate × days held ÷ 365"),
         ("bondcost", "Performance bond cost", "{bondamt}*{bondrate}*{months}/12", "money", ""),
         ("total", "Total security cost", "{bidcost}+{bondcost}", "money", ""),
         ("share", "Security cost as share of the bid", "{total}/{bidvalue}", "pct", "")],
        "security cost = (amount × annual rate × days held ÷ 365) + (bond × rate × months ÷ 12)",
        "Facility charges are usually quoted per year, and bids usually hold the paper for weeks "
        "beyond the validity period. Count the days you will really be exposed, not the ones in the notice.")

    add("10 · Retention and cash flow",
        "What the buyer holds back, and what that costs you while it is held.",
        [("contract", "Contract value", 500000.0, "currency", ""),
         ("ret", "Retention percentage", 0.10, "%", ""),
         ("released", "Retention released at completion", 0.50, "%", "Share of retention released then"),
         ("defects", "Defects period", 12.0, "months", ""),
         ("coc", "Cost of capital", 0.18, "%", "Your overdraft or facility rate, per year")],
        [("held", "Retention held", "{contract}*{ret}", "money", ""),
         ("heldend", "Held until the end of the defects period", "(1-{released})*{held}", "money", ""),
         ("cost", "Cost of holding it", "{heldend}*{coc}*({defects}/12)", "money",
          "Held amount × cost of capital × years held"),
         ("share", "Retention as share of contract", "{held}/{contract}", "pct", "")],
        "cash cost = (retention × share held to the end) × cost of capital × (defects months ÷ 12)",
        "Retention is a price you pay to work for a buyer with a defects period. On a thin margin it "
        "can exceed the profit, which means the job should be priced higher or declined.")

    add("11 · Break-even price",
        "The number below which winning is losing.",
        [("direct", "Direct cost", 380000.0, "currency", ""),
         ("oh", "Overheads recovered", 45600.0, "currency", ""),
         ("security", "Retention and security cost", 9800.0, "currency", ""),
         ("bidcost", "Bid production cost", 4200.0, "currency", ""),
         ("risk", "Risk allowance", 19000.0, "currency", "")],
        [("full", "Full cost", "{direct}+{oh}+{security}+{bidcost}+{risk}", "money", ""),
         ("be", "Break-even price", "{full}", "money", "At this price the job earns nothing and loses nothing"),
         ("be10", "Break-even with a 10% margin", "{full}/(1-0.1)", "money", ""),
         ("be20", "Break-even with a 20% margin", "{full}/(1-0.2)", "money", "")],
        "break-even = direct + overheads + retention/security + bid cost + risk; add margin by dividing by (1 − margin)",
        "Bid cost is part of the cost of the job that wins. If you leave it out, every successful bid "
        "subsidises the tendering department and nothing shows it.")

    add("12 · Margin and markup converter",
        "The two words that cost bidders the most money when used interchangeably.",
        [("cost", "Cost", 1000.0, "currency", ""),
         ("pctg", "Your figure", 0.15, "%", "Enter either a margin or a markup")],
        [("asmargin", "Price using it as a margin", "{cost}/(1-{pctg})", "money", "Margin is a share of the price"),
         ("asmarkup", "Price using it as a markup", "{cost}*(1+{pctg})", "money", "Markup is a share of the cost"),
         ("diff", "Difference in price", "{asmargin}-{asmarkup}", "money", ""),
         ("implied", "Margin implied by the markup price", "({asmarkup}-{cost})/{asmarkup}", "pct",
          "What 15% markup really earns")],
        "price from margin = cost ÷ (1 − margin);  price from markup = cost × (1 + markup)",
        "On a 1,000 cost at 15%, the two conventions are 176 apart. In a competitive tender that is "
        "often the whole difference between first and fourth place — and the margin you thought you had.")

    add("13 · Price escalation",
        "For jobs that run long enough for input prices to move.",
        [("base", "Base price at tender", 500000.0, "currency", ""),
         ("exposed", "Share of price exposed to the index", 0.55, "%", "Materials and labour, not fixed overheads"),
         ("idx0", "Weighted input index at tender", 100.0, "index", "Use the published index your notice names"),
         ("idx1", "Expected weighted index at completion", 108.5, "index", ""),
         ("months", "Months to completion", 14.0, "months", "")],
        [("factor", "Escalation factor", "{idx1}/{idx0}", "num", ""),
         ("escalated", "Escalated price", "{base}*(1+({exposed}*({factor}-1)))", "money",
          "Only the exposed share is escalated"),
         ("amount", "Escalation amount", "{escalated}-{base}", "money", ""),
         ("permonth", "Escalation per month", "{amount}/{months}", "money", "")],
        "escalated price = base × (1 + exposed share × (completion index ÷ tender index − 1))",
        "Escalating the whole price overstates the claim; escalating only the exposed share is what a "
        "buyer's cost engineer will accept. Keep the index you used and the date you read it.")

    add("14 · Currency and FX buffer",
        "For bids priced in one currency and paid for in another.",
        [("fc", "Cost in foreign currency", 200000.0, "currency", ""),
         ("rate", "Rate today", 1.36, "rate", "Units of your currency per foreign unit"),
         ("days", "Days to payment", 120.0, "days", ""),
         ("move", "Expected adverse move", 0.06, "%", "Your view, written down"),
         ("hedge", "Hedging cost", 0.02, "%", "Cost of the cover, as a share of the amount")],
        [("today", "Cost at today's rate", "{fc}*{rate}", "money", ""),
         ("adverse", "Cost at the expected adverse rate", "{fc}*({rate}*(1+{move}))", "money", ""),
         ("hedgecost", "Hedging cost", "{adverse}*{hedge}", "money", ""),
         ("budget", "Budget cost to bid with", "MAX({today},{adverse})+{hedgecost}", "money",
          "The worse of the two, plus the cover")],
        "budget cost = max(cost at today's rate, cost at the expected adverse rate) + hedging cost",
        "Bidding at today's rate on a 120-day job is a bet on the currency. Either hedge it and price "
        "the hedge, or price the exposure — but choose deliberately, and write down which.")

    add("15 · Tax treatment",
        "Getting inclusive and exclusive the right way round before the price leaves your desk.",
        [("amount", "Amount", 200000.0, "currency", ""),
         ("rate", "Tax rate", 0.15, "%", "VAT, sales tax or equivalent"),
         ("inclusive", "Is your figure tax inclusive?", 0.0, "0/1", "1 = the figure already contains the tax"),
         ("recoverable", "Is the buyer able to recover the tax?", 1.0, "0/1", "0 = the tax is a real cost to them")],
        [("tax", "Tax amount", "IF({inclusive}=1,{amount}-({amount}/(1+{rate})),{amount}*{rate})", "money", ""),
         ("gross", "Gross price", "IF({inclusive}=1,{amount},{amount}*(1+{rate}))", "money", ""),
         ("net", "Net price", "IF({inclusive}=1,{amount}/(1+{rate}),{amount})", "money", ""),
         ("comparable", "Buyer's comparable cost", "IF({recoverable}=1,{net},{gross})", "money",
          "A buyer who cannot recover tax compares gross prices; one who can compares net")],
        "gross = net × (1 + rate);  net = gross ÷ (1 + rate)",
        "A notice that asks for tax-inclusive prices is scoring a different number from one that asks "
        "for net. Getting this wrong moves your price by the tax rate in a field where 2% decides awards.")

    add("16 · Discount impact",
        "What a discount really costs, and where it is better spent.",
        [("price", "Price", 500000.0, "currency", ""),
         ("cost", "Cost", 430000.0, "currency", ""),
         ("disc", "Proposed discount", 0.05, "%", "On price"),
         ("uplift", "Expected effect on win probability", 0.10, "%", "Your honest estimate, if you make one at all")],
        [("profit0", "Profit before discount", "{price}-{cost}", "money", ""),
         ("marg0", "Margin before discount", "({price}-{cost})/{price}", "pct", ""),
         ("price1", "Price after discount", "{price}*(1-{disc})", "money", ""),
         ("profit1", "Profit after discount", "{price1}-{cost}", "money", ""),
         ("marg1", "Margin after discount", "{profit1}/{price1}", "pct", ""),
         ("given", "Profit given up", "{profit0}-{profit1}", "money", "")],
        "new profit = price × (1 − discount) − cost;  margin = profit ÷ price",
        "A 5% discount on a 14% margin costs a third of the profit. Compare it with what the same "
        "money would buy if spent on the bid itself — better evidence, a sharper method, a second review.")

    add("17 · Variation rate",
        "The rate you will be paid for work the buyer adds later, decided now while you can still argue.",
        [("cost", "Direct cost of the variation", 8000.0, "currency", ""),
         ("prelims", "Preliminaries uplift", 0.06, "%", ""),
         ("oh", "Overhead recovery", 0.09, "%", ""),
         ("risk", "Risk allowance", 0.04, "%", ""),
         ("marg", "Margin", 0.12, "%", ""),
         ("disc", "Contract discount on new work", 0.0, "%", "If the contract applies the tender discount to variations")],
        [("withuplift", "Cost with uplift", "{cost}*(1+{prelims})*(1+{oh})*(1+{risk})", "money", ""),
         ("before", "Rate before discount", "{withuplift}/(1-{marg})", "money", ""),
         ("payable", "Rate payable", "{before}*(1-{disc})", "money", ""),
         ("effmarg", "Effective margin after discount", "({payable}-{cost})/{payable}", "pct", "")],
        "variation rate = cost × (1 + prelims) × (1 + overhead) × (1 + risk) ÷ (1 − margin), then apply any contract discount",
        "If the contract applies the tender discount to variations, a variation can be less profitable "
        "than the base work. Work out the effective margin before you sign, not when the instruction arrives.")

    add("18 · Daywork rates",
        "The hourly rates the buyer's clerk will sign when work is instructed outside the priced schedule.",
        [("lab", "All-in labour rate", 22.0, "currency", "From the labour calculator"),
         ("plant", "Plant rate", 45.0, "currency", ""),
         ("mat", "Material at cost", 30.0, "currency", ""),
         ("pctg", "Overhead and profit percentage", 0.15, "%", "On labour and plant only, or as the contract states"),
         ("hours", "Clerk-signed labour hours", 8.0, "hours", ""),
         ("phours", "Plant hours", 6.0, "hours", ""),
         ("matqty", "Material quantity", 1.0, "units", "")],
        [("labclaim", "Labour claimed", "{lab}*{hours}", "money", ""),
         ("plantclaim", "Plant claimed", "{plant}*{phours}", "money", ""),
         ("matclaim", "Materials claimed", "{mat}*{matqty}", "money", "Materials at cost, usually without the percentage"),
         ("pc", "Percentage applied", "({labclaim}+{plantclaim})*{pctg}", "money", ""),
         ("value", "Daywork value", "{labclaim}+{plantclaim}+{matclaim}+{pc}", "money", "")],
        "daywork = (labour rate × hours) + (plant rate × hours) + materials at cost + percentage on labour and plant",
        "Daywork is only worth what the clerk's signature says it is. Get the sheet signed the same day; "
        "reconstructing daywork at the end of a job is how claims turn into correspondence.")

    add("19 · Subcontract versus self-perform",
        "The decision that usually gets made by habit.",
        [("subq", "Subcontract quote", 180000.0, "currency", "All-in, per the quote"),
         ("lab", "Own labour cost", 120000.0, "currency", ""),
         ("plant", "Own plant cost", 25000.0, "currency", ""),
         ("mat", "Own material cost", 12000.0, "currency", ""),
         ("oh", "Supervision and overhead on own work", 0.14, "%", ""),
         ("risk", "Risk of own delivery", 0.05, "%", "Programme, quality, labour availability"),
         ("overrun", "Delivery overrun to test", 0.10, "%", "Sensitivity on your own delivery")],
        [("owncost", "Own cost before risk", "({lab}+{plant}+{mat})*(1+{oh})", "money", ""),
         ("ownrisk", "Own cost with risk", "{owncost}*(1+{risk})", "money", ""),
         ("diff", "Difference (subcontract − own)", "{subq}-{ownrisk}", "money",
          "Negative: subcontracting is cheaper on paper"),
         ("sensitivity", "Own cost if delivery runs over", "{ownrisk}*(1+{overrun})", "money", "")],
        "own cost = (labour + plant + material) × (1 + overhead) × (1 + risk)",
        "The subcontract quote includes someone else's risk and margin, and that is what you are buying. "
        "Compare it with your own cost including the risk of your own delivery, not the version where everything goes right.")

    add("20 · Mobilisation and demobilisation",
        "The cost of getting there and back, which belongs in every bid even when it has no line.",
        [("km", "Distance one way", 450.0, "km", ""),
         ("trips", "Return trips for plant", 3.0, "trips", ""),
         ("tripcost", "Low-bed cost per trip", 900.0, "currency", ""),
         ("travel", "Staff travel per person", 120.0, "currency", ""),
         ("people", "People mobilised", 12.0, "people", ""),
         ("lodging", "Accommodation per person per night", 45.0, "currency", ""),
         ("nights", "Nights on mobilisation", 3.0, "nights", ""),
         ("loads", "Loads of material", 4.0, "loads", ""),
         ("freight", "Freight cost per load", 350.0, "currency", "")],
        [("planttransport", "Plant transport", "{trips}*{tripcost}", "money", ""),
         ("peoplecost", "People travel and lodging", "({travel}*{people})+({lodging}*{people}*{nights})", "money", ""),
         ("matfreight", "Material freight", "{loads}*{freight}", "money", ""),
         ("oneway", "Total mobilisation (one way)", "{planttransport}+{peoplecost}+{matfreight}", "money", ""),
         ("round", "Round trip", "{oneway}*2", "money", "Demobilisation usually costs the same as mobilisation")],
        "mobilisation = (plant trips × cost) + (people × travel) + (people × nights × lodging) + (loads × freight)",
        "On a remote job mobilisation can be several percent of the price and it is the first thing cut "
        "in a competitive tender. Price it, and then decide deliberately whether to cut it.")

    add("21 · Import duty and clearing",
        "For goods that cross a border before they reach the site.",
        [("cif", "Goods value (CIF)", 150000.0, "currency", ""),
         ("duty", "Import duty rate", 0.20, "%", ""),
         ("excise", "Excise or specific duty", 0.0, "currency", ""),
         ("tax", "VAT / sales tax on import", 0.15, "%", "Often recoverable, sometimes not"),
         ("agent", "Clearing agent fee", 1800.0, "currency", ""),
         ("port", "Port and terminal charges", 2400.0, "currency", ""),
         ("delay", "Delays expected", 14.0, "days", "Storage and demurrage accrue daily"),
         ("storage", "Storage per day", 95.0, "currency", "")],
        [("dutypaid", "Import duty", "{cif}*{duty}", "money", ""),
         ("taxpaid", "Tax on import", "({cif}+{dutypaid}+{excise})*{tax}", "money", "Usually on the duty-paid value"),
         ("store", "Storage and demurrage", "{delay}*{storage}", "money", ""),
         ("addon", "Total landed add-on", "{dutypaid}+{excise}+{taxpaid}+{agent}+{port}+{store}", "money", ""),
         ("share", "As share of goods value", "{addon}/{cif}", "pct", "")],
        "landed add-on = duty + excise + tax + clearing + port charges + (delay days × storage)",
        "Assess whether the tax on import is recoverable in your hands before you add it to the price: "
        "including an unrecoverable tax twice, or omitting a recoverable one, both lose bids.")

    add("22 · Defects liability provision",
        "The money you must keep back for the year after everyone has gone home.",
        [("contract", "Contract value", 500000.0, "currency", ""),
         ("rate", "Expected defect rate", 0.015, "%", "Of contract value"),
         ("incident", "Call-back cost per incident", 1200.0, "currency", ""),
         ("incidents", "Expected incidents", 6.0, "incidents", ""),
         ("defects", "Defects period", 12.0, "months", ""),
         ("coc", "Cost of capital", 0.18, "%", "")],
        [("byrate", "Provision by rate", "{contract}*{rate}", "money", ""),
         ("byinc", "Provision by incidents", "{incident}*{incidents}", "money", ""),
         ("use", "Use the higher of the two", "MAX({byrate},{byinc})", "money",
          "Prudent: whichever view of the risk is worse"),
         ("carry", "Cost of carrying it", "{use}*{coc}*({defects}/12)", "money", "")],
        "provision = max(contract value × defect rate, incidents × call-back cost) + carrying cost",
        "A defects provision is not pessimism, it is arithmetic. The figure to watch is the call-back "
        "cost: one incident on a remote site can exceed the whole provision.")

    add("23 · Liquidated damages exposure",
        "What late completion costs, and what buying time is worth.",
        [("contract", "Contract value", 500000.0, "currency", ""),
         ("rate", "LD rate per day", 0.001, "%", "Of contract value, or a fixed sum — use whichever the contract says"),
         ("cap", "LD cap", 0.10, "%", "Of contract value"),
         ("weeks", "Programme weeks", 26.0, "weeks", ""),
         ("conf", "Your confidence of finishing on time", 0.6, "%", "")],
        [("perday", "LD per day", "{contract}*{rate}", "money", ""),
         ("capamt", "LD cap amount", "{contract}*{cap}", "money", ""),
         ("daystocap", "Days to reach the cap", "{capamt}/{perday}", "num",
          "Often shorter than the programme, which is the real risk"),
         ("expected", "Expected LD exposure", "{perday}*(1-{conf})*7", "money", "Illustrative: (1 − confidence) × one week of LDs"),
         ("accel", "Cost of a week's acceleration", "{perday}*7", "money",
          "The upper bound: what a week of LD is worth to avoid")],
        "LD per day = contract value × daily rate;  days to cap = cap ÷ daily LD",
        "Work out how many days late you can be before the cap: it is usually far fewer than the "
        "programme suggests. If the answer is uncomfortable, that is the number to design the programme around.")

    add("24 · Programme and cost of delay",
        "What a week of delay costs you, so an extension of time has a price.",
        [("prelims", "Preliminaries per week", 3500.0, "currency", ""),
         ("plant", "Standing plant per week", 2200.0, "currency", ""),
         ("supv", "Supervision per week", 1800.0, "currency", ""),
         ("oh", "Overheads per week", 1500.0, "currency", ""),
         ("weeks", "Weeks of delay", 3.0, "weeks", ""),
         ("ld", "Additional LD risk", 0.0, "currency", "If the delay pushes completion past the date"),
         ("contract", "Contract value (to express the share)", 500000.0, "currency", "")],
        [("perweek", "Cost per week", "{prelims}+{plant}+{supv}+{oh}", "money", ""),
         ("total", "Cost of the delay", "({perweek}*{weeks})+{ld}", "money", ""),
         ("share", "As share of contract value", "{total}/{contract}", "pct", ""),
         ("valueweek", "Value of one week saved", "{perweek}", "money",
          "What acceleration is worth spending per week")],
        "delay cost = (preliminaries + standing plant + supervision + overheads) × weeks + additional LD risk",
        "This is the number that turns 'the buyer delayed us' into a claim. Fill it in at the start of the "
        "job, not after the delay, so the figures are contemporaneous.")

    add("25 · Labour productivity and gang size",
        "How many people the programme actually needs, rather than how many you have.",
        [("qty", "Quantity of work", 1200.0, "units", ""),
         ("output", "Output per person per day", 8.0, "units", "Measured on your own last job if you can"),
         ("days", "Working days available", 15.0, "days", ""),
         ("eff", "Efficiency factor", 0.85, "%", "Weather, access, supervision, learning curve"),
         ("gang", "Supervisor per gang of", 8.0, "people", ""),
         ("dayrate", "All-in cost per person per day", 22.0, "currency", "")],
        [("people", "Productive people needed", "{qty}/({output}*{days}*{eff})", "num", ""),
         ("pergang", "Productive people per gang", "ROUNDDOWN({gang},0)", "num", ""),
         ("gangs", "Gangs needed", "ROUNDUP({people}/{pergang},0)", "num", ""),
         ("withsup", "People including supervisors", "{gangs}*({pergang}+1)", "num", ""),
         ("cost", "Cost of the gang for the period", "{withsup}*{days}*{dayrate}", "money", "")],
        "people needed = quantity ÷ (output per person per day × days available × efficiency)",
        "Efficiency below 1 is not pessimism: it is what actually happens on a site with weather and "
        "access constraints. A programme that assumes 1.0 is a programme that will be late.")

    add("26 · Equipment idle cost",
        "What standing plant costs while the site waits.",
        [("hire", "Hire rate per day", 450.0, "currency", ""),
         ("idle", "Idle rate as share of hire rate", 0.70, "%", "Most agreements charge a reduced idle rate — check yours"),
         ("days", "Idle days", 6.0, "days", ""),
         ("oper", "Operator cost per day", 90.0, "currency", "Usually still payable"),
         ("standby", "Standby fuel and servicing per day", 25.0, "currency", ""),
         ("releasedays", "Days of hire lost to a release and recall", 2.0, "days", "")],
        [("perday", "Idle cost per day", "({hire}*{idle})+{oper}+{standby}", "money", ""),
         ("total", "Total idle cost", "{perday}*{days}", "money", ""),
         ("release", "Cost of releasing the plant instead", "{hire}*{releasedays}", "money",
          "Two days of hire either side of a release and recall")],
        "idle cost = (hire rate × idle share) + operator + standby fuel and servicing, per idle day",
        "Releasing plant and recalling it is often cheaper than standing it, and almost never done. "
        "Compare the two numbers before the fifth idle day, not after.")

    add("27 · Bid cost",
        "What it costs to produce the bid, per bid and per win.",
        [("hours", "Hours to produce this bid", 90.0, "hours", ""),
         ("rate", "Loaded hourly cost", 18.0, "currency", "Salary, overhead, tools"),
         ("external", "External costs", 600.0, "currency", "Printing, travel, certificates, bank charges"),
         ("winprob", "Win probability", 0.25, "%", "Your honest estimate from comparable bids"),
         ("peryear", "Bids per year", 24.0, "bids", "")],
        [("bid", "Bid cost", "({hours}*{rate})+{external}", "money", ""),
         ("perwin", "Cost per win", "{bid}/{winprob}", "money", "What each won contract must carry"),
         ("annual", "Annual bid spend", "{bid}*{peryear}", "money", ""),
         ("annualperwin", "Annual cost per win", "({bid}*{peryear})/({peryear}*{winprob})", "money",
          "It does not fall by bidding more, only by winning more")],
        "bid cost = (hours × loaded rate) + external costs;  cost per win = bid cost ÷ win probability",
        "Bidding more does not reduce cost per win — only winning more does. That is the argument for "
        "bid/no-bid discipline, and this sheet is where it becomes a number.")

    add("28 · Price-to-win estimate",
        "A defensible guess at the field, written down before the price is set.",
        [("cost", "Your full cost", 430000.0, "currency", ""),
         ("marg", "Your target margin", 0.12, "%", ""),
         ("bidders", "Estimated number of bidders", 5.0, "bidders", ""),
         ("field", "Estimated field average price", 520000.0, "currency", "From award notices and your own history"),
         ("lowest", "Estimated lowest credible price", 470000.0, "currency", ""),
         ("priceweight", "Probability the buyer awards on lowest price", 0.7, "%", "From the evaluation criteria in the notice")],
        [("yourprice", "Your price at target margin", "{cost}/(1-{marg})", "money", ""),
         ("position", "Position against the field average", "({yourprice}-{field})/{field}", "pct",
          "Negative means below the field"),
         ("margatlowest", "Margin if you match the lowest credible price", "({lowest}-{cost})/{lowest}", "pct", ""),
         ("weighted", "Expected-value weighting", "({yourprice}*{priceweight})+({lowest}*(1-{priceweight}))", "money",
          "Illustrative: your price where price is the criterion, the lowest credible price otherwise")],
        "your price = cost ÷ (1 − margin);  compare with the field average and the lowest credible price before submitting",
        "This is an estimate, not evidence. Its value is that it is written down: next year you can "
        "compare the guess with the award, which is the only way price-to-win judgement improves.")

    add("29 · Trade discount and rebate",
        "What a supplier rebate is really worth, and when it is worth passing on.",
        [("gross", "Gross cost", 120000.0, "currency", ""),
         ("trade", "Trade discount", 0.08, "%", ""),
         ("rebate", "Volume rebate", 0.03, "%", "Paid after the year, on total spend"),
         ("months", "Rebate paid months later", 9.0, "months", ""),
         ("coc", "Cost of capital", 0.18, "%", "")],
        [("aftertrade", "Cost after trade discount", "{gross}*(1-{trade})", "money", ""),
         ("rebateval", "Rebate value", "{gross}*{rebate}", "money", ""),
         ("waitcost", "Cost of waiting for the rebate", "{rebateval}*{coc}*({months}/12)", "money", ""),
         ("net", "Effective net cost", "{aftertrade}-{rebateval}+{waitcost}", "money",
          "Trade discount now, rebate later, less the cost of waiting"),
         ("effdisc", "Effective discount", "({gross}-{net})/{gross}", "pct",
          "What the two discounts are really worth together")],
        "net cost = gross × (1 − trade discount) − rebate + (rebate × cost of capital × months ÷ 12)",
        "A rebate nine months away is worth less than its face value, and a supplier who knows you are "
        "pricing on it knows you are committed. Price on the discount you have, treat the rebate as upside.")

    add("30 · Win-price floor",
        "The single number the whole workbook exists to produce.",
        [("direct", "Direct cost", 380000.0, "currency", "From the priced schedule"),
         ("prelims", "Preliminaries", 41000.0, "currency", "From calculator 7"),
         ("oh", "Overheads recovered", 50000.0, "currency", "From calculator 6"),
         ("risk", "Risk allowance", 21000.0, "currency", "From calculator 8"),
         ("security", "Security and retention cost", 12500.0, "currency", "From calculators 9 and 10"),
         ("bidcost", "Bid cost", 2200.0, "currency", "From calculator 27"),
         ("minmarg", "Minimum acceptable margin", 0.08, "%", "Below this, the job is a cash-flow decision, not a profit one")],
        [("full", "Full cost", "{direct}+{prelims}+{oh}+{risk}+{security}+{bidcost}", "money", ""),
         ("floor", "Floor price at the minimum margin", "{full}/(1-{minmarg})", "money",
          "The lowest price that still earns the minimum margin"),
         ("atmarg", "Margin at floor price", "({floor}-{full})/{floor}", "pct", ""),
         ("profit", "Profit at floor price", "{floor}-{full}", "money", ""),
         ("below", "If the field is below the floor", "{floor}", "money",
          "Bid at the floor or do not bid. Winning below it is a decision to lose money slowly.")],
        "floor = full cost ÷ (1 − minimum margin); full cost = direct + prelims + overheads + risk + security/retention + bid cost",
        "This is the number to argue with, not to negotiate below in the final hour. Write it in the bid "
        "file with the date, and if you go below it, write down why — that note is the only thing that "
        "will teach you anything next year.")

    return S

INDEX = [
    ("Landed cost", "What a delivered unit costs before you price it"),
    ("Unit rate build-up", "What makes up one unit of priced work"),
    ("Labour rate with on-costs", "The hourly rate a person really costs"),
    ("Plant and equipment rate", "Cost per worked hour, utilisation included"),
    ("Material wastage allowance", "How much more to order than the drawing says"),
    ("Overhead recovery", "The percentage that keeps the lights on"),
    ("Preliminaries percentage", "Site cost that scales with time"),
    ("Contingency and risk allowance", "One number for named uncertainties"),
    ("Bid security and guarantee cost", "The price of being allowed to bid"),
    ("Retention and cash flow", "What the buyer holds and what it costs"),
    ("Break-even price", "Below this, winning is losing"),
    ("Margin and markup converter", "The two words that cost the most"),
    ("Price escalation", "For jobs long enough for prices to move"),
    ("Currency and FX buffer", "Pricing in one currency, paying in another"),
    ("Tax treatment", "Inclusive and exclusive, the right way round"),
    ("Discount impact", "What a discount really costs"),
    ("Variation rate", "The rate you will be paid for added work"),
    ("Daywork rates", "What the clerk signs, priced in advance"),
    ("Subcontract versus self-perform", "The decision usually made by habit"),
    ("Mobilisation and demobilisation", "Getting there and back"),
    ("Import duty and clearing", "Goods that cross a border"),
    ("Defects liability provision", "The year after everyone goes home"),
    ("Liquidated damages exposure", "What late completion costs"),
    ("Programme and cost of delay", "What a week of delay is worth"),
    ("Labour productivity and gang size", "How many people the programme needs"),
    ("Equipment idle cost", "Standing plant while the site waits"),
    ("Bid cost", "What a bid costs, per bid and per win"),
    ("Price-to-win estimate", "A written guess at the field"),
    ("Trade discount and rebate", "What a rebate is really worth"),
    ("Win-price floor", "The number the whole workbook produces"),
]


def main() -> int:
    OUT.mkdir(parents=True, exist_ok=True)
    wb = Workbook()
    first = wb.active
    first.title = "Index"
    first.sheet_view.showGridLines = False
    first.column_dimensions["A"].width = 4
    first.column_dimensions["B"].width = 46
    first.column_dimensions["C"].width = 62
    first["B1"] = "Bidfold — 30 tender calculators"
    first["B1"].font = TITLE
    first["B2"] = ("Every sheet is live: type in the yellow cells, read the blue ones. Each sheet prints "
                   "its own formula, so any number can be explained to a buyer, an auditor or a bank.")
    first["B2"].font = SUB
    first["B2"].alignment = Alignment(wrap_text=True)
    first.merge_cells("B2:D2")
    first.row_dimensions[2].height = 32
    for i, (name, why) in enumerate(INDEX, start=4):
        first.cell(row=i, column=2, value=f"{i-3} · {name}").font = BODYC
        first.cell(row=i, column=3, value=why).font = SUB
    r = len(INDEX) + 6
    note = first.cell(row=r, column=2,
                      value="Figures inside the sheets are illustrative examples, not market rates. "
                            "Duty, tax, retention, LD rates and rebates are inputs because they differ by "
                            "country and by notice. Nothing here is legal, tax or procurement advice.")
    note.font = SUB
    note.alignment = Alignment(wrap_text=True)
    first.merge_cells(start_row=r, start_column=2, end_row=r, end_column=3)

    for spec in sheet_specs():
        ws = wb.create_sheet(spec["title"][:31])
        build(ws, spec)

    p = OUT / "bidfold-30-tender-calculators.xlsx"
    wb.save(p)
    print(json.dumps({"file": p.name, "kb": round(p.stat().st_size / 1024, 1),
                      "sheets": len(wb.sheetnames)}))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
