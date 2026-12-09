# Authored expectations for the PR #39 follow-up

Pages are one-based. PDF points are measured from the top left. These expectations describe the generated PDFs before comparison.

| Pair | Authored result and sources |
| --- | --- |
| `offices-move`, both directions | North office keeps USD 100 and moves from old p. 1 to new p. 2. South office keeps USD 200 and moves from old p. 2 to new p. 1. Zero amount edits. On both PDFs the office starts at x=45, y=744 and its Limit line at x=45, y=769. |
| `offices-edit`, both directions | North changes USD 100 → USD 200, old p. 1 → new p. 2. South changes USD 200 → USD 100, old p. 2 → new p. 1. Exactly two amount edits at the Limit lines, on the same pages as the corresponding office. Swap the files to swap both values and pages. |
| `retained-plus-copy`, both directions | The first occurrence remains A at p. 1 y=722, followed by B/C at p. 2 y=62/77. A full copy is added at p. 2 y=132/147/162 before Record retention. All lines start x=108. Either retain the first correspondence and locate only the copy as added, or report the original and both revised candidates with their distinct locations. Reversed, the counts are 2 → 1. |
| `offices-move-colon` and `offices-edit-colon`, both directions | Same pages, values and expected edit counts as the two office controls above. Both input PDFs have `North office:` and `South office:` at x=45, y=744. Amounts stay at x=45, y=769. |
| `offices-move-gap40` and `offices-edit-gap40`, both directions | Same pages, values and expected edit counts as the two office controls above. Both inputs have the titles without colons at x=45, y=729 and amounts at x=45, y=769. Font size is 9 points on both lines. |
| `retained-plus-copy-before`, both directions | The original is identical to the retained original in `retained-plus-copy`. The extra complete copy starts on p. 1 at x=108, y=340/355/370. Either establish the retained original and locate only this extra copy as the edit, or retain all locations as candidates, with 1 → 2 occurrences (2 → 1 in reverse). |
| `offices-move-no-colon-signed`, both directions | North carries `Limit USD 100` from old p. 1 to new p. 2. South carries `Limit USD 200` from old p. 2 to new p. 1. Both directions have zero amount edits. Office headings are at x=45, y=744. Amounts are at x=45, y=769. The corresponding `Approved by North office.` or `Approved by South office.` follows at x=45, y=787. |
| `offices-edit-no-colon-signed`, both directions | North's old p. 1 `Limit USD 100` becomes new p. 2 `Limit USD 200`. South's old p. 2 `Limit USD 200` becomes new p. 1 `Limit USD 100`. Exactly two amount edits on the authored amount lines at x=45, y=769. Swap each office's values and pages when reversing the inputs. The office headings and signatures are at the same positions as the signed move control, and both follow their office. |
| `offices-edit-no-colon-unsigned`, diagnostics only | The authored edits, headings and amounts are the same as in the signed edit pair. They have no signatures. This fixture is excluded from the 39 acceptance replays and can be measured separately with `POLICY_REPLAY_KNOWN_GAP=1`. |
| `three-footers` and `four-footers` | The one-near passage has the same words and page distribution on each side as the corresponding one-near input. Each page of both files has 3 or 4 separately extracted archive marker lines at x=45 and y=726, 744, 762, and (four only) 780. Body sources and footer sources stay separate. The markers themselves have no text edits. |
| `sentence-end` | Old p. 2 y=77 ends in supervisor. and new p. 2 y=92 ends in manager. The rest of the sentence remains identical. Both edited words have original locations on the corresponding pages. |

A layout-only result can be demonstrated by the item and its sources, or by the final comparison's accepted passage correspondence and its source coordinates when there is no item. Search results only verify individual locations.

## Footer and movement controls

