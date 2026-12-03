from pathlib import Path
import sys
from reportlab.pdfgen import canvas

out = Path(sys.argv[1])
out.mkdir(parents=True, exist_ok=False)
a = "The operator must log each inspection and report any observed defects"
b = "within two working days"
c = "to the designated supervisor."

# name, near/far distance from page 1 bottom, marginal text, revised break, revised edit
cases = [
    ("one-near", 70, "", "whole", False),
    ("one-footer", 70, "page", "whole", False),
    ("one-header", 70, "header", "whole", False),
    ("one-wide", 130, "", "whole", False),
    ("one-ref", 70, "ref", "whole", False),
    ("both-breaks", 70, "", "split", False),
    ("one-edit", 70, "", "whole", True),
    ("one-edit-footer", 70, "page", "whole", True),
    ("margin-deletion", 70, "", "whole", False),
    ("both-delete", 70, "", "split", False),
    ("north-south", 70, "", "whole", True),
    ("ambiguous", 70, "", "whole", False),
    ("offices-move", 70, "offices", "whole", False),
    ("offices-edit", 70, "offices", "whole", False),
    ("retained-plus-copy", 70, "", "retained-copy", False),
    ("three-footers", 70, "3", "whole", False),
    ("four-footers", 70, "4", "whole", False),
    ("sentence-end", 70, "", "whole", False),
    ("offices-move-colon", 70, "offices-colon", "whole", False),
    ("offices-edit-colon", 70, "offices-colon", "whole", False),
    ("offices-move-gap40", 70, "offices-gap40", "whole", False),
    ("offices-edit-gap40", 70, "offices-gap40", "whole", False),
    ("retained-plus-copy-before", 70, "", "retained-copy", False),
    ("offices-move-no-colon-signed", 70, "offices-signed", "whole", False),
    ("offices-edit-no-colon-signed", 70, "offices-signed", "whole", False),
    ("offices-edit-no-colon-unsigned", 70, "offices-unsigned", "whole", False),
    ("footer-bulletin", 70, "page", "whole", False),
    ("one-ref-bulletin", 70, "ref", "whole", False),
    ("offices-move-centered", 70, "offices-centered", "whole", False),
    ("offices-edit-centered", 70, "offices-centered", "whole", False),
    ("offices-move-long", 70, "offices-long", "whole", False),
    ("offices-edit-long", 70, "offices-long", "whole", False),
]

