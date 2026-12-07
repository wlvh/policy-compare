# Issue #36 pagination replay

`generate.py` retains the eight pairs from [Issue #36](https://github.com/wlvh/policy-compare/issues/36) and adds eighty acceptance pairs and thirty separate diagnostic pairs. The PR #39 follow-ups have separately recorded [authored expectations](expectations.md). The generator defines the source text and printer coordinates. In `replay.ts`, the expectations name the intended edit, the source PDF page (one-based), and the line baseline in top-left PDF points. The checker compares those expectations with the exported text and sources and with the SVG highlights in the actual review workspace.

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

The replay covers 165 formal comparisons. It retains 161 prior replays and adds four comparisons (`footer-dot` and `folio-left` in both directions) covering punctuated multi-line running footers and edge-adjacent numbered body clauses stacked directly above a left-aligned page counter. The centered combinations report the authored amount expectation and measured result separately from the page-number outcome. A previously reproduced missing-amount failure remains a failed amount assessment in the summary. It saves the browser downloads, screenshots of reviewed edit items, and `summary.json` outside the repository. For an unchanged passage with zero cards, the checker requires both complete sources in the accepted `alignment[].passage` of the exported result. It resolves those exact text and coordinate ranges against matching MuPDF extraction snapshots. It checks the SHA-256 of the browser's WASM response against the served build manifest. For the combined candidate, run from a committed checkout so the manifest records the intended source revision.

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
