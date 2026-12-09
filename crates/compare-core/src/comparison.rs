use crate::{edits::*, model::*, pagination, structure::*, text::*};
use crate::match_index::{label, reflow_boundaries, token_score, ReflowPlan, SourceIndex, TokenIndex, WindowText, MIN_SCORE};
use serde_json::json;
use std::{collections::BTreeSet, ops::Range};
#[derive(Clone)]
struct Pair {
    a: Unit,
    b: Unit,
    spans: Option<[[usize; 2]; 2]>,
    method: &'static str,
    score: Option<f64>,
}
const PAGE_ROW: &str = "same-source-slot-on-witnessed-pages";
const PAGINATION: &str = "cross-page-text-and-clause-bounds";

fn issue(reason: &str, message: &str, a: &[Unit], b: &[Unit], l: &Doc, r: &Doc) -> V {
    json!({"reason":reason,"message":message,"left":a.iter().flat_map(|u|u.loc(l,"left")).collect::<Vec<_>>(),"right":b.iter().flat_map(|u|u.loc(r,"right")).collect::<Vec<_>>(),"defaultVisible":true})
}

fn completed_score_edges(
    scored: &[(usize, usize, f64)],
    by_left: &[Vec<usize>],
    by_right: &[Vec<usize>],
    unfinished_left: &mut [bool],
    unfinished_right: &mut [bool],
) -> Vec<usize> {
    let mut seen_edge = vec![false; scored.len()];
    let mut seen_left = vec![false; by_left.len()];
    let mut seen_right = vec![false; by_right.len()];
    let mut completed = Vec::new();
    let mut pending = Vec::new();
    let mut group = Vec::new();
    for start in 0..scored.len() {
        if seen_edge[start] {
            continue;
        }
        group.clear();
        pending.push(start);
        let mut closed = true;
        while let Some(edge) = pending.pop() {
            if std::mem::replace(&mut seen_edge[edge], true) {
                continue;
            }
            crate::checkpoint();
            group.push(edge);
            let (i, j, _) = scored[edge];
            if !std::mem::replace(&mut seen_left[i], true) {
                closed &= !unfinished_left[i];
                pending.extend_from_slice(&by_left[i]);
            }
            if !std::mem::replace(&mut seen_right[j], true) {
                closed &= !unfinished_right[j];
                pending.extend_from_slice(&by_right[j]);
            }
        }
        // An unfinished candidate can affect decisions elsewhere in the
        // group through a chain of competing matches.
        if closed {
            completed.extend_from_slice(&group);
        } else {
            for &edge in &group {
                let (i, j, _) = scored[edge];
                unfinished_left[i] = true;
                unfinished_right[j] = true;
            }
        }
    }
    completed
}

struct CompletedRegions {
    // Rows eligible for local pairing and for reporting unmatched text.
    left: Vec<bool>,
    right: Vec<bool>,
}

fn completed_regions(
    pairs: &[Pair],
    scored: &[(usize, usize, f64)],
    unfinished_left: &[bool],
    unfinished_right: &[bool],
    has_unscored: impl Fn(usize, Range<usize>) -> bool,
) -> CompletedRegions {
    let mut regions = CompletedRegions {
        left: vec![false; unfinished_left.len()],
        right: vec![false; unfinished_right.len()],
    };
    // A scored edge in an unfinished group could still become a match.
    // Include those edges as constraints alongside the established pairs.
    let mut positions: Vec<_> = pairs.iter().map(|p| (p.a.order, p.b.order, true))
        .chain(scored.iter().filter(|&&(i, _, _)| unfinished_left[i])
            .map(|&(i, j, _)| (i, j, false)))
        .collect();
    positions.sort_unstable();
    let mut min_after = vec![usize::MAX; positions.len() + 1];
    for k in (0..positions.len()).rev() {
        min_after[k] = min_after[k + 1].min(positions[k].1);
    }
    let mut max_before = None;
    let mut separators = BTreeSet::new();
    for (k, &(i, j, matched)) in positions.iter().enumerate() {
        crate::checkpoint();
        if matched && max_before.is_none_or(|prior| prior < j) && j < min_after[k + 1] {
            separators.insert((i, j));
        }
        max_before = Some(max_before.map_or(j, |prior: usize| prior.max(j)));
    }

    // Check the nearest surviving separator in each direction. A candidate
    // crossing a farther separator would also cross the nearer one.
    // Each successful query removes a separator for all subsequent rows.
    for (i, _) in unfinished_left.iter().enumerate().filter(|(_, open)| **open) {
        if separators.is_empty() {
            break;
        }
        crate::checkpoint();
        while let Some(cut) = separators.range(..(i, 0)).next_back().copied() {
            if !has_unscored(i, 0..cut.1) {
                break;
            }
            separators.remove(&cut);
        }
        while let Some(cut) = separators.range((i, 0)..).next().copied() {
            if !has_unscored(i, cut.1 + 1..unfinished_right.len()) {
                break;
            }
            separators.remove(&cut);
        }
    }

    // Surviving separators are in order with every possible remaining match.
    // They stay in the anchor chain, so a gap with no unfinished row on
    // either side can be compared independently of its neighbours.
    let (mut left_start, mut right_start) = (0, 0);
    let end = (unfinished_left.len(), unfinished_right.len());
    for (i, j) in separators.into_iter().chain(std::iter::once(end)) {
        if !unfinished_left[left_start..i].contains(&true)
            && !unfinished_right[right_start..j].contains(&true)
        {
            regions.left[left_start..i].fill(true);
            regions.right[right_start..j].fill(true);
        }
        (left_start, right_start) = (i + 1, j + 1);
    }
    regions
}

// A rectangle's first row only proposes column labels. A non-identity
// permutation needs a witness in the following rows and may not turn a value
// which stayed in its original column into a definite edit. This is evidence
// for a shared column transformation, not a declaration of header semantics.
fn column_mapping(a: &[Unit], b: &[Unit], ha: usize, hb: usize) -> Option<Vec<usize>> {
    let ca = &a[ha].cells;
    let cb = &b[hb].cells;
    if ca.len() != cb.len()
        || !ca
            .iter()
            .all(|c| ca.iter().filter(|x| *x == c).count() == 1 && cb.contains(c))
    {
        return None;
    }
    let map: Vec<_> = ca
        .iter()
        .map(|c| cb.iter().position(|x| x == c).unwrap())
        .collect();
    if map.iter().enumerate().all(|(k, j)| k == *j) {
        return Some(map);
    }
    let end = |us: &[Unit], h: usize| {
        let mut k = h + 1;
        while k < us.len()
            && us[k].cells.len() > 1
            && us[k].page() == us[h].page()
            && us[k].cells.len() == us[h].cells.len()
        {
            k += 1
        }
        k
    };
    let na = end(a, ha) - ha - 1;
    let nb = end(b, hb) - hb - 1;
    if na == 0 || na != nb {
        return None;
    }
    let mut witnessed = false;
    for offset in 1..=na {
        for (k, j) in map.iter().enumerate().filter(|(k, j)| *k != **j) {
            let old = &a[ha + offset].cells[k];
            let same = &b[hb + offset].cells[k];
            let mapped = &b[hb + offset].cells[*j];
            if old == same && old != mapped {
                return None;
            }
            witnessed |= old == mapped && old != same;
        }
    }
    witnessed.then_some(map)
}
fn bind(
    pairs: &mut Vec<Pair>,
    ul: &mut Set<usize>,
    ur: &mut Set<usize>,
    a: &[Unit],
    b: &[Unit],
    i: usize,
    j: usize,
    method: &'static str,
    score: Option<f64>,
) {
    ul.insert(i);
    ur.insert(j);
    pairs.push(Pair {
        a: a[i].clone(),
        b: b[j].clone(),
        spans: Some([[i, i + 1], [j, j + 1]]),
        method,
        score,
    });
}
fn same_positions(a: &Unit, l: &Doc, b: &Unit, r: &Doc) -> bool {
    a.m.refs
        .iter()
        .flatten()
        .map(|rf| (rf.p, rf.ch(l).quad, rf.line(l).direction))
        .eq(b
            .m
            .refs
            .iter()
            .flatten()
            .map(|rf| (rf.p, rf.ch(r).quad, rf.line(r).direction)))
}

#[allow(clippy::too_many_arguments)]
fn emit(
    a: Option<&Unit>,
    b: Option<&Unit>,
    method: &str,
    score: Option<f64>,
    moved: bool,
    l: &Doc,
    r: &Doc,
    budget: &V,
    diffs: &mut Vec<V>,
    un: &mut Vec<V>,
) {
    emit_with_position_policy(a, b, method, score, moved, false, l, r, budget, diffs, un);
}

#[allow(clippy::too_many_arguments)]
fn emit_with_position_policy(
    a: Option<&Unit>,
    b: Option<&Unit>,
    method: &str,
    score: Option<f64>,
    moved: bool,
    allow_same_position_move: bool,
    l: &Doc,
    r: &Doc,
    budget: &V,
    diffs: &mut Vec<V>,
    un: &mut Vec<V>,
) {
    let old = a.map(|u| u.m.raw.as_str()).unwrap_or("");
    let now = b.map(|u| u.m.raw.as_str()).unwrap_or("");
    let line_count = |u: &Unit, d: &Doc| {
        let mut previous: Option<(usize, f64)> = None;
        u.m.refs.iter().flatten().filter(|reference| {
            let position = (reference.p, reference.line(d).baseline[1]);
            let changed = previous.is_none_or(|(page, y)| page != position.0 || (y - position.1).abs() > 2.);
            if changed { previous = Some(position); }
            changed
        }).count()
    };
    let spans_lines = |u: &Unit| {
        let first = u.m.refs.iter().flatten().next().unwrap();
        let last = u.m.refs.iter().flatten().last().unwrap();
        (first.p, first.l) != (last.p, last.l)
    };
    let breaks = |u: &Unit| {
        let mut previous = u.page();
        u.m.refs.iter().enumerate().filter_map(|(i, r)| {
            let page = r.as_ref()?.p;
            (std::mem::replace(&mut previous, page) != page).then_some(i)
        }).collect::<Vec<_>>()
    };
    let repaginated = method == PAGINATION && old == now
        && matches!((a, b), (Some(a), Some(b)) if breaks(a) != breaks(b));
    let rewrapped = repaginated || old == now && matches!((a, b), (Some(a), Some(b))
        if a.cells.len() == 1 && b.cells.len() == 1 && (spans_lines(a) || spans_lines(b))
            && line_count(a, l) != line_count(b, r));
    if old == now && !moved && !rewrapped {
        return;
    }
    let moved = moved
        && (allow_same_position_move
            || !matches!((a, b), (Some(a), Some(b)) if same_positions(a, l, b, r)));
    if old == now && !moved && !rewrapped {
        return;
    }
    let kind = if moved {
        "Moved"
    } else if a.is_some() && b.is_some() {
        "Replaced"
    } else if a.is_some() {
        "Removed"
    } else {
        "Added"
    };
    let left = a.map(|u| u.loc(l, "left")).unwrap_or_default();
    let right = b.map(|u| u.loc(r, "right")).unwrap_or_default();
    let ops = text_ops(a, b, l, r, budget, un);
    let id = format!(
        "d-{}",
        &digest(&json!({"kind":kind,"old":old,"new":now,"left":left,"right":right}))[..20]
    );
    let facts: Vec<&str> = if rewrapped || old != now && words(old) == words(now) {
        vec!["whitespace_only"]
    } else {
        vec![]
    };
    let mut review_reasons = vec![];
    if moved && method == PAGINATION {
        review_reasons.push("Order changed relative to neighboring clauses.");
    }
    if repaginated {
        review_reasons.push("Same text, different page breaks.");
    } else if rewrapped {
        review_reasons.push("Same text, different line wrapping.");
    }
    diffs.push(json!({"id":id,"kind":kind,"structurePath":a.or(b).unwrap().path,"left":left,"right":right,"oldText":old,"newText":now,"textOps":ops,"hasTextChange":old!=now,"facts":facts,"repeat":null,"defaultVisible":true,"matchEvidence":{"method":method,"score":score,"details":["Engineering correspondence from source text and local context; no business identity or probability is asserted",method]},"reviewReasons":review_reasons,"occurrences":[],"correspondence":if a.is_none() || b.is_none() {"unmatched"} else {"established"}}));
}
struct IntervalScoring<'a> {
    completed: Option<&'a CompletedRegions>,
    edges: &'a [(usize, usize, f64)],
    by_source: [&'a [Vec<usize>]; 2],
}