for name, margin, band, new_break, edit in cases:
    folder = out / name
    folder.mkdir()
    for side in ("old", "new"):
        old = side == "old"
        middle = b if old or not edit else b.replace("two", "three")
        ending = "to the designated manager." if not old and name == "sentence-end" else c
        if old or new_break == "retained-copy":
            pages = ([a], [middle, ending])
        elif new_break == "split":
            pages = ([a] if name == "both-delete" else [a, middle], [c])
        else:
            pages = ([], [a, middle, ending])
        pdf = canvas.Canvas(str(folder / (side + ".pdf")), pagesize=(612, 792), invariant=1)
        for page, lines in enumerate(pages, 1):
            pdf.setFont("Helvetica", 11)
            if page == 1:
                pdf.drawString(108, 610, "North inspection." if name == "north-south" else "Inspection procedure.")
            else:
                pdf.drawString(108, 540, "Record retention.")
            if name == "retained-plus-copy-before" and not old and page == 1:
                for index, line in enumerate((a, b, c)):
                    pdf.drawString(108, 452 - 15 * index, line)
            if name in ("footer-bulletin", "one-ref-bulletin") and old and page == 1:
                pdf.drawString(108, 400, "See safety bulletin.")
            start = margin + 15 * (len(lines) - 1) if page == 1 else 730
            for index, line in enumerate(lines):
                pdf.drawString(108, start - 15 * index, line)
            if name == "margin-deletion" and old and page == 1:
                pdf.drawString(108, 28, "except during maintenance")
            if name == "north-south" and page == 2:
                pdf.drawString(108, 435, "South inspection.")
                for index, line in enumerate((a, b, c)):
                    pdf.drawString(108, 410 - 15 * index, line)
            if name in ("ambiguous", "retained-plus-copy") and not old and page == 2:
                for index, line in enumerate((a, b, c)):
                    pdf.drawString(108, 660 - 15 * index, line)
            pdf.setFont("Helvetica", 9)
            if band.startswith("offices"):
                north = (page == 1) == old
                amount = ((100 if north else 200) if old or name.startswith("offices-move")
                          else (200 if north else 100))
                office = "North office" if north else "South office"
                if band == "offices-long" and not north:
                    office = "South Regional Office for Aviation Operations, Maintenance Oversight and Commercial Insurance Administration"
                pdf.drawString(45, 63 if band == "offices-gap40" else 48,
                               office + (":" if band == "offices-colon" else ""))
                if band == "offices-centered":
                    pdf.drawCentredString(306, 38, f"Page {page}")
                if band in ("offices-signed", "offices-unsigned", "offices-centered", "offices-long"):
                    pdf.drawString(45, 23, f"Limit USD {amount}")
                else:
                    pdf.drawString(45, 23, f"Limit: USD {amount}")
                if band in ("offices-signed", "offices-centered", "offices-long"):
                    pdf.drawString(45, 5, f"Approved by {office}.")
            if band in ("3", "4"):
                pdf.setFont("Helvetica", 8)
                for index in range(int(band)):
                    pdf.drawString(45, 66 - 18 * index, f"Page {page} archive marker {index + 1}")
            if band in ("page", "ref"):
                pdf.drawCentredString(306, 18, f"Page {page}")
            if band == "header":
                pdf.drawString(45, 770, "Workshop handbook")
            if band == "ref":
                ref = "QA-731" if not old and page == 1 else "QA-730"
                pdf.drawString(45, 36, "Form ref: " + ref)
            pdf.showPage()
        pdf.save()


A = "The operator must log each inspection and report any observed defects"
B = "within two working days"
C = "to the designated supervisor."
admin = [
    "General administrative conditions.",
    "Claims correspondence shall identify the responsible department.",
    "Annual reports shall list all outstanding administrative reviews.",
    "The accounting supervisor shall retain each signed approval record.",
]

for case in ("center-status", "right-amount", "footer-total", "section-swap",
             "center-status-mixed", "right-amount-mixed", "section-swap-note", "section-swap-title",
             "center-status-shifted", "center-status-first", "section-swap-edited-row"):
    folder = out / case
    folder.mkdir()
    for side in ("old", "new"):
        new = side == "new"
        pdf = canvas.Canvas(str(folder / (side + ".pdf")), pagesize=(612, 792), invariant=1)
        def line(text, x, y, size=11, align="left"):
            pdf.setFont("Helvetica", size)
            method = {"left": pdf.drawString, "center": pdf.drawCentredString,
                      "right": pdf.drawRightString}[align]
            method(x, y, text)
        if case.startswith(("center-status", "right-amount")):
            if case.startswith("center-status"):
                x, align = 306, "center"
                top, value, bottom = "Policy Schedule", ("Approved for issue" if new else "Draft"), "Inspection procedure."
            else:
                x, align = 504, "right"
                top, value, bottom = "Deductible schedule.", ("USD 1,250,000" if new else "Nil"), "Record retention."
            shift = 35 if new and case == "center-status-shifted" else 0
            if shift:
                line("Renewal notice enclosed.", 108, 755)
            rows = ((660, value), (584, bottom)) if case == "center-status-first" else (
                (734, top), (660, value), (584, bottom))
            for y, text in rows:
                if y == 584 and case.endswith(("-mixed", "-shifted", "-first")):
                    line(text, 108, y - shift)
                else:
                    line(text, x, y - shift, align=align)
            pdf.showPage()
        elif case == "footer-total":
            pages = 3 if new else 2
            for number in range(1, pages + 1):
                if number == 1:
                    line("Inspection procedure.", 108, 610)
                    if not new:
                        line("See safety bulletin.", 108, 400)
                        line(A, 108, 70)
                elif number == 2:
                    line("Record retention.", 108, 540)
                    for i, text in enumerate((A, B, C) if new else (B, C)):
                        line(text, 108, 730 - 15 * i)
                else:
                    line("Appendix.", 108, 650)
                line(f"Page {number} of {pages}", 108, 18, 9)
                pdf.showPage()
        else:
            for number in (1, 2):
                if not new and number == 1:
                    line("Inspection procedure.", 108, 610)
                    line(A, 108, 70)
                if not new and number == 2:
                    line(B, 108, 730)
                    line(C, 108, 715)
                    line("Record retention.", 108, 560)
                if new and number == 2:
                    line("Inspection procedure.", 108, 704)
                    for i, text in enumerate((A, B, C)):
                        line(text, 108, 650 - 15 * i)
                    line("Record retention.", 108, 482)
                if number == (1 if new else 2):
                    ys = (677, 617, 577, 537) if new else (432, 372, 332, 292)
                    for y, text in zip(ys, admin):
                        if case == "section-swap-title" and new and text == admin[0]:
                            text = "Updated administrative conditions."
                        if case == "section-swap-edited-row" and new and text == admin[1]:
                            text = text.replace("Claims", "Updated", 1)
                        line(text, 108, y)
                if case == "section-swap-note" and number == 2:
                    line("File copy.", 510, 400, 9)
                pdf.showPage()
        pdf.save()