| Pair | Authored result and sources |
| --- | --- |
| `footer-bulletin`, both directions | Old p. 1 adds `See safety bulletin.` at x=108, y=392 (ReportLab y=400). It is the only true deletion going forward and a p. 1 insertion in reverse. Both copies of each `Page 1` and `Page 2` are unchanged at x=291.74, y=774. |
| `offices-move-centered`, both directions | Reuses the signed, unchanged office amounts. The added printed page numbers start at x=291.74, y=754; each physical page has the same number on both sides. There are zero edits to amounts and zero edits to printed page numbers. |
| `offices-edit-centered`, both directions | Reuses the two signed office amount edits (North old p. 1 100 to new p. 2 200; South old p. 2 200 to new p. 1 100). Printed page numbers are unchanged at x=291.74, y=754. Exactly two amount edits are paired to their own offices on the authored pages without page-number edits; the historical missing-amount waiver is removed so the replay directly asserts both edits and their bilateral digit and heading locations. |
| `offices-move-long` and `offices-edit-long`, both directions | The title `South Regional Office for Aviation Operations, Maintenance Oversight and Commercial Insurance Administration` and its matching signature replace the short South title/signature in both input files. Amount expectations remain zero or two respectively, with the same office attribution as the signed controls. The body and its surrounding clauses are unchanged. The adopted correspondence retains old p. 1 y=722 and p. 2 y=62/77 against revised p. 2 y=62/77/92 (reversed when files swap), without a body-move classification. |

## Alignment, section order and default budget controls

| Pair | Authored result and sources |
| --- | --- |
| `center-status`, both directions | The same centered heading and closing line surround a single replacement from `Draft` to `Approved for issue` on p. 1 at y=132. The text is centered at x=306 in both PDFs. |
| `right-amount`, both directions | The same right-aligned heading and closing line surround a single replacement from `Nil` to `USD 1,250,000` on p. 1 at y=132. Both right edges are at x=504. |
| `footer-total`, both directions | Forward deletes `See safety bulletin.` on old p. 1 at x=108, y=392. The total changes from 2 to 3 in the footer of each corresponding physical page 1 and 2 at x=108, y=774. The third page adds `Appendix.` at y=142 and `Page 3 of 3` at y=774. All five edits reverse independently. A/B/C have identical wording with the one-footer page distribution. |
| `section-swap`, both directions | The inspection passage between the same clauses moves after the administrative section. The administrative lines retain their internal order. Inspection A is on old p. 1 y=722, B/C on old p. 2 y=62/77. All three are on new p. 2 y=142/157/172. Keep the order-change observation and all passage sources in both directions. |
| `unchanged-list-budget`, both directions | The 16-page list keeps the same page breaks, coordinates and order. Only Record 180 at p. 8 y=382 and Record 181 at p. 8 y=412 change `before` to `after`. Default settings must locate both edits and complete for the extracted scope. |
| `one-ref-bulletin`, diagnostic only | The older p. 1 has an extra bulletin at x=108, y=392 and the p. 1 form reference changes QA-730 to QA-731 at x=45, y=756. The diagnostic records the bulletin and available reference sources separately from the formal 59 cases. |

## Mixed alignment, displaced values and section-order evidence

| Pair | Authored result and sources |
| --- | --- |
| `center-status-mixed` and `right-amount-mixed`, both directions | Only the last unchanged line is left aligned at x=108 in both inputs. The status remains centered at x=306 and the amount retains right edge x=504, both at p. 1 y=132. The exact same replacement and two source sides as the original fixtures must be available in each direction. |
| `section-swap-note`, both directions | The unchanged `File copy.` is in a separate right lane at x=510 on p. 2, y=392, in both files. The inspection/admin block order and inspection passage positions match `section-swap`. The side note has no text edit. The passage has both the order-change observation and the adopted pagination sources. |
| `value-down`, both directions | Under the same `Section 1. Coverage.`, old p. 1 `TBD` at y=277 is replaced by new p. 1 `Approved` at y=317. Title and value both move down by 40 points, with the value still at the end of the document, x=108. The two added renewal lines are independent edits on p. 1, y=112 and 147. Reverse the replacement and both independent edits when swapping input. |
| `value-next-page`, both directions | Within the same `Section 1. Coverage.` and `Record retention.` bounds, old p. 1 `TBD` at y=724 is replaced by `Approved` at new p. 2 y=82, both x=108. Independently report the same two renewal lines on new p. 1 at y=112 and 147. Reverse preserves the original two page references and independent deletions. |
| `section-swap-title`, both directions | The same two blocks swap as in `section-swap`. The administrative heading at old p. 2 y=360 changes from `General` to `Updated` at new p. 1 y=115. Administrative body lines and inspection text are unchanged. Show both the independent heading edit and the relative order and pagination of the inspection passage. |

