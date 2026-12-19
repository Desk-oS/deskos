#!/usr/bin/env python3
"""Build the Bidfold paid Tender Readiness Pack and the free Bid/No-Bid Scorecard.

Paid files are NOT static assets (anyone could fetch those). They are embedded, base64, in
worker/src/packfiles.js and served only through authenticated Pro+ desks or signed, unrefunded
legacy order links. The free scorecard is a static asset under worker/assets/files/.

Run:  python3 scripts/build_pack.py   (needs openpyxl and python-docx)
"""
import base64
import io
import json
from pathlib import Path

from docx import Document
from docx.shared import Pt
from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.worksheet.datavalidation import DataValidation

ROOT = Path(__file__).resolve().parent.parent
ASSETS = ROOT / "worker/assets/files"
JS_OUT = ROOT / "worker/src/packfiles.js"
HEAD = Font(bold=True, color="FFFFFF")
HEAD_FILL = PatternFill("solid", fgColor="12355B")
INPUT_FILL = PatternFill("solid", fgColor="FFF7D6")
OUT_FILL = PatternFill("solid", fgColor="E3F2E8")
WRAP = Alignment(wrap_text=True, vertical="top")
NOTE = "Planning aid from Bidfold by Coldcode SI Labs, Harare (https://deskos.bidfold.workers.dev). Always follow the forms and rules in the tender documents you are answering."


def header(ws, row, cols):
    for i, c in enumerate(cols, start=1):
        cell = ws.cell(row=row, column=i, value=c)
        cell.font = HEAD
        cell.fill = HEAD_FILL
        cell.alignment = WRAP


def widths(ws, ws_widths):
    for col, w in ws_widths.items():
        ws.column_dimensions[col].width = w


def save_xlsx(wb):
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


# ------------------------------------------------------------------ free: bid / no-bid scorecard
CRITERIA = [
    ("We meet every mandatory eligibility and qualification requirement (turnover, years, similar contracts)", 15),
    ("We have done this exact type of work before and can show it", 12),
    ("Our key experts are available for the whole assignment and willing to sign CVs", 10),
    ("We know the client, the country or the sector well", 8),
    ("There is enough time to prepare a strong proposal before the deadline", 10),
    ("The budget or contract size is right for our firm (not too big, not too small)", 8),
    ("We can meet the bid security, insurance and cash-flow demands", 8),
    ("The evaluation method favours what we are good at (quality vs price weight)", 8),
    ("We have, or can quickly get, the right partners or joint-venture members", 6),
    ("Competition looks manageable (few strong incumbents, no wired specification)", 5),
    ("Contract risks are acceptable (liquidated damages, payment terms, security, currency)", 5),
    ("Winning this moves our firm where we want to go (strategic value)", 5),
]


def scorecard():
    wb = Workbook()
    ws = wb.active
    ws.title = "Scorecard"
    ws["A1"] = "Bid / No-Bid Scorecard"
    ws["A1"].font = Font(bold=True, size=14)
    ws["A2"] = "Score each statement 1 (not at all true) to 5 (completely true). Yellow cells are inputs. The weights add up to 100; change them to fit your firm."
    ws["A2"].alignment = WRAP
    ws.merge_cells("A2:E2")
    ws.row_dimensions[2].height = 32
    ws["A3"] = "Tender:"
    ws["B3"].fill = INPUT_FILL
    ws.merge_cells("B3:E3")
    header(ws, 5, ["#", "Statement", "Weight", "Score (1-5)", "Weighted"])
    dv = DataValidation(type="whole", operator="between", formula1="1", formula2="5", allow_blank=True)
    ws.add_data_validation(dv)
    first = 6
    for i, (text, w) in enumerate(CRITERIA):
        r = first + i
        ws.cell(row=r, column=1, value=i + 1)
        ws.cell(row=r, column=2, value=text).alignment = WRAP
        ws.cell(row=r, column=3, value=w).fill = INPUT_FILL
        s = ws.cell(row=r, column=4, value=3)
        s.fill = INPUT_FILL
        dv.add(s)
        ws.cell(row=r, column=5, value=f"=IF(D{r}=\"\",0,C{r}*D{r}/5)").fill = OUT_FILL
    last = first + len(CRITERIA) - 1
    t = last + 2
    ws.cell(row=t, column=2, value="Total weight (should be 100)").font = Font(bold=True)
    ws.cell(row=t, column=3, value=f"=SUM(C{first}:C{last})")
    ws.cell(row=t + 1, column=2, value="Score out of 100").font = Font(bold=True)
    ws.cell(row=t + 1, column=5, value=f"=ROUND(SUM(E{first}:E{last})/SUM(C{first}:C{last})*100,0)").fill = OUT_FILL
    ws.cell(row=t + 2, column=2, value="Suggested decision").font = Font(bold=True)
    ws.cell(row=t + 2, column=5, value=f"=IF(D{first}<3,\"NO-BID: a mandatory requirement is not met\",IF(E{t+1}>=70,\"BID\",IF(E{t+1}>=50,\"BID ONLY IF the weak points can be fixed\",\"NO-BID\")))").fill = OUT_FILL
    ws.cell(row=t + 4, column=2, value="The thresholds (70 and 50) are a rule of thumb, not a law. A firm that never says no to a weak tender spends its best people on proposals it was never going to win.").alignment = WRAP
    ws.cell(row=t + 5, column=2, value=NOTE).alignment = WRAP
    widths(ws, {"A": 5, "B": 70, "C": 10, "D": 12, "E": 30})
    return save_xlsx(wb)


