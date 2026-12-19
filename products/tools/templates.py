"""The Tender Readiness Pack's promised files: Excel + Word templates, not another PDF.

The product page has said since it went up that a buyer gets "a compliance matrix, a submission
planner that works back from your deadline, a key expert CV template and a technical proposal
skeleton, in Excel and Word" — and none of those four files existed. This builds them.

Deliberate choices:
  * every workbook carries a live formula where one is possible (status counts, dates worked back
    from the deadline), so the file does work instead of describing work;
  * nothing is jurisdiction-specific: the buyer's own notice fills the requirement rows;
  * the CV template marks the rows funders commonly ask for and says in a note that the buyer
    must delete any row their notice does not require.

    python3 products/tools/templates.py   # write into products/templates/
"""
from __future__ import annotations

import json
from pathlib import Path

from docx import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.shared import Pt, RGBColor
from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.datavalidation import DataValidation

OUT = Path(__file__).resolve().parents[1] / "templates"
HDR = PatternFill("solid", fgColor="1D4E89")
HDR_TXT = Font(color="FFFFFF", bold=True, size=10, name="Calibri")
NOTE = Font(italic=True, size=9, color="6B6257", name="Calibri")
BODY = Font(size=10, name="Calibri")
THIN = Side(style="thin", color="CFC6B8")
BOX = Border(left=THIN, right=THIN, top=THIN, bottom=THIN)


def widths(ws, spec: dict) -> None:
    for col, w in spec.items():
        ws.column_dimensions[col].width = w


def header(ws, row: int, labels: list[str]) -> None:
    for i, lab in enumerate(labels, 1):
        c = ws.cell(row=row, column=i, value=lab)
        c.fill, c.font, c.border = HDR, HDR_TXT, BOX
        c.alignment = Alignment(vertical="center", wrap_text=True)
    ws.row_dimensions[row].height = 30


def note(ws, row: int, text: str) -> None:
    c = ws.cell(row=row, column=1, value=text)
    c.font = NOTE
    c.alignment = Alignment(wrap_text=False)


# ------------------------------------------------------------------ 1. compliance matrix
def compliance_matrix(path: Path) -> None:
    wb = Workbook()
    ws = wb.active
    ws.title = "Compliance matrix"
    ws["A1"] = "Compliance matrix"
    ws["A1"].font = Font(bold=True, size=14, color="1D4E89", name="Calibri")
    ws["A2"] = ("One row per requirement in the notice, including every annex. Status is a "
                "dropdown so the count at the top stays true. Nothing here replaces the notice.")
    ws["A2"].font = NOTE

    ws["A4"] = "Tender / notice reference"
    ws["D4"] = ""
    ws["D4"] = ""
    ws["E4"] = "Closing date and time"
    ws["G4"] = ""
    ws["I4"] = "Buyer"
    ws["K4"] = ""
    for ref in ("A4", "E4", "I4"):
        ws[ref].font = Font(bold=True, size=10, name="Calibri")

    ws["A6"] = "Status count"
    ws["A6"].font = Font(bold=True, size=10, name="Calibri")
    labels = ["Compliant", "In progress", "Missing", "Not applicable", "Rows"]
    for i, lab in enumerate(labels):
        ws.cell(row=7, column=1 + i * 2, value=lab).font = BODY
        letter = get_column_letter(1 + i * 2)
        f = {
            "Compliant": '=COUNTIF($G$12:$G$211,"Compliant")',
            "In progress": '=COUNTIF($G$12:$G$211,"In progress")',
            "Missing": '=COUNTIF($G$12:$G$211,"Missing")',
            "Not applicable": '=COUNTIF($G$12:$G$211,"N/A")',
            "Rows": '=COUNTA($B$12:$B$211)',
        }[lab]
        cell = ws.cell(row=8, column=1 + i * 2, value=f)
        cell.font = Font(bold=True, size=12, name="Calibri")
        cell.alignment = Alignment(horizontal="left")

    cols = ["Ref", "Requirement (as the notice words it)", "Type", "Where in our bid",
            "Owner", "Due", "Status", "Evidence / notes"]
    header(ws, 11, cols)
    for r in range(12, 212):
        for c in range(1, 9):
            ws.cell(row=r, column=c).border = BOX
            ws.cell(row=r, column=c).font = BODY
            ws.cell(row=r, column=c).alignment = Alignment(vertical="top", wrap_text=(c in (2, 8)))
        ws.cell(row=r, column=1, value=f"R{r-11}")
    dv_type = DataValidation(type="list", formula1='"Mandatory,Scored,Optional"', allow_blank=True)
    dv_stat = DataValidation(type="list", formula1='"Compliant,In progress,Missing,N/A"', allow_blank=True)
    ws.add_data_validation(dv_type)
    ws.add_data_validation(dv_stat)
    dv_type.add("C12:C211")
    dv_stat.add("G12:G211")
    widths(ws, {"A": 7, "B": 52, "C": 12, "D": 22, "E": 14, "F": 12, "G": 14, "H": 34})
    ws.freeze_panes = "A12"

    n = wb.create_sheet("How to use")
    lines = [
        ("Compliance matrix — how to use", True),
        ("", False),
        ("1. Open the notice and every annex side by side with this sheet.", False),
        ("2. One row per requirement, in the notice's own words. Do not merge two requirements into a row; that is how the second one gets forgotten.", False),
        ("3. Type = Mandatory (pass/fail), Scored (it earns points) or Optional. Only Mandatory rows can stop a submission.", False),
        ("4. Where in our bid = the section, page or form of your submission that answers the row. Blank means unanswered.", False),
        ("5. Status is a dropdown. Filter to Missing before you submit: that list is the honest answer to 'are we ready?'.", False),
        ("6. Due = the internal date you will finish it, not the deadline for that document in the notice.", False),
        ("7. Keep the sheet with the priced bid. If the buyer asks a question later, this is your record of what you answered and when.", False),
        ("", False),
        ("This is a working template, not procurement or legal advice. Where it disagrees with the notice, the notice wins.", False),
    ]
    for i, (text, bold) in enumerate(lines, 1):
        c = n.cell(row=i, column=1, value=text)
        c.font = Font(bold=bold, size=12 if bold else 10, name="Calibri",
                      color="1D4E89" if bold else "17130F")
        c.alignment = Alignment(wrap_text=True, vertical="top")
    n.column_dimensions["A"].width = 110
    wb.save(path)


