#!/usr/bin/env python3
"""Build the three Bidfold Excel workbooks from worker/src/calculators.json.

Every calculator becomes a block of labelled input cells plus output cells whose formulas reference
those inputs directly (no named ranges, so nothing shows #NAME? in Excel, LibreOffice or Numbers).
Output: worker/assets/files/Bidfold-<pillar>-workbook.xlsx (served as static files).
Run:  python3 scripts/build_workbooks.py
"""
import json
import re
from pathlib import Path

from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.worksheet.datavalidation import DataValidation

ROOT = Path(__file__).resolve().parent.parent
SPEC = json.loads((ROOT / "worker/src/calculators.json").read_text())
OUT = ROOT / "worker/assets/files"
NAMES = {
    "customs_ip": "Customs, freight and IP desk",
    "dmc_b2b": "DMC and safari trade desk",
    "tender_esg": "Tender and donor ESG desk",
}
FUNCS = {"round": "ROUND", "max": "MAX", "min": "MIN", "abs": "ABS", "if": "IF", "and": "AND", "or": "OR", "today": "TODAY"}
TOKEN = re.compile(r'\s+|"[^"]*"|<=|>=|==|!=|[A-Za-z_][A-Za-z0-9_]*|[0-9.]+|[-+*/(),<>]')
HEAD = Font(bold=True, color="FFFFFF")
HEAD_FILL = PatternFill("solid", fgColor="1F3A5F")
INPUT_FILL = PatternFill("solid", fgColor="FFF7D6")
OUT_FILL = PatternFill("solid", fgColor="E3F2E8")


def to_excel(expr, refs):
    out, pos = [], 0
    for m in TOKEN.finditer(expr):
        if m.start() != pos:
            raise ValueError(f"cannot tokenise {expr!r} at {pos}")
        tok, pos = m.group(0), m.end()
        if tok.strip() == "":
            continue
        low = tok.lower()
        if low in FUNCS:
            out.append(FUNCS[low])
        elif re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", tok):
            if tok not in refs:
                raise KeyError(f"unknown input {tok} in {expr}")
            out.append(refs[tok])
        elif tok == "==":
            out.append("=")
        elif tok == "!=":
            out.append("<>")
        else:
            out.append(tok)
    if pos != len(expr):
        raise ValueError(f"trailing input in {expr!r}")
    return "=" + "".join(out)


def build(pillar):
    wb = Workbook()
    readme = wb.active
    readme.title = "Read me"
    lines = [
        f"Bidfold · {NAMES[pillar]} · workbook",
        "",
        "What this is: ten working calculators for your trade, plus a signals log and an assets list.",
        "Yellow cells are inputs: type over them. Green cells are results and update automatically.",
        "Percentages are entered as percentages (15% not 0.15). Dates use your spreadsheet's date format.",
        "The same calculators run in your Bidfold web desk.",
        "",
        "Honest limits: these are planning estimates using the formula shown next to each result.",
        "Check rates, rules and contract terms for your own jurisdiction before relying on a figure.",
    ]
    for i, text in enumerate(lines, 1):
        readme.cell(row=i, column=1, value=text).font = Font(bold=(i == 1), size=14 if i == 1 else 11)
    readme.column_dimensions["A"].width = 110

    ws = wb.create_sheet("Calculators")
    ws.column_dimensions["A"].width = 46
    ws.column_dimensions["B"].width = 20
    ws.column_dimensions["C"].width = 70
    row = 1
    for calc in SPEC[pillar]:
        ws.cell(row=row, column=1, value=f"{calc['id']} · {calc['title']}").font = HEAD
        for c in range(1, 4):
            ws.cell(row=row, column=c).fill = HEAD_FILL
        row += 1
        ws.cell(row=row, column=1, value=calc["what"]).alignment = Alignment(wrap_text=True)
        ws.merge_cells(start_row=row, start_column=1, end_row=row, end_column=3)
        row += 1
        refs = {}
        for key, label, kind, default in calc["inputs"]:
            ws.cell(row=row, column=1, value=label)
            cell = ws.cell(row=row, column=2)
            if kind == "pct":
                cell.value = float(default) / 100
                cell.number_format = "0.00%"
            elif kind == "date":
                cell.value = "=TODAY()-30"
                cell.number_format = "yyyy-mm-dd"
            else:
                cell.value = default
                cell.number_format = "#,##0.00" if kind == "money" else "#,##0.##"
            cell.fill = INPUT_FILL
            ws.cell(row=row, column=3, value={"pct": "percent", "date": "date", "money": "amount", "days": "days", "num": "number"}[kind]).font = Font(color="888888", italic=True)
            refs[key] = f"$B${row}"
            row += 1
        for label, expr, fmt in calc["outs"]:
            ws.cell(row=row, column=1, value=label).font = Font(bold=True)
            cell = ws.cell(row=row, column=2, value=to_excel(expr, refs))
            cell.fill = OUT_FILL
            cell.font = Font(bold=True)
            cell.number_format = {"money": "#,##0.00", "pctnum": '0.00"%"', "days": '0" days"', "num": "#,##0.00", "text": "@"}[fmt]
            ws.cell(row=row, column=3, value="formula: " + expr).font = Font(color="888888", italic=True)
            row += 1
        row += 1

    log = wb.create_sheet("Signals log")
    heads = ["Date found", "Source", "Title", "Organisation", "Country", "Deadline", "Link", "Score (0-100)", "Next step", "Status"]
    for i, h in enumerate(heads, 1):
        c = log.cell(row=1, column=i, value=h)
        c.font, c.fill = HEAD, HEAD_FILL
        log.column_dimensions[c.column_letter].width = 14 if i in (1, 5, 6, 8, 10) else 32
    dv = DataValidation(type="list", formula1='"New,Reviewing,Pursuing,Submitted,Won,Lost,Skipped"', allow_blank=True)
    log.add_data_validation(dv)
    dv.add("J2:J500")
    log.freeze_panes = "A2"

    assets = wb.create_sheet("My assets and keywords")
    for i, h in enumerate(["Asset, service or keyword", "Type", "Notes"], 1):
        c = assets.cell(row=1, column=i, value=h)
        c.font, c.fill = HEAD, HEAD_FILL
        assets.column_dimensions[c.column_letter].width = 44 if i != 2 else 18
    assets.freeze_panes = "A2"

    OUT.mkdir(parents=True, exist_ok=True)
    path = OUT / f"Bidfold-{pillar}-workbook.xlsx"
    wb.save(path)
    return path


if __name__ == "__main__":
    for p in NAMES:
        print(build(p))