# ------------------------------------------------------------------ paid: compliance matrix
def compliance_matrix():
    wb = Workbook()
    ws = wb.active
    ws.title = "Matrix"
    ws["A1"] = "Compliance Matrix"
    ws["A1"].font = Font(bold=True, size=14)
    ws["A2"] = "List every requirement in the tender (instructions to bidders, data sheet, terms of reference, evaluation criteria, forms). One row each. Nothing gets missed if nothing is left in 'Open' on submission day."
    ws["A2"].alignment = WRAP
    ws.merge_cells("A2:J2")
    ws.row_dimensions[2].height = 32
    cols = ["Req ID", "Where in the tender (section / page)", "Requirement (quote it)", "Type", "Points / weight", "Where we answer it", "Owner", "Evidence or document", "Status", "Notes"]
    header(ws, 4, cols)
    types = DataValidation(type="list", formula1='"Mandatory,Scored,Form,Format,Other"', allow_blank=True)
    status = DataValidation(type="list", formula1='"Open,Drafted,Reviewed,Final,Not applicable"', allow_blank=True)
    ws.add_data_validation(types)
    ws.add_data_validation(status)
    examples = [
        ("R01", "ITB 11.1", "Submit Form TECH-1: Technical Proposal Submission Form, signed", "Form", "", "Volume 1, p.1", "", "Signed TECH-1", "Open", ""),
        ("R02", "Data Sheet 14.1.1", "Proposal validity of the number of days stated", "Mandatory", "", "TECH-1", "", "", "Open", ""),
        ("R03", "Evaluation criteria (i)", "Specific experience of the consultant relevant to the assignment", "Scored", "", "TECH-2", "", "Reference letters", "Open", ""),
    ]
    for i in range(80):
        r = 5 + i
        vals = examples[i] if i < len(examples) else (f"R{i+1:02d}", "", "", "", "", "", "", "", "Open", "")
        for c, v in enumerate(vals, start=1):
            cell = ws.cell(row=r, column=c, value=v)
            cell.alignment = WRAP
        types.add(ws.cell(row=r, column=4))
        status.add(ws.cell(row=r, column=9))
    widths(ws, {"A": 8, "B": 22, "C": 48, "D": 13, "E": 12, "F": 20, "G": 14, "H": 24, "I": 14, "J": 28})
    sm = wb.create_sheet("Summary")
    sm["A1"] = "Status"
    sm["B1"] = "Requirements"
    sm["A1"].font = sm["B1"].font = Font(bold=True)
    for i, s in enumerate(["Open", "Drafted", "Reviewed", "Final", "Not applicable"], start=2):
        sm.cell(row=i, column=1, value=s)
        sm.cell(row=i, column=2, value=f"=COUNTIFS(Matrix!I5:I84,A{i},Matrix!C5:C84,\"<>\")")
    sm["A8"] = "Mandatory items not Final"
    sm["B8"] = '=COUNTIFS(Matrix!D5:D84,"Mandatory",Matrix!I5:I84,"<>Final",Matrix!I5:I84,"<>Not applicable")'
    sm["A8"].font = Font(bold=True)
    sm["B8"].fill = OUT_FILL
    sm["A10"] = "Ready to submit when 'Mandatory items not Final' is 0 and nothing is Open."
    sm["A11"] = NOTE
    widths(sm, {"A": 34, "B": 16})
    return save_xlsx(wb)


# ------------------------------------------------------------------ paid: submission planner
TASKS = [
    ("Decide bid / no-bid (scorecard)", 25), ("Request documents / register on the portal", 24),
    ("Read the whole tender; fill the compliance matrix", 22), ("Line up partners / joint venture; sign intent letter", 20),
    ("Send clarification questions (check the clarification deadline in the data sheet)", 18),
    ("Confirm key experts; collect signed CVs and certificates", 15), ("Request bid security / guarantee from the bank", 14),
    ("Draft approach and methodology", 12), ("Draft work plan and staffing schedule", 10),
    ("Collect company documents (registration, tax clearance, audited accounts)", 10), ("Price the proposal; check arithmetic", 7),
    ("Internal review (red team) against the evaluation criteria", 5), ("Final edits; all mandatory items Final in the matrix", 3),
    ("Signatures, stamps, power of attorney", 2), ("Print / bind or upload; get the receipt", 1),
]