budget_folder = out / "unchanged-list-budget"
budget_folder.mkdir()
for revised in (False, True):
    pdf = canvas.Canvas(str(budget_folder / ("new.pdf" if revised else "old.pdf")),
                        pagesize=(612, 792), invariant=1)
    for page in range(16):
        pdf.setFont("Helvetica", 10)
        for row in range(24):
            n = page * 24 + row + 1
            when = "after" if revised and n in (180, 181) else "before"
            pdf.drawString(56, 792 - (52 + 30 * row),
                           f"Record {n:03d} requires inspection {when} dispatch")
        pdf.showPage()
    pdf.save()


for case in ("value-down", "value-next-page", "value-down-appendix", "value-down-footer"):
    folder = out / case
    folder.mkdir()
    for new in (False, True):
        pdf = canvas.Canvas(str(folder / ("new.pdf" if new else "old.pdf")),
                            pagesize=(612, 792), invariant=1)
        def line(text, y):
            pdf.setFont("Helvetica", 11)
            pdf.drawString(108, y, text)
        line("Policy schedule.", 736)
        if new:
            line("Renewal notice enclosed.", 680)
            line("Additional terms apply.", 645)
        if case.startswith("value-down"):
            line("Section 1. Coverage.", 540 if new else 580)
            line("Approved" if new else "TBD", 475 if new else 515)
            if case == "value-down-footer":
                pdf.setFont("Helvetica", 9)
                pdf.drawCentredString(306, 18, "Page 1")
            if case == "value-down-appendix":
                pdf.showPage()
                line("Record retention.", 610)
        else:
            line("Section 1. Coverage.", 94 if new else 160)
            if not new:
                line("TBD", 68)
            pdf.showPage()
            if new:
                line("Approved", 710)
            line("Record retention.", 610)
        pdf.showPage()
        pdf.save()

for case in ("cross-heading", "pure-break", "fixed-heading"):
    folder = out / case
    folder.mkdir()
    for new in (False, True):
        pdf = canvas.Canvas(str(folder / ("new.pdf" if new else "old.pdf")),
                            pagesize=(612, 792), invariant=1)
        def line(text, y):
            pdf.setFont("Helvetica", 11)
            pdf.drawString(108, y, text)
        first = "Workers must report observed faults"
        last = "to their supervisor."
        full = f"{first} {last}"
        heading = "South inspection."
        line("North inspection.", 640)
        if not new:
            line(first, 115)
            if case == "cross-heading":
                line(heading, 55)
        pdf.showPage()
        if case == "fixed-heading":
            if new:
                line(full, 750)
            line(heading, 680)
            if not new:
                line(last, 610)
        else:
            line(full if new else last, 715)
            if new or case == "pure-break":
                line(heading, 605)
        line("Retain inspection records.", 510)
        pdf.showPage()
        pdf.save()