## Crossed heading, local replacements and edited neighboring section

The two heading controls use byte-identical revised PDFs. All the paragraph and
heading lines start at x=108. The two source locations of each observed edit or
order relation swap when the files are reversed.

| Pair | Authored result and sources |
| --- | --- |
| `cross-heading` | Old p. 1 y=677 begins the sentence. `South inspection.` is at old p. 1 y=737 and precedes the unchanged tail `to their supervisor.` at old p. 2 y=77. Revised p. 2 y=77 contains the full sentence and precedes the heading at p. 2 y=187. Report the relative order change or its exact conflict with both source locations. There are zero text edits. |
| `pure-break` | The old first fragment and tail have the same positions as in the crossed-heading input, but the old heading is on p. 2 y=187, after the tail in both PDFs. A pure page-break item or an adopted passage with complete source locations suffices. |
| `fixed-heading`, diagnostic only | The heading stays on p. 2 y=112. The old tail follows at p. 2 y=182, while the new full sentence precedes at p. 2 y=42. The relative order still changes. |
| `value-down-appendix` (A1) | The same two independent notifications and p. 1 `TBD` y=277 to `Approved` y=317 replacement as `value-down`. The extra p. 2 `Record retention.` at y=182 is present and unchanged in both files. |
| `value-down-footer` (A2) | The same p. 1 value and notification edits as A1. The unchanged centered `Page 1` starts at x=291.74, y=774 on both PDFs. It should have no text edit and remain independently locatable. |
| `center-status-shifted` (A3) | `Draft` on p. 1 y=132 and `Approved for issue` on p. 1 y=167 are centered at x=306 and form one replacement. The new `Renewal notice enclosed.` at x=108, y=37 is a separate edit. The other two original rows also move down 35 points and retain their wording. |
| `center-status-first` (A4) | The status line is the first source in both PDFs, centered at x=306, p. 1 y=132. It is one `Draft` to `Approved for issue` replacement. The subsequent `Inspection procedure.` is unchanged. |
| `section-swap-edited-row` (B1) | The same inspection passage, source positions and section swap as `section-swap`. The words `Claims` at old p. 2 y=420 and `Updated` at revised p. 1 y=175 form one edit. All other administrative lines are unchanged. Show the independent word edit, section order change and page-break change, with the full inspection passage sources. |

## Word edits, local row identity and order from paired sources

The following controls use the original review inputs, with mirrored source positions when reversed. Baselines are in top-left PDF points.

| Pair | Authored result and sources |
| --- | --- |
| `heading-colon` (C1) | Same locations and order reversal as `cross-heading`, with literal `Section: South inspection.` on old p. 1 y=737 and revised p. 2 y=187. No text edit. Both locations and the sentence tail remain inspectable. |
| `pure-colon` | Same revised PDF as C1. The old colon title is below the tail at p. 2 y=187, so there is no heading-order conflict. |
| `footer-left` | Same passage as `one-footer`. Both pairs of printed page numbers are fixed at x=108, y=774 and agree with their physical page numbers. Zero page-number edits. Locate the adopted passage, with no page-number/body order conflict. |
| `word-cross` | In addition to the `cross-heading` conflict, the old first line's `observed` (p. 1 y=677) becomes `visible` (p. 2 y=77). Locate the actual changed word and the independent order evidence. |
| `C2` | Same order reversal as `cross-heading`, with `South site inspection.` (p. 1 y=737) edited to `South area inspection.` (p. 2 y=187). The word change and the order conflict each need source evidence. |
| `C3` | Same heading order reversal; the sentence tail contains `supervisor` → `manager`, at y=77 on p. 2 in both PDFs. Locate the changed word and retain the separate order conflict. |
| `A5b` | North's centered status becomes `Draft` → `Approved for issue` on p. 1 y=180 → y=215. Preserve North's repeated underwriting line at y=118 → 153 and South's at y=417 → 452 under their own titles. The new notification at y=37 is a separate edit. |
| `A6` | The coverage section title and value shift down by 40 points. `TBD` → `Approved` is one local edit at p. 1 y=682 → y=722. The two notifications at p. 1 y=112 and 147 are independent; the second page is unchanged. |
| `A7` | The centered title changes `General` → `Updated` at p. 1 y=58 → y=93, the next centered status changes `Draft` → `Approved for issue` at y=132 → y=167. The new notification at y=37 is a third independent edit. |
| `A8` | The values start at x=132, compared with x=108 for the surrounding section and retention lines. `TBD` at old p. 1 y=724 → `Approved` at revised p. 2 y=82. The two notifications stay independent. |
| `B2` | The same inspection passage as `section-swap` changes page breaks and moves after the unchanged 18-row administrative section. Retain all inspection fragment locations, with no text edit. |
| `B3b` | The inspection passage also changes page breaks and moves after administration. Locate `Claims` → `Updated` at old p. 2 y=400 → revised p. 1 y=155, `Annual` → `Quarterly` at old p. 2 y=480 → revised p. 1 y=195, and the deletion of `Keep the interim administrative notice on file.` from old p. 2 y=440. All three edits remain separate. |