def submission_planner():
    wb = Workbook()
    ws = wb.active
    ws.title = "Planner"
    ws["A1"] = "Submission Planner (works backwards from the deadline)"
    ws["A1"].font = Font(bold=True, size=14)
    ws["A3"] = "Submission deadline (date):"
    ws["A3"].font = Font(bold=True)
    ws["B3"] = "=TODAY()+28"
    ws["B3"].fill = INPUT_FILL
    ws["B3"].number_format = "yyyy-mm-dd"
    ws["C3"] = "Type the real deadline over this formula."
    header(ws, 5, ["Task", "Working days before deadline", "Do by", "Owner", "Status", "Days left"])
    status = DataValidation(type="list", formula1='"Not started,In progress,Done,Blocked"', allow_blank=True)
    ws.add_data_validation(status)
    for i, (t, d) in enumerate(TASKS):
        r = 6 + i
        ws.cell(row=r, column=1, value=t).alignment = WRAP
        ws.cell(row=r, column=2, value=d).fill = INPUT_FILL
        c = ws.cell(row=r, column=3, value=f"=WORKDAY($B$3,-B{r})")
        c.number_format = "yyyy-mm-dd"
        c.fill = OUT_FILL
        ws.cell(row=r, column=5, value="Not started")
        status.add(ws.cell(row=r, column=5))
        ws.cell(row=r, column=6, value=f"=IF(E{r}=\"Done\",\"done\",C{r}-TODAY())").fill = OUT_FILL
    end = 6 + len(TASKS) + 1
    ws.cell(row=end, column=1, value="A negative number in 'Days left' means that task is late. Fix the late ones first; everything after them depends on them.").alignment = WRAP
    ws.cell(row=end + 1, column=1, value=NOTE).alignment = WRAP
    widths(ws, {"A": 60, "B": 16, "C": 14, "D": 16, "E": 14, "F": 12})
    q = wb.create_sheet("Clarifications")
    header(q, 1, ["#", "Tender reference", "Our question", "Sent on", "Answer received", "Impact on our proposal"])
    for i in range(1, 21):
        q.cell(row=i + 1, column=1, value=i)
    widths(q, {"A": 5, "B": 20, "C": 50, "D": 12, "E": 40, "F": 34})
    return save_xlsx(wb)


# ------------------------------------------------------------------ paid: CV template and proposal skeleton
def docx_bytes(doc):
    buf = io.BytesIO()
    doc.save(buf)
    return buf.getvalue()


def styled():
    d = Document()
    d.styles["Normal"].font.name = "Calibri"
    d.styles["Normal"].font.size = Pt(11)
    return d


def cv_template():
    d = styled()
    d.add_heading("Key Expert CV: working template", 0)
    d.add_paragraph("Headings follow those commonly used in multilateral consultant-selection CV forms. If the request for proposals includes its own CV form, copy your content into that form: the form in the RFP always wins. Replace every [bracket].").italic = True
    rows = [("Proposed position", "[exactly as written in the RFP staffing table]"), ("Name of expert", "[full name]"),
            ("Date of birth", "[if the form asks]"), ("Country of citizenship / residence", "[ ]"), ("Name of firm", "[ ]")]
    t = d.add_table(rows=0, cols=2)
    t.style = "Table Grid"
    for a, b in rows:
        c = t.add_row().cells
        c[0].text, c[1].text = a, b
    d.add_heading("Education", 2)
    d.add_paragraph("[Degree, institution, year. Most relevant first.]")
    d.add_heading("Employment record relevant to the assignment", 2)
    t = d.add_table(rows=1, cols=4)
    t.style = "Table Grid"
    for i, h in enumerate(["Period (from - to)", "Employer, position, contact for reference", "Country", "Summary of activities relevant to this assignment"]):
        t.rows[0].cells[i].text = h
    for _ in range(4):
        t.add_row()
    d.add_heading("Membership in professional associations and publications", 2)
    d.add_paragraph("[ ]")
    d.add_heading("Language skills (speaking, reading, writing)", 2)
    d.add_paragraph("[Language: good / fair / poor for each]")
    d.add_heading("Adequacy for the assignment", 2)
    d.add_paragraph("For each task in the terms of reference that this expert will do, name the earlier assignment that proves they can. Evaluators score this table hardest.")
    t = d.add_table(rows=1, cols=2)
    t.style = "Table Grid"
    t.rows[0].cells[0].text = "Detailed tasks assigned on our team (from the ToR)"
    t.rows[0].cells[1].text = "Reference to prior work that best shows capability (name, year, client, role, result)"
    for _ in range(4):
        t.add_row()
    d.add_heading("Expert's contact information", 2)
    d.add_paragraph("[e-mail, phone]")
    d.add_heading("Certification", 2)
    d.add_paragraph("I, the undersigned, certify that to the best of my knowledge and belief, this CV correctly describes myself, my qualifications and my experience, and I am available to undertake the assignment in case of an award. [Use the exact certification wording from the RFP form if it differs.]")
    d.add_paragraph("Signature: ____________________    Date: ____________")
    d.add_heading("Before you submit: 6 checks", 2)
    for x in ["Position title matches the RFP word for word.", "Every claimed year of experience is visible in the employment table.",
              "The adequacy table mirrors the ToR tasks, in the same order.", "Dates do not overlap impossibly with other proposed assignments.",
              "The CV is signed by the expert (not only by the firm) where the RFP requires it.", "Page limits and font rules in the data sheet are respected."]:
        d.add_paragraph(x, style="List Number")
    d.add_paragraph(NOTE).italic = True
    return docx_bytes(d)


