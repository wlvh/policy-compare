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
            if name == "footer-bulletin" and old and page == 1:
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