## Interior word order, page values and section continuation

Each pair has the same authored facts in reverse, with sources and edit direction swapped. Coordinates below use the top-left PDF origin.

| Pair | Authored result and sources |
| --- | --- |
| `interior-edit-and-move` | Insert `immediately` at revised p. 1 y=677. Unchanged `to their` moves from after the title on old p. 2 y=77 to before it on revised p. 1 y=677. The stationary `South inspection.` title is at p. 1 y=702 on both sides. Preserve the edit and the distinct relation. |
| `interior-move-only` | Same crossed phrase and stationary title, with identical passage text. Zero word edits. |
| `interior-edit-only` | Insert `immediately` at revised p. 1 y=677. `to their` remains after the title on p. 2 y=77 in both files. Zero order conflicts. |
| `edge-move-only` | Same crossing as the interior move control. The stationary title is p. 1 y=737, 55 points from the bottom. It is a body title and zero words are edited. |
| `short-A8` | `I.` precedes and `II.` follows the value in both files. `TBD` at old p. 1 y=724 becomes `Approved` at revised p. 2 y=82, both x=132. Both renewal notices are separate edits. |
| `R9-2` | The unchanged southern section title follows the first fragment on old p. 1 y=737 and precedes the sentence tail on old p. 2 y=77. The full new sentence is at p. 2 y=77, followed by retention at y=187 and the same title at y=282. Show the relative-order change or concrete conflict, with zero word edits. |
| `R9-4` | Folded coverage lines retain both of their sources, old y=172 and 186 → revised y=212 and 226, all p. 1. Centered `Draft` → `Approved for issue` at p. 1 y=242 → 282. New notices at y=82 and 107 are independent edits. |
| `R9-5` | Right-aligned `Nil` → `USD 1,250,000` from p. 1 y=724 to p. 2 y=82, with right edge x=504 in each PDF. Both renewal notices are separate edits. |
| `R9-6` | The unchanged inspection section including `Record retention.` and `Supervisors shall review logs monthly.` changes order relative to the administrative section. Its body sources are old p. 1 y=722 and p. 2 y=62, 77 → revised p. 2 y=132, 147, 162. Retain order-change and pagination evidence, with zero word edits. |
| `footer-cover-offset`, `footer-cover-counted` (diagnostics) | An unnumbered cover precedes the same pure page-break pair. Physical pages 2 and 3, at x=108 and y=774, show printed 1 and 2 or printed 2 and 3 respectively. Each PDF pair shows zero page-number edits and zero source-order conflicts. |

## Running matter, headings, section edits and right-aligned values

| Pair | Authored result and sources |
| --- | --- |
| `numbered-cross` | The unchanged numbered heading on p. 1 at x=40, y=774 originally precedes the tail on p. 2 y=105. The new full sentence is before the heading on p. 1 y=670. Keep zero text edits and source evidence of the body order conflict. The second numbered heading is at the same slot on p. 2. |
| `indent-cross` | The unchanged heading starts at x=15 and spans the body opening x=40. It moves from p. 1 y=730 before the tail to p. 2 y=240 after the full sentence (y=105). Zero word edits. Inspect the tail and heading on both sides. |
| `R10-1` | Both physical pages in both PDFs have `Workshop handbook` at x=108, y=22. Verify all four occurrences, zero edits, zero order conflicts, and the full adopted passage. The old body starts on p. 1 y=722 and continues at p. 2 y=62, 77; the new body is at p. 2 y=62, 77, 92. |
| `R10-3` | Old p. 2 y=187 contains the only deleted line, `Keep signed inspection logs on site.`. The verbatim inspection body and its following clauses exchange order with the administration section. The inspection body changes from old p. 1 y=722 and p. 2 y=62, 77 to revised p. 2 y=132, 147, 162. Show both movement and pagination. |
| `R10-4` | `Nil` at old p. 1 y=724 becomes `USD 1,250,000` at revised p. 2 y=82. Both original values and both bounding section titles keep right edge x=504. New notices at p. 1 y=112 and 147 are separate additions. |

