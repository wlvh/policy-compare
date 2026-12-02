# Authored expectations for the PR #39 follow-up

Pages are one-based. PDF points are measured from the top left. These expectations describe the generated PDFs before comparison.

| Pair | Authored result and sources |
| --- | --- |
| `offices-move`, both directions | North office keeps USD 100 and moves from old p. 1 to new p. 2. South office keeps USD 200 and moves from old p. 2 to new p. 1. Zero amount edits. On both PDFs the office starts at x=45, y=744 and its Limit line at x=45, y=769. |
| `offices-edit`, both directions | North changes USD 100 → USD 200, old p. 1 → new p. 2. South changes USD 200 → USD 100, old p. 2 → new p. 1. Exactly two amount edits at the Limit lines, on the same pages as the corresponding office. Swap the files to swap both values and pages. |
| `retained-plus-copy`, both directions | The first occurrence remains A at p. 1 y=722, followed by B/C at p. 2 y=62/77. A full copy is added at p. 2 y=132/147/162 before Record retention. All lines start x=108. Either retain the first correspondence and locate only the copy as added, or report the original and both revised candidates with their distinct locations. Reversed, the counts are 2 → 1. |
| `three-footers` and `four-footers` | The one-near passage has the same words and page distribution on each side as the corresponding one-near input. Each page of both files has 3 or 4 separately extracted archive marker lines at x=45 and y=726, 744, 762, and (four only) 780. Body sources and footer sources stay separate. The markers themselves have no text edits. |
| `sentence-end` | Old p. 2 y=77 ends in supervisor. and new p. 2 y=92 ends in manager. The rest of the sentence remains identical. Both edited words have original locations on the corresponding pages. |

A layout-only result can be demonstrated by the item and its sources, or by the final comparison's accepted passage correspondence and its source coordinates when there is no item. Search results only verify individual locations.
