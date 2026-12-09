"""Public, deterministic field-layout PDFs. All text is fictional."""
from functools import partial
from pathlib import Path
import sys

from reportlab.lib.utils import simpleSplit
from reportlab.pdfgen.canvas import Canvas


def pair(root, name, draw):
    folder = root / name
    folder.mkdir(parents=True)
    for revised, filename in [(False, "old.pdf"), (True, "new.pdf")]:
        pdf = Canvas(str(folder / filename), pagesize=(600, 842), invariant=1)
        draw(pdf, revised)
        pdf.save()


def write(pdf, x, y, text, font="Helvetica", size=9):
    pdf.setFont(font, size)
    pdf.drawString(x, 842 - y, text)


def inventory(pdf, revised, heading_x):
    # Identical to the public generator in #36, including line wrapping.
    first = ("Every workshop keeps a daily inventory of its instruments. "
             "At closing time the clerk counts the boxes, compares the seals against the register, "
             "writes down the storage location, and checks the condition of the")
    tail = "remaining instruments before signing the inventory sheet."

    def wrap(x, y, text, font="Helvetica"):
        pdf.setFont(font, 9)
        for line in simpleSplit(text, font, 9, 282):
            pdf.drawString(x, 842 - y, line)
            y += 10
        return y

    wrap(213, 635, "Access is recorded in the shift register.")
    if not revised:
        y = wrap(213, 703, "Inventory record", "Helvetica-Bold")
        wrap(213, y, first)
    wrap(293, 801, "Page 1")
    pdf.showPage()
    if revised:
        y = wrap(213, 61, "Inventory record", "Helvetica-Bold")
        end = wrap(213, y, first + " " + tail)
    else:
        end = wrap(213, 61, tail)
    wrap(heading_x, end + 24, "STORAGE TABLE:", "Helvetica-Bold")
    for x, label, value in [(81, "Item", "Box A"), (315, "Count", "19")]:
        wrap(x, end + 50, label)
        wrap(x, end + 65, value)
    wrap(293, 801, "Page 2")


def inventory_pairs(root):
    for layout, x in [("side", 68), ("body", 213)]:
        pair(root, "field-inventory-" + layout, lambda pdf, new: inventory(pdf, new, x))


def inventory_table_order(pdf, revised, placement, changed=False):
    first = ("Every workshop keeps a daily inventory of its instruments. "
             "At closing time the clerk counts the boxes, compares the seals against the register, "
             "writes down the storage location, and checks the condition of the")
    tail = "remaining instruments before signing the inventory sheet."
    after = "Stock cards remain on file."

    def wrap(x, y, string, font="Helvetica"):
        pdf.setFont(font, 9)
        for row in simpleSplit(string, font, 9, 282):
            pdf.drawString(x, 842 - y, row)
            y += 10
        return y

    def table(y):
        wrap(68, y, "STORAGE TABLE:", "Helvetica-Bold")
        for x, label, value in [(81, "Item", "Box A"), (315, "Count", "27" if revised and changed else "19")]:
            wrap(x, y + 26, label)
            wrap(x, y + 41, value)

    wrap(213, 635, "Access is recorded in the shift register.")
    if not revised:
        y = wrap(213, 703, "Inventory record", "Helvetica-Bold")
        wrap(213, y, first)
    elif placement in ("before-opening", "after-opening"):
        table(305 if placement == "before-opening" else 690)
    wrap(293, 801, "Page 1")
    pdf.showPage()
    wording = tail.replace("signing", "filing") if revised and changed else tail
    if revised:
        y = wrap(213, 61, "Inventory record", "Helvetica-Bold")
        end = wrap(213, y, first + " " + wording)
    else:
        end = wrap(213, 61, tail)
    if not revised or placement == "after-paragraph":
        table(end + 24)
    wrap(213, 290, after)
    wrap(293, 801, "Page 3" if revised and changed else "Page 2")