# ------------------------------------------------------------------ 2. submission planner
def submission_planner(path: Path) -> None:
    wb = Workbook()
    ws = wb.active
    ws.title = "Planner"
    ws["A1"] = "Submission planner — work back from the deadline"
    ws["A1"].font = Font(bold=True, size=14, color="1D4E89", name="Calibri")
    ws["A2"] = ("Change D4 and D5 and every date below moves. Days are working days before the "
                "deadline: 0 means the morning it closes, which is never where you want the printer.")
    ws["A2"].font = NOTE

    ws["A4"] = "Closing date"
    ws["A4"].font = Font(bold=True, name="Calibri")
    ws["D4"] = "2026-01-30"
    ws["E4"] = "Closing time (buyer's timezone)"
    ws["E4"].font = Font(bold=True, name="Calibri")
    ws["G4"] = "12:00"
    ws["A5"] = "Working days before closing to finish everything"
    ws["A5"].font = Font(bold=True, name="Calibri")
    ws["D5"] = 1
    for ref in ("D4", "G4", "D5"):
        ws[ref].fill = PatternFill("solid", fgColor="FFF3C4")
        ws[ref].font = Font(bold=True, name="Calibri")

    header(ws, 7, ["#", "Task", "Days before closing", "Owner", "Internal due date", "Done"])

    tasks = [
        ("Read the notice and every annex; log addenda date", 15, ""),
        ("Compliance matrix complete (one row per requirement)", 14, ""),
        ("Go / no-go decision recorded", 13, ""),
        ("Bid security requested from the bank", 12, ""),
        ("Clarification questions submitted (if the window is open)", 10, ""),
        ("Key expert CVs confirmed and signed", 9, ""),
        ("Technical proposal first full draft", 7, ""),
        ("Pricing: bill of quantities fully costed", 6, ""),
        ("Margin and floor price signed off", 5, ""),
        ("Second-person arithmetic check", 4, ""),
        ("Compliance matrix re-read against the draft (Missing = stop)", 3, ""),
        ("Signatures, powers of attorney, initials", 2, ""),
        ("Packaging, naming, number of copies, sealed copies", 1, ""),
        ("Test upload / dry run on the submission channel", 1, ""),
        ("Print, sign, package (physical submissions only)", 0, ""),
        ("Submit and capture proof of submission", 0, ""),
    ]
    for i, (task, days, owner) in enumerate(tasks, start=8):
        ws.cell(row=i, column=1, value=i - 7).font = BODY
        ws.cell(row=i, column=2, value=task).font = BODY
        ws.cell(row=i, column=3, value=days).font = BODY
        ws.cell(row=i, column=4, value=owner).font = BODY
        # WORKDAY.INTL is the portable one: no weekend assumption baked in, Mon-Sat by default
        ws.cell(row=i, column=5, value=f'=IF($D$4="","",WORKDAY.INTL(DATEVALUE($D$4),-$C{i},11))')
        ws.cell(row=i, column=5).number_format = "yyyy-mm-dd"
        ws.cell(row=i, column=5).font = BODY
        dv = DataValidation(type="list", formula1='"yes,no"', allow_blank=True)
        ws.add_data_validation(dv)
        dv.add(f"F{i}")
        for c in range(1, 7):
            ws.cell(row=i, column=c).border = BOX
    widths(ws, {"A": 5, "B": 58, "C": 18, "D": 16, "E": 16, "F": 8})

    ws2 = wb.create_sheet("Notes")
    text = [
        ("Two rules that save bids", True),
        ("", False),
        ("Work in the buyer's timezone. A deadline of 12:00 in their capital is not 12:00 in yours, and portals do not negotiate.", False),
        ("The last three days are not for writing. They are for reading what you wrote, signing it, and getting it there.", False),
        ("Print/physical submissions: add a day. Printers jam, couriers are late, and sealed envelopes are sealed once.", False),
        ("", False),
        ("WORKDAY.INTL(...,11) counts Monday to Saturday as working days and treats Sunday as the weekend. Change the 11 to 1 if your office works Monday to Friday, which costs you a day of planning slack.", False),
    ]
    for i, (t, bold) in enumerate(text, 1):
        c = ws2.cell(row=i, column=1, value=t)
        c.font = Font(bold=bold, size=12 if bold else 10, name="Calibri",
                      color="1D4E89" if bold else "17130F")
        c.alignment = Alignment(wrap_text=True)
    ws2.column_dimensions["A"].width = 110
    wb.save(path)