Both directions retain the authored source positions and reverse the edit or order relation. The two coordinate variants `R10-2b` and `R10-5b` are diagnostics for the numbered and outdented heading controls. Additional diagnostics preserve the headline result with a gap in numbering, with an independent folio, and with the heading aligned with the body. `indent-pure` keeps the tail on the same side of the title, and `other-column` puts the title outside the body lane at x=430. Both remain pure page breaks for the passage.

## Heading font size, same-page reflow copies and multi-row footers

| Pair | Authored result and sources |
| --- | --- |
| `font-cross` | Same source positions and order reversal as `indent-cross`, with `South inspection.` set in 12-point type at x=15 (old p. 1 y=730 → revised p. 2 y=240) while the body passage and surrounding clauses stay 10-point at x=40. Zero text edits; retain the order conflict or order-change evidence with both heading and tail sources. |
| `copy-after` | Old p. 1 y=790 (`Workers must report observed faults`) and p. 2 y=75 (`to their supervisor.`) reflow onto revised p. 2 y=45 and y=75, followed by an added single-line copy at revised p. 2 y=195, all at x=40 in 10-point type. Either establish the retained two-line original and report only y=195 as added, or retain the 1 → 2 ambiguity (2 → 1 in reverse) with all candidate source locations selectable and zero false text edits. |
| `copy-before` | Same old cross-page sentence and revised two-line original at p. 2 y=45 and y=75, with the added single-line copy placed before it at revised p. 2 y=15. Same bidirectional attribution requirement as `copy-after`. |
| `footer-below` | Extends `footer-left` by adding unchanged 8-point `File copy.` at x=430, y=785 below `Page 1` / `Page 2` (x=108, y=774) on every page of both PDFs. Zero text edits, zero order conflicts, all printed page numbers and `File copy.` occurrences locatable, and complete adopted passage sources. |

Five isolation controls (`font-pure`, `font-note`, `footer-above`, `copy-none`, `copy-tight`) run separately under `POLICY_REPLAY_ISOLATION_DIAGNOSTIC=1`. `font-pure` keeps the 12-point outdented heading after the sentence on both sides; `font-note` places the 12-point text in a separate column at x=430; `footer-above` places `File copy.` at x=430, y=760 above the page number; `copy-none` omits the extra copy so only the 30-point two-line reflow remains; `copy-tight` narrows the retained two-line spacing to 15 points (y=60 and y=75) before the y=195 copy.

## Reflowed intervening headings

| Pair | Authored result and sources |
| --- | --- |
| `wrap-cross` | All lines start at x=40 in 10-point type on a 612×850 page. Old p. 1 has `Workers must report observed faults` at y=635 followed by a two-line heading `South` (y=710) and `inspection.` (y=740), before `to their supervisor.` at old p. 2 y=105. Revised p. 2 has the full sentence at y=105 before single-line `South inspection.` at y=240. Zero text edits; retain the heading's reflow correspondence and present the relative order change or an order-conflict review group containing both lines of the wrapped heading, the unwrapped heading, and the sentence tail. |
| `wrap-pure` | Uses the same revised PDF as `wrap-cross`. Old p. 1 has `Workers must report observed faults` at y=635, and old p. 2 has `to their supervisor.` at y=105 followed by `South` (y=220) and `inspection.` (y=250). Zero text edits and zero order conflicts; retain both the adopted cross-page passage and the reflowed heading correspondence. |

The 15-point control `tight-cross` (`South` at y=710 and `inspection.` at y=725 on old p. 1) runs separately in both directions under `POLICY_REPLAY_WRAP_DIAGNOSTIC=1`.

## Reflowed page-counter footers

