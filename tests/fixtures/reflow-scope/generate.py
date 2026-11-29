"""Generate the fictional one-page PDFs used by the repeated reflow regression."""
from pathlib import Path

from reportlab.pdfgen import canvas


for revised in (False, True):
    target = Path(__file__).with_name("revised.pdf" if revised else "baseline.pdf")
    pdf = canvas.Canvas(str(target), pagesize=(600, 800), invariant=1, pageCompression=0)
    pdf.setTitle("Fictional placement register")
    pdf.setFont("Helvetica", 10)
    headings = ["North placement.", "South placement."]
    if revised:
        headings.reverse()
    for top, heading in zip((90, 320), headings):
        pdf.drawString(60, 800 - top, heading)
        lines = ["Harbor Example", "Insurance Ltd"] if revised else ["Harbor Example Insurance Ltd"]
        for index, line in enumerate(lines):
            pdf.drawString(60, 800 - top - 50 - 27 * index, line)
    pdf.showPage()
    pdf.save()