def proposal_skeleton():
    d = styled()
    d.add_heading("Technical Proposal: skeleton with prompts", 0)
    d.add_paragraph("Use the section order of the RFP if it prescribes one. Delete every prompt in [brackets] before submission. Write for a tired evaluator with a scoring sheet: one idea per paragraph, the criterion's own words in your headings.").italic = True
    sections = [
        ("1. Our understanding of the assignment", ["[In your own words: the client's problem, why it matters now, and what success looks like at the end of the contract.]", "[Name the two or three risks the client is most worried about, and show you see them.]"]),
        ("2. Comments on the terms of reference", ["[Constructive improvements only: a gap, a sequencing issue, a data source the ToR missed. Never criticise the client.]", "[Say what you will assume if the ToR is silent.]"]),
        ("3. Approach and methodology", ["[One subsection per ToR task or phase. For each: what we will do, how, with which tools, and what the client gets.]", "[Show the method on one concrete example from the client's context.]", "[Where the criterion says 'innovation', show it; do not just claim it.]"]),
        ("4. Work plan", ["[Gantt-style table: tasks, months, deliverables, review points. Match the deliverable dates in the ToR.]"]),
        ("5. Organisation and staffing", ["[Organogram. Who reports to whom, and where the client's counterpart sits.]", "[Staffing schedule: each expert's input in person-days, by task. Must match the financial proposal.]"]),
        ("6. Quality assurance and risk management", ["[How drafts are reviewed before the client sees them.]", "[Risk table: risk, likelihood, impact, our mitigation.]"]),
        ("7. Our relevant experience (if requested here)", ["[Three to five projects most like this one: client, value, year, our role, result. Proof beats adjectives.]"]),
        ("Annexes", ["[CVs, reference letters, registration documents, forms. Follow the RFP's list and order.]"]),
    ]
    for h, ps in sections:
        d.add_heading(h, 1)
        for p in ps:
            d.add_paragraph(p)
    d.add_heading("Final read-through (out loud, with the evaluation sheet open)", 1)
    for x in ["Can the evaluator find each scored criterion in under 30 seconds?", "Is every promise in the methodology staffed in the staffing schedule?",
              "Do the person-days match the financial proposal exactly?", "Is the client's name spelled correctly everywhere (and no other client's name left from an old proposal)?"]:
        d.add_paragraph(x, style="List Bullet")
    d.add_paragraph(NOTE).italic = True
    return docx_bytes(d)


def main():
    ASSETS.mkdir(parents=True, exist_ok=True)
    (ASSETS / "Bidfold-bid-no-bid-scorecard.xlsx").write_bytes(scorecard())
    pack = {
        "Bidfold-Compliance-Matrix.xlsx": compliance_matrix(),
        "Bidfold-Submission-Planner.xlsx": submission_planner(),
        "Bidfold-Key-Expert-CV-Template.docx": cv_template(),
        "Bidfold-Technical-Proposal-Skeleton.docx": proposal_skeleton(),
    }
    lines = ["// GENERATED by scripts/build_pack.py: the paid Tender Readiness Pack, base64. Do not edit by hand.",
             "// Served through authenticated Pro+ desks and signed, unrefunded legacy order links.", "export const PACK_FILES = {"]
    for name, data in pack.items():
        lines.append(f"  {json.dumps(name)}: {json.dumps(base64.b64encode(data).decode())},")
    lines.append("};")
    JS_OUT.write_text("\n".join(lines) + "\n")
    print("scorecard + pack:", {k: len(v) for k, v in pack.items()})


if __name__ == "__main__":
    main()