| Pair | Authored result and sources |
| --- | --- |
| `first-only` | Two 612×850 pages in 10-point type at x=40. Old p. 1 has `Workers must report observed faults` at y=635 and old p. 2 has `to their supervisor.` at y=105; revised p. 2 has the full sentence at y=105. Old p. 1 and p. 2 print `Page 1` / `Page 2` at y=770 followed by `of 2` at y=800; revised p. 1 prints single-line `Page 1 of 2` at y=770 while revised p. 2 retains two-line `Page 2` (y=770) and `of 2` (y=800). Zero text edits and zero order conflicts; retain the complete adopted body correspondence and keep both pages' footer locations inspectable. |

The control `both-pages` (where both revised pages unwrap their footers to single-line `Page 1 of 2` and `Page 2 of 2` at y=770) runs separately in both directions under `POLICY_REPLAY_FOOTER_UNWRAP_DIAGNOSTIC=1`.

## Reflowed numbered headings with trailing schedule numbers

| Pair | Authored result and sources |
| --- | --- |
| `schedule-7` | Two 612×850 pages in 10-point type at x=40. Old p. 1 has `Workers must report observed faults` at y=635 followed by `Section 1.` (y=770) and `Coverage under Schedule 7` (y=800), before `to their supervisor.` at old p. 2 y=105; old p. 2 also has `Section 2.` (y=770) and `Coverage under Schedule 7` (y=800). Revised p. 1 joins the full sentence at y=635 before single-line `Section 1. Coverage under Schedule 7` at y=770, while revised p. 2 retains `Section 2.` (y=770) and `Coverage under Schedule 7` (y=800). Zero text edits; retain the reflowed heading correspondence and present the relative order change or an order-conflict review group locating both lines of the wrapped heading, the unwrapped heading, and the sentence tail. |

The alphabetic control `schedule-A` (`Coverage under Schedule A` in place of `Coverage under Schedule 7`) runs separately in both directions under `POLICY_REPLAY_SCHEDULE_DIAGNOSTIC=1`.

## Single-paragraph clause inversion and 41-point outdented headings

| Pair | Authored result and sources |
| --- | --- |
| `paragraph-long` | Two 612×850 pages in 10-point type at x=96. Both PDFs keep `North inspection.` at p. 1 y=240 and `Retain inspection records.` at p. 2 y=400, while `Workers must report observed faults` (old p. 1 y=790) + `to their supervisor.` (old p. 2 y=65) joins at revised p. 2 y=65. A unique 109-character record-keeping paragraph moves from old p. 2 y=590 (after `Retain inspection records.`) to revised p. 1 y=95 (before `North inspection.`). Zero text edits; surface the relative order inversion in both the default UI and JSON export (via movement of either the paragraph or the bounded clause, or a locatable order-conflict group) while retaining complete cross-page passage and paragraph sources. |
| `heading-41` | Two 612×850 pages in 10-point type. Body lines (`North inspection.` at p. 1 y=180, the cross-page sentence, and `Retain inspection records.` at p. 2 y=390) start at x=108; single-column heading `South inspection.` starts at x=67 (spanning across x=108 to 143.71) at old p. 1 y=730 before `to their supervisor.` (old p. 2 y=105) and at revised p. 2 y=240 after the full sentence (revised p. 2 y=105). Zero text edits; surface the order change or locatable order-conflict review group with both heading and tail sources. |

Four companion controls (`paragraph-short`, `paragraph-pure`, `heading-40`, `heading-41-pure`) run separately in both directions under `POLICY_REPLAY_ORDER_CONTROL_DIAGNOSTIC=1`.

## Multi-line running footer groups and mid-page body clauses

| Pair | Authored result and sources |
| --- | --- |
| `footer-first-cap`, both directions | Two 612×792 pages with the `one-near` body passage at x=108 in 11-point type and three fixed 8-point footer lines at x=45, y=726, 744, and 762 (`Page {p} Archive marker 1`, `Page {p} archive marker 2`, `Page {p} archive marker 3`) identically capitalized in both PDFs. Zero text edits and zero false order-conflict notices; retain the complete adopted cross-page passage correspondence and keep every page's footer lines inspectable. |
| `body-connected`, both directions | Two 612×850 pages in 10-point type at x=108, with centered 9-point `Page 1 of 2` / `Page 2 of 2` at x=306, y=830. Six 30-point-spaced lines lead from y=72 to `North inspection.` at y=222 on p. 1 (`Retain inspection records.` to `Archive the signed register.` on p. 2). Old p. 1 has `Workers must report observed faults` at y=252 before `Risk 1 covers scheduled inspections.` (y=282) and `Risk 1 excludes unscheduled repairs.` (y=312), with `to their supervisor.` at old p. 2 y=40; revised p. 1 joins the full sentence at y=252 before both `Risk 1` clauses. Zero fabricated text edits and zero unresolved page-counter notices; surface the relative order change between the sentence tail and both `Risk 1` clauses with complete bilateral source locations. |