def inventory_positive(pdf, heading_x, revised, variant):
    first = ("Every workshop keeps a daily inventory of its instruments. "
             "At closing time the clerk counts the boxes, compares the seals against the register, "
             "writes down the storage location, and checks the condition of the")
    tail = "remaining instruments before signing the inventory sheet."

    def wrap(x, y, text, font="Helvetica"):
        pdf.setFont(font, 9)
        for line in simpleSplit(text, font, 9, 282):
            pdf.drawString(x, 842 - y, line)
            y += 10
        return y

    wrap(213, 635, "Access is recorded in the shift register.")
    if not revised:
        y = wrap(213, 703, "Inventory record", "Helvetica-Bold")
        wrap(213, y, first)
    wrap(293, 801, "Page 1")
    pdf.showPage()
    if not revised:
        end = wrap(213, 61, tail)
    else:
        y = wrap(213, 61, "Inventory record", "Helvetica-Bold")
        wording = tail.replace("signing", "sealing") if variant == "word" else tail
        end = wrap(213, y, first + " " + wording)
        if variant == "copy":
            y = wrap(213, end + 24, "Inventory record", "Helvetica-Bold")
            end = wrap(213, y, first + " " + tail)
    wrap(heading_x, end + 24, "STORAGE TABLE:", "Helvetica-Bold")
    for col, label, value in [(81, "Item", "Box A"), (315, "Count", "19")]:
        wrap(col, end + 50, label)
        wrap(col, end + 65, value)
    wrap(293, 801, "Page 2")


def control_pairs(root):
    for name, placement, change in [
        ("field-table-stationary", "after-paragraph", False),
        ("field-table-above-opening", "before-opening", False),
        ("field-table-after-opening", "after-opening", False),
        ("field-table-true-edits", "after-paragraph", True),
    ]:
        pair(root, name, lambda pdf, new, p=placement, c=change: inventory_table_order(pdf, new, p, c))
    for where, x in [("side", 68), ("body", 213)]:
        for variant in ("word", "copy"):
            pair(root, f"field-inventory-{where}-{variant}", lambda pdf, new, hx=x, v=variant: inventory_positive(pdf, hx, new, v))
    for margin, fx in [("center", 293), ("aligned", 213)]:
        for state, moved in [("still", False), ("moved", True)]:
            pair(
                root,
                f"field-ending-{margin}-{state}",
                lambda pdf, new, x=fx, m=moved: inventory_ending_order(pdf, new, x, m),
            )
    pair(
        root,
        "field-ending-side-aligned-moved",
        lambda pdf, new: inventory_ending_order(pdf, new, 213, True, heading_x=68),
    )
    for state, moved in [("still", False), ("moved", True)]:
        pair(
            root,
            f"field-ending-note-{state}",
            lambda pdf, new, m=moved: inventory_ending_order(pdf, new, 293, m, added_note=True),
        )
    section_pairs(root)