fn bind_local_intervals(
    left: &SourceIndex,
    right: &SourceIndex,
    docs: [&Doc; 2],
    pairs: &mut Vec<Pair>,
    ul: &mut Set<usize>,
    ur: &mut Set<usize>,
    scoring: Option<IntervalScoring<'_>>,
) {
    let (a, b) = (left.units, right.units);
    let anchors = monotone(
        &(0..pairs.len()).filter(|&i| pairs[i].method != PAGE_ROW).collect::<Vec<_>>(),
        |i| pairs[*i].a.order as f64,
        |i| pairs[*i].b.order as f64,
        |i| pairs[*i].a.m.raw.len() as f64,
    );
    let mut bounds = vec![(-1isize, -1isize)];
    bounds.extend(
        anchors
            .iter()
            .map(|i| (pairs[*i].a.order as isize, pairs[*i].b.order as isize)),
    );
    bounds.push((a.len() as isize, b.len() as isize));
    for (interval, w) in bounds.windows(2).enumerate() {
        crate::checkpoint();
        let left_range = (w[0].0 + 1) as usize..w[1].0 as usize;
        let right_range = (w[0].1 + 1) as usize..w[1].1 as usize;
        if scoring.as_ref().and_then(|s| s.completed).is_some_and(|r| r.left[left_range.clone()].contains(&false)
            || r.right[right_range.clone()].contains(&false))
        {
            continue;
        }
        let adjacent_sources = left_range.len() == 1 && right_range.len() == 1;
        let aa: Vec<_> = left_range.filter(|i| !ul.contains(i)).take(2).collect();
        let bb: Vec<_> = right_range.filter(|j| !ur.contains(j)).take(2).collect();
        if aa.len() == 1 && bb.len() == 1 && left.permits_table_pair(aa[0], right, bb[0]) {
            let i = aa[0];
            let j = bb[0];
            if a[i].cells.len() == 1 && b[j].cells.len() == 1 && a[i].m.raw != b[j].m.raw {
                let first = |unit: &Unit| *unit.m.refs.iter().flatten().next().unwrap();
                let same_lane = |left: &Unit, xd: &Doc, right: &Unit, yd: &Doc, edge| {
                    let (x, y) = (first(left).ch(xd), first(right).ch(yd));
                    let position = |unit: &Unit, start| match edge {
                        0 => start,
                        1 => unit.spans[0][0].midpoint(unit.spans[0][1]),
                        _ => unit.spans[0][1],
                    };
                    (position(left, x.origin[0]) - position(right, y.origin[0])).abs()
                        <= if edge == 0 { x.size.max(y.size) } else { 1. }
                };
                let has_literal_peer = |unit: &Unit, other: &SourceIndex, used: &Set<usize>| {
                    other.by_text.get(trim(&unit.m.text)).is_some_and(|matches| {
                        matches.iter().any(|k| !used.contains(k) && other.units[*k].m.raw == unit.m.raw)
                    })
                };
                // When the original wording is still present elsewhere,
                // interval order alone cannot establish a replacement. Both
                // bounds must identify the same local record on each side.
                let bounds_same_lane = (0..3).any(|edge| {
                    same_lane(&a[i], docs[0], &b[j], docs[1], edge) && w.iter().all(|&(x, y)| {
                        a.get(x as usize).zip(b.get(y as usize)).is_some_and(|(old, new)| {
                            old.page() == a[i].page() && new.page() == b[j].page()
                                && same_lane(old, docs[0], &a[i], docs[0], edge)
                                && same_lane(new, docs[1], &b[j], docs[1], edge)
                        })
                    })
                });
                let (old, new) = (first(&a[i]).ch(docs[0]), first(&b[j]).ch(docs[1]));
                let same_slot = a[i].page() == b[j].page()
                    && same_lane(&a[i], docs[0], &b[j], docs[1], 0)
                    && (old.origin[1] - new.origin[1]).abs() <= old.size.max(new.size);
                if !bounds_same_lane {
                    if has_literal_peer(&a[i], right, ur) || has_literal_peer(&b[j], left, ul) {
                        continue;
                    }
                    if !same_slot {
                        // Give possible wording matches first use of these
                        // sources. An unresolved alternative still competes.
                        let Some(scoring) = &scoring else { continue };
                        if scoring.by_source[0][i].iter().chain(&scoring.by_source[1][j]).any(|&edge| {
                            let (p, q, _) = scoring.edges[edge];
                            (p, q) != (i, j) && !ul.contains(&p) && !ur.contains(&q)
                        }) {
                            continue;
                        }
                        // These additional cases depend on the original source
                        // sequence. A gap made singleton by other matches
                        // cannot use them to infer a replacement.
                        let single_line = |u: &Unit| {
                            let head = first(u);
                            let tail = u.m.refs.iter().flatten().last().unwrap();
                            u.split_row_text.is_none() && head.p == tail.p && head.l == tail.l
                        };
                        if !adjacent_sources || !single_line(&a[i]) || !single_line(&b[j]) {
                            continue;
                        }
                        let bound_ids = [interval.checked_sub(1).and_then(|k| anchors.get(k)),
                            anchors.get(interval)];
                        // A joined passage's first source is not an independent
                        // bound for a nearby physical row. An independently
                        // matched paragraph on one page keeps every source line.
                        let paragraph = |u: &Unit| {
                            u.cells.len() == 1 && u.split_row_text.is_none()
                                && u.m.refs.iter().flatten().last().unwrap().p == u.page()
                        };
                        let [before, after] = bound_ids.map(|id| id.map(|&k| &pairs[k]).filter(|p| {
                            p.method != PAGINATION && p.method != PAGE_ROW
                                && p.a.m.refs == a[p.a.order].m.refs
                                && p.b.m.refs == b[p.b.order].m.refs
                                && paragraph(&p.a) && paragraph(&p.b)
                        }));
                        let pages = [a[i].page(), b[j].page()];
                        let local = |bound: &Pair| [bound.a.page(), bound.b.page()] == pages;
                        let aligned = (0..3).any(|edge| same_lane(&a[i], docs[0], &b[j], docs[1], edge));
                        let both_local = before.is_some_and(local) && after.is_some_and(local);
                        let at_page_boundary = (before.is_some_and(local)
                            && (bound_ids[1].is_none() || after.is_some_and(|p| p.a.page() > pages[0] && p.b.page() > pages[1])))
                            || (after.is_some_and(local)
                                && (bound_ids[0].is_none() || before.is_some_and(|p| p.a.page() < pages[0] && p.b.page() < pages[1])));
                        let split_interval = before.zip(after).is_some_and(|(start, end)| {
                            // The two bounds establish the column of this
                            // source interval. The corresponding value rows
                            // have their own left, center, or right alignment.
                            (start.a.page() == pages[0] && end.b.page() == pages[1]
                                || end.a.page() == pages[0] && start.b.page() == pages[1])
                                && end.a.page() == start.a.page() + 1
                                && end.b.page() == start.b.page() + 1
                                && (0..3).any(|edge| {
                                    same_lane(&start.a, docs[0], &end.a, docs[0], edge)
                                        && same_lane(&start.b, docs[1], &end.b, docs[1], edge)
                                        && same_lane(&start.a, docs[0], &start.b, docs[1], edge)
                                        && same_lane(&end.a, docs[0], &end.b, docs[1], edge)
                                })
                        });
                        if !aligned || !(both_local || split_interval || at_page_boundary) {
                            continue;
                        }
                    }
                }
            }
            let repeated = left.count(&a[i].m.text) > 1
                || right.count(&b[j].m.text) > 1;
            // Repeated page lines can use explicit adjacent anchors on each page;
            // a repeated data row without such context remains local ambiguity.
            let bounded = w[0].0 >= 0
                && w[1].0 < a.len() as isize
                && w[0].1 >= 0
                && w[1].1 < b.len() as isize;
            let ctx = left.contexts[i];
            let anchored_context = ctx == right.contexts[j]
                && !ctx.is_empty()
                && left.count(ctx) == 1
                && right.count(ctx) == 1;
            if !repeated
                || anchored_context
                || bounded && a[i].cells.len() == 1 && label(&a[i]).is_some()
            {
                bind(
                    pairs,
                    ul,
                    ur,
                    a,
                    b,
                    i,
                    j,
                    "neighboring-source-anchors",
                    None,
                );
            }
        }
    }
    if scoring.is_none() {
        let first = |unit: &Unit| *unit.m.refs.iter().flatten().next().unwrap();
        let same_lane = |u1: &Unit, d1: &Doc, u2: &Unit, d2: &Doc, edge: usize| {
            let (c1, c2) = (first(u1).ch(d1), first(u2).ch(d2));
            let pos = |unit: &Unit, start: f64| match edge {
                0 => start,
                1 => unit.spans[0][0].midpoint(unit.spans[0][1]),
                _ => unit.spans[0][1],
            };
            (pos(u1, c1.origin[0]) - pos(u2, c2.origin[0])).abs()
                <= if edge == 0 { c1.size.max(c2.size) } else { 1. }
        };
        let mut non_page_left = Set::new();
        let mut non_page_right = Set::new();
        let mut local_anchors = Vec::new();
        for (idx, p) in pairs.iter().enumerate() {
            if p.method == PAGE_ROW {
                continue;
            }
            if let Some([[s0, e0], [s1, e1]]) = p.spans {
                non_page_left.extend(s0..e0);
                non_page_right.extend(s1..e1);
            } else {
                non_page_left.insert(p.a.order);
                non_page_right.insert(p.b.order);
            }
            if p.method != PAGINATION
                && p.a.cells.len() == 1
                && p.b.cells.len() == 1
                && p.a.m.raw == p.b.m.raw
                && p.a.m.refs == a[p.a.order].m.refs
                && p.b.m.refs == b[p.b.order].m.refs
                && left.count(&p.a.m.text) == 1
                && right.count(&p.b.m.text) == 1
            {
                local_anchors.push(idx);
            }
        }
        local_anchors.sort_unstable_by_key(|&idx| (pairs[idx].a.page(), pairs[idx].a.order));
        let mut pending_binds = Vec::new();
        for w in local_anchors.windows(2) {
            crate::checkpoint();
            let (p1, p2) = (&pairs[w[0]], &pairs[w[1]]);
            if p1.a.page() != p2.a.page()
                || p1.b.page() != p2.b.page()
                || p1.a.order >= p2.a.order
                || p1.b.order >= p2.b.order
                || p2.a.order - p1.a.order > 8
                || p2.b.order - p1.b.order > 8
            {
                continue;
            }
            if (p1.a.order + 1..p2.a.order).any(|k| non_page_left.contains(&k))
                || (p1.b.order + 1..p2.b.order).any(|k| non_page_right.contains(&k))
            {
                continue;
            }
            let aa: Vec<_> = (p1.a.order + 1..p2.a.order)
                .filter(|k| !ul.contains(k))
                .take(2)
                .collect();
            let bb: Vec<_> = (p1.b.order + 1..p2.b.order)
                .filter(|k| !ur.contains(k))
                .take(2)
                .collect();
            if aa.len() != 1 || bb.len() != 1 {
                continue;
            }
            let (i, j) = (aa[0], bb[0]);
            if a[i].cells.len() != 1
                || b[j].cells.len() != 1
                || a[i].m.raw == b[j].m.raw
                || a[i].page() != p1.a.page()
                || b[j].page() != p1.b.page()
            {
                continue;
            }
            let same_col = (0..3).any(|edge| {
                same_lane(&a[i], docs[0], &b[j], docs[1], edge)
                    && same_lane(&p1.a, docs[0], &a[i], docs[0], edge)
                    && same_lane(&p2.a, docs[0], &a[i], docs[0], edge)
                    && same_lane(&p1.b, docs[1], &b[j], docs[1], edge)
                    && same_lane(&p2.b, docs[1], &b[j], docs[1], edge)
            });
            if !same_col {
                continue;
            }
            let repeated = left.count(&a[i].m.text) > 1 || right.count(&b[j].m.text) > 1;
            let ctx = left.contexts[i];
            let anchored_context = ctx == right.contexts[j]
                && !ctx.is_empty()
                && left.count(ctx) == 1
                && right.count(ctx) == 1;
            if !repeated || anchored_context || label(&a[i]).is_some() {
                pending_binds.push((i, j));
            }
        }
        for (i, j) in pending_binds {
            if !ul.contains(&i) && !ur.contains(&j) {
                bind(
                    pairs,
                    ul,
                    ur,
                    a,
                    b,
                    i,
                    j,
                    "neighboring-source-anchors",
                    None,
                );
            }
        }
    }
}
// Compare a compact field layout only inside a range delimited by two
// established source correspondences on the same page. Work is bounded per
// gap and does not search other records for a missing value.
fn local_layouts(
    a: &[Unit], b: &[Unit], l: &Doc, r: &Doc, pairs: &[Pair],
    ul: &mut Set<usize>, ur: &mut Set<usize>, budget: &V,
    diffs: &mut Vec<V>, un: &mut Vec<V>,
) -> Set<(usize, usize)> {
    const MAX_LOCAL_ROWS: usize = 8;
    let anchors = monotone(&(0..pairs.len()).collect::<Vec<_>>(),
        |i| pairs[*i].a.order as f64, |i| pairs[*i].b.order as f64,
        |i| pairs[*i].a.m.raw.len() as f64);
    let mut wording = Set::new();
    for window in anchors.windows(2) {
        crate::checkpoint();
        let (first, last) = (&pairs[window[0]], &pairs[window[1]]);
        let mut ai = first.a.order + 1..last.a.order;
        let mut bi = first.b.order + 1..last.b.order;
        // A trailing literal line may be unchanged yet unpaired because its
        // preceding text changed. Use it as a boundary only at the same source
        // position on both corresponding pages, without consuming it.
        let same_position = |x: &Unit, y: &Unit| {
            x.m.refs.iter().flatten().next().unwrap().ch(l).origin
                == y.m.refs.iter().flatten().next().unwrap().ch(r).origin
        };
        let mut bounded = first.a.page() == last.a.page() && first.b.page() == last.b.page();
        if ai.len() > MAX_LOCAL_ROWS + 1 || bi.len() > MAX_LOCAL_ROWS + 1 { continue; }
        if let (Some(x), Some(y)) = (ai.clone().next_back(), bi.clone().next_back()) {
            if !bounded && a[x].page() == first.a.page() && b[y].page() == first.b.page()
                && a[x].m.raw == b[y].m.raw && same_position(&a[x], &b[y])
            {
                ai.end = x;
                bi.end = y;
                bounded = true;
            }
        }
        // A wording edit can be localized between unchanged source anchors
        // without choosing the nearby repeated occurrence as its counterpart.
        if bounded && ai.len() == 2 && bi.len() == 2 {
            let (i,j) = (ai.start, bi.start);
            if !ul.contains(&i) && !ur.contains(&j) && !ul.contains(&(i+1)) && !ur.contains(&(j+1))
                && a[i+1].m.raw == b[j+1].m.raw && a[i].m.raw != b[j].m.raw
                && same_position(&first.a, &first.b) && same_position(&last.a, &last.b)
                && same_position(&a[i], &b[j]) && same_position(&a[i+1], &b[j+1])
                && a[i].m.raw.len() <= 300 && b[j].m.raw.len() <= 300
                && a[i].cells.len() == 1 && b[j].cells.len() == 1
            {
                // This proposes a correspondence. The shared scoring pass charges
                // its work and checks the threshold once, with all other candidates.
                wording.insert((i, j));
                continue;
            }
        }
        if ai.is_empty() || ai.len() > MAX_LOCAL_ROWS || !(2..=MAX_LOCAL_ROWS).contains(&bi.len())
            || !bounded
            || a[ai.clone()].iter().any(|u| u.page() != first.a.page())
            || b[bi.clone()].iter().any(|u| u.page() != first.b.page())
            || first.a.cells.len() != 1 || first.b.cells.len() != 1
            || first.a.m.raw != first.b.m.raw
            || ai.clone().any(|i| ul.contains(&i) || a[i].cells.len() != 1)
            || bi.clone().any(|j| ur.contains(&j) || b[j].cells.len() != 2 || !b[j].cells[0].ends_with(':'))
        {
            continue;
        }
        let fields: Set<_> = b[bi.clone()].iter().map(|u| u.cells[0].as_str()).collect();
        if fields.len() != bi.len() { continue; }
        let old: Vec<_> = a[ai.clone()].iter().flat_map(source_lines).take(MAX_LOCAL_ROWS + 1).collect();
        if old.len() > MAX_LOCAL_ROWS { continue; }
        let values = &b[bi.clone()];
        let mut matches = Vec::new();
        for (j, row) in values.iter().enumerate() {
            let value = &row.cells[1];
            let mut candidates = old.iter().filter(|u| words(&u.m.raw) == *value);
            if let Some(source) = candidates.next().filter(|_| candidates.next().is_none()) {
                if values.iter().filter(|u| u.cells[1] == *value).count() == 1 {
                    matches.push((j, source));
                }
            }
        }
        if matches.len() == old.len() && matches.len() == values.len() {
            for (j, source) in matches {
                // The whole revised row carries the newly printed label.
                emit(Some(source), Some(&values[j]), "bounded-field-layout", None,
                    false, l, r, budget, diffs, un);
            }
        } else {
            un.push(issue("ambiguous_match",
                "Fields in this local source range could not be matched uniquely. Compare the original fragments together.",
                &a[ai.clone()], values, l, r));
            // Keep every source in the local group. Do not use these fragments
            // to consume a similar value elsewhere or to create sync anchors.
        }
        ul.extend(ai);
        ur.extend(bi);
    }
    wording
}

