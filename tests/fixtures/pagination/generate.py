from pathlib import Path
import sys
from reportlab.pdfgen import canvas
from field_layout import inventory_pairs

out = Path(sys.argv[1])
out.mkdir(parents=True, exist_ok=False)
a = "The operator must log each inspection and report any observed defects"
b = "within two working days"
c = "to the designated supervisor."
inventory_pairs(out)

# name, near/far distance from page 1 bottom, marginal text, revised break, revised edit
cases = [
    ("one-near", 70, "", "whole", False),
    ("one-footer", 70, "page", "whole", False),
    ("footer-left", 70, "page", "whole", False),
    ("footer-cover-offset", 70, "page", "whole", False),
    ("footer-cover-counted", 70, "page", "whole", False),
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
    ("footer-below", 70, "page", "whole", False),
    ("footer-above", 70, "page", "whole", False),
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
        cover = name.startswith("footer-cover-")
        if cover:
            pdf.setFont("Helvetica", 11)
            pdf.drawString(108, 610, "Workshop handbook cover.")
            pdf.showPage()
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
                if name in ("footer-left", "footer-below", "footer-above") or cover:
                    printed = page + int(name == "footer-cover-counted")
                    pdf.drawString(108, 18, f"Page {printed}")
                    if name in ("footer-below", "footer-above"):
                        pdf.setFont("Helvetica", 8)
                        pdf.drawString(430, 7 if name == "footer-below" else 32, "File copy.")
                else:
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

for case in ("cross-heading", "pure-break", "fixed-heading",
             "heading-colon", "pure-colon", "word-cross", "C2", "C3"):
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
        if case in ("heading-colon", "pure-colon"):
            heading = "Section: South inspection."
        elif case == "C2":
            heading = "South area inspection." if new else "South site inspection."
        if new and case == "word-cross":
            full = full.replace("observed", "visible")
        elif new and case == "C3":
            full = full.replace("supervisor.", "manager.")
        line("North inspection.", 640)
        if not new:
            line(first, 115)
            if case in ("cross-heading", "heading-colon", "word-cross", "C2", "C3"):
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
            if new or case in ("pure-break", "pure-colon"):
                line(heading, 605)
        line("Retain inspection records.", 510)
        pdf.showPage()
        pdf.save()


common = "Standard underwriting conditions apply."
for case in ("A5b", "A6", "A7", "A8", "short-A8", "B2", "B3b"):
    folder = out / case
    folder.mkdir()
    for new in (False, True):
        pdf = canvas.Canvas(str(folder / ("new.pdf" if new else "old.pdf")),
                     pagesize=(612,792), invariant=1)
        def line(text, y, x=108, center=False):
            pdf.setFont("Helvetica",11)
            (pdf.drawCentredString if center else pdf.drawString)(x,y,text)
        if case in ("A5b", "A7"):
            shift = 35 if new else 0
            if new:
                line("Renewal notice enclosed.",755)
            if case == "A5b":
                line("North underwriting schedule.",734-shift)
                line(common,674-shift,306,True)
                line("Approved for issue" if new else "Draft",612-shift,306,True)
                line("Inspection procedure.",550-shift)
                line("South underwriting schedule.",435-shift)
                line(common,375-shift,306,True)
                line("Routine approval recorded.",313-shift)
                line("Retain signed copies.",251-shift)
            else:
                line("Updated Policy Schedule" if new else "General Policy Schedule",734-shift,306,True)
                line("Approved for issue" if new else "Draft",660-shift,306,True)
                line("Inspection procedure.",584-shift)
            pdf.showPage()
        elif case in ("A6", "A8", "short-A8"):
            line("Policy schedule.",736)
            if new:
                line("Renewal notice enclosed.",680)
                line("Additional terms apply.",645)
            if case == "A6":
                line("Section 1. Coverage.",135 if new else 175)
                line("Approved" if new else "TBD",70 if new else 110)
                pdf.showPage()
            else:
                line("I." if case == "short-A8" else "Section 1. Coverage.", 94 if new else 160)
                if not new:
                    line("TBD",68,132)
                pdf.showPage()
                if new:
                    line("Approved",710,132)
            line("II." if case == "short-A8" else "Record retention.", 610)
            pdf.showPage()
        else:
            for page in (1,2):
                if not new and page == 1:
                    line("Inspection procedure.",610)
                    line(a,70)
                if not new and page == 2:
                    line(b,730)
                    line(c,715)
                    line("Record retention.",560)
                if new and page == 2:
                    line("Inspection procedure.",704)
                    for i,text in enumerate((a,b,c)):
                        line(text,650-15*i)
                    line("Record retention.",482)
                if page == (1 if new else 2):
                    if case == "B2":
                        rows = admin + [f"Administration rule {n:02d} applies to this filing." for n in range(1,15)]
                        for i,text in enumerate(rows):
                            line(text,(700 if new else 485)-25*i)
                    else:
                        rows = list(admin)
                        if new:
                            rows[1] = rows[1].replace("Claims","Updated")
                            rows[2] = rows[2].replace("Annual","Quarterly")
                        else:
                            rows.insert(2,"Keep the interim administrative notice on file.")
                        for i,text in enumerate(rows):
                            line(text,(677 if new else 432)-40*i)
                pdf.showPage()
        pdf.save()


interior_cases = [
    ("interior-edit-and-move", True, True, 90),
    ("interior-move-only", True, False, 90),
    ("interior-edit-only", False, True, 90),
    ("edge-move-only", True, False, 55),
]
for name, move, insert, heading_y in interior_cases:
    folder = out / name
    folder.mkdir()
    for new in (False, True):
        pdf = canvas.Canvas(str(folder / ("new.pdf" if new else "old.pdf")),
                     pagesize=(612, 792), invariant=1)
        def line(text, y):
            pdf.setFont("Helvetica", 11)
            pdf.drawString(108, y, text)
        first = "Workers must report observed faults"
        before = first + (" immediately" if new and insert else "")
        tail = "supervisor and retain records."
        if new and move:
            before += " to their"
        else:
            tail = "to their " + tail
        line("North inspection.", 640)
        line(before, 115)
        line("South inspection.", heading_y)
        pdf.showPage()
        line(tail, 715)
        line("Retain inspection records.", 510)
        pdf.showPage()
        pdf.save()

folder = out / "R9-2"
folder.mkdir()
for new in (False, True):
    pdf = canvas.Canvas(str(folder / ("new.pdf" if new else "old.pdf")),
                        pagesize=(612, 792), invariant=1)
    def line(text, y):
        pdf.setFont("Helvetica", 11)
        pdf.drawString(108, y, text)
    heading = "Section 2: Southern facility inspection requirements."
    line("North inspection.", 640)
    if not new:
        line("Workers must report observed faults", 115)
        line(heading, 55)
    pdf.showPage()
    line("Workers must report observed faults to their supervisor." if new else "to their supervisor.", 715)
    line("Retain inspection records.", 605)
    if new:
        line(heading, 510)
    pdf.showPage()
    pdf.save()

folder = out / "R9-4"
folder.mkdir()
for new in (False, True):
    pdf = canvas.Canvas(str(folder / ("new.pdf" if new else "old.pdf")),
                        pagesize=(612, 792), invariant=1)
    def line(text, y, x=108, center=False):
        pdf.setFont("Helvetica", 11)
        (pdf.drawCentredString if center else pdf.drawString)(x, y, text)
    shift = 40 if new else 0
    line("Policy schedule.", 750)
    if new:
        line("Renewal notice enclosed.", 710)
        line("Additional terms apply.", 685)
    line("Section 1. Coverage applies to all scheduled commercial aviation", 620 - shift)
    line("operations conducted within the approved regional territory.", 606 - shift)
    line("Approved for issue" if new else "Draft", 550 - shift, x=306, center=True)
    line("Record retention.", 490 - shift)
    pdf.showPage()
    pdf.save()

folder = out / "R9-5"
folder.mkdir()
for new in (False, True):
    pdf = canvas.Canvas(str(folder / ("new.pdf" if new else "old.pdf")),
                        pagesize=(612, 792), invariant=1)
    pdf.setFont("Helvetica", 11)
    pdf.drawString(108, 736, "Policy schedule.")
    if new:
        pdf.drawString(108, 680, "Renewal notice enclosed.")
        pdf.drawString(108, 645, "Additional terms apply.")
    pdf.drawString(108, 94 if new else 160, "Deductible schedule.")
    if not new:
        pdf.drawRightString(504, 68, "Nil")
    pdf.showPage()
    pdf.setFont("Helvetica", 11)
    if new:
        pdf.drawRightString(504, 710, "USD 1,250,000")
    pdf.drawString(108, 610, "Record retention.")
    pdf.showPage()
    pdf.save()

admin5 = admin + ["All regional filings shall cite the master policy endorsement number."]
folder = out / "R9-6"
folder.mkdir()
for new in (False, True):
    pdf = canvas.Canvas(str(folder / ("new.pdf" if new else "old.pdf")),
                        pagesize=(612, 792), invariant=1)
    def line(text, y):
        pdf.setFont("Helvetica", 11)
        pdf.drawString(108, y, text)
    for page in (1, 2):
        if not new and page == 1:
            line("Inspection procedure.", 610)
            line(A, 70)
        if not new and page == 2:
            line(B, 730)
            line(C, 715)
            line("Record retention.", 620)
            line("Supervisors shall review logs monthly.", 575)
            for idx, text in enumerate(admin5):
                line(text, 470 - 38 * idx)
        if new and page == 1:
            for idx, text in enumerate(admin5):
                line(text, 680 - 38 * idx)
        if new and page == 2:
            line("Inspection procedure.", 710)
            for idx, text in enumerate((A, B, C)):
                line(text, 660 - 15 * idx)
            line("Record retention.", 550)
            line("Supervisors shall review logs monthly.", 505)
        pdf.showPage()
    pdf.save()


height = 850
first = "Workers must report observed faults"
last = "to their supervisor."
whole = first + " " + last
position_cases = ("numbered-cross", "number-gap", "numbered-with-folio",
         "indent-cross", "aligned-cross", "indent-pure", "other-column",
         "font-cross", "font-pure", "font-note")

for case in position_cases:
    folder = out / case
    folder.mkdir()
    for revised in (False, True):
        pdf = canvas.Canvas(str(folder / ("new.pdf" if revised else "old.pdf")),
                     pagesize=(612, height), invariant=1)
        def line(text, x, top, size=10, center=False):
            pdf.setFont("Helvetica", size)
            draw = pdf.drawCentredString if center else pdf.drawString
            draw(x, height - top, text)
        if case.startswith("number"):
            line("North inspection.", 40, 180)
            line(whole if revised else first, 40, 670)
            line("Section 1. Coverage.", 40, 774)
            if case == "numbered-with-folio":
                line("Page 1", 306, 830, 9, True)
            pdf.showPage()
            if not revised:
                line(last, 40, 105)
            line("Retain inspection records.", 40, 390)
            second = 3 if case == "number-gap" else 2
            line(f"Section {second}. Coverage.", 40, 774)
            if case == "numbered-with-folio":
                line("Page 2", 306, 830, 9, True)
            pdf.showPage()
        else:
            heading_x = {"indent-cross":15, "indent-pure":15, "aligned-cross":40,
                         "other-column":430, "font-cross":15, "font-pure":15, "font-note":430}[case]
            heading_size = 12 if case.startswith("font-") else 10
            pure = case in ("indent-pure", "font-pure")
            line("North inspection.", 40, 180)
            if not revised:
                line(first, 40, 660)
                if not pure:
                    line("South inspection.", heading_x, 730, heading_size)
            pdf.showPage()
            line(whole if revised else last, 40, 105)
            if revised or pure:
                line("South inspection.", heading_x, 240, heading_size)
            line("Retain inspection records.", 40, 390)
            pdf.showPage()
        pdf.save()


folder = out / "R10-1"
folder.mkdir()
for new in (False, True):
    pdf = canvas.Canvas(str(folder / ("new.pdf" if new else "old.pdf")),
                        pagesize=(612, 792), invariant=1)
    pages = ([], [A, B, C]) if new else ([A], [B, C])
    for page, lines in enumerate(pages, 1):
        pdf.setFont("Helvetica", 9)
        pdf.drawString(108, 770, "Workshop handbook")
        pdf.setFont("Helvetica", 11)
        pdf.drawString(108, 610 if page == 1 else 540,
                       "Inspection procedure." if page == 1 else "Record retention.")
        start = 70 + 15 * (len(lines) - 1) if page == 1 else 730
        for idx, text in enumerate(lines):
            pdf.drawString(108, start - 15 * idx, text)
        pdf.showPage()
    pdf.save()

folder = out / "R10-2b"
folder.mkdir()
for new in (False, True):
    pdf = canvas.Canvas(str(folder / ("new.pdf" if new else "old.pdf")),
                        pagesize=(612, 792), invariant=1)
    def line(text, y):
        pdf.setFont("Helvetica", 11)
        pdf.drawString(108, y, text)
    first = "Workers must report observed faults"
    last = "to their supervisor."
    line("North inspection.", 640)
    line(f"{first} {last}" if new else first, 115)
    line("Section 1. Coverage.", 55)
    pdf.showPage()
    if not new:
        line(last, 715)
    line("Retain inspection records.", 510)
    line("Section 2. Coverage.", 55)
    pdf.showPage()
    pdf.save()

folder = out / "R10-3"
folder.mkdir()
for new in (False, True):
    pdf = canvas.Canvas(str(folder / ("new.pdf" if new else "old.pdf")),
                        pagesize=(612, 792), invariant=1)
    def line(text, y):
        pdf.setFont("Helvetica", 11)
        pdf.drawString(108, y, text)
    for page in (1, 2):
        if not new and page == 1:
            line("Inspection procedure.", 610)
            line(A, 70)
        if not new and page == 2:
            line(B, 730)
            line(C, 715)
            line("Record retention.", 640)
            line("Keep signed inspection logs on site.", 605)
            line("Supervisors shall review logs monthly.", 570)
            for idx, text in enumerate(admin5):
                line(text, 470 - 38 * idx)
        if new and page == 1:
            for idx, text in enumerate(admin5):
                line(text, 680 - 38 * idx)
        if new and page == 2:
            line("Inspection procedure.", 710)
            for idx, text in enumerate((A, B, C)):
                line(text, 660 - 15 * idx)
            line("Record retention.", 550)
            line("Supervisors shall review logs monthly.", 505)
        pdf.showPage()
    pdf.save()

folder = out / "R10-4"
folder.mkdir()
for new in (False, True):
    pdf = canvas.Canvas(str(folder / ("new.pdf" if new else "old.pdf")),
                        pagesize=(612, 792), invariant=1)
    pdf.setFont("Helvetica", 11)
    pdf.drawString(108, 736, "Policy schedule.")
    if new:
        pdf.drawString(108, 680, "Renewal notice enclosed.")
        pdf.drawString(108, 645, "Additional terms apply.")
    pdf.drawRightString(504, 94 if new else 160, "Deductible schedule.")
    if not new:
        pdf.drawRightString(504, 68, "Nil")
    pdf.showPage()
    pdf.setFont("Helvetica", 11)
    if new:
        pdf.drawRightString(504, 710, "USD 1,250,000")
    pdf.drawRightString(504, 610, "Record retention.")
    pdf.showPage()
    pdf.save()

folder = out / "R10-5b"
folder.mkdir()
for new in (False, True):
    pdf = canvas.Canvas(str(folder / ("new.pdf" if new else "old.pdf")),
                        pagesize=(612, 792), invariant=1)
    pdf.setFont("Helvetica", 11)
    first = "Workers must report observed faults"
    last = "to their supervisor."
    full = f"{first} {last}"
    pdf.drawString(132, 640, "North inspection.")
    if not new:
        pdf.drawString(132, 115, first)
        pdf.drawString(108, 55, "South inspection.")
    pdf.showPage()
    pdf.setFont("Helvetica", 11)
    pdf.drawString(132, 715, full if new else last)
    if new:
        pdf.drawString(108, 605, "South inspection.")
    pdf.drawString(132, 510, "Retain inspection records.")
    pdf.showPage()
    pdf.save()

first, last = "Workers must report observed faults", "to their supervisor."
for name in ("copy-after", "copy-before", "copy-none", "copy-tight"):
    folder = out / name
    folder.mkdir()
    for revised in (False, True):
        pdf = canvas.Canvas(str(folder / ("new.pdf" if revised else "old.pdf")),
                            pagesize=(612, 850), invariant=1)
        def line(text, top):
            pdf.setFont("Helvetica", 10)
            pdf.drawString(40, 850 - top, text)
        line("North inspection.", 180)
        if not revised:
            line(first, 790)
        pdf.showPage()
        if revised:
            if name == "copy-before":
                line(first + " " + last, 15)
            line(first, 60 if name == "copy-tight" else 45)
        line(last, 75)
        if revised and name in ("copy-after", "copy-tight"):
            line(first + " " + last, 195)
        line("Retain inspection records.", 360)
        pdf.showPage()
        pdf.save()

north, end = (180, "North inspection."), (410, "Retain inspection records.")
wrapped_new = [[north], [(105, first + " " + last), (240, "South inspection."), end]]
wrapped_old = {
    "wrap-cross": [[north, (635, first), (710, "South"), (740, "inspection.")], [(105, last), end]],
    "wrap-pure": [[north, (635, first)], [(105, last), (220, "South"), (250, "inspection."), end]],
    "tight-cross": [[north, (635, first), (710, "South"), (725, "inspection.")], [(105, last), end]],
}
for name, old_pages in wrapped_old.items():
    folder = out / name
    folder.mkdir()
    for filename, pages in (("old.pdf", old_pages), ("new.pdf", wrapped_new)):
        pdf = canvas.Canvas(str(folder / filename), pagesize=(612, 850), invariant=1)
        for rows in pages:
            pdf.setFont("Helvetica", 10)
            for y, text in rows:
                pdf.drawString(40, 850 - y, text)
            pdf.showPage()
        pdf.save()


def write_footer_control(path: Path, key: str) -> None:
    doc = canvas.Canvas(str(path), pagesize=(612, 850), invariant=1)
    for page in (1, 2):
        def line(y: int, text: str) -> None:
            doc.setFont("Helvetica", 10)
            doc.drawString(40, 850 - y, text)

        if page == 1:
            line(180, "North inspection.")
            if key == "old":
                line(635, first)
        else:
            line(105, last if key == "old" else first + " " + last)
            line(410, "Retain inspection records.")
        if key == "old" or (key == "first-only" and page == 2):
            line(770, f"Page {page}")
            line(800, "of 2")
        else:
            line(770, f"Page {page} of 2")
        doc.showPage()
    doc.save()


for name in ("first-only", "both-pages"):
    folder = out / name
    folder.mkdir()
    write_footer_control(folder / "old.pdf", "old")
    write_footer_control(folder / "new.pdf", name)


for key, heading in (("schedule-A", "Coverage under Schedule A"),
                     ("schedule-7", "Coverage under Schedule 7")):
    folder = out / key
    folder.mkdir()
    for revised in (False, True):
        pdf = canvas.Canvas(str(folder / ("new.pdf" if revised else "old.pdf")),
                            pagesize=(612, 850), invariant=1)

        def line(y: int, text: str) -> None:
            pdf.setFont("Helvetica", 10)
            pdf.drawString(40, 850 - y, text)

        line(180, "North inspection.")
        line(635, first + " " + last if revised else first)
        line(770, "Section 1. " + heading if revised else "Section 1.")
        if not revised:
            line(800, heading)
        pdf.showPage()
        if not revised:
            line(105, last)
        line(410, "Retain inspection records.")
        line(770, "Section 2.")
        line(800, heading)
        pdf.showPage()
        pdf.save()


short_note = "Keep a signed copy."
long_note = "Keep all original inspection records with the signed policy and give a copy to the issuing office for review."


def write_order_control_pair(name: str, old_pages: list[list[tuple[int, int, str]]],
                             new_pages: list[list[tuple[int, int, str]]]) -> None:
    folder = out / name
    folder.mkdir()
    for filename, pages in (("old.pdf", old_pages), ("new.pdf", new_pages)):
        pdf = canvas.Canvas(str(folder / filename), pagesize=(612, 850), invariant=1)
        for rows in pages:
            pdf.setFont("Helvetica", 10)
            for x, y, text in rows:
                pdf.drawString(x, 850 - y, text)
            pdf.showPage()
        pdf.save()


for name, note_text, crossed in (("paragraph-long", long_note, True),
                                 ("paragraph-short", short_note, True),
                                 ("paragraph-pure", long_note, False)):
    old_pages = [[(96, 240, "North inspection."), (96, 790, first)],
                 [(96, 65, last), (96, 400, "Retain inspection records.")]]
    if crossed:
        old_pages[1].append((96, 590, note_text))
    else:
        old_pages[0].insert(0, (96, 95, note_text))
    new_pages = [[(96, 95, note_text), (96, 240, "North inspection.")],
                 [(96, 65, first + " " + last), (96, 400, "Retain inspection records.")]]
    write_order_control_pair(name, old_pages, new_pages)

for name, x, crossed in (("heading-40", 68, True),
                         ("heading-41", 67, True),
                         ("heading-41-pure", 67, False)):
    old_pages = [[(108, 180, "North inspection."), (108, 660, first)], [(108, 105, last)]]
    old_pages[0 if crossed else 1].append((x, 730 if crossed else 240, "South inspection."))
    old_pages[1].append((108, 390, "Retain inspection records."))
    new_pages = [[(108, 180, "North inspection.")],
                 [(108, 105, first + " " + last), (x, 240, "South inspection."),
                  (108, 390, "Retain inspection records.")]]
    write_order_control_pair(name, old_pages, new_pages)


for name, capital_rows in (("footer-first-cap", (1,)), ("footer-all-cap", (1, 2, 3))):
    folder = out / name
    folder.mkdir()
    for old in (True, False):
        pdf = canvas.Canvas(str(folder / ("old.pdf" if old else "new.pdf")),
                            pagesize=(612, 792), invariant=1)
        pages = ([a], [b, c]) if old else ([], [a, b, c])
        for page, lines in enumerate(pages, 1):
            pdf.setFont("Helvetica", 11)
            if page == 1:
                pdf.drawString(108, 610, "Inspection procedure.")
            else:
                pdf.drawString(108, 540, "Record retention.")
            start = 70 + 15 * (len(lines) - 1) if page == 1 else 730
            for i, line in enumerate(lines):
                pdf.drawString(108, start - 15 * i, line)
            pdf.setFont("Helvetica", 9)
            pdf.setFont("Helvetica", 8)
            for i in range(3):
                label = "Archive" if i + 1 in capital_rows else "archive"
                pdf.drawString(45, 66 - 18 * i, f"Page {page} {label} marker {i + 1}")
            pdf.showPage()
        pdf.save()

lead = [
    ["Inspection schedule.", "The insurer reviews the policy annually.",
     "Inspections take place at the named sites.", "The operator keeps a record.",
     "The supervisor signs the record.", "North inspection."],
    ["Retain inspection records.", "Reports are held on site.",
     "Copies may be stored electronically.", "Reports must remain legible.",
     "The records office reviews the copies.", "Keep the originals.", "Archive the signed register."],
]
for key, top in (("body-connected", 72), ("body-separated", 50)):
    folder = out / key
    folder.mkdir()
    for new in (False, True):
        pdf = canvas.Canvas(str(folder / ("new.pdf" if new else "old.pdf")),
                            pagesize=(612, 850), invariant=1)
        for page in (1, 2):
            pdf.setFont("Helvetica", 10)
            def line(y: int, text: str) -> None:
                pdf.drawString(108, 850 - y, text)
            if page == 2 and not new:
                line(40, last)
            for i, text in enumerate(lead[page - 1]):
                line(top if i == 0 else 72 + 30 * i, text)
            if page == 1:
                line(252, first + " " + last if new else first)
            line(282, f"Risk {page} covers scheduled inspections.")
            line(312, f"Risk {page} excludes unscheduled repairs.")
            pdf.setFont("Helvetica", 9)
            pdf.drawCentredString(306, 20, f"Page {page} of 2")
            pdf.showPage()
        pdf.save()


for name, dot_rows, edit in (("footer-dot", (1,), False),
                              ("footer-all-dots", (1, 2, 3), False),
                              ("footer-case-edit", (), True)):
    folder = out / name
    folder.mkdir()
    for old in (True, False):
        pdf = canvas.Canvas(str(folder / ("old.pdf" if old else "new.pdf")),
                            pagesize=(612, 792), invariant=1)
        pages = ([a], [b, c]) if old else ([], [a, b, c])
        for page, lines in enumerate(pages, 1):
            pdf.setFont("Helvetica", 11)
            pdf.drawString(108, 610 if page == 1 else 540,
                           "Inspection procedure." if page == 1 else "Record retention.")
            start = 70 + 15 * (len(lines) - 1) if page == 1 else 730
            for i, text in enumerate(lines):
                pdf.drawString(108, start - 15 * i, text)
            pdf.setFont("Helvetica", 9)
            pdf.setFont("Helvetica", 8)
            for i in range(3):
                label = "Archive" if edit and not old and i == 0 else "archive"
                dot = "." if i + 1 in dot_rows else ""
                pdf.drawString(45, 66 - 18 * i, f"Page {page} {label} marker {i + 1}{dot}")
            pdf.showPage()
        pdf.save()

for name, risk_text, folio in (
        ("near-sentences", ("covers scheduled inspections.", "excludes unscheduled repairs."), "none"),
        ("folio-center", ("covers Schedule A", "excludes Schedule B"), "center"),
        ("folio-left", ("covers Schedule A", "excludes Schedule B"), "left")):
    folder = out / name
    folder.mkdir()
    for new in (False, True):
        pdf = canvas.Canvas(str(folder / ("new.pdf" if new else "old.pdf")),
                            pagesize=(612, 850), invariant=1)
        for page in (1, 2):
            pdf.setFont("Helvetica", 10)
            def line(y: int, text: str) -> None:
                pdf.drawString(108, 850 - y, text)
            if page == 1:
                line(180, "North inspection.")
                line(635, first + " " + last if new else first)
            else:
                if not new:
                    line(105, last)
                line(410, "Retain inspection records.")
            for y, wording in zip((760, 790), risk_text):
                line(y, f"Risk {page} {wording}")
            if folio != "none":
                pdf.setFont("Helvetica", 9)
                if folio == "center":
                    pdf.drawCentredString(306, 30, f"Page {page} of 2")
                else:
                    pdf.drawString(108, 30, f"Page {page} of 2")
            pdf.showPage()
        pdf.save()


folder = out / "relocated-footer"
folder.mkdir()
for revised in (False, True):
    pdf = canvas.Canvas(str(folder / ("new.pdf" if revised else "old.pdf")),
                        pagesize=(612, 850), invariant=1)
    for page in (1, 2, 3):
        pdf.setFont("Helvetica", 10)
        if not revised and page == 1:
            pdf.drawString(108, 850 - 180, "North inspection.")
            pdf.drawString(108, 850 - 635, first)
        elif not revised and page == 2:
            pdf.drawString(108, 850 - 105, last)
            pdf.drawString(108, 850 - 410, "Retain inspection records.")
        elif revised and page == 3:
            pdf.drawString(108, 850 - 180, "North inspection.")
            pdf.drawString(108, 850 - 260, f"{first} {last}")
            pdf.drawString(108, 850 - 410, "Retain inspection records.")
        if page in (2, 3):
            pdf.setFont("Helvetica", 8)
            pdf.drawString(75, 850 - 800, f"Page {page} archive printed copy")
        pdf.showPage()
    pdf.save()

folder = out / "edge-repeat-body"
folder.mkdir()
for revised in (False, True):
    pdf = canvas.Canvas(str(folder / ("new.pdf" if revised else "old.pdf")),
                        pagesize=(612, 850), invariant=1)
    pdf.setFont("Helvetica", 10)
    pdf.drawString(108, 850 - 180, "North inspection.")
    pdf.drawString(108, 850 - 635, f"{first} {last}" if revised else first)
    pdf.drawString(108, 850 - 780, "Original logs remain on site.")
    pdf.showPage()
    pdf.setFont("Helvetica", 10)
    if not revised:
        pdf.drawString(108, 850 - 105, last)
    pdf.drawString(108, 850 - 250, "Retain inspection records.")
    pdf.drawString(108, 850 - 750, "South inspection.")
    pdf.drawString(108, 850 - 780, "Original logs remain on site.")
    pdf.drawString(108, 850 - 810, "South supervisor signs the log.")
    pdf.showPage()
    pdf.save()

repeat = "Original logs remain on site."

for name, title, hx, hy, cx, size in (
        ("page-clauses", "North inspection.", 108, 180, 108, 10),
        ("page-bound", "Page 1 coverage conditions.", 98, 70, 60, 10),
        ("see-page", "North inspection.", 108, 180, 108, 10),
        ("stamp-x90-8pt", "North inspection.", 108, 180, 90, 8),
        ("stamp-x90-12pt", "North inspection.", 108, 180, 90, 12),
        ("order-68-8", "North inspection.", 108, 180, 68, 8),
        ("order-67-8", "North inspection.", 108, 180, 67, 8)):
    folder = out / name
    folder.mkdir()
    for new in (False, True):
        pdf = canvas.Canvas(str(folder / ("new.pdf" if new else "old.pdf")),
                            pagesize=(612, 850), invariant=1)
        for page in (1, 2):
            def line(x: int, y: int, text: str, points: int = 10) -> None:
                pdf.setFont("Helvetica", points)
                pdf.drawString(x, 850 - y, text)
            if page == 1:
                line(hx, hy, title)
                line(108, 635, first + " " + last if new else first)
            else:
                if not new:
                    line(108, 105, last)
                line(108, 410, "Retain inspection records.")
            for i, y in enumerate((760, 790), 1):
                text = (f"See Page {page} for Schedule {i}." if name == "see-page"
                        else f"Page {page} covers Schedule {i}.")
                line(cx, y, text, size)
            pdf.showPage()
        pdf.save()

for name, folio in (("repeat-center", "center"), ("repeat-left", "left")):
    folder = out / name
    folder.mkdir()
    for new in (False, True):
        pdf = canvas.Canvas(str(folder / ("new.pdf" if new else "old.pdf")),
                            pagesize=(612, 850), invariant=1)
        for page in (1, 2):
            def line(x: int, y: int, text: str, points: int = 10) -> None:
                pdf.setFont("Helvetica", points)
                pdf.drawString(x, 850 - y, text)
            if page == 1:
                line(108, 180, "North inspection.")
                line(108, 750, first + " " + last if new else first)
            else:
                if not new:
                    line(108, 105, last)
                line(108, 250, "Retain inspection records.")
                line(108, 750, "South inspection.")
            line(108, 780, repeat)
            pdf.setFont("Helvetica", 9)
            if folio == "center":
                pdf.drawCentredString(306, 40, f"Page {page} of 2")
            else:
                pdf.drawString(108, 40, f"Page {page} of 2")
            pdf.showPage()
        pdf.save()

for name, edit_flag, start_num, align, preface in (
        ("office-edit-eight-nine", True, 8, "center", 0),
        ("office-edit-nine-ten", True, 9, "center", 0),
        ("office-edit-nine-ten-left", True, 9, "left", 0),
        ("office-edit-full-nine-ten", True, 9, "center", 8),
        ("office-move-full-nine-ten", False, 9, "center", 8)):
    folder = out / name
    folder.mkdir()
    for new in (False, True):
        pdf = canvas.Canvas(str(folder / ("new.pdf" if new else "old.pdf")),
                            pagesize=(612, 792), invariant=1)
        for p in range(1, preface + 1):
            pdf.setFont("Helvetica", 11)
            pdf.drawString(108, 610, f"Preface part {p} contains unchanged records.")
            pdf.setFont("Helvetica", 9)
            pdf.drawCentredString(306, 38, f"Page {p}")
            pdf.showPage()
        for page in (1, 2):
            pdf.setFont("Helvetica", 11)
            if page == 1:
                pdf.drawString(108, 610, "Inspection procedure.")
            else:
                pdf.drawString(108, 540, "Record retention.")
            groups = ([], [A, B, C]) if new else ([A], [B, C])
            lines = groups[page - 1]
            y_pos = 70 + 15 * (len(lines) - 1) if page == 1 else 730
            for idx, text in enumerate(lines):
                pdf.drawString(108, y_pos - 15 * idx, text)
            pdf.setFont("Helvetica", 9)
            north = (page == 1) == (not new)
            amt = (100 if north else 200) if (not new or not edit_flag) else (200 if north else 100)
            office = "North office" if north else "South office"
            pdf.drawString(45, 48, office)
            folio_txt = f"Page {start_num + page - 1}"
            if align == "left":
                pdf.drawString(291.741, 38, folio_txt)
            else:
                pdf.drawCentredString(306, 38, folio_txt)
            pdf.drawString(45, 23, f"Limit USD {amt}")
            pdf.drawString(45, 5, f"Approved by {office}.")
            pdf.showPage()
        pdf.save()

for x_pos in (45, 75):
    folder = out / f"fixed-footer-clear-{x_pos}-folio"
    folder.mkdir()
    for new in (False, True):
        pdf = canvas.Canvas(str(folder / ("new.pdf" if new else "old.pdf")),
                            pagesize=(612, 792), invariant=1)
        for page in (1, 2):
            pdf.setFont("Helvetica", 11)
            if page == 1:
                pdf.drawString(108, 610, "Inspection procedure.")
            else:
                pdf.drawString(108, 540, "Record retention.")
            groups = ([A], [B, C]) if not new else ([], [A, B, C])
            top_y = 120 if page == 1 else 730
            for idx, text in enumerate(groups[page - 1]):
                pdf.drawString(108, top_y - 15 * idx, text)
            pdf.setFont("Helvetica", 8)
            for idx in range(3):
                pdf.drawString(x_pos, 66 - 18 * idx, f"Page {page} archive marker {idx + 1}")
            pdf.drawString(x_pos, 12, f"Page {page} of 2")
            pdf.showPage()
        pdf.save()

for mark_mode in ("plain", "both"):
    folder = out / f"footer-{mark_mode}"
    folder.mkdir()
    for new in (False, True):
        pdf = canvas.Canvas(str(folder / ("new.pdf" if new else "old.pdf")),
                            pagesize=(612, 792), invariant=1)
        for p_no in (1, 2):
            pdf.setFont("Helvetica", 11)
            pdf.drawString(108, 792 - (182 if p_no == 1 else 252),
                           "Inspection procedure." if p_no == 1 else "Record retention.")
            groups = ([], [A, B, C]) if new else ([A], [B, C])
            for idx, txt in enumerate(groups[p_no - 1]):
                pdf.setFont("Helvetica", 11)
                pdf.drawString(108, 792 - ((672 if p_no == 1 else 62) + 15 * idx), txt)
            for idx in range(3):
                dot = "." if idx == 0 and mark_mode == "both" else ""
                pdf.setFont("Helvetica", 8)
                pdf.drawString(75, 792 - (726 + 18 * idx), f"Page {p_no} archive marker {idx + 1}" + dot)
            pdf.setFont("Helvetica", 8)
            pdf.drawString(75, 792 - 780, f"Page {p_no} of 2")
            pdf.showPage()
        pdf.save()

for case_name, has_dot, has_folio in (
        ("clause-plain-no-folio", False, False),
        ("clause-dot-folio", True, True),
        ("clause-plain-folio", False, True)):
    folder = out / case_name
    folder.mkdir()
    for new in (False, True):
        pdf = canvas.Canvas(str(folder / ("new.pdf" if new else "old.pdf")),
                            pagesize=(612, 850), invariant=1)
        for p_no in (1, 2):
            if p_no == 1:
                pdf.setFont("Helvetica", 10)
                pdf.drawString(108, 850 - 180, "North inspection.")
                pdf.setFont("Helvetica", 10)
                pdf.drawString(108, 850 - 635, first + (" " + last if new else ""))
            else:
                if not new:
                    pdf.setFont("Helvetica", 10)
                    pdf.drawString(108, 850 - 105, last)
                pdf.setFont("Helvetica", 10)
                pdf.drawString(108, 850 - 410, "Retain inspection records.")
            for idx, y_val in enumerate((760, 790), 1):
                pdf.setFont("Helvetica", 8)
                pdf.drawString(75, 850 - y_val, f"Page {p_no} covers Schedule {idx}" + ("." if has_dot else ""))
            if has_folio:
                pdf.setFont("Helvetica", 8)
                pdf.drawString(75, 850 - 820, f"Page {p_no} of 2")
            pdf.showPage()
        pdf.save()

folder = out / "office-99-100"
folder.mkdir()
for new in (False, True):
    pdf = canvas.Canvas(str(folder / ("new.pdf" if new else "old.pdf")),
                        pagesize=(612, 792), invariant=1)
    for p_no in (1, 2):
        pdf.setFont("Helvetica", 11)
        if p_no == 1:
            pdf.drawString(108, 792 - 182, "Inspection procedure.")
        else:
            pdf.drawString(108, 792 - 252, "Record retention.")
        for idx, txt in enumerate((([], [A, B, C]) if new else ([A], [B, C]))[p_no - 1]):
            pdf.setFont("Helvetica", 11)
            pdf.drawString(108, 792 - ((722 if p_no == 1 else 62) + 15 * idx), txt)
        north = (p_no == 1) == (not new)
        name = "North office" if north else "South office"
        pdf.setFont("Helvetica", 9)
        pdf.drawString(45, 792 - 744, name)
        pdf.setFont("Helvetica", 9)
        pdf.drawCentredString(306, 38, "Page " + str(99 + p_no - 1))
        amt = (200 if north else 100) if new else (100 if north else 200)
        pdf.setFont("Helvetica", 9)
        pdf.drawString(45, 792 - 769, f"Limit USD {amt}")
        pdf.setFont("Helvetica", 9)
        pdf.drawString(45, 792 - 787, "Approved by " + name + ".")
        pdf.showPage()
    pdf.save()


def _folio_shift_line(pdf: canvas.Canvas, x: int, y: int, text: str, size: int = 9, bold: bool = False) -> None:
    pdf.setFont("Helvetica-Bold" if bold else "Helvetica", size)
    pdf.drawString(x, pdf._pagesize[1] - y, text)


def _folio_shift_clause(pdf: canvas.Canvas, revised: bool, folio_y: int | None,
                        second_y: int = 778, add_period: bool = True) -> None:
    for p in (1, 2):
        if p == 1:
            _folio_shift_line(pdf, 108, 180, "North inspection.", 10)
            body = "Workers must report observed faults"
            _folio_shift_line(pdf, 108, 635, body + (" to their supervisor." if revised else ""), 10)
        else:
            if not revised:
                _folio_shift_line(pdf, 108, 105, "to their supervisor.", 10)
            _folio_shift_line(pdf, 108, 410, "Retain inspection records.", 10)
        for i, y in enumerate((760, second_y), 1):
            _folio_shift_line(pdf, 75, y, f"Page {p} covers Schedule {i}" + ("." if add_period else ""), 8)
        if folio_y:
            _folio_shift_line(pdf, 75, folio_y, f"Page {p} of 2", 8)
        pdf.showPage()


def _folio_shift_fixed(pdf: canvas.Canvas, revised: bool, folio_y: int) -> None:
    groups = ([], [a, b, c]) if revised else ([a], [b, c])
    for p in (1, 2):
        _folio_shift_line(pdf, 108, 182 if p == 1 else 252,
                          "Inspection procedure." if p == 1 else "Record retention.", 11)
        for i, text in enumerate(groups[p - 1]):
            _folio_shift_line(pdf, 108, (672 if p == 1 else 62) + 15 * i, text, 11)
        for i in range(3):
            _folio_shift_line(pdf, 75, 726 + 18 * i,
                              f"Page {p} archive marker {i + 1}" + ("." if i == 0 else ""), 8)
        _folio_shift_line(pdf, 75, folio_y, f"Page {p} of 2", 8)
        pdf.showPage()


for name, dimensions, draw_fn, draw_args in (
    ("clauses-folio-798", (612, 850), _folio_shift_clause, (798,)),
    ("clauses-folio-799", (612, 850), _folio_shift_clause, (799,)),
    ("clauses-without-folio", (612, 850), _folio_shift_clause, (None,)),
    ("clauses-registered-spacing", (612, 850), _folio_shift_clause, (820, 790, True)),
    ("footer-folio-782", (612, 792), _folio_shift_fixed, (782,)),
    ("footer-folio-783", (612, 792), _folio_shift_fixed, (783,)),
):
    folder = out / name
    folder.mkdir()
    for revised in (False, True):
        pdf = canvas.Canvas(str(folder / ("new.pdf" if revised else "old.pdf")),
                            pagesize=dimensions, invariant=1)
        draw_fn(pdf, revised, *draw_args)
        pdf.save()