def section_pairs(root):
    first = "Workers must report observed faults"
    last = "to their supervisor."
    full = first + " " + last

    def put(pdf, y, value, x=108, size=10):
        pdf.setFont("Helvetica", size)
        pdf.drawString(x, 850 - y, value)

    def make(name, draw):
        folder = root / name
        folder.mkdir(parents=True)
        for revised, filename in [(False, "old.pdf"), (True, "new.pdf")]:
            pdf = Canvas(str(folder / filename), pagesize=(612, 850), invariant=1)
            draw(pdf, revised)
            pdf.save()

    def sections(pdf, new, keep_north, keep_south, edit_south):
        put(pdf, 180, "North inspection.")
        if not new:
            put(pdf, 635, first)
        put(pdf, 818, "Page 1", x=288, size=8)
        pdf.showPage()
        if not new:
            put(pdf, 95, last)
        elif keep_north:
            put(pdf, 95, full)
        put(pdf, 160, "End of north inspection.")
        put(pdf, 235, "South inspection.")
        if not new or keep_south:
            wording = full.replace("supervisor", "manager") if new and edit_south else full
            put(pdf, 305, wording)
        put(pdf, 390, "End of south inspection.")
        put(pdf, 818, "Page 2", x=288, size=8)

    def section_move_variants(pdf, new, variant):
        put(pdf, 180, "North inspection.")
        if not new:
            put(pdf, 635, first)
        put(pdf, 818, "Page 1", x=288, size=8)
        pdf.showPage()
        if not new:
            put(pdf, 95, last)
        elif variant == "north-stays":
            put(pdf, 95, full)
        put(pdf, 160, "End of north inspection.")
        if variant not in ("moved-only-north-title", "north-stays"):
            put(pdf, 198, "Central inspection. All gates remained locked throughout the shift.")
        put(pdf, 235, "South inspection.")
        if new and variant != "north-stays":
            put(pdf, 305, full)
        if variant in ("retained-distinct", "edited-distinct"):
            verb = "log" if new and variant == "edited-distinct" else "report"
            put(pdf, 340, f"Drivers must {verb} observed faults to their supervisor.")
        put(pdf, 390, "End of south inspection.")
        put(pdf, 818, "Page 2", x=288, size=8)
        pdf.showPage()

    def section_note_variants(pdf, new, variant):
        note = "Keep signed logs."
        put(pdf, 180, "North inspection.")
        if not new:
            put(pdf, 635, first)
        put(pdf, 818, "Page 1", x=288, size=8)
        pdf.showPage()
        if not new:
            put(pdf, 95, last)
            put(pdf, 160, "End of north inspection.")
            put(pdf, 205, "South inspection.")
            put(pdf, 245, note)
        else:
            if variant != "note-stays":
                put(pdf, 246 if variant == "note-crosses-near" else 245, note)
            put(pdf, 305, full)
            put(pdf, 350, "End of north inspection.")
            put(pdf, 390, "South inspection.")
            if variant == "note-stays":
                put(pdf, 435, note)
        put(pdf, 550, "End of south inspection.")
        put(pdf, 818, "Page 2", x=288, size=8)
        pdf.showPage()

    for name, keep_n, keep_s, edit in [
        ("field-section-both-retained", True, True, False),
        ("field-section-north-removed", False, True, False),
        ("field-section-south-removed", True, False, False),
        ("field-section-north-removed-south-edit", False, True, True),
    ]:
        make(name, lambda pdf, new, kn=keep_n, ks=keep_s, ed=edit: sections(pdf, new, kn, ks, ed))
    for suffix, variant in [
        ("north-moved-to-south", "empty-move"),
        ("moved-only-north-title", "moved-only-north-title"),
        ("north-stays", "north-stays"),
        ("retained-distinct", "retained-distinct"),
        ("edited-distinct", "edited-distinct"),
    ]:
        make(f"field-section-{suffix}", lambda pdf, new, v=variant: section_move_variants(pdf, new, v))
    for variant in ("note-crosses", "note-crosses-near", "note-stays"):
        make(f"field-section-{variant}", lambda pdf, new, v=variant: section_note_variants(pdf, new, v))


def inventory_ending_order(pdf, revised, folio_x, move, heading_x=213, added_note=False):
    first = ("Every workshop keeps a daily inventory of its instruments. "
             "At closing time the clerk counts the boxes, compares the seals against the register, "
             "writes down the storage location, and checks the condition of the")
    tail = "remaining instruments before signing the inventory sheet."
    stock = "Stock cards remain on file."

    def line(x, y, text, font="Helvetica"):
        pdf.setFont(font, 9)
        for printed in simpleSplit(text, font, 9, 282):
            pdf.drawString(x, 842 - y, printed)
            y += 10
        return y

    line(213, 635, "Access is recorded in the shift register.")
    if revised and added_note:
        line(213, 690, "The north bay opens on Friday.")
    if not revised:
        y = line(213, 703, "Inventory record", "Helvetica-Bold")
        line(213, y, first)
    line(folio_x, 801, "Page 1")
    pdf.showPage()
    if revised and move:
        line(213, 30, stock)
    if revised:
        y = line(213, 61, "Inventory record", "Helvetica-Bold")
        end = line(213, y, first + " " + tail)
    else:
        end = line(213, 61, tail)
    line(heading_x, end + 24, "STORAGE TABLE:", "Helvetica-Bold")
    for x, label, value in [(81, "Item", "Box A"), (315, "Count", "19")]:
        line(x, end + 50, label)
        line(x, end + 65, value)
    if not (revised and move):
        line(213, 290, stock)
    line(folio_x, 801, "Page 2")