// A distant sibling never becomes part of an edit or a changed unit's
// identity. For two fully unchanged split rows, corroborate each fragment
// with the whole literal row and a page relation established independently.
fn bind_unchanged_split_rows(
    left: &SourceIndex, right: &SourceIndex, l: &Doc, r: &Doc,
    pairs: &mut Vec<Pair>, ul: &mut Set<usize>, ur: &mut Set<usize>,
) {
    let (a, b) = (left.units, right.units);
    let mut forward: Vec<Set<usize>> = vec![Set::new(); l.pages.len()];
    let mut backward: Vec<Set<usize>> = vec![Set::new(); r.pages.len()];
    for pair in pairs.iter().filter(|pair| {
        pair.method == "exact-source-text" && pair.a.m.raw == pair.b.m.raw
            && pair.a.split_row_text.is_none() && pair.b.split_row_text.is_none()
            && left.count(&pair.a.m.text) == 1 && right.count(&pair.b.m.text) == 1
    }) {
        forward[pair.a.page()].insert(pair.b.page());
        backward[pair.b.page()].insert(pair.a.page());
    }
    fn rows(units: &[Unit]) -> Map<(usize, &str, &str), Vec<usize>> {
        let mut index: Map<_, Vec<usize>> = Map::new();
        for (i, unit) in units.iter().enumerate() {
            crate::checkpoint();
            if let Some(row) = unit.split_row_text.as_deref() {
                index.entry((unit.page(), row, unit.m.raw.as_str())).or_default().push(i);
            }
        }
        index
    }
    let old_rows = rows(a);
    let new_rows = rows(b);
    for (i, unit) in a.iter().enumerate() {
        if ul.contains(&i) || forward[unit.page()].len() != 1 { continue; }
        let Some(row) = unit.split_row_text.as_deref() else { continue; };
        let page = forward[unit.page()][0];
        if backward[page].len() != 1 { continue; }
        let Some(candidates) = new_rows.get(&(page, row, unit.m.raw.as_str())) else { continue; };
        if candidates.len() != 1 { continue; }
        let j = candidates[0];
        let origin = |u: &Unit, d: &Doc| u.m.refs.iter().flatten().next().unwrap().ch(d).origin;
        if !ur.contains(&j) && origin(unit,l) == origin(&b[j],r)
            && old_rows[&(unit.page(), row, unit.m.raw.as_str())].len() == 1
        {
            bind(pairs, ul, ur, a, b, i, j, "unchanged-row-and-page-sources", None);
        }
    }
}

// Stable, distinct text labels in one column support pairing rows when
// numeric values elsewhere in the same table have exchanged positions.
fn bind_stable_table_rows(
    left: &SourceIndex, right: &SourceIndex, pairs: &mut Vec<Pair>,
    ul: &mut Set<usize>, ur: &mut Set<usize>,
) {
    let (a, b) = (left.units, right.units);
    let mut bindings = vec![];
    for pair in pairs.iter() {
        let (i, j) = (pair.a.order, pair.b.order);
        if pair.a.cells.len() < 2 || pair.a.cells != pair.b.cells
            || left.headers[i].is_some() || right.headers[j].is_some()
        { continue; }
        let old: Vec<_> = (i + 1..a.len()).take_while(|k| left.headers[*k] == Some(i)).collect();
        let new: Vec<_> = (j + 1..b.len()).take_while(|k| right.headers[*k] == Some(j)).collect();
        if old.len() < 2 || old.len() != new.len() { continue; }
        let keys: Set<_> = old.iter().map(|&k| a[k].cells[0].as_str()).collect();
        if keys.len() != old.len() || !old.iter().zip(&new).all(|(&x, &y)| {
            let key = &a[x].cells[0];
            key == &b[y].cells[0] && test(r"\p{L}", key) && !test(r"\p{N}", key)
                && a[x].cells[1..].iter().any(|c| test(r"\p{N}", c))
        }) { continue; }
        bindings.extend(old.into_iter().zip(new));
    }
    for (i, j) in bindings {
        if !ul.contains(&i) && !ur.contains(&j) {
            bind(pairs, ul, ur, a, b, i, j, "stable-row-label-and-columns", None);
        }
    }
}