The all-lowercase counterpart reuses `three-footers`; `footer-all-cap` (all three footer rows using `Archive`) and `body-separated` (first line raised to y=50, creating a 52-point gap before y=102) run separately in both directions under `POLICY_REPLAY_MARGIN_ROLE_DIAGNOSTIC=1`.

## Punctuated running footers and edge-adjacent clauses above aligned folios

| Pair | Authored result and sources |
| --- | --- |
| `footer-dot`, both directions | Two 612×792 pages reusing the `three-footers` body and three 8-point footer lines at x=45, y=726, 744, and 762, with a trailing period added identically on the first footer row of each page (`Page {p} archive marker 1.`). Zero text edits and zero false order-conflict notices; retain the complete adopted cross-page passage correspondence and keep each page's punctuated and unpunctuated footer lines inspectable. |
| `folio-left`, both directions | Two 612×850 pages in 10-point type at x=108, with left-aligned 9-point `Page 1 of 2` / `Page 2 of 2` at x=108, y=820. Old p. 1 has `Workers must report observed faults` at y=635 before `Risk 1 covers Schedule A` (y=760) and `Risk 1 excludes Schedule B` (y=790), with `to their supervisor.` at old p. 2 y=105; revised p. 1 joins the full sentence at y=635 before both `Risk 1` clauses. Zero fabricated text edits and zero unresolved page-counter notices; surface the relative order change between the sentence tail and both `Risk 1` clauses with complete bilateral source locations while keeping the printed folios inspectable. |

The unpunctuated footer counterpart reuses `three-footers`; `folio-center` (centered `Page {p} of 2` at x=306, y=820), `footer-all-dots` (trailing periods on all three footer rows), `near-sentences` (punctuated `Risk {p}` sentences at y=760 and 790 without a folio), `footer-case-edit` (revised `archive` → `Archive` on the first footer row of each page), `relocated-footer` (three 612×850 pages with 8-point `Page {p} archive printed copy` at x=75, y=800 on pp. 2–3 while bounded body prose at x=108 repaginates from pp. 1–2 to p. 3 without clause inversion — zero `Moved` false positives and complete bilateral passage sources), `edge-repeat-body` (two 612×850 pages where body sentence `Original logs remain on site.` repeats verbatim at x=108, y=780 with same-column body prose before and after on p. 2 while `to their supervisor.` genuinely crosses p. 1's sentence), `page-clauses` / `page-bound` / `see-page` (two 612×850 pages where `to their supervisor.` crosses `Page 1 covers Schedule 1.` and `Page 1 covers Schedule 2.` at x=108 or x=60 beneath `Page 1 coverage conditions.` at x=98, alongside `See Page 1 for Schedule 1/2.`), and `repeat-center` / `repeat-left` (two 612×850 pages where `Original logs remain on site.` at x=108, y=780 directly continues same-column 10-point body prose at y=750 on both pages above centered or left-aligned 9-point `Page {p} of 2` at y=810 — both alignments surface the order-conflict review notice with bilateral body sources while keeping the folios inspectable) run separately in both directions under `POLICY_REPLAY_EDGE_EVIDENCE_DIAGNOSTIC=1`. The slightly outdented 8-point and 12-point counterparts `stamp-x90-8pt` and `stamp-x90-12pt` (`Page {p} covers Schedule 1/2.` at x=90, y=760/790 beneath 10-point body prose at x=108) retain complete cross-page passage correspondence and surface the relative order change with bilateral clickable sources in both directions under `POLICY_REPLAY_STAMP_X90_DIAGNOSTIC=1` (and via `tests/fixtures/pagination/page-edge-suite.ts`).