def transfer(pdf, revised, title_x):
    # A second reduction produces the opposite mistake: the long first piece
    # is left unmatched. This is a diagnostic for the same group 1 requirement.
    head = [
        "Each workshop transfers its tools at the end of every shift",
        "and records the number of shelves and the condition of each",
        "case before the receiving clerk signs for the delivery. The",
        "clerk checks that the labels match the entries in the register",
        "and that each seal is present on the correct container. Any",
        "unexplained shortage is reported to the shift lead before",
        "the clerk releases the container to the next team. The lead",
        "compares the written count with the physical count and",
        "records the result beside the corresponding lot entry. Both",
        "clerks keep a signed copy and describe any outstanding",
    ]
    tail = ["items on the transfer sheet before filing the signed copy", "in the records room."]
    def rows(y, lines):
        for i, line in enumerate(lines):
            write(pdf, 184, y + 13 * i, line, size=10)

    def footer(page):
        write(pdf, 60, 795, f"Stores sheet {page}", size=8)
        write(pdf, 60, 805, f"Register {page}", size=8)
        write(pdf, 290, 800, f"Page {page}", size=8)

    rows(390, ["Incoming consignments are recorded by the shift clerk."])
    if not revised:
        rows(510, ["Tool transfer procedure", *head])
    footer(1)
    pdf.showPage()
    if revised:
        rows(88, ["Tool transfer procedure", *head, *tail])
    else:
        rows(90, tail)
    y = 297 if revised else 153
    write(pdf, title_x, y, "STORAGE TABLE:", "Helvetica-Bold", 10)
    for x, label, value in [(130, "Bin", "A4"), (246, "Zone", "West"), (355, "Batch", "451"), (472, "Items", "12")]:
        write(pdf, x, y + 32, label, size=10)
        for i in range(3):
            write(pdf, x, y + 56 + 14 * i, value, size=10)
    footer(2)


def amount(pdf, revised, indent, change):
    write(pdf, 108, 160, "Replacement allowances.")
    write(pdf, 108, 210, "(a) The allowance per crate is" + ("" if revised else " USD"))
    value = "45,000" if revised and change else "40,000"
    write(pdf, indent, 222, ("USD " if revised else "") + value + " per shipment.")
    write(pdf, 108, 280, "(b) Storage charges are recorded separately.")


def rate(pdf, revised, gap, change, label="RATE:", middle=False, omit_old_label=False):
    # Translate each entire page so its internal spacing and reading order stay fixed.
    page1_shift, page2_shift = (-240, 310) if middle else (0, 0)

    def field(y):
        if revised or not omit_old_label:
            write(pdf, 65, y, label, "Helvetica-Bold")
        write(pdf, 245, y, "As filed in the register.")

    write(pdf, 245, 300 + page1_shift, "The register is available for inspection.")
    if not revised:
        field(640 + page1_shift)
    pdf.showPage()
    if revised:
        field(90 + page2_shift)
    y = (90 + gap if revised else 74) + page2_shift
    write(pdf, 65, y, "NEXT REVIEW:", "Helvetica-Bold")
    write(pdf, 245, y, "Review year " + ("2024" if revised and change else "2023"))
    write(pdf, 245, 310 + page2_shift, "The clerk retains the register.")


def repeated_limit(pdf, revised, indent, edit):
    write(pdf, 108, 160, "Equipment limits.")
    write(pdf, 108, 210, "(a) The limit for the first batch is" + ("" if revised else " USD"))
    currency = "EUR" if revised and edit == "currency" else "USD"
    amount = "55,000,000" if revised and edit == "amount" else "50,000,000"
    write(pdf, indent, 222, (currency + " " if revised else "") + amount + " for any one shipment.")
    write(pdf, 108, 280, "(e) The limit for spares is USD 50,000,000 for any one shipment.")


def premium_archive(pdf, revised, archive_label, archive_text):
    write(pdf, 245, 60, "The register is available for inspection.")
    if not revised:
        write(pdf, 65, 400, "PREMIUM:", "Helvetica-Bold")
        write(pdf, 245, 400, "As filed in the register.")
    pdf.showPage()
    if revised:
        write(pdf, 65, 400, "PREMIUM:", "Helvetica-Bold")
        write(pdf, 245, 400, "As filed in the register.")
    y = 444 if revised else 384
    write(pdf, 65, y, "NEXT REVIEW:", "Helvetica-Bold")
    write(pdf, 245, y, "Review year 2023")
    write(pdf, 245, 620, "The clerk retains the register.")
    pdf.showPage()
    write(pdf, 245, 65, "Historical figures for the closed warehouse.")
    write(pdf, 65, 300, archive_label, "Helvetica-Bold")
    write(pdf, 245, 300, archive_text)
    write(pdf, 65, 328, "ARCHIVE CODE:", "Helvetica-Bold")
    write(pdf, 245, 328, "Closed lot seven.")
    pdf.showPage()