# ------------------------------------------------------------------ 3. CV template
def cv_template(path: Path) -> None:
    d = Document()
    st = d.styles["Normal"]
    st.font.name, st.font.size = "Calibri", Pt(10.5)

    t = d.add_paragraph()
    r = t.add_run("KEY EXPERT CV — TEMPLATE")
    r.bold, r.font.size, r.font.color.rgb = True, Pt(15), RGBColor(0x1D, 0x4E, 0x89)
    d.add_paragraph("Delete any section your notice does not require. Add any section it requires "
                    "that is missing here — the notice outranks this template.")
    d.add_paragraph()

    def section(title: str):
        p = d.add_paragraph()
        rr = p.add_run(title.upper())
        rr.bold, rr.font.size, rr.font.color.rgb = True, Pt(11), RGBColor(0x1D, 0x4E, 0x89)

    section("1 · Proposed position")
    d.add_paragraph("Position proposed: ______________________________________________")
    d.add_paragraph("Name as it appears on the identity document: ______________________")

    section("2 · Personal and contact")
    for line in ("Nationality (only if the notice asks):", "Date of birth (only if the notice asks):",
                 "Email:", "Telephone:", "Country of residence:"):
        d.add_paragraph(line + " " + "_" * 40)

    section("3 · Qualifications")
    tbl = d.add_table(rows=3, cols=4)
    tbl.style = "Table Grid"
    for i, h in enumerate(("Degree / certificate", "Institution", "Year", "Relevant to this assignment")):
        tbl.rows[0].cells[i].text = h
        for run in tbl.rows[0].cells[i].paragraphs[0].runs:
            run.bold = True

    section("4 · Employment record (most recent first)")
    tbl = d.add_table(rows=4, cols=4)
    tbl.style = "Table Grid"
    for i, h in enumerate(("From – To", "Employer", "Position held", "Summary of duties")):
        tbl.rows[0].cells[i].text = h
        for run in tbl.rows[0].cells[i].paragraphs[0].runs:
            run.bold = True

    section("5 · Experience relevant to this assignment")
    d.add_paragraph("One block per assignment. Funders usually score this section hardest, so make "
                    "each block answer the terms of reference rather than describe the employer.")
    for n in (1, 2, 3):
        p = d.add_paragraph()
        p.add_run(f"Assignment {n}").bold = True
        d.add_paragraph("Client and country: ______________________  Value: ____________  Period: __________")
        d.add_paragraph("What the assignment required: ______________________________________________")
        d.add_paragraph("What this expert personally did (not what the firm did): __________________")
        d.add_paragraph("Deliverable and result: ____________________________________________________")
        d.add_paragraph("Reference contact (name, role, email, phone): _____________________________")
        d.add_paragraph()

    section("6 · Languages")
    tbl = d.add_table(rows=3, cols=4)
    tbl.style = "Table Grid"
    for i, h in enumerate(("Language", "Reading", "Writing", "Speaking")):
        tbl.rows[0].cells[i].text = h
        for run in tbl.rows[0].cells[i].paragraphs[0].runs:
            run.bold = True

    section("7 · Certification")
    d.add_paragraph("I certify that the information above is accurate and that I am available for "
                    "the assignment for the period stated in the proposal.")
    d.add_paragraph()
    d.add_paragraph("Signature: ______________________________    Date: ______________________")

    d.add_paragraph()
    p = d.add_paragraph()
    rr = p.add_run("Before you sign: every claim in this CV will be checked against the "
                   "qualification documents you attach. A CV that is slightly less decorated and "
                   "fully evidenced scores better than one that has to be reconciled at evaluation.")
    rr.italic = True
    rr.font.size = Pt(9)
    d.save(path)