// Keep each physical occurrence once per connected candidate group, even
// where several left occurrences share the same right candidates.
fn ambiguous_groups(
    left: &[usize], right: &Set<usize>, scored: &[(usize, usize, f64)],
    by_left: &[Vec<usize>], by_right: &[Vec<usize>],
) -> Vec<(Set<usize>, Set<usize>)> {
    let eligible: Set<_> = left.iter().copied().collect();
    let mut seen = Set::new();
    let mut groups = vec![];
    for &root in left {
        if !seen.insert(root) { continue; }
        let mut pending = vec![root];
        let mut a = Set::new();
        let mut b = Set::new();
        while let Some(i) = pending.pop() {
            crate::checkpoint();
            a.insert(i);
            for &edge in &by_left[i] {
                let j = scored[edge].1;
                if right.contains(&j) && b.insert(j) {
                    for &peer in &by_right[j] {
                        let k = scored[peer].0;
                        if eligible.contains(&k) && seen.insert(k) {
                            pending.push(k);
                        }
                    }
                }
            }
        }
        if !b.is_empty() { groups.push((a, b)); }
    }
    groups
}
// When a wide-gap multi-column row stayed together on one side only because an
// adjacent aligned row landed on the same page, while the peer document split
// that column layout into separate spans (e.g. across a page break) and has no
// multi-cell counterpart for the row, keep the representation symmetric by
// splitting the row into its constituent column spans before indexing.
fn reconcile_separated_columns(a: &mut Vec<Unit>, l: &Doc, b: &mut Vec<Unit>, r: &Doc) {
    #[derive(Clone, Copy, PartialEq)]
    struct OrdF64(f64);
    impl Eq for OrdF64 {}
    impl PartialOrd for OrdF64 {
        fn partial_cmp(&self, other: &Self) -> Option<std::cmp::Ordering> {
            Some(self.cmp(other))
        }
    }
    impl Ord for OrdF64 {
        fn cmp(&self, other: &Self) -> std::cmp::Ordering {
            self.0.total_cmp(&other.0)
        }
    }

    enum RowKind {
        Multi(usize),
        Split(Range<usize>),
        Single(usize),
    }

    struct RowRecord<'a> {
        kind: RowKind,
        page: usize,
        size: f64,
        cells: Vec<&'a str>,
        origins: Vec<f64>,
        row_text: String,
    }

    impl RowRecord<'_> {
        fn mark_units(&self, mask: &mut [bool]) {
            match &self.kind {
                RowKind::Multi(idx) | RowKind::Single(idx) => mask[*idx] = true,
                RowKind::Split(range) => {
                    for k in range.clone() {
                        mask[k] = true;
                    }
                }
            }
        }
    }

    fn build_row_records<'a>(units: &'a [Unit], doc: &Doc) -> Vec<RowRecord<'a>> {
        let first_ch = |u: &Unit| u.m.refs.iter().flatten().next().unwrap().ch(doc);
        let mut records = Vec::with_capacity(units.len());
        let mut idx = 0;
        while idx < units.len() {
            crate::checkpoint();
            let u = &units[idx];
            if u.cells.len() >= 2 {
                let ch = first_ch(u);
                records.push(RowRecord {
                    kind: RowKind::Multi(idx),
                    page: u.page(),
                    size: ch.size,
                    cells: u.cells.iter().map(String::as_str).collect(),
                    origins: u.spans.iter().map(|s| s[0]).collect(),
                    row_text: words(&u.m.raw),
                });
                idx += 1;
                continue;
            }
            if u.cells.len() == 1 && u.split_row_text.is_some() {
                let y0 = first_ch(u).origin[1];
                let mut max_size = first_ch(u).size;
                let mut end = idx + 1;
                while end < units.len() {
                    let next = &units[end];
                    if next.cells.len() != 1
                        || next.page() != u.page()
                        || next.split_row_text != u.split_row_text
                        || next.spans[0][0] <= units[end - 1].spans[0][0]
                    {
                        break;
                    }
                    let ch = first_ch(next);
                    if (ch.origin[1] - y0).abs() > 2.0 {
                        break;
                    }
                    max_size = max_size.max(ch.size);
                    end += 1;
                }
                if end - idx >= 2 {
                    let cells: Vec<&'a str> =
                        (idx..end).map(|k| units[k].cells[0].as_str()).collect();
                    let origins: Vec<f64> =
                        (idx..end).map(|k| units[k].spans[0][0]).collect();
                    let row_text = (idx..end)
                        .map(|k| words(&units[k].m.raw))
                        .filter(|s| !s.is_empty())
                        .collect::<Vec<_>>()
                        .join(" ");
                    records.push(RowRecord {
                        kind: RowKind::Split(idx..end),
                        page: u.page(),
                        size: max_size,
                        cells,
                        origins,
                        row_text,
                    });
                    idx = end;
                    continue;
                }
            }
            let ch = first_ch(u);
            records.push(RowRecord {
                kind: RowKind::Single(idx),
                page: u.page(),
                size: ch.size,
                cells: vec![u.cells.first().map_or("", String::as_str)],
                origins: vec![u.spans[0][0]],
                row_text: words(&u.m.raw),
            });
            idx += 1;
        }
        records
    }

    fn record_neighbor<'a>(
        records: &'a [RowRecord<'a>],
        idx: usize,
        delta: isize,
    ) -> Option<&'a str> {
        idx.checked_add_signed(delta)
            .and_then(|k| records.get(k))
            .map(|r| r.row_text.as_str())
            .filter(|s| !s.is_empty())
    }

    fn neighbor_text(units: &[Unit], idx: usize, delta: isize) -> Option<&str> {
        idx.checked_add_signed(delta)
            .and_then(|k| units.get(k))
            .map(|u| trim(&u.m.text))
    }

    fn pop_peer_with_min_score(
        queue: &mut std::collections::VecDeque<usize>,
        a: &[Unit],
        i: usize,
        b: &[Unit],
        min_score: u8,
    ) -> Option<usize> {
        if min_score == 0 {
            return queue.pop_front();
        }
        let prev_a = neighbor_text(a, i, -1);
        let next_a = neighbor_text(a, i, 1);
        let mut best_pos: Option<usize> = None;
        let mut best_score = min_score - 1;
        for (pos, &cand_j) in queue.iter().take(8).enumerate() {
            let score = u8::from(prev_a.is_some() && prev_a == neighbor_text(b, cand_j, -1))
                + u8::from(next_a.is_some() && next_a == neighbor_text(b, cand_j, 1));
            if score > best_score {
                best_score = score;
                best_pos = Some(pos);
                if score == 2 {
                    break;
                }
            }
        }
        best_pos.and_then(|pos| queue.remove(pos))
    }

    fn cell_word_overlap(c1: &str, c2: &str) -> usize {
        let norm_tokens = |s: &str| -> Set<String> {
            s.split(ws)
                .map(|t| {
                    t.trim_matches(['.', ',', ';', ':', '(', ')', '[', ']', '"', '“', '”'])
                        .to_ascii_lowercase()
                })
                .filter(|t| !t.is_empty())
                .collect()
        };
        let w1 = norm_tokens(c1);
        if w1.is_empty() {
            return 0;
        }
        let w2 = norm_tokens(c2);
        w1.intersection(&w2).count()
    }

    // Evaluate whole-row (`Multi <-> Multi`) and split-field (`Multi <-> Split`,
    // `Split <-> Multi`, `Split <-> Split`) correspondences in a single candidate
    // pool carrying each record's complete cells, column origins, and neighboring
    // row context before deciding whether any `separated_columns` row splits.
    #[allow(clippy::too_many_arguments)]
    fn match_aligned_row_records<'a>(
        records_a: &'a [RowRecord<'a>],
        records_b: &'a [RowRecord<'a>],
        keep_whole_a: &mut [bool],
        keep_whole_b: &mut [bool],
        must_split_a: &mut [bool],
        must_split_b: &mut [bool],
        unit_paired_a: &mut [bool],
        unit_paired_b: &mut [bool],
    ) {
        type CellIdx<'a> = Map<(usize, usize, &'a str), (f64, Vec<(f64, f64, usize)>)>;
        type NeighborCellIdx<'a> =
            Map<(usize, usize, &'a str, isize, &'a str), (f64, Vec<(f64, f64, usize)>)>;
        type ExactCellsIdx<'a> = Map<Vec<&'a str>, (f64, Vec<(f64, f64, usize)>)>;

        fn build_record_indices<'a>(
            records: &'a [RowRecord<'a>],
        ) -> (
            CellIdx<'a>,
            NeighborCellIdx<'a>,
            ExactCellsIdx<'a>,
            Map<(usize, usize, &'a str), usize>,
            Map<&'a str, Vec<f64>>,
            Set<&'a str>,
        ) {
            let mut by_cell: CellIdx<'a> = Map::new();
            let mut by_neighbor: NeighborCellIdx<'a> = Map::new();
            let mut by_exact: ExactCellsIdx<'a> = Map::new();
            let mut cell_counts: Map<(usize, usize, &'a str), usize> = Map::new();
            let mut single_xs: Map<&'a str, Vec<f64>> = Map::new();
            let mut row_texts: Set<&'a str> = Set::new();
            for (r_idx, rec) in records.iter().enumerate() {
                crate::checkpoint();
                if !rec.row_text.is_empty() {
                    row_texts.insert(rec.row_text.as_str());
                }
                if matches!(rec.kind, RowKind::Single(_)) {
                    if !rec.row_text.is_empty() {
                        single_xs
                            .entry(rec.row_text.as_str())
                            .or_default()
                            .push(rec.origins[0]);
                    }
                    continue;
                }
                if rec.cells.len() < 2 {
                    continue;
                }
                let x0 = rec.origins[0];
                let exact_entry = by_exact
                    .entry(rec.cells.clone())
                    .or_insert_with(|| (0.0, Vec::new()));
                exact_entry.0 = exact_entry.0.max(rec.size);
                exact_entry.1.push((x0, rec.size, r_idx));
                for (k, &cell) in rec.cells.iter().enumerate() {
                    if cell.is_empty() {
                        continue;
                    }
                    *cell_counts.entry((rec.cells.len(), k, cell)).or_default() += 1;
                    let entry = by_cell
                        .entry((rec.cells.len(), k, cell))
                        .or_insert_with(|| (0.0, Vec::new()));
                    entry.0 = entry.0.max(rec.size);
                    entry.1.push((x0, rec.size, r_idx));
                    for delta in [-1isize, 1] {
                        if let Some(nb) = record_neighbor(records, r_idx, delta) {
                            let nb_entry = by_neighbor
                                .entry((rec.cells.len(), k, cell, delta, nb))
                                .or_insert_with(|| (0.0, Vec::new()));
                            nb_entry.0 = nb_entry.0.max(rec.size);
                            nb_entry.1.push((x0, rec.size, r_idx));
                        }
                    }
                }
            }
            for (_, list) in by_cell.values_mut() {
                list.sort_unstable_by(|x, y| x.0.total_cmp(&y.0).then_with(|| x.2.cmp(&y.2)));
            }
            for (_, list) in by_neighbor.values_mut() {
                list.sort_unstable_by(|x, y| x.0.total_cmp(&y.0).then_with(|| x.2.cmp(&y.2)));
            }
            for (_, list) in by_exact.values_mut() {
                list.sort_unstable_by(|x, y| x.0.total_cmp(&y.0).then_with(|| x.2.cmp(&y.2)));
            }
            for xs in single_xs.values_mut() {
                xs.sort_unstable_by(f64::total_cmp);
                xs.dedup();
            }
            (
                by_cell,
                by_neighbor,
                by_exact,
                cell_counts,
                single_xs,
                row_texts,
            )
        }

        #[allow(clippy::too_many_arguments)]
        fn collect_record_probes<'a>(
            src: &'a [RowRecord<'a>],
            dst_len: usize,
            dst_by_cell: &CellIdx<'a>,
            dst_by_neighbor: &NeighborCellIdx<'a>,
            dst_by_exact: &ExactCellsIdx<'a>,
            flip: bool,
            seen_pairs: &mut Set<(usize, usize)>,
        ) {
            let src_len = src.len().max(1);
            let push_window = |list: &[(f64, f64, usize)],
                               x0: f64,
                               size_u: f64,
                               max_sz: f64,
                               target_pos: usize,
                               cap: usize,
                               i: usize,
                               seen: &mut Set<(usize, usize)>| {
                let bound = size_u.max(max_sz);
                let lo = list.partition_point(|&(bx, _, _)| bx < x0 - bound);
                let hi = list.partition_point(|&(bx, _, _)| bx <= x0 + bound);
                let slice = &list[lo..hi];
                if slice.len() <= cap {
                    for &(_, _, j) in slice {
                        seen.insert(if flip { (j, i) } else { (i, j) });
                    }
                } else {
                    let half = cap / 2;
                    let center = slice.partition_point(|&(_, _, j)| j < target_pos);
                    let win_start = center.saturating_sub(half);
                    let win_end = (win_start + cap).min(slice.len());
                    let win_start = win_end.saturating_sub(cap);
                    for &(_, _, j) in &slice[win_start..win_end] {
                        seen.insert(if flip { (j, i) } else { (i, j) });
                    }
                }
            };
            for (i, rec) in src.iter().enumerate() {
                crate::checkpoint();
                if matches!(rec.kind, RowKind::Single(_)) || rec.cells.len() < 2 {
                    continue;
                }
                let x0 = rec.origins[0];
                let target_pos = i.saturating_mul(dst_len) / src_len;
                if let Some((max_sz, list)) = dst_by_exact.get(&rec.cells) {
                    push_window(list, x0, rec.size, *max_sz, target_pos, 16, i, seen_pairs);
                }
                for (k, &cell) in rec.cells.iter().enumerate() {
                    if cell.is_empty() {
                        continue;
                    }
                    if let Some((max_sz, list)) = dst_by_cell.get(&(rec.cells.len(), k, cell)) {
                        push_window(list, x0, rec.size, *max_sz, target_pos, 16, i, seen_pairs);
                    }
                    for delta in [-1isize, 1] {
                        if let Some(nb) = record_neighbor(src, i, delta)
                            && let Some((max_sz, list)) =
                                dst_by_neighbor.get(&(rec.cells.len(), k, cell, delta, nb))
                        {
                            push_window(list, x0, rec.size, *max_sz, target_pos, 8, i, seen_pairs);
                        }
                    }
                }
            }
        }

        let (a_by_cell, a_by_nb, a_by_exact, a_counts, a_single_xs, a_texts) =
            build_record_indices(records_a);
        let (b_by_cell, b_by_nb, b_by_exact, b_counts, b_single_xs, b_texts) =
            build_record_indices(records_b);
        if a_by_cell.is_empty() || b_by_cell.is_empty() {
            return;
        }
        let has_single_at = |map: &Map<&str, Vec<f64>>, cell: &str, x: f64, tol: f64| -> bool {
            map.get(cell).is_some_and(|xs| {
                let start = xs.partition_point(|&sx| sx < x - tol);
                xs.get(start).is_some_and(|&sx| sx <= x + tol)
            })
        };

        let mut seen_pairs: Set<(usize, usize)> = Set::new();
        collect_record_probes(
            records_a,
            records_b.len(),
            &b_by_cell,
            &b_by_nb,
            &b_by_exact,
            false,
            &mut seen_pairs,
        );
        collect_record_probes(
            records_b,
            records_a.len(),
            &a_by_cell,
            &a_by_nb,
            &a_by_exact,
            true,
            &mut seen_pairs,
        );

        type Rank = (u8, u8, u8, usize, usize);
        struct Candidate {
            rank: Rank,
            all_equal: bool,
            same_repr: bool,
            page_diff: usize,
            pos_sum: usize,
            ra_idx: usize,
            rb_idx: usize,
        }
        let mut candidates: Vec<Candidate> = Vec::new();
        for (ra_idx, rb_idx) in seen_pairs {
            crate::checkpoint();
            let (ra, rb) = (&records_a[ra_idx], &records_b[rb_idx]);
            if ra.cells.len() != rb.cells.len() || ra.cells.len() < 2 {
                continue;
            }
            let tol = ra.size.max(rb.size);
            if !ra
                .origins
                .iter()
                .zip(&rb.origins)
                .all(|(xa, xb)| (xa - xb).abs() <= tol)
            {
                continue;
            }
            let mut exact_shared_cells = 0usize;
            let mut other_word_overlap = 0usize;
            let mut repeated_shared_cell = false;
            for c in 0..ra.cells.len() {
                if !ra.cells[c].is_empty() && ra.cells[c] == rb.cells[c] {
                    exact_shared_cells += 1;
                    if !repeated_shared_cell
                        && (a_counts
                            .get(&(ra.cells.len(), c, ra.cells[c]))
                            .copied()
                            .unwrap_or(0)
                            > 1
                            || b_counts
                                .get(&(rb.cells.len(), c, rb.cells[c]))
                                .copied()
                                .unwrap_or(0)
                                > 1
                            || has_single_at(&a_single_xs, ra.cells[c], rb.origins[c], tol)
                            || has_single_at(&b_single_xs, rb.cells[c], ra.origins[c], tol))
                    {
                        repeated_shared_cell = true;
                    }
                } else {
                    other_word_overlap += cell_word_overlap(ra.cells[c], rb.cells[c]);
                }
            }
            if exact_shared_cells == 0 {
                continue;
            }
            let all_equal = ra.cells == rb.cells;
            let prev_a = record_neighbor(records_a, ra_idx, -1);
            let prev_b = record_neighbor(records_b, rb_idx, -1);
            let next_a = record_neighbor(records_a, ra_idx, 1);
            let next_b = record_neighbor(records_b, rb_idx, 1);
            let neighbor_hits =
                u8::from(prev_a.is_some() && prev_a == prev_b)
                    + u8::from(next_a.is_some() && next_a == next_b);

            // Shared currency/amount words can surface candidates, but when a
            // shared cell repeats across multiple field records, establishing an
            // edited field correspondence requires local context support, and an
            // identical-value pairing across distinct preserved local contexts
            // cannot override each section's own field correspondence.
            if !all_equal && repeated_shared_cell && neighbor_hits == 0 {
                continue;
            }
            if all_equal
                && repeated_shared_cell
                && neighbor_hits == 0
                && let (Some(pa), Some(pb)) = (prev_a, prev_b)
                && pa != pb
                && b_texts.contains(pa)
                && a_texts.contains(pb)
            {
                continue;
            }

            let same_repr = matches!(
                (&ra.kind, &rb.kind),
                (RowKind::Multi(_), RowKind::Multi(_)) | (RowKind::Split(_), RowKind::Split(_))
            );
            let rank: Rank = (
                u8::from(all_equal && neighbor_hits > 0),
                neighbor_hits,
                u8::from(all_equal),
                exact_shared_cells,
                other_word_overlap,
            );
            candidates.push(Candidate {
                rank,
                all_equal,
                same_repr,
                page_diff: ra.page.abs_diff(rb.page),
                pos_sum: ra_idx + rb_idx,
                ra_idx,
                rb_idx,
            });
        }

        candidates.sort_unstable_by(|x, y| {
            y.rank
                .cmp(&x.rank)
                .then_with(|| y.same_repr.cmp(&x.same_repr))
                .then_with(|| x.page_diff.cmp(&y.page_diff))
                .then_with(|| x.pos_sum.cmp(&y.pos_sum))
                .then_with(|| x.ra_idx.min(x.rb_idx).cmp(&y.ra_idx.min(y.rb_idx)))
        });

        let mut by_ra: Vec<Vec<usize>> = vec![Vec::new(); records_a.len()];
        let mut by_rb: Vec<Vec<usize>> = vec![Vec::new(); records_b.len()];
        for (c_idx, cand) in candidates.iter().enumerate() {
            by_ra[cand.ra_idx].push(c_idx);
            by_rb[cand.rb_idx].push(c_idx);
        }
        let mut used_ra = vec![false; records_a.len()];
        let mut used_rb = vec![false; records_b.len()];
        for (c_idx, cand) in candidates.iter().enumerate() {
            if used_ra[cand.ra_idx] || used_rb[cand.rb_idx] {
                continue;
            }
            if !cand.all_equal {
                let tied = by_ra[cand.ra_idx]
                    .iter()
                    .chain(&by_rb[cand.rb_idx])
                    .any(|&other_idx| {
                        other_idx != c_idx && {
                            let other = &candidates[other_idx];
                            other.rank == cand.rank
                                && !used_ra[other.ra_idx]
                                && !used_rb[other.rb_idx]
                        }
                    });
                if tied {
                    continue;
                }
            }
            used_ra[cand.ra_idx] = true;
            used_rb[cand.rb_idx] = true;
            let ra = &records_a[cand.ra_idx];
            let rb = &records_b[cand.rb_idx];
            ra.mark_units(unit_paired_a);
            rb.mark_units(unit_paired_b);
            match (&ra.kind, &rb.kind) {
                (RowKind::Multi(i), RowKind::Multi(j)) => {
                    keep_whole_a[*i] = true;
                    keep_whole_b[*j] = true;
                }
                (RowKind::Multi(i), RowKind::Split(_)) => {
                    must_split_a[*i] = true;
                }
                (RowKind::Split(_), RowKind::Multi(j)) => {
                    must_split_b[*j] = true;
                }
                _ => {}
            }
        }
    }

    fn match_remaining_identical_single(
        a: &[Unit],
        l: &Doc,
        paired_a: &[bool],
        b: &[Unit],
        r: &Doc,
        paired_b: &[bool],
    ) -> (Vec<bool>, Vec<bool>) {
        use std::collections::{BTreeMap, VecDeque};
        let mut matched_a = paired_a.to_vec();
        let mut matched_b = paired_b.to_vec();
        let mut by_words: Map<String, (f64, BTreeMap<OrdF64, (f64, VecDeque<usize>)>)> = Map::new();
        for (j, v) in b.iter().enumerate() {
            crate::checkpoint();
            if matched_b[j] || v.cells.len() != 1 {
                continue;
            }
            let text = words(&v.m.raw);
            if text.is_empty() {
                continue;
            }
            let size_b = v.m.refs.iter().flatten().next().unwrap().ch(r).size;
            let x0 = v.spans[0][0];
            let (max_size, tree) = by_words.entry(text).or_insert_with(|| (0.0, BTreeMap::new()));
            *max_size = max_size.max(size_b);
            let (g_size, queue) = tree
                .entry(OrdF64(x0))
                .or_insert_with(|| (size_b, VecDeque::new()));
            *g_size = g_size.max(size_b);
            queue.push_back(j);
        }
        for min_score in [2u8, 1, 0] {
            for (i, u) in a.iter().enumerate() {
                crate::checkpoint();
                if matched_a[i] || u.cells.len() != 1 {
                    continue;
                }
                let text = words(&u.m.raw);
                if text.is_empty() {
                    continue;
                }
                let Some((max_b_size, tree)) = by_words.get_mut(&text) else {
                    continue;
                };
                let size_a = u.m.refs.iter().flatten().next().unwrap().ch(l).size;
                let bound = size_a.max(*max_b_size);
                let x0 = u.spans[0][0];
                let mut chosen: Option<(OrdF64, usize)> = None;
                for (&k_x0, (g_size, queue)) in
                    tree.range_mut(OrdF64(x0 - bound)..=OrdF64(x0 + bound))
                {
                    crate::checkpoint();
                    if !queue.is_empty() && (x0 - k_x0.0).abs() <= size_a.max(*g_size) {
                        if let Some(j) = pop_peer_with_min_score(queue, a, i, b, min_score) {
                            chosen = Some((k_x0, j));
                            break;
                        }
                    }
                }
                if let Some((k_x0, j)) = chosen {
                    if tree.get(&k_x0).is_some_and(|(_, q)| q.is_empty()) {
                        tree.remove(&k_x0);
                    }
                    matched_a[i] = true;
                    matched_b[j] = true;
                }
            }
        }
        (matched_a, matched_b)
    }

    fn split_against_peer(
        units: &[Unit],
        keep_whole_self: &[bool],
        must_split_self: &[bool],
        doc: &Doc,
        peer: &[Unit],
        paired_peer: &[bool],
    ) -> Option<Vec<Unit>> {
        if !units.iter().enumerate().any(|(i, u)| {
            !keep_whole_self[i]
                && (must_split_self[i] || (u.separated_columns && u.cells.len() >= 2))
        }) {
            return None;
        }
        let mut split_siblings: Map<Vec<&str>, Vec<(f64, Vec<f64>)>> = Map::new();
        for (idx, u) in units.iter().enumerate() {
            if must_split_self[idx] && u.separated_columns && u.cells.len() >= 2 {
                let sz = u.m.refs.iter().flatten().next().unwrap().ch(doc).size;
                let key: Vec<&str> = u.cells.iter().map(String::as_str).collect();
                let orig: Vec<f64> = u.spans.iter().map(|s| s[0]).collect();
                split_siblings.entry(key).or_default().push((sz, orig));
            }
        }
        let mut seen_multi: Set<(usize, usize, &str, Vec<u64>)> = Set::new();
        let mut multi_by_cell: Map<(usize, usize, &str), Vec<Vec<f64>>> = Map::new();
        let mut single_by_words: Map<String, Vec<f64>> = Map::new();
        for (j, v) in peer.iter().enumerate() {
            crate::checkpoint();
            if paired_peer[j] {
                continue;
            }
            if v.cells.len() >= 2 {
                let origins: Vec<f64> = v.spans.iter().map(|s| s[0]).collect();
                let bits: Vec<u64> = origins.iter().map(|x| x.to_bits()).collect();
                for (k, cell) in v.cells.iter().enumerate() {
                    if seen_multi.insert((v.cells.len(), k, cell.as_str(), bits.clone())) {
                        multi_by_cell
                            .entry((v.cells.len(), k, cell.as_str()))
                            .or_default()
                            .push(origins.clone());
                    }
                }
            } else if v.cells.len() == 1 {
                let text = words(&v.m.raw);
                if !text.is_empty() {
                    single_by_words
                        .entry(text)
                        .or_default()
                        .push(v.spans[0][0]);
                }
            }
        }
        for list in multi_by_cell.values_mut() {
            list.sort_unstable_by(|a, b| a[0].total_cmp(&b[0]));
        }
        for xs in single_by_words.values_mut() {
            xs.sort_unstable_by(f64::total_cmp);
            xs.dedup();
        }

        let mut changed = false;
        let mut out = Vec::with_capacity(units.len());
        for (idx, u) in units.iter().enumerate() {
            crate::checkpoint();
            if !keep_whole_self[idx] && u.separated_columns && u.cells.len() >= 2 {
                let size = u.m.refs.iter().flatten().next().unwrap().ch(doc).size;
                let matches_split_sibling = !must_split_self[idx] && {
                    let key: Vec<&str> = u.cells.iter().map(String::as_str).collect();
                    split_siblings.get(&key).is_some_and(|list| {
                        list.iter().any(|(sib_sz, orig)| {
                            let tol = size.max(*sib_sz);
                            u.spans
                                .iter()
                                .zip(orig)
                                .all(|(sa, &xb)| (sa[0] - xb).abs() <= tol)
                        })
                    })
                };
                let should_split = if must_split_self[idx] || matches_split_sibling {
                    true
                } else {
                    let min_x0 = u.spans[0][0] - size;
                    let max_x0 = u.spans[0][0] + size;
                    let has_unmatched_multi_peer =
                        u.cells.iter().enumerate().any(|(k, cell)| {
                            let Some(list) = multi_by_cell.get(&(u.cells.len(), k, cell.as_str()))
                            else {
                                return false;
                            };
                            let start = list.partition_point(|orig| orig[0] < min_x0);
                            list[start..]
                                .iter()
                                .take_while(|orig| orig[0] <= max_x0)
                                .any(|orig| {
                                    crate::checkpoint();
                                    u.spans
                                        .iter()
                                        .zip(orig)
                                        .all(|(sa, &xb)| (sa[0] - xb).abs() <= size)
                                })
                        });
                    let mut non_empty_cells = 0usize;
                    let mut single_matched_cells = 0usize;
                    for k in 0..u.cells.len() {
                        if u.cells[k].is_empty() {
                            continue;
                        }
                        non_empty_cells += 1;
                        let has_single = single_by_words.get(&u.cells[k]).is_some_and(|xs| {
                            let start = xs.partition_point(|&x| x < u.spans[k][0] - size);
                            xs.get(start).is_some_and(|&x| x <= u.spans[k][0] + size)
                        });
                        if has_single {
                            single_matched_cells += 1;
                        }
                    }
                    let any_cell_has_single_peer = single_matched_cells > 0;
                    let all_cells_have_single_peer =
                        non_empty_cells > 0 && single_matched_cells == non_empty_cells;
                    all_cells_have_single_peer
                        || (!has_unmatched_multi_peer && any_cell_has_single_peer)
                };
                if should_split {
                    changed = true;
                    let row_words = words(&u.m.raw);
                    out.extend(
                        (0..u.cells.len())
                            .map(|k| {
                                let mut cell = cell_unit(u, k, doc);
                                cell.split_row_text = Some(row_words.clone());
                                cell.separated_columns = false;
                                cell
                            })
                            .filter(|cell| !trim(&cell.m.raw).is_empty()),
                    );
                    continue;
                }
            }
            out.push(u.clone());
        }
        if !changed {
            return None;
        }
        for (i, u) in out.iter_mut().enumerate() {
            u.id = format!("u{i}");
            u.order = i;
        }
        Some(out)
    }

    if !a.iter().any(|u| u.separated_columns && u.cells.len() >= 2)
        && !b.iter().any(|u| u.separated_columns && u.cells.len() >= 2)
    {
        return;
    }
    let records_a = build_row_records(a, l);
    let records_b = build_row_records(b, r);
    let mut keep_whole_a = vec![false; a.len()];
    let mut keep_whole_b = vec![false; b.len()];
    let mut must_split_a = vec![false; a.len()];
    let mut must_split_b = vec![false; b.len()];
    let mut unit_paired_a = vec![false; a.len()];
    let mut unit_paired_b = vec![false; b.len()];
    match_aligned_row_records(
        &records_a,
        &records_b,
        &mut keep_whole_a,
        &mut keep_whole_b,
        &mut must_split_a,
        &mut must_split_b,
        &mut unit_paired_a,
        &mut unit_paired_b,
    );
    let (paired_a, paired_b) =
        match_remaining_identical_single(a, l, &unit_paired_a, b, r, &unit_paired_b);
    let next_a = split_against_peer(a, &keep_whole_a, &must_split_a, l, b, &paired_b);
    let next_b = split_against_peer(b, &keep_whole_b, &must_split_b, r, a, &paired_a);
    if let Some(updated) = next_a {
        *a = updated;
    }
    if let Some(updated) = next_b {
        *b = updated;
    }
}