def premium_archive_edits(pdf, revised, fee_change, archive_change, archive_label="PREMIUM:"):
    def active():
        write(pdf, 65, 400, "PREMIUM:", "Helvetica-Bold")
        write(pdf, 245, 400, "Annual fee USD " + ("45,000." if revised and fee_change else "40,000."))

    write(pdf, 245, 60, "The register is available for inspection.")
    if not revised:
        active()
    pdf.showPage()
    if revised:
        active()
    y = 444 if revised else 384
    write(pdf, 65, y, "NEXT REVIEW:", "Helvetica-Bold")
    write(pdf, 245, y, "Review year 2023")
    write(pdf, 245, 620, "The clerk retains the register.")
    pdf.showPage()
    write(pdf, 245, 65, "Historical figures for the closed warehouse.")
    write(pdf, 65, 300, archive_label, "Helvetica-Bold")
    write(pdf, 245, 300, "Archived charge for " + ("2023." if revised and archive_change else "2022."))
    write(pdf, 65, 328, "ARCHIVE CODE:", "Helvetica-Bold")
    write(pdf, 245, 328, "Closed lot seven.")
    pdf.showPage()


def premium_archive_removal_or_fees(pdf, revised, active, archived, arch_label="PREMIUM:"):
    def current():
        write(pdf, 65, 400, "PREMIUM:", "Helvetica-Bold")
        write(pdf, 245, 400, active[int(revised)])

    write(pdf, 245, 60, "The register is available for inspection.")
    if not revised:
        current()
    pdf.showPage()
    if revised:
        current()
    y = 444 if revised else 384
    write(pdf, 65, y, "NEXT REVIEW:", "Helvetica-Bold")
    write(pdf, 245, y, "Review year 2023")
    write(pdf, 245, 620, "The clerk retains the register.")
    pdf.showPage()
    write(pdf, 245, 65, "Historical figures for the closed warehouse.")
    value = archived[int(revised)]
    if value is not None:
        write(pdf, 65, 300, arch_label, "Helvetica-Bold")
        write(pdf, 245, 300, value)
    write(pdf, 65, 328, "ARCHIVE CODE:", "Helvetica-Bold")
    write(pdf, 245, 328, "Closed lot seven.")
    pdf.showPage()


def gutter_limit(pdf, revised, gutter, edit):
    write(pdf, 108, 160, "Equipment limits.")

    def marked(y, tag, content):
        write(pdf, 108, y, tag)
        write(pdf, gutter, y, content)

    marked(210, "(a)", "The limit for the first batch is" + ("" if revised else " USD"))
    currency = "EUR" if revised and edit == "currency" else "USD"
    amount = "55,000,000" if revised and edit == "amount" else "50,000,000"
    write(pdf, 138, 222, (currency + " " if revised else "") + amount + " for any one shipment.")
    marked(280, "(e)", "The limit for spares is USD 50,000,000 for any one shipment.")
    pdf.showPage()


def premium_usd_pairs(root):
    for position in ("edge", "middle"):
        for spacing, gap in (("near", 44), ("far", 106)):
            for change in ((False, True) if position == "middle" else (False,)):
                name = f"field-premium-{position}-{spacing}" + ("-year" if change else "")
                pair(root, name, partial(rate, gap=gap, change=change, label="PREMIUM:", middle=position == "middle"))
    for spacing, gap in (("near", 44), ("far", 106)):
        pair(root, f"field-premium-middle-{spacing}-label-added",
             partial(rate, gap=gap, change=False, label="PREMIUM:", middle=True, omit_old_label=True))
    for suffix, archive_label, archive_text in (
        ("distinct", "ARCHIVE FEE:", "Annual charge for the sealed shed."),
        ("repeat-label", "PREMIUM:", "Annual charge for the sealed shed."),
        ("repeat-value", "ARCHIVE FEE:", "As filed in the register."),
    ):
        pair(root, f"field-premium-archive-{suffix}",
             partial(premium_archive, archive_label=archive_label, archive_text=archive_text))
    for ac in (False, True):
        for ar in (False, True):
            pair(root, f"field-premium-current-{int(ac)}-archive-{int(ar)}",
                 partial(premium_archive_edits, fee_change=ac, archive_change=ar))
    pair(root, "field-premium-distinct-both-edits",
         partial(premium_archive_edits, fee_change=True, archive_change=True, archive_label="ARCHIVE FEE:"))
    old_fee = "Annual fee USD 40,000."
    new_fee = "Annual fee USD 45,000."
    for suffix, active, archived, arch_label in (
        ("archive-removed-eur", (old_fee, old_fee), ("Closed charge EUR 900.", None), "PREMIUM:"),
        ("archive-removed-usd", (old_fee, old_fee), ("Closed charge USD 900.", None), "PREMIUM:"),
        ("archive-not-removed", (old_fee, old_fee), ("Closed charge USD 900.", "Closed charge USD 900."), "PREMIUM:"),
        ("archive-removed-different-label", (old_fee, old_fee), ("Closed charge USD 900.", None), "ARCHIVE FEE:"),
        ("fees-distinct", (old_fee, new_fee), ("Annual fee USD 46,000.", "Annual fee USD 50,000."), "PREMIUM:"),
        ("fees-equal-other-old", (old_fee, new_fee), (new_fee, "Annual fee USD 50,000."), "PREMIUM:"),
        ("fees-stable-archive", (old_fee, new_fee), (new_fee, new_fee), "PREMIUM:"),
    ):
        pair(root, f"field-premium-{suffix}",
             partial(premium_archive_removal_or_fees, active=active, archived=archived, arch_label=arch_label))
    for layout, indent in (("aligned", 108), ("hanging", 138)):
        for edit in ("unchanged", "amount", "currency"):
            name = f"field-usd-repeated-{layout}-{edit}"
            pair(root, name, partial(repeated_limit, indent=indent, edit=edit))
    pair(root, "field-usd-compact-unchanged", partial(gutter_limit, gutter=124, edit="unchanged"))
    for edit in ("unchanged", "amount", "currency"):
        pair(root, f"field-usd-gutter-{edit}", partial(gutter_limit, gutter=138, edit=edit))