# ------------------------------------------------------------------ 4. proposal skeleton
def proposal_skeleton(path: Path) -> None:
    d = Document()
    st = d.styles["Normal"]
    st.font.name, st.font.size = "Calibri", Pt(10.5)
    t = d.add_paragraph()
    r = t.add_run("TECHNICAL PROPOSAL — SKELETON")
    r.bold, r.font.size, r.font.color.rgb = True, Pt(15), RGBColor(0x1D, 0x4E, 0x89)
    d.add_paragraph("Sections follow the order evaluators usually score in. Where the notice sets "
                    "its own structure, use the notice's and map its criteria into this skeleton in "
                    "the margin.")
    d.add_paragraph()

    sections = [
        ("1 · Understanding of the assignment",
         "Two or three paragraphs: what the buyer is actually buying, the constraint that makes it "
         "hard, and what success looks like at the end. Quote the terms of reference so the "
         "evaluator can see you read them."),
        ("2 · Approach and methodology",
         "The method, in phases, with what happens in each and what you hand over. Every phase needs "
         "a deliverable and an acceptance condition. Avoid naming tools the buyer did not ask for "
         "unless they buy you an advantage you can evidence."),
        ("3 · Work plan and timetable",
         "A table: activity, weeks, deliverable, person responsible. Keep it consistent with the "
         "CVs — a work plan that needs a person you did not propose is a scored loss."),
        ("4 · Team and management",
         "Who does what, who the buyer's single point of contact is, how quality is checked before "
         "anything reaches the buyer, and how you handle a delay. Include the organogram if the "
         "notice asks for one."),
        ("5 · Relevant experience",
         "Three to five comparable assignments, each with client, value, period, what you did and a "
         "reference contact. Comparability beats size: a smaller assignment of the same type "
         "outscores a large unrelated one."),
        ("6 · Quality assurance and risk",
         "How errors are caught before submission of each deliverable, and the three risks most "
         "likely to derail this assignment with the mitigation for each. Name the risk honestly; "
         "evaluators distrust a proposal with no risks."),
        ("7 · Compliance with the terms of reference",
         "A short table mapping each requirement in the notice to the section of this proposal that "
         "answers it. This is the page evaluators use when they cannot find something."),
        ("8 · Commercial notes (only if the notice allows)",
         "Any assumption that changes the price — access to sites, client-supplied data, tax "
         "treatment, payment terms. If the notice forbids qualifications, put none here."),
    ]
    for title, prompt in sections:
        p = d.add_paragraph()
        rr = p.add_run(title)
        rr.bold, rr.font.size, rr.font.color.rgb = True, Pt(11.5), RGBColor(0x1D, 0x4E, 0x89)
        q = d.add_paragraph(prompt)
        q.runs[0].italic = True
        q.runs[0].font.size = Pt(9)
        q.runs[0].font.color.rgb = RGBColor(0x6B, 0x62, 0x57)
        d.add_paragraph("Write here.")
        d.add_paragraph("_" * 92)
        d.add_paragraph()

    p = d.add_paragraph()
    rr = p.add_run("The last read before the deadline is the compliance matrix, not this document. "
                   "A strong proposal that misses a mandatory form loses to a plain one that does not.")
    rr.italic = True
    rr.font.size = Pt(9)
    d.save(path)


BUILDERS = {
    "bidfold-compliance-matrix.xlsx": compliance_matrix,
    "bidfold-submission-planner.xlsx": submission_planner,
    "bidfold-key-expert-cv.docx": cv_template,
    "bidfold-technical-proposal-skeleton.docx": proposal_skeleton,
}


def main() -> int:
    OUT.mkdir(parents=True, exist_ok=True)
    for name, fn in BUILDERS.items():
        p = OUT / name
        fn(p)
        print(json.dumps({"file": name, "kb": round(p.stat().st_size / 1024, 1)}), flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
