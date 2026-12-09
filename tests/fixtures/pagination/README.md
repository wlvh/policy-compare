# Issue #36 pagination replay

`generate.py` retains all 125 pairs available at `4189015`, including the eight original pairs from [Issue #36](https://github.com/wlvh/policy-compare/issues/36). It adds the two public inventory layouts to group 1. The PR #39 follow-ups have separately recorded [authored expectations](expectations.md). The generator defines the source text and printer coordinates. In `replay.ts`, the expectations name the intended edit, the source PDF page (one-based), and the line baseline in top-left PDF points. The checker compares those expectations with the exported text and sources and with the SVG highlights in the actual review workspace.

## Field regressions from Issue 36

Use Node 24, the repository's MuPDF dependencies, Chrome, and the Python packages in `validation/requirements.txt`. Build the web app once, then run the group you are reviewing.

```sh
pnpm build:mupdf
pnpm test:field-layout formal
pnpm test:field-layout controls
pnpm test:field-layout diagnostics
```

The command creates PDFs in a fresh directory, serves the built app on loopback, runs both directions, and saves the actual downloads, default card text, per-check outcomes and screenshots. It prints the evidence directory and build fingerprint. An optional second argument selects a new output directory. Set `POLICY_FIELD_BUILD_DIR` to test an existing MuPDF build. The full pagination replay also includes the four formal comparisons. MuPDF CI runs the four formal cases and the 54 table-order, closing-sentence, added-note, section-correspondence, and positive controls with bundled Chromium.

| Group | Controlled input | Expected evidence |
| --- | --- | --- |
| Formal (4 directions) | Two warehouse inventory PDFs with the subsequent table heading at x=68 or x=213 on both sides | Every glyph of the old two-page passage corresponds, in order, to the new single-page passage. The table and both printed page numbers are separately locatable. A visible change item returns to the original selection. A result with no card can pass with complete paired sources. |
| Controls (54 directions) | Relocate the warehouse table above or after the opening clause before the full paragraph (plus stationary and `signing → filing` / `19 → 27` / `Page 2 → Page 3` controls); relocate the post-table closing sentence `Stock cards remain on file.` ahead of the paragraph with centered or body-aligned folios (for body or sidebar table headings) and with an added Page 1 note; contrast North cross-page and South same-page section clauses (`both-retained`, `north-removed`, `south-removed`, `north-removed-south-edit`, `north-stays`, cross-section relocations `north-moved-to-south` and `moved-only-north-title`, coexisting South `Drivers` `retained-distinct` / `edited-distinct` `report → log` at `y=340`, and South-to-North `Keep signed logs.` relocations at `y=245` `note-crosses`, `y=246` `note-crosses-near`, and South-retained `y=435` `note-stays`); and exercise `signing → sealing` and duplicate-clause controls | Relocating the table, the closing sentence, or a clause across preserved section headings preserves complete cross-page correspondence and attributes the order change to the clause that crossed section boundaries (including when a short South clause lands at the same `y=245` physical coordinate inside North while the North paragraph repaginates). When `Workers` moves into South alongside a retained or locally edited `Drivers` sentence (`y=340`), both sentences pair at their own coordinates without false movement or orphan deletions. Removing North while keeping or editing South keeps South paired at `y=305` and attributes missing North fragments to `P1 y=635` and `P2 y=95`. |
| Diagnostic (4 directions) | A longer tool-transfer procedure followed by the same left/right table-title contrast | Preserve both pieces and their sources. On the historical failing side layout the long head drops out, whereas the published inventory reduction drops the short tail. |
| Diagnostic (8 directions) | Aligned or hanging list item, with USD wrapping and the amount fixed or changing from 40,000 to 45,000 | No invented currency insertion or deletion. A real change cites the correct digit or amount in each PDF. |
| Diagnostic (8 directions) | RATE: at the end of the old page. The next field on the new page is 44 or 106 points away. Its review year is fixed or changes from 2023 to 2024. | Both copies of the label and value are locatable. Only the authored year can produce a content edit. |
| Diagnostic (8 directions) | Same displayed bullet, with the same Unicode map or U+2022 mapped to U+F0B7. Independently keep Count or change it to Check. | Verify page pixels against the same-word control, preserve both extracted markers and locate any actual word edit. Review how the default UI explains the marker. |

The diagnostic command reports its own failures separately from group 1. For the four remapped-marker directions, a reviewer reads the default cards and compares the highlights to the unchanged-word and real-word controls. Until this review the presentation check reads `NOT_EVALUATED`. To record a decision, use the `reviewKey` from the corresponding `*-checks.json` as a key in a JSON object. Its value contains `status` (PASS or FAIL) and a nonempty `reason`. Supply that file through `POLICY_FIELD_MARKER_REVIEWS` on a replay of the same evidence. The key covers the direction, build manifest, browser version, default card text and downloaded bytes. Human assessment affects only the presentation check. Any failed or unevaluated check gives the named command a nonzero exit.

The grader controls in `tests/field-layout-grader.test.ts` exercise missing heads and tails, incomplete or reversed pairings, a spurious move beside valid evidence, and an edit attributed to the wrong row. All field PDFs are fictional.

## Reproduce the PREMIUM label and same-page USD wrap

This group generates **33 PDF pairs and 66 comparisons** (the original 13 pairs / 26 comparisons, the 44-point genuinely added `PREMIUM:` pair, fifteen 3-page archive pairs testing `PREMIUM:` / right-column value reuse, simultaneous current-fee + archive-year/fee edits, and `USD` / `EUR` archive-row deletions on a distant page, and four separately typeset `(a)` marker pairs at `x=124` and `x=138` across unchanged, amount, and currency edits, each in both directions). It uses the real MuPDF upload, comparison, review and JSON download in Chrome. All wording and source coordinates in the fixtures are public synthetic data. Run from the repository root with the prerequisites above.

```sh
# Confirm the symptoms on the offline bundle shipped in repository snapshot 8bcb53b.
pnpm test:field-layout premium-usd-baseline

# Check a candidate against the intended product behavior.
pnpm build:mupdf
pnpm test:field-layout premium-usd

# Run strict acceptance on the shipped bundle itself. Its expected exit code is 1.
POLICY_FIELD_BUILD_DIR=prebuilt/mupdf pnpm test:field-layout premium-usd
```

Both commands print a fresh evidence directory. An optional final argument specifies a new output directory. `premium-usd-baseline` defaults to `prebuilt/mupdf` and verifies the release ID, source revision and browser-received core SHA-256. The packaging commit is `8bcb53b30a8928ac0cfc1a1be8333374c50c9f46`, the manifest source is `660c2d5c9c9674de2a50a99f2e6939157f2b1e74`, and the core SHA-256 is `872fbb6f62817e2dbd1266d695d14fce79a2b14476ce5c2f01ceaed66b3fe107`. From a later checkout, the same release can be selected independently of the current build.

```sh
baseline_tree=$(mktemp -d)
git archive 8bcb53b prebuilt/mupdf | tar -x -C "$baseline_tree"
POLICY_FIELD_BUILD_DIR="$baseline_tree/prebuilt/mupdf" pnpm test:field-layout premium-usd-baseline
```

| Synthetic PDF pair | What a correct comparison shows | Shipped bundle, both directions |
| --- | --- | --- |
| `PREMIUM:` and its value cross a page break. Cross page-tail/page-top vs middle/middle placement with next-field gaps of 44 and 106 points. Four pairs. | The label and value remain traceable in both PDFs. Their text is unchanged. | Both 44-point pairs produce a stand-alone old label and a second card inserting the new label into the value. Both 106-point pairs pass. The defect also occurs with the field at y=400 on both pages. |
| The same middle layouts, with a real change of the neighboring review year from 2023 to 2024. Two pairs. | Only the year changes, in the neighboring field. | The 44-point pair still produces false label edits. The 106-point pair passes. |
| Remove the label from the old PDF in the middle/44-point and middle/106-point controls, keeping the value and unchanged `NEXT REVIEW:` / `Review year 2023` rows on both sides. Two pairs. | The label really appears in the forward comparison and disappears in reverse. Its printed source opens, and the unchanged `NEXT REVIEW:` and `Review year 2023` rows remain paired to their own sources. | The 106-point pair passes in both directions (counted in the historical 14/26 baseline). The supplemental 44-point pair fails in both directions on `8bcb53b` (fusing the new label into the value and splitting `NEXT REVIEW:` / `Review year 2023` into false one-sided edits), recorded separately in `baseline.json`. |
| Append an identical Page 3 archive table whose first row uses distinct cells (`ARCHIVE FEE:`), repeats `PREMIUM:`, or repeats `As filed in the register.` beside `ARCHIVE CODE:`, independently edit the current fee (`40,000 → 45,000`), the Page 3 archive year/fee (`2022 → 2023`, `46,000 → 50,000`, `45,000 → 50,000`, or stable `45,000`), or remove the archive `PREMIUM:` (`EUR 900` or `USD 900`) / `ARCHIVE FEE:` row while keeping current `USD 40,000` intact. Fifteen pairs. | Pages 1–2's `PREMIUM:` label and value reconcile cleanly across the page break while Page 3's archive rows remain paired or deleted solely at their Page 3 sources; shared `USD` currency or coincidental cross-section fee equality never steals current-field attribution. | All fifteen 44-point pairs fail on `8bcb53b` (orphaning/fusing `PREMIUM:` or cross-linking the removed archive row to the current fee), recorded separately in `baseline.json`. |
| In clause (a), USD moves from the end of the first line to the start of the second. Keep the lower line aligned, indent it by 30 points, or draw `(a)` separately at `x=108` with body prose at `x=124` (compact) or `x=138` (gutter). Independently keep the text, change 50,000,000 to 55,000,000, or change USD to EUR. Ten pairs total (six inline-marker + four separate-marker). Clause (e) always has the original currency and amount on the same page. | A pure wrap has zero content edits. A real change links both versions of the digit/amount or currency in (a). A hit in (e) cannot supply evidence for (a). | The three aligned pairs pass. In the hanging, compact, and gutter pairs, the old and new currency occupy two separate change cards, inventing USD edits in the wrap and amount cases and splitting the real substitution in the currency case. |

The pinned reproduction succeeds only when the browser confirms the specific defects in all 12 historical failing directions and the 14 historical passing directions (`14/26`), plus the 40 supplemental failure signatures (`0/40`, recorded separately in `baseline.json`). The strict command requires all 66 directions to pass and runs in the MuPDF CI workflow against the candidate build. These modes can be run independently of the formal pagination suite.

`inputs/` contains the printable old and new PDFs. In `browser/`, each case has its downloaded comparison JSON, a screenshot, and a `*-checks.json` file with the default cards, authored-source lookups, and checked highlights for the reported label/currency edits. `summary.json` records the browser and core used on each comparison. The grader looks up words at independently authored page and column coordinates. For unchanged text, some exports contain only a row position. In that case the checker records a row match and opens the printed text on each side. A row position supplies no character-level pairing proof. For true edits the checker requires actual edited glyphs at their own sources.

Run the grader's fault-injection tests with `pnpm exec vitest run tests/field-layout-grader.test.ts`. They include a silent label/value mispair, actual label insertions at 106 and 44 points, the two spurious USD edits, an amount borrowed from (e), a currency edit split between two unrelated records, and duplicate currency cards added back alongside a valid `(a)` currency change while permitting an independent edit in another clause.

## Earlier pagination controls

| Control | Authored text and location |
| --- | --- |
| `margin-deletion` | Only the old PDF has `except during maintenance`, on page 1 at x=108, y=764 under Inspection procedure. The adjacent paragraph's wording is unchanged. |
| `both-delete` | Inspection procedure loses `within two working days` from old page 2, x=108, y=62. Keep A and C on both sides. Swapping inputs makes that same source an insertion in the revised PDF. |
| `north-south` | Under North inspection, old page 2 y=62 has `within two working days` and new page 2 y=77 has `within three working days`. The identical wording under South inspection is at page 2 y=397 in both PDFs. The existing one-page North/South fixture also runs in the core regressions. |
| `ambiguous` | New page 2 repeats the whole paragraph twice, starting at y=62 and y=132, between the same surrounding clauses. Both occurrences remain selectable as candidates for the old paragraph. |

Install the project's Node 24, Rust and MuPDF dependencies and have Chrome installed. Generate the PDFs with Python and ReportLab 4.4.9.

```sh
run_dir=$(mktemp -d)
python3 tests/fixtures/pagination/generate.py "$run_dir/inputs"
pnpm build:mupdf
```

Serve the candidate in a separate terminal.

```sh
STATIC_ROOT=dist/mupdf HOST=127.0.0.1 PORT=8182 node deploy/server.mjs
```

```sh
POLICY_EXPECT_REVISION="$(git rev-parse HEAD)" pnpm exec tsx tests/fixtures/pagination/replay.ts \
  http://127.0.0.1:8182/ "$run_dir/inputs" "$run_dir/candidate"
pnpm verify:core
pnpm test:pdf
POLICY_BROWSER_CHANNEL=bundled POLICY_REPORT_DIR="$run_dir/browser-suite" pnpm test:browser:mupdf
```

The replay now schedules 169 formal comparisons. The 165 earlier comparisons include four (`footer-dot` and `folio-left` in both directions) covering punctuated multi-line running footers and edge-adjacent numbered body clauses stacked directly above a left-aligned page counter. The centered combinations report the authored amount expectation and measured result separately from the page-number outcome. A previously reproduced missing-amount failure remains a failed amount assessment in the summary. It saves the browser downloads, screenshots of reviewed edit items, and `summary.json` outside the repository. For an unchanged passage with zero cards, the checker requires both complete sources in the accepted `alignment[].passage` of the exported result. It resolves those exact text and coordinate ranges against matching MuPDF extraction snapshots. It checks the SHA-256 of the browser's WASM response against the served build manifest. For the combined candidate, run from a committed checkout so the manifest records the intended source revision.

To reproduce the baseline on `c4a2dbd`, serve `STATIC_ROOT=prebuilt/mupdf` on port 8181. Run the same replay with the URL ending in `:8181/`, an output directory such as `"$run_dir/baseline"`, and `baseline` as the final argument. Baseline mode records check failures and keeps all exports.

To reproduce the review findings against `525a8dc`, build and serve that commit with `pnpm build:mupdf` in a separate checkout. Run this checkout's replay against its URL with `POLICY_REPLAY_FILTER='offices|retained|footers|sentence-end'`, the same generated inputs, and `baseline` as the final argument.

To reproduce the two latest blockers, use a build of `6023d07` under the same procedure and set `POLICY_REPLAY_FILTER='colon|gap40|copy-before'`. The original, colon and 40-point office layouts and both copy positions are included when running without a filter.

For the signed no-colon comparison alone, set `POLICY_REPLAY_FILTER='no-colon-signed$'`. Run it against this checkout's candidate and separately against the package in `prebuilt/mupdf` from `c4a2dbd` (source `221d4b1`) and a development build of `a94f8d7`. Pass `baseline` as the last argument for the historical versions, whose other comparison output may differ. Compare the amount edits and source locations in the downloaded JSON.

To measure the unsigned known gap separately, set `POLICY_REPLAY_KNOWN_GAP=1` and pass `baseline` as the last argument. This runs only the unsigned true-change fixture and its reverse and exports the actual results even when the authored amount edits are missing.

Set `POLICY_REPLAY_FILTER='bulletin|centered|-long$'` for the ten footer and movement replays. To reproduce the regressions, run the same inputs against the development build of `8046ef6` and the package included with `c4a2dbd` separately, passing `baseline` as the last argument. Inspect the downloaded exports for historical results, which may also differ on the original cross-page layout.

Set `POLICY_REPLAY_FILTER='^(center-status|right-amount|footer-total|section-swap|unchanged-list-budget)$'` for the ten newest replays. Use the same filter with a build of `685fc1a` and the main package with the final argument `baseline` to compare historical exports. To run the bulletin plus reference change independently, use `POLICY_REPLAY_REF_DIAGNOSTIC=1` with `baseline`.

Set `POLICY_REPLAY_FILTER='^(center-status-mixed|right-amount-mixed|section-swap-note)$'` for the six browser follow-ups. For the six supplemental comparisons, use `POLICY_REPLAY_FILTER='^(value-down|value-next-page|section-swap-title)$'`. Use their combined filter with a build of `4c5798e` and the main package with the last argument `baseline` to compare historical exports against the same input.

Use `POLICY_REPLAY_FILTER='^(cross-heading|pure-break|value-down-appendix|value-down-footer|center-status-shifted|center-status-first|section-swap-edited-row)$'` for the 14 newest replays. Use `baseline` with the `d5b6eab` build to reproduce the review results. Set `POLICY_REPLAY_HEADING_DIAGNOSTIC=1` on its own to run the two directions of the fixed-heading example.

Use `POLICY_REPLAY_FILTER='^(heading-colon|pure-colon|footer-left|word-cross|C2|C3|A5b|A6|A7|A8|B2|B3b)$'` for the 24 follow-ups and pass `baseline` against the `2fabea3` build. `heading-colon` is the C1 input in the two review instructions and appears once in the replay.

Use `POLICY_REPLAY_FILTER='^(interior-edit-and-move|interior-move-only|interior-edit-only|edge-move-only|short-A8|R9-2|R9-4|R9-5|R9-6)$'` for the 18 follow-ups and pass `baseline` with the `50c3e7b` build. Use `POLICY_REPLAY_COVER_DIAGNOSTIC=1` on its own for both printed-page sequences and directions.

Use `POLICY_REPLAY_FILTER='^(numbered-cross|indent-cross|R10-1|R10-3|R10-4)$'` for the previous round’s formal follow-ups. Pass `baseline` with the `e4c82ac` build to reproduce the ten failures. Use `POLICY_REPLAY_ROLE_DIAGNOSTIC=1` on its own for the position variants and the heading and lane controls. These 14 comparisons are separate from the formal count.

Use `POLICY_REPLAY_FILTER='^(font-cross|copy-after|copy-before|footer-below)$'` for the previous round’s eight formal follow-ups, and pass `baseline` with the `119159c` build to reproduce the eight baseline failures. Set `POLICY_REPLAY_ISOLATION_DIAGNOSTIC=1` on its own for the ten isolation controls (`font-pure`, `font-note`, `footer-above`, `copy-none`, `copy-tight` in both directions).

Use `POLICY_REPLAY_FILTER='^(wrap-cross|wrap-pure)$'` for the previous round’s four formal follow-ups, and pass `baseline` with the `3499777` build to reproduce the two `wrap-cross` failures alongside the `wrap-pure` controls. Set `POLICY_REPLAY_WRAP_DIAGNOSTIC=1` on its own for the two `tight-cross` comparisons.

Use `POLICY_REPLAY_FILTER='^first-only$'` for the previous round’s two formal follow-ups, and pass `baseline` with the `d7a25b7` build to reproduce the bidirectional false order conflict. Set `POLICY_REPLAY_FOOTER_UNWRAP_DIAGNOSTIC=1` on its own for the two `both-pages` control comparisons.

Use `POLICY_REPLAY_FILTER='^schedule-7$'` for the previous round’s two formal follow-ups, and pass `baseline` with the `827e072` build to reproduce the bidirectional missed order conflict. Set `POLICY_REPLAY_SCHEDULE_DIAGNOSTIC=1` on its own for the two `schedule-A` alphabetic control comparisons.

Use `POLICY_REPLAY_FILTER='^(paragraph-long|heading-41)$'` for the previous round’s four formal follow-ups, and pass `baseline` with the `97f1e8d` build to reproduce the four missed order changes. Set `POLICY_REPLAY_ORDER_CONTROL_DIAGNOSTIC=1` on its own for the eight companion control comparisons (`paragraph-short`, `paragraph-pure`, `heading-40`, `heading-41-pure` in both directions).

Use `POLICY_REPLAY_FILTER='^(footer-first-cap|body-connected)$'` for the previous round’s four formal follow-ups, and pass `baseline` with the `34fe4f8` build to reproduce both the false order conflict on `footer-first-cap` and the missed order conflict on `body-connected`. Set `POLICY_REPLAY_MARGIN_ROLE_DIAGNOSTIC=1` on its own for the four companion control comparisons (`footer-all-cap` and `body-separated` in both directions).

Use `POLICY_REPLAY_FILTER='^(footer-dot|folio-left)$'` for this round’s four formal follow-ups, and pass `baseline` with the `ad33b6a` build to reproduce both the false order conflict on `footer-dot` and the missed order conflict on `folio-left`. Set `POLICY_REPLAY_EDGE_EVIDENCE_DIAGNOSTIC=1` on its own for the 22 companion control comparisons (`folio-center`, `footer-all-dots`, `near-sentences`, `footer-case-edit`, `relocated-footer`, `edge-repeat-body`, `page-clauses`, `page-bound`, `see-page`, `repeat-center`, and `repeat-left` in both directions; pass `baseline` against `48ca3fe` or `4c1339f` on `relocated-footer` and `edge-repeat-body` to reproduce the false `Moved` card and missed repeated-sentence crossing, or against `abb3799` on `page-clauses`, `page-bound`, and `repeat-left` to reproduce the missed `Page {p}` clause and left-aligned folio crossings). Run `pnpm exec tsx tests/fixtures/pagination/scaling.ts --wasm <path/to/core.wasm>` to verify linear work scaling and reject the historical `3b5d004` per-row rescanning build.

Run `pnpm exec tsx tests/fixtures/pagination/grader-controls.ts [URL INPUT_DIR OUTPUT_DIR]` to verify the working-tree `replay.ts` grader against the eight `cross-heading` controls (`original`, `equivalent-wording`, `first-next`, `reversed-facts`, `reversed-first-next`, `no-direction`, `extra-wrong-move`, `missing-evidence`) in both directions while checking the served build manifest and browser WASM digest. Previously, `inspectHeadingOrder` matched literal keywords without checking `result.differences` or `.cards .badge`, and split clauses on periods inside quoted policy lines, allowing swapped before/after statements or directionless position notices to pass while rejecting `first …, then …` phrasing. Per Issue #36's page-margin order acceptance rules, `inspectHeadingOrder` masks quoted spans before splitting clauses, requires an explicit and coordinate-verified relative order (`before/after/precedes/follows` or `first … then/next …`) on both Baseline and Revised with per-side verbatim quote attribution, rejects swapped directions, directionless position prompts, extra `Moved` cards, and missing order evidence, and exercises `details.order-review-sources` when order sources are attached to a `Page break changed` card.

Run `pnpm exec tsx tests/fixtures/pagination/page-edge-suite.ts [OUTPUT_DIR]` against a built `dist/mupdf` tree (also executed in MuPDF CI) to strictly verify the 17 formal page-edge browser runs (`offices-edit-centered` with the `KNOWN_FAIL` waiver removed, `offices-move-centered`, `one-footer`, `one-header`, `one-ref`, `margin-deletion`, `one-edit-footer`, `both-breaks`, `footer-dot`, and `folio-left`) alongside the 22 supplemental page-edge runs (`POLICY_REPLAY_STAMP_X90_DIAGNOSTIC=1`: `stamp-x90-8pt`, `stamp-x90-12pt`, `order-68-8`, `order-67-8`, two-digit centered folio office controls `office-edit-eight-nine`, `office-edit-nine-ten`, `office-edit-nine-ten-left`, 10-page `office-edit-full-nine-ten`, `office-move-full-nine-ten`, and detached folio-anchored footer stacks `fixed-footer-clear-45-folio`, `fixed-footer-clear-75-folio`).