def marker_pairs(root):
    from pypdf import PdfWriter
    from pypdf.generic import DecodedStreamObject, NameObject
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.ttfonts import TTFont

    font = Path(__file__).resolve().parents[3] / "validation/assets/DejaVuSans.ttf"
    pdfmetrics.registerFont(TTFont("LayoutMarker", str(font)))

    def draw(pdf, revised):
        write(pdf, 108, 205, "Closing instructions.")
        write(pdf, 108, 235, "•", "LayoutMarker")
        word = "Check" if revised and change else "Count"
        write(pdf, 132, 235, word + " the crates before closing.")

    for mapping in ["plain", "encoded"]:
        for change in [False, True]:
            name = "field-marker-" + mapping + ("-word" if change else "")
            pair(root, name, draw)
            if mapping == "encoded":
                # Change only the Unicode mapping. The font, glyph, page stream
                # and graphics stay identical to the corresponding plain PDF.
                path = root / name / "new.pdf"
                writer = PdfWriter(clone_from=str(path))
                fonts = writer.pages[0]["/Resources"]["/Font"].values()
                embedded, = [ref.get_object() for ref in fonts if "/ToUnicode" in ref.get_object()]
                original = embedded["/ToUnicode"].get_data()
                assert original.count(b"<2022>") == 1
                stream = DecodedStreamObject()
                stream.set_data(original.replace(b"<2022>", b"<F0B7>"))
                embedded[NameObject("/ToUnicode")] = writer._add_object(stream)
                with path.open("wb") as output:
                    writer.write(output)


def diagnostics(root):
    for layout, x in [("side", 55), ("body", 184)]:
        pair(root, "field-transfer-" + layout, lambda pdf, new: transfer(pdf, new, x))
    for change in [False, True]:
        for layout, indent in [("aligned", 108), ("hanging", 138)]:
            name = "field-usd-" + layout + ("-amount" if change else "")
            pair(root, name, lambda pdf, new: amount(pdf, new, indent, change))
        for layout, gap in [("near", 44), ("far", 106)]:
            name = "field-rate-" + layout + ("-year" if change else "")
            pair(root, name, lambda pdf, new: rate(pdf, new, gap, change))
    marker_pairs(root)


if __name__ == "__main__":
    output = Path(sys.argv[1])
    group = sys.argv[2] if len(sys.argv) > 2 else "all"
    if group not in ("formal", "controls", "diagnostics", "premium-usd", "all"):
        sys.exit("Expected formal, controls, diagnostics, premium-usd or all")
    if group in ("formal", "all"):
        inventory_pairs(output)
    if group in ("controls", "all"):
        control_pairs(output)
    if group in ("diagnostics", "all"):
        diagnostics(output)
    if group in ("premium-usd", "all"):
        premium_usd_pairs(output)