pub fn compare(l: &Doc, r: &Doc, p: &V, budget: &V) -> Result<V, String> {
    if l.meta["extractor"] != r.meta["extractor"] {
        return Err("Both documents must use the same engine, version and options".into());
    }
    crate::notify(0);
    let snapshots = [l.snapshot(), r.snapshot()];
    let mut coverage = vec![];
    for (side, d) in [("left", l), ("right", r)] {
        for page in &d.pages {
            for v in &page.issues {
                let mut v = v.clone();
                v["side"] = json!(side);
                coverage.push(v)
            }
        }
        coverage.extend(language_gaps(d, side));
    }
    crate::notify(1);
    let mut a = structure(l);
    let mut b = structure(r);
    if snapshots[0] != snapshots[1] {
        reconcile_separated_columns(&mut a, l, &mut b, r);
    }
    coverage.extend(structure_gaps(&a, l, "left"));
    coverage.extend(structure_gaps(&b, r, "right"));
    let mut pairs = vec![];
    let mut ul = Set::new();
    let mut ur = Set::new();
    let mut un = vec![];
    crate::notify(2);
    let candidate_limit = n(&budget["candidates"]) as u64;
    let token_limit = n(&budget["tokenProducts"]) as u64;
    let has_tokens = |us: &[Unit]| us.iter().any(|u| !tokenize(&u.m.text).is_empty());
    if candidate_limit == 0 || (token_limit == 0 && has_tokens(&a) && has_tokens(&b)) {
        un.push(issue("budget","Matching is disabled by the configured work budget; these source regions have not been compared",&a,&b,l,r));
        crate::notify(3);
        crate::notify(4);
        return Ok(finish(
            l,
            r,
            p,
            budget,
            snapshots,
            coverage,
            un,
            vec![],
            vec![],
            0,
            0,
        ));
    }
    if snapshots[0] == snapshots[1] {
        let alignment = a.iter().map(|unit| {
            let first = unit.m.refs.iter().flatten().next().unwrap();
            let y = first.ch(l).origin[1];
            json!({"leftPage":first.p,"leftY":y,"rightPage":first.p,"rightY":y})
        }).collect();
        crate::notify(3);
        crate::notify(4);
        return Ok(finish(l, r, p, budget, snapshots, coverage, un, vec![], alignment, 0, 0));
    }
    let mut candidates = 0u64;
    let mut products = 0u64;
    let mut exhausted = false;
    let left_boundaries = reflow_boundaries(&a, l);
    let right_boundaries = reflow_boundaries(&b, r);
    let left_running = pagination::direct_running_units(&a, &left_boundaries, l);
    let right_running = pagination::direct_running_units(&b, &right_boundaries, r);
    let left = SourceIndex::new(&a, l, &left_running);
    let right = SourceIndex::new(&b, r, &right_running);
    let mut paginated = [Set::new(), Set::new()];
    let mut crossings = Vec::new();
    if let Some(plan) = pagination::plan(
        [&left, &right],
        [&left_boundaries, &right_boundaries],
        [l, r],
        &mut candidates,
        candidate_limit,
        &mut products,
        token_limit,
    ) {
        for [old, new] in plan.uncertain {
            let aa: Vec<_> = old.iter().map(|span| pagination::passage(&a, span)).collect();
            let bb: Vec<_> = new.iter().map(|span| pagination::passage(&b, span)).collect();
            let mut message = "The same nearby clauses support competing cross-page passages. Candidate source locations are retained.".to_owned();
            let disjoint = |spans: &[Vec<usize>]| {
                let mut units = Set::new();
                spans.iter().flatten().all(|i| units.insert(*i))
            };
            let first = words(&aa[0].m.raw);
            if aa.len() != bb.len() && disjoint(&old) && disjoint(&new)
                && aa.iter().chain(&bb).all(|u| words(&u.m.raw) == first)
            {
                message.push_str(&format!(" Occurrences in these sources: baseline {}, revised {}.", aa.len(), bb.len()));
            }
            un.push(issue("ambiguous_match", &message, &aa, &bb, l, r));
            paginated[0].extend(old.iter().flatten().copied());
            paginated[1].extend(new.iter().flatten().copied());
            ul.extend(old.into_iter().flatten());
            ur.extend(new.into_iter().flatten());
        }
        for crossing in plan.confirmed {
            let [old, new] = &crossing.spans;
            let index = pairs.len();
            pairs.push(Pair {
                a: pagination::passage(&a, old),
                b: pagination::passage(&b, new),
                spans: None,
                method: PAGINATION,
                score: None,
            });
            paginated[0].extend(old.iter().copied());
            paginated[1].extend(new.iter().copied());
            ul.extend(old.iter().copied());
            ur.extend(new.iter().copied());
            crossings.push((index, crossing));
        }
        for [i, j] in plan.page_rows {
            if !ul.contains(&i) && !ur.contains(&j) {
                bind(&mut pairs, &mut ul, &mut ur, &a, &b, i, j, PAGE_ROW, None);
            }
        }
    } else {
        exhausted = true;
    }
    // Reflow: compare small consecutive groups from the remaining source.
    // This is exact text equivalence only, with raw whitespace retained in ops.
    {
        let left_text = WindowText::from_raw(a.iter().map(|u| u.m.raw.as_str()));
        let right_text = WindowText::from_raw(b.iter().map(|u| u.m.raw.as_str()));
        let plan = ReflowPlan::new([&left, &right], [&left_text, &right_text],
            [&left_boundaries, &right_boundaries], [&ul, &ur]);
        // Reserve competing source spans together. Later one-row matching and
        // scrolling must not turn their fragments back into established pairs.
        for [old, new] in plan.uncertain {
            let old_units: Vec<_> = old.iter().map(|span| joined(&a[span.clone()])).collect();
            let new_units: Vec<_> = new.iter().map(|span| joined(&b[span.clone()])).collect();
            un.push(issue("ambiguous_match", "Repeated or overlapping passages have multiple possible line-wrap correspondences. Both sets of source locations are retained.",
                &old_units, &new_units, l, r));
            ul.extend(old.into_iter().flatten());
            ur.extend(new.into_iter().flatten());
        }
        for [old, new] in plan.confirmed {
            if candidates >= candidate_limit {
                exhausted = true;
                break;
            }
            candidates += 1;
            let method = if old.len() == 1 && new.len() == 1 { "exact-source-text" } else { "exact-text-reflow" };
            pairs.push(Pair {
                a: joined(&a[old.clone()]),
                b: joined(&b[new.clone()]),
                spans: Some([[old.start, old.end], [new.start, new.end]]),
                method,
                score: None,
            });
            ul.extend(old);
            ur.extend(new);
        }
    }
    // Exact rows may move as a whole; labels repeated under different local
    // blocks cannot exchange values by using global text equality.
    for i in 0..a.len() {
        if ul.contains(&i) {
            continue;
        }
        crate::checkpoint();
        let Some(positions) = right.by_text.get(trim(&a[i].m.text)) else {
            continue;
        };
        let unique = label(&a[i]).is_none()
            && !test(r"\p{N}", &a[i].m.text)
            && left.count(&a[i].m.text) == 1
            && positions.len() == 1;
        if let Some(&j) = positions.iter().find(|&&j| {
            !ur.contains(&j)
                && (a[i].split_row_text.is_none() || left.count(&a[i].m.text) == 1
                    || a[i].m.raw == b[j].m.raw && a[i].split_row_text == b[j].split_row_text
                        && a[i].page() == b[j].page())
                && left.permits_table_pair(i, &right, j)
                && (unique || left.contexts[i] == right.contexts[j])
        }) {
            bind(
                &mut pairs, &mut ul, &mut ur, &a, &b, i, j, "exact-source-text", None,
            );
        }
    }
    bind_unchanged_split_rows(&left, &right, l, r, &mut pairs, &mut ul, &mut ur);
    // Local literal labels are useful without a field-name whitelist.
    for i in 0..a.len() {
        if ul.contains(&i) {
            continue;
        }
        let Some(key) = label(&a[i]) else { continue };
        let key = (key, left.contexts[i]);
        let sole_available = |positions: &[usize], used: &Set<usize>| {
            let mut free = positions.iter().copied().filter(|k| !used.contains(k));
            let first = free.next()?;
            free.next().is_none().then_some(first)
        };
        let j = right.by_label.get(&key)
            .and_then(|js| sole_available(js, &ur));
        if let Some(j) = j.filter(|_| sole_available(&left.by_label[&key], &ul) == Some(i)) {
            bind(
                &mut pairs, &mut ul, &mut ur, &a, &b, i, j,
                "literal-label-and-local-context",
                None,
            );
        }
    }
    let mut diffs = vec![];
    let local_wording = local_layouts(&a, &b, l, r, &pairs, &mut ul, &mut ur, budget, &mut diffs, &mut un);
    bind_stable_table_rows(&left, &right, &mut pairs, &mut ul, &mut ur);
    // Match tables using cell content and header text at the cells' columns.
    // Column names are source text; their spelling has no privileged meaning.
    let mut mappings: Map<(usize, usize), Option<Vec<usize>>> = Map::new();
    let mut shared_cells = |i: usize, j: usize| {
        let map = match (left.headers[i], right.headers[j]) {
            (Some(ha), Some(hb)) => mappings
                .entry((ha, hb))
                .or_insert_with(|| column_mapping(&a, &b, ha, hb))
                .as_ref(),
            _ => None,
        };
        a[i].cells
            .iter()
            .enumerate()
            .filter(|(k, c)| b[j].cells.get(map.map(|m| m[*k]).unwrap_or(*k)) == Some(*c))
            .count()
    };
    for i in 0..a.len() {
        if ul.contains(&i) || a[i].cells.len() < 2 {
            continue;
        }
        let mut candidates = vec![];
        crate::checkpoint();
        for j in 0..b.len() {
            if ur.contains(&j)
                || b[j].cells.len() != a[i].cells.len()
                || !left.permits_table_pair(i, &right, j)
            {
                continue;
            }
            let same = shared_cells(i, j);
            if same > 0 {
                candidates.push((j, same));
            }
        }
        candidates.sort_by_key(|x| std::cmp::Reverse(x.1));
        if let Some(&(j, n)) = candidates.first() {
            let reverse = (0..a.len())
                .filter(|k| {
                    !ul.contains(k)
                        && a[*k].cells.len() == b[j].cells.len()
                        && left.permits_table_pair(*k, &right, j)
                })
                .map(|k| shared_cells(k, j))
                .max()
                .unwrap_or(0);
            if candidates.iter().filter(|x| x.1 == n).count() == 1
                && reverse == n
                && (0..a.len())
                    .filter(|k| {
                        !ul.contains(k)
                            && a[*k].cells.len() == b[j].cells.len()
                            && left.permits_table_pair(*k, &right, j)
                            && shared_cells(*k, j) == n
                    })
                    .count()
                    == 1
            {
                bind(
                    &mut pairs,
                    &mut ul,
                    &mut ur,
                    &a,
                    &b,
                    i,
                    j,
                    "source-cells-and-column-text",
                    None,
                );
            }
        }
    }
    // Unique remaining units between stable source anchors support arbitrary
    // local replacements, including words with no shared tokens. Repeated
    // source rows do not gain an invented identity from their order.
    bind_local_intervals(&left, &right, [l, r], &mut pairs, &mut ul, &mut ur, None);
    let mut scored = vec![];
    let mut scored_by_left = vec![Vec::new(); a.len()];
    let mut scored_by_right = vec![Vec::new(); b.len()];
    let mut first_unscored = None;
    let right_tokens: Vec<_> = b.iter().enumerate()
        .map(|(j, u)| {
            if ur.contains(&j) || exhausted {
                Vec::new()
            } else {
                tokenize(&u.m.text)
            }
        })
        .collect();
    let token_index = TokenIndex::new(&right_tokens);
    for i in 0..a.len() {
        if exhausted {
            break;
        }
        if ul.contains(&i) {
            continue;
        }
        let ta = tokenize(&a[i].m.text);
        for j in token_index.candidates(&ta) {
            if !left.permits_table_pair(i, &right, j) {
                continue;
            }
            crate::checkpoint();
            let tb = &right_tokens[j];
            let work = work_product(ta.len(), tb.len());
            if candidates >= candidate_limit || work > token_limit.saturating_sub(products)
            {
                exhausted = true;
                first_unscored = Some((i, j));
                break;
            }
            candidates += 1;
            products += work;
            let score = token_score(lcs_length(&ta, tb), ta.len(), tb.len());
            if score >= MIN_SCORE {
                scored_by_left[i].push(scored.len());
                scored_by_right[j].push(scored.len());
                scored.push((i, j, score));
            }
        }
    }
    let mut open_left = vec![exhausted; a.len()];
    let mut open_right = vec![exhausted; b.len()];
    let pending = first_unscored.map(|frontier| {
        let tokens: Vec<_> = (frontier.0..a.len()).map(|i| {
            crate::checkpoint();
            if ul.contains(&i) { Vec::new() } else { tokenize(&a[i].m.text) }
        }).collect();
        (frontier, tokens)
    });
    let eligible = |i, j| first_unscored.is_some_and(|frontier| (i, j) >= frontier)
        && left.permits_table_pair(i, &right, j);
    let has_unscored = |i: usize, range: Range<usize>| {
        pending.as_ref().is_some_and(|(frontier, tokens)| {
            i >= frontier.0
                && token_index.any_candidate(&tokens[i - frontier.0], range, |j| eligible(i, j))
        })
    };
    let mut score_order = if let Some(((first_left, _), remaining_tokens)) = &pending {
        // Find unfinished endpoints, including rows that have no scored
        // edge yet. Use the same bound and scope as the scoring pass.
        let first_left = *first_left;
        open_left[..first_left].fill(false);
        for (offset, open) in open_left[first_left..].iter_mut().enumerate() {
            *open = has_unscored(first_left + offset, 0..b.len());
        }
        let remaining = TokenIndex::new(remaining_tokens);
        for (j, tokens) in right_tokens.iter().enumerate() {
            open_right[j] = remaining.any_candidate(tokens, 0..remaining_tokens.len(),
                |offset| eligible(first_left + offset, j));
        }
        completed_score_edges(
            &scored,
            &scored_by_left,
            &scored_by_right,
            &mut open_left,
            &mut open_right,
        )
    } else {
        (0..scored.len()).collect()
    };
    // Independent local bounds may distinguish an otherwise tied wording edit.
    // Only use scores from completed groups, including when the budget stopped us.
    if !local_wording.is_empty() {
        for &edge in &score_order {
            let (i, j, score) = scored[edge];
            if score >= 0.7 && local_wording.contains(&(i, j)) {
                bind(&mut pairs, &mut ul, &mut ur, &a, &b, i, j, "bounded-source-wording", None);
            }
        }
    }
    score_order.sort_by(|&x, &y| {
        let (x, y) = (scored[x], scored[y]);
        y.2.total_cmp(&x.2).then(x.0.cmp(&y.0)).then(x.1.cmp(&y.1))
    });
    for edge in score_order {
        let (i, j, score) = scored[edge];
        if ul.contains(&i) || ur.contains(&j) {
            continue;
        }
        let tied = scored_by_left[i].iter().chain(&scored_by_right[j]).any(|&other| {
            let (ii, jj, ss) = scored[other];
            other != edge && ss == score && !ul.contains(&ii) && !ur.contains(&jj)
        });
        let repeated = left.count(&a[i].m.text) > 1
            || right.count(&b[j].m.text) > 1;
        let ctx = left.contexts[i];
        let anchored_context = ctx == right.contexts[j]
            && !ctx.is_empty()
            && left.count(ctx) == 1
            && right.count(ctx) == 1;
        if !tied && (!repeated || anchored_context) {
            bind(
                &mut pairs,
                &mut ul,
                &mut ur,
                &a,
                &b,
                i,
                j,
                "local-source-token-correspondence",
                Some(score),
            );
        }
    }
    let regions = exhausted.then(|| completed_regions(&pairs, &scored, &open_left, &open_right, has_unscored));
    bind_local_intervals(&left, &right, [l, r], &mut pairs, &mut ul, &mut ur, Some(IntervalScoring {
        completed: regions.as_ref(),
        edges: &scored,
        by_source: [&scored_by_left, &scored_by_right],
    }));

    // In an unfinished interval, still show both sides of fully scored
    // ambiguity. A lone row there may still gain a local counterpart.
    let (al, unfinished_left): (Vec<_>, Vec<_>) = (0..a.len())
        .filter(|i| !ul.contains(i))
        .partition(|&i| regions.as_ref().is_none_or(|regions| {
            !open_left[i] && (
                regions.left[i]
                || scored_by_left[i].iter().any(|&edge| !ur.contains(&scored[edge].1))
            )
        }));
    let (br, unfinished_right): (Vec<_>, Vec<_>) = (0..b.len())
        .filter(|j| !ur.contains(j))
        .partition(|&j| regions.as_ref().is_none_or(|regions| {
            !open_right[j] && (
                regions.right[j]
                || scored_by_right[j].iter().any(|&edge| !ul.contains(&scored[edge].0))
            )
        }));
    if exhausted {
        let unfinished_left: Vec<_> = unfinished_left.into_iter().map(|i| a[i].clone()).collect();
        let unfinished_right: Vec<_> = unfinished_right.into_iter().map(|j| b[j].clone()).collect();
        un.push(issue(
            "budget",
            "Matching work budget exhausted; these concrete source regions were not completed",
            &unfinished_left,
            &unfinished_right,
            l,
            r,
        ));
    }
    let mut ambiguous_left = Set::new();
    let mut ambiguous_right = Set::new();
    for (mut aa, mut bb) in ambiguous_groups(&al, &br.iter().copied().collect(), &scored, &scored_by_left, &scored_by_right) {
        aa.sort_unstable();
        bb.sort_unstable();
        let old: Vec<_> = aa.iter().map(|&i| a[i].clone()).collect();
        let new: Vec<_> = bb.iter().map(|&j| b[j].clone()).collect();
        un.push(issue("ambiguous_match",
            "Repeated or competing source occurrences. Individual correspondences could not be established.",
            &old, &new, l, r));
        ambiguous_left.extend(aa);
        ambiguous_right.extend(bb);
    }
    let mut order_conflicts = Set::new();
    let mut conflict_witness_units = [Set::<usize>::new(), Set::new()];
    let mut margin_order_notes = Map::<usize, String>::new();
    let mut reordered = Set::new();
    let mut body_inverted = Set::new();
    let mut stationary_inverted = Set::new();
    if !crossings.is_empty() {
        let sources = [&left, &right];
        let docs = [l, r];
        let ordinary = pairs.iter().filter_map(|p| p.spans);
        let one_sided_edits = [(&al, &ambiguous_left), (&br, &ambiguous_right)].map(|(rows, ambiguous)| {
            rows.iter().copied().filter(|i| !exhausted && !ambiguous.contains(i)).collect()
        });
        let order = pagination::SourceOrder::new(
            ordinary,
            sources,
            [&left_boundaries, &right_boundaries],
            docs,
            one_sided_edits,
        );
        let mut remaining = candidate_limit - candidates;
        for (index, crossing) in &crossings {
            let mut conflicts = order.conflicts(crossing, sources, docs);
            if conflicts.is_empty() {
                match order.reordered(crossing, sources, docs, &mut remaining) {
                    Some(true) => {
                        reordered.insert(*index);
                        continue;
                    }
                    Some(false) => {
                        let Some(found) =
                            order.ambiguous_passage_stamps(crossing, sources, docs, &mut remaining)
                        else {
                            let pair = &pairs[*index];
                            un.push(issue(
                                "budget",
                                "Source-order verification reached its work limit. The passage wording and its source locations remain available.",
                                std::slice::from_ref(&pair.a),
                                std::slice::from_ref(&pair.b),
                                l, r,
                            ));
                            continue;
                        };
                        conflicts = found;
                        if conflicts.is_empty() {
                            let inv = order.body_inversion(crossing, sources, docs);
                            if inv.any {
                                body_inverted.insert(*index);
                            }
                            if inv.against_stationary {
                                stationary_inverted.insert(*index);
                            }
                            continue;
                        }
                    }
                    None => {
                        let pair = &pairs[*index];
                        un.push(issue(
                            "budget",
                            "Source-order verification reached its work limit. The passage wording and its source locations remain available.",
                            std::slice::from_ref(&pair.a),
                            std::slice::from_ref(&pair.b),
                            l, r,
                        ));
                        continue;
                    }
                }
            }
            let margin_only = conflicts.iter().all(|c| c.ambiguous_margin);
            let pair = &pairs[*index];
            let mut aa = vec![pair.a.clone()];
            let mut bb = vec![pair.b.clone()];
            let mut left_quotes = Vec::new();
            let mut right_quotes = Vec::new();
            let span_unit = |units: &[Unit], [start, end]: [usize; 2]| {
                if end - start == 1 { units[start].clone() } else { joined(&units[start..end]) }
            };
            for conflict in &conflicts {
                let [old_span, new_span] = conflict.rows;
                conflict_witness_units[0].extend(old_span[0]..old_span[1]);
                conflict_witness_units[1].extend(new_span[0]..new_span[1]);
                let left_witness = span_unit(&a, old_span);
                let right_witness = span_unit(&b, new_span);
                left_quotes.push(format!("“{}”", left_witness.m.raw));
                right_quotes.push(format!("“{}”", right_witness.m.raw));
                aa.push(left_witness);
                bb.push(right_witness);
            }
            let same_group = conflicts
                .windows(2)
                .all(|w| w[0].phrases == w[1].phrases && w[0].baseline_before == w[1].baseline_before);
            let detail = if same_group {
                let c0 = &conflicts[0];
                let (base_rel, rev_rel) = if c0.baseline_before {
                    ("before", "after")
                } else {
                    ("after", "before")
                };
                format!(
                    "Baseline places “{}” {} {}; Revised places “{}” {} {}.",
                    c0.phrases[0],
                    base_rel,
                    left_quotes.join(", "),
                    c0.phrases[1],
                    rev_rel,
                    right_quotes.join(", "),
                )
            } else {
                conflicts
                    .iter()
                    .enumerate()
                    .map(|(idx, c)| {
                        let (base_rel, rev_rel) = if c.baseline_before {
                            ("before", "after")
                        } else {
                            ("after", "before")
                        };
                        format!(
                            "Baseline places “{}” {} {} and Revised places “{}” {} {}",
                            c.phrases[0], base_rel, left_quotes[idx], c.phrases[1], rev_rel, right_quotes[idx]
                        )
                    })
                    .collect::<Vec<_>>()
                    .join("; ")
                    + "."
            };
            let message = if margin_only {
                margin_order_notes.insert(
                    *index,
                    format!(
                        "Source order differs: {detail} Role as body text or page margin text is unconfirmed."
                    ),
                );
                format!(
                    "Source order differs: {detail} Role as body text or page margin text is unconfirmed. Review which text changed position."
                )
            } else {
                order_conflicts.insert(*index);
                format!("Source order differs: {detail} Review which text changed position.")
            };
            let mut notice = issue("ambiguous_match", &message, &aa, &bb, l, r);
            for words in conflicts.into_iter().filter_map(|c| c.words) {
                for (side, units, doc, word) in [("left", &a, l, &words[0]), ("right", &b, r, &words[1])] {
                    let sources = notice[side].as_array_mut().unwrap();
                    for location in word.locations(units, doc, side) {
                        if !sources.contains(&location) {
                            sources.push(location);
                        }
                    }
                }
            }
            un.push(notice);
        }
        candidates = candidate_limit - remaining;
    }
    crate::notify(3);
    let stable: Set<_> = monotone(
        &(0..pairs.len())
            .filter(|&i| {
                pairs[i].method != PAGE_ROW
                    && !order_conflicts.contains(&i)
                    && !stationary_inverted.contains(&i)
            })
            .collect::<Vec<_>>(),
        |i| pairs[*i].a.order as f64,
        |i| pairs[*i].b.order as f64,
        |i| pairs[*i].a.m.raw.len() as f64,
    )
    .into_iter()
    .collect();
    let mut pair_bounds: Vec<[[usize; 2]; 2]> = pairs
        .iter()
        .map(|p| match p.spans {
            Some([[s0, e0], [s1, e1]]) => [[s0, e0.saturating_sub(1)], [s1, e1.saturating_sub(1)]],
            None => [[p.a.order, p.a.order], [p.b.order, p.b.order]],
        })
        .collect();
    for (idx, crossing) in &crossings {
        pair_bounds[*idx] = [
            [crossing.spans[0][0], *crossing.spans[0].last().unwrap()],
            [crossing.spans[1][0], *crossing.spans[1].last().unwrap()],
        ];
    }
    let mut running_sets: Option<[Set<usize>; 2]> = None;
    let mut alignment = vec![];
    for (i, pair) in pairs.iter().enumerate() {
        let scroll_anchor = stable.contains(&i);
        let conflict = order_conflicts.contains(&i);
        if conflict && pair.a.m.raw == pair.b.m.raw {
            continue;
        }
        let adopted_passage = pair.method == PAGINATION && pair.a.m.raw == pair.b.m.raw;
        let row_moved = !stable.contains(&i)
            || (pair.a.order != pair.b.order
                && left.contexts[pair.a.order] != right.contexts[pair.b.order]);
        if scroll_anchor || adopted_passage {
            let aa = pair.a.m.refs.iter().flatten().next().unwrap();
            let bb = pair.b.m.refs.iter().flatten().next().unwrap();
            let mut anchor = json!({"leftPage":aa.p,"leftY":aa.ch(l).origin[1],"rightPage":bb.p,"rightY":bb.ch(r).origin[1]});
            // Record the adopted passage at final comparison emission. A
            // scroll anchor alone only identifies its first glyph on each side.
            if adopted_passage {
                anchor["passage"] = json!({"left":pair.a.loc(l, "left"),"right":pair.b.loc(r, "right")});
            }
            if !scroll_anchor {
                anchor["scroll"] = json!(false);
            }
            alignment.push(anchor);
        }
        if let (Some(ha), Some(hb)) = (
            left.headers[pair.a.order],
            right.headers[pair.b.order],
        ) {
            let map = mappings
                .entry((ha, hb))
                .or_insert_with(|| column_mapping(&a, &b, ha, hb));
            if let Some(map) = map {
                for (k, j) in map.iter().enumerate() {
                    let aa = cell_unit(&pair.a, k, l);
                    let bb = cell_unit(&pair.b, *j, r);
                    emit(
                        Some(&aa),
                        Some(&bb),
                        "source-column-text",
                        None,
                        row_moved || k != *j,
                        l,
                        r,
                        budget,
                        &mut diffs,
                        &mut un,
                    );
                }
                continue;
            }
        }
        // A row's literal cells can change position without establishing that
        // this row is a header. Do not propagate this permutation by itself.
        if left.headers[pair.a.order].is_none()
            && right.headers[pair.b.order].is_none()
            && pair.a.cells.len() > 1
            && pair.a.cells.len() == pair.b.cells.len()
            && a.get(pair.a.order + 1)
                .is_some_and(|u| u.cells.len() == pair.a.cells.len())
            && b.get(pair.b.order + 1)
                .is_some_and(|u| u.cells.len() == pair.b.cells.len())
            && pair.a.cells.iter().all(|c| {
                pair.a.cells.iter().filter(|x| *x == c).count() == 1 && pair.b.cells.contains(c)
            })
        {
            for (k, name) in pair.a.cells.iter().enumerate() {
                let j = pair.b.cells.iter().position(|c| c == name).unwrap();
                let aa = cell_unit(&pair.a, k, l);
                let bb = cell_unit(&pair.b, j, r);
                emit(
                    Some(&aa),
                    Some(&bb),
                    "literal-cell-position",
                    None,
                    row_moved || k != j,
                    l,
                    r,
                    budget,
                    &mut diffs,
                    &mut un,
                );
            }
            continue;
        }
        let first_diff = diffs.len();
        let is_moved = reordered.contains(&i)
            || (!scroll_anchor
                && pair.method != PAGE_ROW
                && (pair.method != PAGINATION
                    || (!conflict
                        && !margin_order_notes.contains_key(&i)
                        && body_inverted.contains(&i))));
        let allow_same_position_move = is_moved
            && !scroll_anchor
            && pair.method != PAGE_ROW
            && pair.method != PAGINATION
            && same_positions(&pair.a, l, &pair.b, r)
            && {
                let [[ia0, ia1], [ib0, ib1]] = pair_bounds[i];
                let run = running_sets.get_or_insert_with(|| {
                    pagination::running_unit_sets(
                        [&left, &right],
                        [&left_boundaries, &right_boundaries],
                        [l, r],
                    )
                });
                !(ia0..=ia1).any(|u| run[0].contains(&u) || conflict_witness_units[0].contains(&u))
                    && !(ib0..=ib1).any(|u| run[1].contains(&u) || conflict_witness_units[1].contains(&u))
                    && stable
                        .iter()
                        .filter(|&&j| {
                            let [[ja0, ja1], [jb0, jb1]] = pair_bounds[j];
                            pairs[j].method != PAGE_ROW
                                && !order_conflicts.contains(&j)
                                && !(ja0..=ja1).any(|u| conflict_witness_units[0].contains(&u))
                                && !(jb0..=jb1).any(|u| conflict_witness_units[1].contains(&u))
                                && !(ja0..=ja1).all(|u| run[0].contains(&u))
                                && !(jb0..=jb1).all(|u| run[1].contains(&u))
                                && pagination::same_body_column(&a[ia0], &a[ja0], l)
                                && pagination::same_body_column(&b[ib0], &b[jb0], r)
                                && ((ia1 < ja0 && ib0 > jb1) || (ia0 > ja1 && ib1 < jb0))
                        })
                        .take(2)
                        .count()
                        >= 2
            };
        emit_with_position_policy(
            Some(&pair.a),
            Some(&pair.b),
            pair.method,
            pair.score,
            // A bounded passage already has its own before/after source
            // evidence. Its placement in the scroll chain is independent unless
            // it crossed non-running body-lane anchors inside a wider scope.
            is_moved,
            allow_same_position_move,
            l,
            r,
            budget,
            &mut diffs,
            &mut un,
        );
        if conflict {
            for diff in &mut diffs[first_diff..] {
                diff["reviewReasons"].as_array_mut().unwrap().push(json!(
                    "The passage also has a source-order conflict. See Correspondence to review."
                ));
            }
        } else if let Some(note) = margin_order_notes.get(&i) {
            for diff in &mut diffs[first_diff..] {
                diff["reviewReasons"].as_array_mut().unwrap().push(json!(note));
            }
        }
    }
    for i in al {
        let start = diffs.len();
        emit(
            Some(&a[i]),
            None,
            "unmatched",
            None,
            false,
            l,
            r,
            budget,
            &mut diffs,
            &mut un,
        );
        if ambiguous_left.contains(&i) {
            for d in &mut diffs[start..] { d["correspondence"] = json!("ambiguous"); }
        }
    }
    for j in br {
        let start = diffs.len();
        emit(
            None,
            Some(&b[j]),
            "unmatched",
            None,
            false,
            l,
            r,
            budget,
            &mut diffs,
            &mut un,
        );
        if ambiguous_right.contains(&j) {
            for d in &mut diffs[start..] { d["correspondence"] = json!("ambiguous"); }
        }
    }
    // Count-only folding is last: never erase a local replacement merely
    // because the same values or total counts occur elsewhere in the document.
    let mut left_raw: Map<&str, Vec<&Unit>> = Map::new();
    let mut right_raw: Map<&str, Vec<&Unit>> = Map::new();
    for u in &a {
        left_raw.entry(&u.m.raw).or_default().push(u);
    }
    for u in &b {
        right_raw.entry(&u.m.raw).or_default().push(u);
    }
    let mut counted = Set::new();
    for u in a.iter().chain(b.iter()) {
        if !counted.insert(u.m.raw.as_str()) {
            continue;
        }
        let (Some(aa), Some(bb)) = (
            left_raw.get(u.m.raw.as_str()), right_raw.get(u.m.raw.as_str())
        ) else {
            continue;
        };
        if aa.len() == bb.len() || aa.len().max(bb.len()) < 2 {
            continue;
        }
        // Layout changes alter the count of physical comparison units.
        // Confirmed fragments already belong to a passage; keep any remaining
        // occurrences as individual results instead of folding these counts.
        if aa.iter().any(|u| paginated[0].contains(&u.order))
            || bb.iter().any(|u| paginated[1].contains(&u.order))
        {
            continue;
        }
        if pairs
            .iter()
            .any(|p| (p.a.m.raw == u.m.raw || p.b.m.raw == u.m.raw) && p.a.m.raw != p.b.m.raw)
        {
            continue;
        }
        // Table rows keep their local record relation; count-only summaries are
        // restricted to a single source line, never a collection of cell values.
        if aa.iter().chain(bb).any(|x| x.cells.len() != 1) {
            continue;
        }
        let mut summary = vec![];
        emit(
            Some(aa[0]),
            None,
            "occurrence-count-only",
            None,
            false,
            l,
            r,
            budget,
            &mut summary,
            &mut un,
        );
        let mut v = summary.remove(0);
        v["id"] = json!(format!("count-{}", &digest(&json!(u.m.raw))[..20]));
        v["kind"] = json!("Replaced");
        v["correspondence"] = json!("unmatched");
        v["newText"] = json!(u.m.raw);
        v["right"] = json!(bb[0].loc(r, "right"));
        v["textOps"] = json!(text_ops(Some(aa[0]), Some(bb[0]), l, r, budget, &mut un));
        v["hasTextChange"] = json!(false);
        v["repeat"] = json!({"left":aa.len(),"right":bb.len(),"leftPages":l.pages.len(),"rightPages":r.pages.len()});
        v["occurrences"]=json!((0..aa.len().max(bb.len())).map(|i|json!({"left":aa.get(i).map(|u|u.loc(l,"left")).unwrap_or_default(),"right":bb.get(i).map(|u|u.loc(r,"right")).unwrap_or_default()})).collect::<Vec<_>>());
        v["reviewReasons"] = json!([
            "Only the number of occurrences is determined. Source list order does not establish individual correspondence or identify which physical occurrence was added or removed."
        ]);
        diffs.retain(|d| {
            !((d["oldText"] == u.m.raw && (d["newText"] == "" || d["newText"] == u.m.raw))
                || (d["newText"] == u.m.raw && d["oldText"] == ""))
        });
        diffs.push(v);
    }
    diffs.sort_by_key(|v| {
        v["left"][0]["pageIndex"]
            .as_u64()
            .or(v["right"][0]["pageIndex"].as_u64())
            .unwrap_or(0)
    });
    crate::notify(4);
    Ok(finish(
        l, r, p, budget, snapshots, coverage, un, diffs, alignment, candidates, products,
    ))
}
#[allow(clippy::too_many_arguments)]
fn finish(
    l: &Doc,
    r: &Doc,
    p: &V,
    budget: &V,
    snapshots: [String; 2],
    coverage: Vec<V>,
    un: Vec<V>,
    diffs: Vec<V>,
    alignment: Vec<V>,
    candidates: u64,
    products: u64,
) -> V {
    json!({"schemaVersion":"policy-compare-result/2","coreVersion":crate::CORE_VERSION,"extractors":[l.meta["extractor"],r.meta["extractor"]],"snapshotHashVersion":"page-merkle/1","tokenizerVersion":"unicode-tokens/1","profileVersion":p["version"],"documentHashes":[l.meta["contentHash"],r.meta["contentHash"]],"extractionSnapshotHashes":snapshots,"configDigest":digest(&json!({"profile":p,"budget":budget})),"scope":"extracted_text","status":if coverage.is_empty()&&un.is_empty(){"complete_for_scope"}else{"partial"},"stats":{"leftScalars":l.pages.iter().map(|p|p.chars.last().map(|c|c.raw_range[1]).unwrap_or(0)).sum::<usize>(),"rightScalars":r.pages.iter().map(|p|p.chars.last().map(|c|c.raw_range[1]).unwrap_or(0)).sum::<usize>(),"candidates":candidates,"tokenProducts":products,"differenceCount":diffs.len(),"occurrenceCount":diffs.len()},"differences":diffs,"coverage":coverage,"unresolved":un,"alignment":alignment,"diagnostics":[]})
}
