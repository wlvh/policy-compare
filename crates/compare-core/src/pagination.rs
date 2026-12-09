//! Comparison candidates across a single physical page break.
//! Source slots between fragments stay available to the normal matcher.
use crate::{
    match_index::{label, token_score, SourceIndex, MAX_REFLOW, MIN_SCORE},
    model::{locations, Doc, Map, Set, V},
    structure::{joined, Unit},
    text::{lcs_length, tokenize, trim, words, work_product, ws},
};
use std::ops::Range;

const MAX_SCOPE_SLOTS: usize = 16;

type Span = Vec<usize>;
type Scope = [[usize; 2]; 2];

pub struct PaginationPlan {
    pub confirmed: Vec<Crossing>,
    pub uncertain: Vec<[Vec<Span>; 2]>,
    pub page_rows: Vec<[usize; 2]>,
}

pub struct Crossing {
    pub spans: [Span; 2],
    bounds: Scope,
}

#[derive(Clone, Copy, Default)]
pub struct BodyInversion {
    pub any: bool,
    pub against_stationary: bool,
}

fn same_glyph_positions(
    row: [[usize; 2]; 2],
    sources: [&SourceIndex; 2],
    docs: [&Doc; 2],
) -> bool {
    let iter = |s: usize| {
        sources[s].units[row[s][0]..row[s][1]]
            .iter()
            .flat_map(|u| u.m.refs.iter().flatten())
            .map(move |r| (r.p, r.ch(docs[s]).quad, r.line(docs[s]).direction))
    };
    iter(0).eq(iter(1))
}

fn span_mask(span: &[usize], base: usize) -> u32 {
    let mut mask = 0u32;
    for &u in span {
        mask |= 1u32 << (u - base);
    }
    mask
}

fn best_disjoint_matching(edges: &[(u32, u32, u64)]) -> (usize, u64) {
    if edges.is_empty() {
        return (0, 0);
    }
    let mut dedup = Map::<(u32, u32), u64>::new();
    for &(m0, m1, w) in edges {
        let entry = dedup.entry((m0, m1)).or_default();
        if w > *entry {
            *entry = w;
        }
    }
    let mut by_lsb: [Vec<(u32, u32, u64)>; 32] = std::array::from_fn(|_| Vec::new());
    for ((m0, m1), w) in dedup {
        let lsb = m0.trailing_zeros() as usize;
        if lsb < 32 {
            by_lsb[lsb].push((m0, m1, w));
        }
    }
    fn solve(
        mut bit: usize,
        used0: u32,
        used1: u32,
        by_lsb: &[Vec<(u32, u32, u64)>; 32],
        memo: &mut Map<(usize, u32, u32), (usize, u64)>,
    ) -> (usize, u64) {
        while bit < 32 && ((used0 & (1u32 << bit)) != 0 || by_lsb[bit].is_empty()) {
            bit += 1;
        }
        if bit >= 32 {
            return (0, 0);
        }
        let tail_mask = if bit == 0 { !0u32 } else { !((1u32 << bit) - 1) };
        let used0_tail = used0 & tail_mask;
        if let Some(&cached) = memo.get(&(bit, used0_tail, used1)) {
            return cached;
        }
        crate::checkpoint();
        let mut best = solve(bit + 1, used0_tail, used1, by_lsb, memo);
        for &(m0, m1, w) in &by_lsb[bit] {
            if (m0 & used0_tail) == 0 && (m1 & used1) == 0 {
                let sub = solve(bit + 1, used0_tail | m0, used1 | m1, by_lsb, memo);
                let cand = (sub.0 + 1, sub.1 + w);
                if cand > best {
                    best = cand;
                }
            }
        }
        memo.insert((bit, used0_tail, used1), best);
        best
    }
    let mut memo = Map::new();
    solve(0, 0, 0, &by_lsb, &mut memo)
}

fn bounded_word_weight(old_t: &str, new_t: &str) -> u64 {
    let a: Vec<_> = old_t.split(' ').collect();
    let b: Vec<_> = new_t.split(' ').collect();
    let (pre, suf) = shared_word_ends(&a, &b);
    ((20_000 * (pre + suf) as u64) / (a.len() + b.len()).max(1) as u64).clamp(1, 9_999)
}

pub fn passage(units: &[Unit], span: &[usize]) -> Unit {
    joined(&span.iter().map(|&i| units[i].clone()).collect::<Vec<_>>())
}

fn page_range(units: &[Unit], page: usize) -> Range<usize> {
    units.partition_point(|u| u.page() < page)..units.partition_point(|u| u.page() <= page)
}

fn prose(unit: &Unit, doc: &Doc) -> bool {
    unit.cells.len() == 1
        && unit.split_row_text.is_none()
        && unit
            .m
            .refs
            .iter()
            .flatten()
            .all(|r| r.line(doc).direction[0] > 0.98)
}

fn size(unit: &Unit, doc: &Doc) -> f64 {
    unit.m.refs.iter().flatten().next().unwrap().ch(doc).size
}

fn same_column(a: &Unit, b: &Unit, doc: &Doc) -> bool {
    prose(a, doc)
        && prose(b, doc)
        && (a.spans[0][0] - b.spans[0][0]).abs() <= size(a, doc).max(size(b, doc))
}

pub fn same_body_column(a: &Unit, b: &Unit, doc: &Doc) -> bool {
    same_column(a, b, doc)
}

pub fn running_unit_sets(
    sources: [&SourceIndex; 2],
    boundaries: [&[bool]; 2],
    docs: [&Doc; 2],
) -> [Set<usize>; 2] {
    [0, 1].map(|s| {
        let rm = running_page_slots(sources[s].units, boundaries[s], docs[s]);
        let mut out = rm.units;
        out.extend(rm.stamp_units);
        out
    })
}

pub fn direct_running_units(units: &[Unit], boundaries: &[bool], doc: &Doc) -> Set<usize> {
    running_page_slots(units, boundaries, doc).units
}

fn completes_sentence(unit: &Unit) -> bool {
    unit.m.raw.trim_end().ends_with(['.', '!', '?', ':', ';'])
}

fn peer_anchor(unit: &Unit, source: &SourceIndex, peer: &SourceIndex) -> Option<usize> {
    if source.count(&unit.m.text) != 1 || !unit.m.raw.chars().any(char::is_alphabetic) {
        return None;
    }
    let &[j] = peer.by_text.get(trim(&unit.m.text))?.as_slice() else {
        return None;
    };
    (unit.m.raw == peer.units[j].m.raw).then_some(j)
}

// A single-line heading immediately above a multi-row, multi-column table that
// spans the body column marks the end of the preceding prose block even when
// the heading itself starts in a left sidebar column.
fn heads_body_table(index: &SourceIndex, doc: &Doc, k: usize, body: &Unit) -> bool {
    let heading = &index.units[k];
    if !prose(heading, doc) || label(heading).is_some() {
        return false;
    }
    let Some(table) = index.units.get(k + 1) else {
        return false;
    };
    if table.page() != heading.page()
        || table.cells.len() <= 1
        || index.headers.get(k + 2) != Some(&Some(k + 1))
    {
        return false;
    }
    let h_last = heading.m.refs.iter().flatten().last().unwrap().ch(doc);
    let t_first = table.m.refs.iter().flatten().next().unwrap().ch(doc);
    let dy = t_first.origin[1] - h_last.origin[1];
    if dy <= 0. || dy > 6. * h_last.size.max(t_first.size) {
        return false;
    }
    let [body_left, body_right] = body.spans[0];
    let table_left = table.spans.first().unwrap()[0];
    let table_right = table.spans.last().unwrap()[1];
    let [h_left, h_right] = heading.spans[0];
    table_left <= body_right
        && table_right >= body_left
        && h_left <= table_right.max(body_right)
        && table_left.min(body_left) - h_right <= 8. * h_last.size
}

struct CrossingSeed {
    side: usize,
    span: Span,
    scopes: Vec<Scope>,
}

fn collect_crossings(
    seeds: &mut Vec<CrossingSeed>,
    sources: [&SourceIndex; 2],
    docs: [&Doc; 2],
    side: usize,
) {
    let doc = docs[side];
    let peer_doc = docs[1 - side];
    let source = sources[side];
    let peer = sources[1 - side];
    let units = source.units;
    for page in 1..doc.pages.len() {
        crate::checkpoint();
        let first = page_range(units, page - 1);
        let second = page_range(units, page);
        for i in first.start.max(first.end.saturating_sub(MAX_SCOPE_SLOTS))..first.end {
            crate::checkpoint();
            if completes_sentence(&units[i]) || label(&units[i]).is_some() {
                continue;
            }
            // A nearby extra occurrence can sit between the shared clause
            // and either fragment. Look for common bounds within the same
            // page and slot limit in both directions.
            let Some((before, peer_before)) = (i.saturating_sub(MAX_SCOPE_SLOTS).max(first.start)
                ..i)
                .rev()
                .filter(|&k| same_column(&units[k], &units[i], doc))
                .find_map(|k| peer_anchor(&units[k], source, peer).map(|peer| (k, peer)))
            else {
                continue;
            };
            for j in second.clone().take(MAX_SCOPE_SLOTS) {
                crate::checkpoint();
                if !same_column(&units[i], &units[j], doc) || label(&units[j]).is_some() {
                    continue;
                }
                // Intervening rows may themselves be candidates, or a candidate
                // closing line (either ordinary prose or a table heading) may
                // have moved ahead of the target passage on the peer side. Keep
                // bilateral closing bounds in priority order so plan() can fall
                // back within budget when the first window fails to pair [i, j].
                let end = second.end.min(before + MAX_SCOPE_SLOTS + 1);
                let valid_peer = |peer_after: usize| {
                    if !(2..=MAX_SCOPE_SLOTS).contains(&peer_after.saturating_sub(peer_before))
                        || peer.units[peer_after].page() > peer.units[peer_before].page() + 1
                    {
                        return false;
                    }
                    let after_in_col = same_column(
                        &peer.units[peer_before],
                        &peer.units[peer_after],
                        peer_doc,
                    );
                    (peer_before + 1..peer_after).any(|m| {
                        label(&peer.units[m]).is_none()
                            && same_column(&peer.units[peer_before], &peer.units[m], peer_doc)
                            && (!after_in_col
                                || same_column(&peer.units[peer_after], &peer.units[m], peer_doc))
                    })
                };
                let to_scope = |(after, peer_after): (usize, usize)| {
                    let mut scope = [[before, after], [peer_before, peer_after]];
                    if side == 1 {
                        scope.swap(0, 1);
                    }
                    scope
                };
                let mut candidate_scopes = Vec::new();
                let mut table_scopes = Vec::new();
                for k in j + 1..end {
                    let same = same_column(&units[j], &units[k], doc);
                    let table = heads_body_table(source, doc, k, &units[j]);
                    if !same && !table {
                        continue;
                    }
                    let Some(peer_after) = peer_anchor(&units[k], source, peer) else {
                        continue;
                    };
                    if !valid_peer(peer_after) {
                        continue;
                    }
                    if same && !table {
                        candidate_scopes.push(to_scope((k, peer_after)));
                    } else if same
                        || heads_body_table(peer, peer_doc, peer_after, &peer.units[peer_before])
                    {
                        table_scopes.push(to_scope((k, peer_after)));
                    }
                }
                candidate_scopes.extend(table_scopes);
                if !candidate_scopes.is_empty() {
                    seeds.push(CrossingSeed {
                        side,
                        span: vec![i, j],
                        scopes: candidate_scopes,
                    });
                }
            }
        }
    }
}

fn scope_passages(
    source: &SourceIndex,
    boundaries: &[bool],
    doc: &Doc,
    [before, after]: [usize; 2],
    spans: &mut Vec<Span>,
) {
    let units = source.units;
    if units[after].page() > units[before].page() + 1 {
        return;
    }
    let after_in_column = same_column(&units[before], &units[after], doc);
    let eligible = |i: usize| {
        label(&units[i]).is_none()
            && same_column(&units[before], &units[i], doc)
            && (!after_in_column || same_column(&units[after], &units[i], doc))
    };
    for i in (before + 1..after).filter(|&i| eligible(i)) {
        spans.push(vec![i]);
        let page = units[i].page();
        for end in i + 1..(i + MAX_REFLOW).min(after) {
            if !boundaries[end - 1] || units[end].page() != page || !eligible(end) {
                break;
            }
            spans.push((i..=end).collect());
        }
    }
    spans.sort_unstable();
    spans.dedup();
}

fn shared_word_ends(a: &[&str], b: &[&str]) -> (usize, usize) {
    let prefix = a.iter().zip(b).take_while(|(x, y)| x == y).count();
    let suffix = a[prefix..].iter().rev().zip(b[prefix..].iter().rev())
        .take_while(|(x, y)| x == y).count();
    (prefix, suffix)
}

// The outside clauses are already established. An interior edit requires
// shared wording on both sides, while a replacement at the sentence end can
// use the shared prefix and sentence punctuation.
fn bounded_edit(old: &str, new: &str, seams: [Option<usize>; 2]) -> bool {
    let a: Vec<_> = old.split(' ').collect();
    let b: Vec<_> = new.split(' ').collect();
    let (prefix, suffix) = shared_word_ends(&a, &b);
    if prefix < 3 {
        return false;
    }
    let mut changed = [a.len() - prefix - suffix, b.len() - prefix - suffix];
    changed.sort_unstable();
    if let [Some(left), Some(right)] = seams {
        // When both passages cross, only handle additions/deletions that
        // reach a page seam. An edit inside an otherwise corresponding
        // source row belongs to the ordinary matcher.
        let touches_seam = (prefix..=a.len() - suffix).contains(&left)
            || (prefix..=b.len() - suffix).contains(&right);
        touches_seam && suffix >= 3 && changed[0] == 0 && (1..=4).contains(&changed[1])
    } else {
        let same_sentence_end = suffix == 0
            && old.ends_with(['.', '!', '?'])
            && old.chars().last() == new.chars().last();
        changed == [1, 1] && (suffix >= 3 || same_sentence_end)
    }
}

struct RunningMatter {
    spans: Set<[usize; 2]>,
    stamp_spans: Set<[usize; 2]>,
    top_stamp_spans: Set<[usize; 2]>,
    bottom_stamp_spans: Set<[usize; 2]>,
    units: Set<usize>,
    stamp_units: Set<usize>,
    top_stamp_units: Set<usize>,
    bottom_stamp_units: Set<usize>,
    edge_units: Set<usize>,
    stamp_edge_units: Set<usize>,
}

fn has_page_label(prefix: &str) -> bool {
    prefix.trim_matches(ws).eq_ignore_ascii_case("page")
}

fn is_counter_suffix(suffix: &str, number: usize, continues: bool) -> bool {
    if !suffix.chars().any(char::is_alphabetic) {
        return !(continues && suffix.trim_start().starts_with(['.', ':', ')']));
    }
    if !suffix.starts_with(ws) {
        return false;
    }
    let trimmed = suffix.trim_end().trim_end_matches([')', ']', '.', '-']);
    let rest = trimmed.trim_end_matches(|c: char| c.is_ascii_digit());
    let Ok(total) = trimmed[rest.len()..].parse::<usize>() else {
        return false;
    };
    let connector = rest.trim();
    total > 0
        && number <= total
        && rest.ends_with(ws)
        && (connector.eq_ignore_ascii_case("of") || connector.eq_ignore_ascii_case("out of"))
}

// Identify running matter only for order checks. Keep the source rows and
// their text comparisons. A fixed page-edge group is backed by corresponding
// origins across adjacent physical pages, a compact edge-anchored stack (not
// propagating through non-recurring body lines), and literal or consistent
// page-counter wording.
fn running_page_slots(source_units: &[Unit], boundaries: &[bool], doc: &Doc) -> RunningMatter {
    #[derive(Clone, PartialEq, Eq, Hash)]
    enum Wording {
        Literal(String),
        Counter(i128, String, String),
    }
    struct MatchedSlot {
        span_p: [usize; 2],
        span_q: [usize; 2],
        origin: [u64; 2],
        shift: Option<i128>,
        prefix: String,
        direct: bool,
        touches_top: bool,
        touches_bottom: bool,
    }
    let first_char = |unit: &Unit| unit.m.refs.iter().flatten().next().unwrap().ch(doc);
    let near_top = |k: usize| {
        let unit = &source_units[k];
        prose(unit, doc) && {
            let ch = first_char(unit);
            ch.origin[1] <= 8. * ch.size
        }
    };
    let near_bottom = |p: usize, k: usize| {
        let unit = &source_units[k];
        prose(unit, doc) && {
            let ch = first_char(unit);
            doc.pages[p].height - ch.origin[1] <= 8. * ch.size
        }
    };
    let stack_step = |a: usize, b: usize| {
        b == a + 1
            && b < source_units.len()
            && a < boundaries.len()
            && boundaries[a]
            && prose(&source_units[a], doc)
            && prose(&source_units[b], doc)
            && source_units[a].page() == source_units[b].page()
    };

    let n_units = source_units.len();
    let mut top_steps = vec![None::<usize>; n_units];
    let mut bottom_steps = vec![None::<usize>; n_units];
    let mut page_slots: Vec<Map<(i64, Wording), Vec<(bool, [usize; 2], [f64; 2], [f64; 2])>>> =
        Vec::with_capacity(doc.pages.len());

    for p in 0..doc.pages.len() {
        crate::checkpoint();
        let rows = page_range(source_units, p);
        for k in rows.clone() {
            crate::checkpoint();
            top_steps[k] = if near_top(k) {
                Some(0)
            } else if k > rows.start && stack_step(k - 1, k) {
                top_steps[k - 1].map(|d| d + 1).filter(|&d| d <= MAX_REFLOW)
            } else {
                None
            };
        }
        for k in rows.clone().rev() {
            crate::checkpoint();
            bottom_steps[k] = if near_bottom(p, k) {
                Some(0)
            } else if k + 1 < rows.end && stack_step(k, k + 1) {
                bottom_steps[k + 1].map(|d| d + 1).filter(|&d| d <= MAX_REFLOW)
            } else {
                None
            };
        }
        let cand = |k: usize| top_steps[k].is_some() || bottom_steps[k].is_some();
        let mut entries: Map<(i64, Wording), Vec<(bool, [usize; 2], [f64; 2], [f64; 2])>> =
            Map::new();
        for i in rows.clone().filter(|&i| cand(i)) {
            let origin_pt = first_char(&source_units[i]).origin;
            let y_bucket = origin_pt[1].round() as i64;
            for end in i..(i + MAX_REFLOW).min(rows.end) {
                if end > i && (!boundaries[end - 1] || !cand(end)) {
                    break;
                }
                let raw = if end == i {
                    source_units[i].m.raw.clone()
                } else {
                    joined(&source_units[i..=end]).m.raw
                };
                let span = [i, end + 1];
                let x0 = (i..=end)
                    .map(|k| source_units[k].spans[0][0])
                    .fold(f64::INFINITY, f64::min);
                let x1 = (i..=end)
                    .map(|k| source_units[k].spans[0][1])
                    .fold(f64::NEG_INFINITY, f64::max);
                entries
                    .entry((y_bucket, Wording::Literal(raw.clone())))
                    .or_default()
                    .push((true, span, origin_pt, [x0, x1]));
                let continues = end + 1 < rows.end && boundaries[end];
                let mut offset = 0;
                for part in raw.split_inclusive(|c: char| !c.is_ascii_digit()) {
                    let start = offset;
                    offset += part.len();
                    let digits = part.trim_end_matches(|c: char| !c.is_ascii_digit());
                    let Ok(number) = digits.parse::<usize>() else { continue };
                    let prefix = &raw[..start];
                    let suffix = &raw[start + digits.len()..];
                    let spans_from_first =
                        end == i || start < source_units[i].m.raw.len() || has_page_label(prefix);
                    let direct =
                        spans_from_first && is_counter_suffix(suffix, number, continues);
                    let labelled = has_page_label(prefix)
                        && !suffix.trim_start().starts_with(['.', ':', ')']);
                    if direct || labelled {
                        entries
                            .entry((
                                y_bucket,
                                Wording::Counter(
                                    number as i128 - p as i128,
                                    prefix.to_owned(),
                                    suffix.to_owned(),
                                ),
                            ))
                            .or_default()
                            .push((direct, span, origin_pt, [x0, x1]));
                    }
                }
            }
        }
        page_slots.push(entries);
    }

    let mut spans = Set::new();
    let mut stamp_spans = Set::new();
    let mut top_stamp_spans = Set::new();
    let mut bottom_stamp_spans = Set::new();
    let mut units = Set::new();
    let mut stamp_units = Set::new();
    let mut top_stamp_units = Set::new();
    let mut bottom_stamp_units = Set::new();
    let overlaps_h = |u: usize, m: usize| {
        let (ua, ub) = (&source_units[u], &source_units[m]);
        prose(ua, doc)
            && prose(ub, doc)
            && (same_column(ua, ub, doc)
                || (ua.spans[0][0] <= ub.spans[0][1] && ub.spans[0][0] <= ua.spans[0][1]))
    };
    for p in 0..doc.pages.len().saturating_sub(1) {
        crate::checkpoint();
        let q = p + 1;
        let rows_p = page_range(source_units, p);
        let rows_q = page_range(source_units, q);
        let mut nodes = Vec::new();
        for ((y_bucket, wording), left_list) in &page_slots[p] {
            for dy_b in -1..=1 {
                let Some(right_list) = page_slots[q].get(&(*y_bucket + dy_b, wording.clone()))
                else {
                    continue;
                };
                let (shift, prefix) = match wording {
                    Wording::Literal(_) => (None, String::new()),
                    Wording::Counter(s, pre, _) => (Some(*s), pre.clone()),
                };
                for &(d_p, span_p, orig_p, [x0_p, x1_p]) in left_list {
                    for &(d_q, span_q, orig_q, [x0_q, x1_q]) in right_list {
                        let slot_key = if shift.is_none() {
                            (orig_p[0].to_bits() == orig_q[0].to_bits()
                                && orig_p[1].to_bits() == orig_q[1].to_bits())
                            .then(|| orig_p.map(f64::to_bits))
                        } else if (orig_p[1] - orig_q[1]).abs() > 0.1 {
                            None
                        } else if (x0_p - x0_q).abs() <= 1.0 {
                            Some([x0_p.round().to_bits(), orig_p[1].round().to_bits()])
                        } else if (x0_p.midpoint(x1_p) - x0_q.midpoint(x1_q)).abs() <= 1.0 {
                            Some([
                                x0_p.midpoint(x1_p).round().to_bits(),
                                orig_p[1].round().to_bits(),
                            ])
                        } else if (x1_p - x1_q).abs() <= 1.0 {
                            Some([x1_p.round().to_bits(), orig_p[1].round().to_bits()])
                        } else {
                            None
                        };
                        let Some(origin) = slot_key else { continue };
                        let touches_top = (span_p[0]..span_p[1]).any(near_top)
                            && (span_q[0]..span_q[1]).any(near_top);
                        let touches_bottom = (span_p[0]..span_p[1]).any(|k| near_bottom(p, k))
                            && (span_q[0]..span_q[1]).any(|k| near_bottom(q, k));
                        nodes.push(MatchedSlot {
                            span_p,
                            span_q,
                            origin,
                            shift,
                            prefix: prefix.clone(),
                            direct: d_p && d_q,
                            touches_top,
                            touches_bottom,
                        });
                    }
                }
            }
        }
        let mut by_start: Map<[usize; 2], Vec<usize>> = Map::new();
        let mut by_end: Map<[usize; 2], Vec<usize>> = Map::new();
        for (idx, node) in nodes.iter().enumerate() {
            by_start.entry([node.span_p[0], node.span_q[0]]).or_default().push(idx);
            by_end.entry([node.span_p[1], node.span_q[1]]).or_default().push(idx);
        }
        let node_supported =
            |node: &MatchedSlot, origins_len: usize, reaches_top: bool, reaches_bottom: bool| {
                if !(reaches_top || reaches_bottom) {
                    return false;
                }
                if node.direct {
                    (node.touches_top || node.touches_bottom)
                        || (origins_len <= MAX_REFLOW
                            && (node.shift.is_none()
                                || node.prefix.trim_matches(ws).is_empty()
                                || has_page_label(&node.prefix)))
                } else {
                    origins_len <= MAX_REFLOW
                }
            };
        // Evaluate each candidate slot by its own outer-band clearance and
        // body-stream attachment so a true page counter below repeated body
        // prose cannot convert that body prose into running matter.
        let mut active = vec![true; nodes.len()];
        let mut node_clear_top = vec![false; nodes.len()];
        let mut node_clear_bottom = vec![false; nodes.len()];
        loop {
            crate::checkpoint();
            let mut comp_origins_len = vec![0usize; nodes.len()];
            let mut reaches_top = vec![false; nodes.len()];
            let mut reaches_bottom = vec![false; nodes.len()];
            let mut visited = vec![false; nodes.len()];
            for start in 0..nodes.len() {
                if !active[start] || visited[start] {
                    continue;
                }
                let mut comp = vec![start];
                visited[start] = true;
                let mut head = 0;
                while head < comp.len() {
                    let a = comp[head];
                    head += 1;
                    if stack_step(nodes[a].span_p[1] - 1, nodes[a].span_p[1])
                        && stack_step(nodes[a].span_q[1] - 1, nodes[a].span_q[1])
                        && let Some(nexts) = by_start.get(&[nodes[a].span_p[1], nodes[a].span_q[1]])
                    {
                        for &b in nexts {
                            if active[b] && !visited[b] {
                                visited[b] = true;
                                comp.push(b);
                            }
                        }
                    }
                    if nodes[a].span_p[0] > 0
                        && nodes[a].span_q[0] > 0
                        && stack_step(nodes[a].span_p[0] - 1, nodes[a].span_p[0])
                        && stack_step(nodes[a].span_q[0] - 1, nodes[a].span_q[0])
                        && let Some(prevs) = by_end.get(&[nodes[a].span_p[0], nodes[a].span_q[0]])
                    {
                        for &b in prevs {
                            if active[b] && !visited[b] {
                                visited[b] = true;
                                comp.push(b);
                            }
                        }
                    }
                }
                let origins_len = comp
                    .iter()
                    .map(|&idx| nodes[idx].origin)
                    .collect::<Set<_>>()
                    .len();
                let top = comp.iter().any(|&idx| nodes[idx].touches_top);
                let bottom = comp.iter().any(|&idx| nodes[idx].touches_bottom);
                for &idx in &comp {
                    comp_origins_len[idx] = origins_len;
                    reaches_top[idx] = top;
                    reaches_bottom[idx] = bottom;
                }
            }
            let mut matched_p = Set::new();
            let mut matched_q = Set::new();
            for (idx, node) in nodes.iter().enumerate() {
                if active[idx]
                    && node_supported(
                        node,
                        comp_origins_len[idx],
                        reaches_top[idx],
                        reaches_bottom[idx],
                    )
                {
                    matched_p.extend(node.span_p[0]..node.span_p[1]);
                    matched_q.extend(node.span_q[0]..node.span_q[1]);
                }
            }
            let mut changed = false;
            for (idx, node) in nodes.iter().enumerate() {
                if !active[idx] {
                    continue;
                }
                if !node_supported(
                    node,
                    comp_origins_len[idx],
                    reaches_top[idx],
                    reaches_bottom[idx],
                ) {
                    active[idx] = false;
                    changed = true;
                    continue;
                }
                let [p0, p1] = node.span_p;
                let [q0, q1] = node.span_q;
                let is_literal = node.shift.is_none();
                let attached_below = is_literal
                    && p1 < rows_p.end
                    && !matched_p.contains(&p1)
                    && stack_step(p1 - 1, p1)
                    && (size(&source_units[p1 - 1], doc) - size(&source_units[p1], doc)).abs()
                        < 0.5
                    && q1 < rows_q.end
                    && !matched_q.contains(&q1)
                    && stack_step(q1 - 1, q1)
                    && (size(&source_units[q1 - 1], doc) - size(&source_units[q1], doc)).abs()
                        < 0.5;
                let attached_above = is_literal
                    && p0 > rows_p.start
                    && !matched_p.contains(&(p0 - 1))
                    && stack_step(p0 - 1, p0)
                    && (size(&source_units[p0 - 1], doc) - size(&source_units[p0], doc)).abs()
                        < 0.5
                    && q0 > rows_q.start
                    && !matched_q.contains(&(q0 - 1))
                    && stack_step(q0 - 1, q0)
                    && (size(&source_units[q0 - 1], doc) - size(&source_units[q0], doc)).abs()
                        < 0.5;
                let clear_top = reaches_top[idx]
                    && !attached_below
                    && !(rows_p.start..p0)
                        .any(|m| !matched_p.contains(&m) && (p0..p1).any(|u| overlaps_h(u, m)))
                    && !(rows_q.start..q0)
                        .any(|m| !matched_q.contains(&m) && (q0..q1).any(|u| overlaps_h(u, m)));
                let clear_bottom = reaches_bottom[idx]
                    && !attached_above
                    && !(p1..rows_p.end)
                        .any(|m| !matched_p.contains(&m) && (p0..p1).any(|u| overlaps_h(u, m)))
                    && !(q1..rows_q.end)
                        .any(|m| !matched_q.contains(&m) && (q0..q1).any(|u| overlaps_h(u, m)));
                node_clear_top[idx] = clear_top;
                node_clear_bottom[idx] = clear_bottom;
                if !(clear_top || clear_bottom) {
                    active[idx] = false;
                    changed = true;
                }
            }
            if !changed {
                break;
            }
        }
        for (idx, node) in nodes.iter().enumerate() {
            if !active[idx] {
                continue;
            }
            for span in [node.span_p, node.span_q] {
                if node.direct {
                    spans.insert(span);
                    units.extend(span[0]..span[1]);
                } else {
                    stamp_spans.insert(span);
                    stamp_units.extend(span[0]..span[1]);
                    if node_clear_top[idx] && !node_clear_bottom[idx] {
                        top_stamp_spans.insert(span);
                        top_stamp_units.extend(span[0]..span[1]);
                    }
                    if node_clear_bottom[idx] {
                        bottom_stamp_spans.insert(span);
                        bottom_stamp_units.extend(span[0]..span[1]);
                    }
                }
            }
        }
    }

    let expand_edge_units = |seed_units: &Set<usize>| {
        let mut out = Set::new();
        for p in 0..doc.pages.len() {
            crate::checkpoint();
            let rows = page_range(source_units, p);
            for k in rows.clone() {
                crate::checkpoint();
                if near_top(k) || near_bottom(p, k) || seed_units.contains(&k) {
                    out.insert(k);
                }
            }
            let base = rows.start;
            if !rows.clone().any(|k| seed_units.contains(&k)) {
                continue;
            }
            let mut reach = vec![None::<usize>; rows.len()];
            for k in rows.clone() {
                if seed_units.contains(&k) {
                    reach[k - base] = Some(0);
                } else if k > base && stack_step(k - 1, k) {
                    reach[k - base] = reach[k - 1 - base]
                        .map(|d| d + 1)
                        .filter(|&d| d < MAX_REFLOW);
                }
            }
            for k in rows.clone().rev() {
                if !seed_units.contains(&k)
                    && k + 1 < rows.end
                    && stack_step(k, k + 1)
                    && let Some(d) = reach[k + 1 - base].map(|d| d + 1).filter(|&d| d < MAX_REFLOW)
                {
                    reach[k - base] = Some(reach[k - base].map_or(d, |cur| cur.min(d)));
                }
            }
            for k in rows {
                if reach[k - base].is_some() {
                    out.insert(k);
                }
            }
        }
        out
    };
    let edge_units = expand_edge_units(&units);
    let stamp_edge_units = expand_edge_units(&stamp_units);

    RunningMatter {
        spans,
        stamp_spans,
        top_stamp_spans,
        bottom_stamp_spans,
        units,
        stamp_units,
        top_stamp_units,
        bottom_stamp_units,
        edge_units,
        stamp_edge_units,
    }
}

pub struct WordSpan {
    unit: usize,
    range: Range<usize>,
}

impl WordSpan {
    pub fn locations(&self, source: &[Unit], doc: &Doc, side: &str) -> Vec<V> {
        let unit = &source[self.unit];
        locations(&unit.m.refs[self.range.clone()], doc, side, &unit.id)
    }
}

struct PassageWord<'a> {
    text: &'a str,
    span: WordSpan,
}

fn passage_words<'a>(units: &'a [Unit], span: &[usize]) -> Vec<PassageWord<'a>> {
    let mut result = Vec::new();
    for &unit in span {
        let mut offset = 0;
        for part in units[unit].m.raw.split_inclusive(ws) {
            let start = offset;
            offset += part.chars().count();
            let text = part.trim_end_matches(ws);
            if !text.is_empty() {
                result.push(PassageWord {
                    text,
                    span: WordSpan { unit, range: start..start + text.chars().count() },
                });
            }
        }
    }
    result
}

pub struct OrderConflict {
    pub rows: [[usize; 2]; 2],
    pub words: Option<[WordSpan; 2]>,
    pub phrases: [String; 2],
    pub baseline_before: bool,
    pub ambiguous_margin: bool,
}

// Use only established correspondences of original source ranges. Index both
// sides once so a fragment can ask for its next witness in either reading order.
pub struct SourceOrder {
    by_side: [Vec<[[usize; 2]; 2]>; 2],
    stamp_pairs: Set<[[usize; 2]; 2]>,
    one_sided_edits: [Set<usize>; 2],
    running: [Set<usize>; 2],
    stamp_units: [Set<usize>; 2],
    top_stamp_units: [Set<usize>; 2],
    folio_footer_units: [Set<usize>; 2],
    stacked_bottom_stamps: [Set<usize>; 2],
}

fn body_column_rows(crossing: &Crossing, side: usize, units: &[Unit], doc: &Doc) -> Vec<usize> {
    let opening = &units[crossing.spans[side][0]];
    crossing.spans[side]
        .iter()
        .copied()
        .chain(
            crossing.bounds[side]
                .into_iter()
                .filter(|&b| same_column(&units[b], opening, doc)),
        )
        .collect()
}

fn in_body_lane(
    range: Range<usize>,
    crossing: &Crossing,
    side: usize,
    units: &[Unit],
    doc: &Doc,
) -> bool {
    let opening = &units[crossing.spans[side][0]];
    if range.clone().all(|k| same_column(&units[k], opening, doc)) {
        return true;
    }
    if !range.clone().all(|k| prose(&units[k], doc)) {
        return false;
    }
    // An outdented, indented, or centered heading or paragraph can differ in
    // type size and origin while spanning the horizontal range of the body
    // lane. Exclude lines belonging to an adjacent margin column whose
    // same-page column neighbors sit outside that body range.
    let w0 = range.clone().map(|k| units[k].spans[0][0]).fold(f64::INFINITY, f64::min);
    let w1 = range.clone().map(|k| units[k].spans[0][1]).fold(f64::NEG_INFINITY, f64::max);
    let body_rows = body_column_rows(crossing, side, units, doc);
    let left = body_rows.iter().map(|&i| units[i].spans[0][0]).fold(f64::INFINITY, f64::min);
    let right = body_rows.iter().map(|&i| units[i].spans[0][1]).fold(f64::NEG_INFINITY, f64::max);
    if w0 > right || w1 < left {
        return false;
    }
    let first_unit = &units[range.start];
    let last_unit = &units[range.end - 1];
    let first_page = page_range(units, first_unit.page());
    let last_page = page_range(units, last_unit.page());
    let back = (first_page.start..range.start)
        .rev()
        .take_while(|&k| same_column(first_unit, &units[k], doc));
    let forward = (range.end..last_page.end)
        .take_while(|&k| same_column(last_unit, &units[k], doc));
    !back.chain(forward).any(|k| {
        units[k].spans[0][1] < left || units[k].spans[0][0] > right
    })
}

impl SourceOrder {
    pub fn new(
        rows: impl Iterator<Item = [[usize; 2]; 2]>,
        sources: [&SourceIndex; 2],
        boundaries: [&[bool]; 2],
        docs: [&Doc; 2],
        one_sided_edits: [Set<usize>; 2],
    ) -> Self {
        let running =
            [0, 1].map(|s| running_page_slots(sources[s].units, boundaries[s], docs[s]));
        let same_slot_alignment = |a: &Unit, da: &Doc, b: &Unit, db: &Doc| {
            let ca = a.m.refs.iter().flatten().next().unwrap().ch(da);
            let cb = b.m.refs.iter().flatten().next().unwrap().ch(db);
            (ca.origin[1] - cb.origin[1]).abs() <= 0.1
                && ((ca.origin[0] - cb.origin[0]).abs() <= 1.0
                    || (a.spans[0][0].midpoint(a.spans[0][1])
                        - b.spans[0][0].midpoint(b.spans[0][1]))
                        .abs()
                        <= 1.0
                    || (a.spans[0][1] - b.spans[0][1]).abs() <= 1.0)
        };
        let is_running = |s: usize, r: [usize; 2]| running[s].spans.contains(&r);
        let in_edge = |s: usize, r: [usize; 2]| {
            (r[0]..r[1]).all(|i| running[s].edge_units.contains(&i))
        };
        let is_stamp = |s: usize, r: [usize; 2]| running[s].stamp_spans.contains(&r);
        let in_stamp_edge = |s: usize, r: [usize; 2]| {
            (r[0]..r[1]).all(|i| running[s].stamp_edge_units.contains(&i))
        };
        let mut stamp_pairs = Set::new();
        let mut old: Vec<_> = rows.filter(|&[r0, r1]| {
            crate::checkpoint();
            let a = &sources[0].units[r0[0]];
            let b = &sources[1].units[r1[0]];
            let single_page = a.page() == sources[0].units[r0[1] - 1].page()
                && b.page() == sources[1].units[r1[1] - 1].page();
            let same_page = single_page && a.page() == b.page();
            let same_origin = same_slot_alignment(a, docs[0], b, docs[1]);
            let both_running = is_running(0, r0) && is_running(1, r1);
            let same_running_slot = same_origin
                && ((is_running(0, r0) && in_edge(1, r1))
                    || (is_running(1, r1) && in_edge(0, r0)));
            if same_page && (both_running || same_running_slot) {
                return false;
            }
            let both_stamp = is_stamp(0, r0) && is_stamp(1, r1);
            let same_stamp_slot = same_origin
                && ((is_stamp(0, r0) && in_stamp_edge(1, r1))
                    || (is_stamp(1, r1) && in_stamp_edge(0, r0)));
            if same_page && (both_stamp || same_stamp_slot) {
                stamp_pairs.insert([r0, r1]);
            }
            true
        }).collect();
        old.sort_unstable();
        let mut revised = old.clone();
        revised.sort_unstable_by_key(|row| [row[1], row[0]]);
        let mut stamp_units = [running[0].stamp_units.clone(), running[1].stamp_units.clone()];
        let mut top_stamp_units = [
            running[0].top_stamp_units.clone(),
            running[1].top_stamp_units.clone(),
        ];
        let mut bottom_stamp_units = [
            running[0].bottom_stamp_units.clone(),
            running[1].bottom_stamp_units.clone(),
        ];
        for &[r0, r1] in &stamp_pairs {
            stamp_units[0].extend(r0[0]..r0[1]);
            stamp_units[1].extend(r1[0]..r1[1]);
            let top_pair = (running[0].top_stamp_spans.contains(&r0)
                || running[1].top_stamp_spans.contains(&r1))
                && !running[0].bottom_stamp_spans.contains(&r0)
                && !running[1].bottom_stamp_spans.contains(&r1);
            if top_pair {
                top_stamp_units[0].extend(r0[0]..r0[1]);
                top_stamp_units[1].extend(r1[0]..r1[1]);
            } else {
                bottom_stamp_units[0].extend(r0[0]..r0[1]);
                bottom_stamp_units[1].extend(r1[0]..r1[1]);
            }
        }
        // Evaluate top and bottom edge bands separately. A fixed running header
        // never turns a distant single-line footer into a multi-row block; only
        // contiguous bottom-band stamp lines sharing a column form a local stack.
        let stacked_bottom_stamps = [0, 1].map(|s| {
            let units = sources[s].units;
            let mut by_page = Map::<usize, Vec<usize>>::new();
            for &k in &bottom_stamp_units[s] {
                by_page.entry(units[k].page()).or_default().push(k);
            }
            let mut stacked = Set::new();
            for rows in by_page.values_mut() {
                rows.sort_unstable();
                for (pos, &j) in rows.iter().enumerate() {
                    crate::checkpoint();
                    for &k in &rows[pos + 1..] {
                        if same_column(&units[j], &units[k], docs[s])
                            && (j + 1..k).all(|m| {
                                bottom_stamp_units[s].contains(&m) || running[s].units.contains(&m)
                            })
                        {
                            stacked.insert(j);
                            stacked.insert(k);
                        }
                    }
                }
            }
            stacked
        });
        let folio_footer_units = [0, 1].map(|s| {
            let units = sources[s].units;
            let doc = docs[s];
            let bnd = boundaries[s];
            let mut out = Set::new();
            let is_non_direct_stamp =
                |k: usize| bottom_stamp_units[s].contains(&k) && !running[s].units.contains(&k);
            let near_page_bottom = |p: usize, k: usize| -> bool {
                prose(&units[k], doc) && {
                    let ch = units[k].m.refs.iter().flatten().next().unwrap().ch(doc);
                    doc.pages[p].height - ch.origin[1] <= 8. * ch.size
                }
            };
            let footer_block_step = |m: usize| -> bool {
                if m >= bnd.len()
                    || !bnd[m]
                    || !same_column(&units[m], &units[m + 1], doc)
                    || (size(&units[m], doc) - size(&units[m + 1], doc)).abs() >= 0.5
                {
                    return false;
                }
                if is_non_direct_stamp(m) && is_non_direct_stamp(m + 1) {
                    let end_ch = units[m].m.refs.iter().flatten().last().unwrap().ch(doc);
                    let next_ch = units[m + 1].m.refs.iter().flatten().next().unwrap().ch(doc);
                    let dy = next_ch.origin[1] - end_ch.origin[1];
                    return dy > 2. && dy <= 2.5 * end_ch.size.max(next_ch.size);
                }
                true
            };
            for p in 0..doc.pages.len() {
                crate::checkpoint();
                let rows = page_range(units, p);
                if rows.is_empty() {
                    continue;
                }
                let is_footer_member =
                    |k: usize| bottom_stamp_units[s].contains(&k) || running[s].units.contains(&k);
                if !is_footer_member(rows.end - 1) {
                    continue;
                }
                let mut start = rows.end - 1;
                while start > rows.start
                    && is_footer_member(start - 1)
                    && footer_block_step(start - 1)
                {
                    start -= 1;
                }
                if start > rows.start && bnd[start - 1] {
                    continue;
                }
                if !(start..rows.end).any(|k| running[s].units.contains(&k)) {
                    continue;
                }
                if !(start..rows.end)
                    .any(|k| is_non_direct_stamp(k) && near_page_bottom(p, k))
                {
                    continue;
                }
                for k in start..rows.end {
                    if bottom_stamp_units[s].contains(&k) {
                        out.insert(k);
                    }
                }
            }
            out
        });
        let running_units = running.map(|r| r.units);
        Self {
            by_side: [old, revised],
            stamp_pairs,
            one_sided_edits,
            running: running_units,
            stamp_units,
            top_stamp_units,
            folio_footer_units,
            stacked_bottom_stamps,
        }
    }

    fn has_smaller_type(
        &self,
        range: Range<usize>,
        crossing: &Crossing,
        side: usize,
        units: &[Unit],
        doc: &Doc,
    ) -> bool {
        let body_size = size(&units[crossing.spans[side][0]], doc);
        let row_size = range
            .map(|k| size(&units[k], doc))
            .fold(0.0_f64, f64::max);
        row_size + 0.5 < body_size
    }

    fn is_smaller_stamp(
        &self,
        row: [[usize; 2]; 2],
        crossing: &Crossing,
        sources: [&SourceIndex; 2],
        docs: [&Doc; 2],
    ) -> bool {
        self.stamp_pairs.contains(&row)
            && (0..2).all(|s| {
                self.has_smaller_type(
                    row[s][0]..row[s][1],
                    crossing,
                    s,
                    sources[s].units,
                    docs[s],
                )
            })
    }

    // For an interior cross-page seam, smaller-type stamps are established page
    // furniture when they sit in the top header band before the page's body
    // prose, belong to an outdented detached bottom footer stack whose stamp
    // lines are compactly spaced (`dy <= 2.5 * size`), independently reach the
    // bottom page-edge band (`height - y <= 8 * size`), and terminate on a
    // confirmed direct running slot (such as `Page N of M`), or start in the
    // outer left paper-edge margin band far outside the body column. Interior,
    // body-column, or paragraph-spaced smaller-type lines remain ambiguous
    // between a clause/note and a footer, so their relative order is retained.
    fn stamp_is_top_or_outdented(
        &self,
        mut range: Range<usize>,
        crossing: &Crossing,
        side: usize,
        units: &[Unit],
        doc: &Doc,
    ) -> bool {
        let body_rows = body_column_rows(crossing, side, units, doc);
        let left = body_rows
            .iter()
            .map(|&i| units[i].spans[0][0])
            .fold(f64::INFINITY, f64::min);
        range.all(|k| {
            let row_size = size(&units[k], doc);
            let w0 = units[k].spans[0][0];
            let outdented_left = !body_rows.iter().any(|&b| same_column(&units[k], &units[b], doc))
                && w0 < left;
            self.top_stamp_units[side].contains(&k)
                || (outdented_left && self.folio_footer_units[side].contains(&k))
                || (outdented_left && w0 <= 6. * row_size && left >= 2. * w0)
        })
    }

    pub fn conflicts(
        &self,
        crossing: &Crossing,
        sources: [&SourceIndex; 2],
        docs: [&Doc; 2],
    ) -> Vec<OrderConflict> {
        let span = &crossing.spans;
        let mut candidates = Set::new();
        for side in 0..2 {
            let rows = &self.by_side[side];
            let start = rows.partition_point(|row| row[side][1] <= span[side][0]);
            candidates.extend(
                rows[start..]
                    .iter()
                    .copied()
                    .filter(|row| row[side][0] > span[side][0])
                    .take_while(|row| row[side][1] <= *span[side].last().unwrap()),
            );
        }
        if candidates.is_empty() {
            return vec![];
        }
        let words = [0, 1].map(|s| passage_words(sources[s].units, &span[s]));
        let texts = words.each_ref().map(|items| items.iter().map(|w| w.text).collect::<Vec<_>>());
        let (prefix, suffix) = shared_word_ends(&texts[0], &texts[1]);
        let word_pairs = || (0..prefix).map(|i| [i, i]).chain(
            (0..suffix).map(|i| [words[0].len() - suffix + i, words[1].len() - suffix + i]),
        );
        let both_cross = (0..2).all(|s| {
            let units = sources[s].units;
            units[span[s][0]].page() != units[*span[s].last().unwrap()].page()
        });
        let mut conflicts = Vec::new();
        for row in candidates {
            crate::checkpoint();
            if !(0..2).all(|s| {
                in_body_lane(row[s][0]..row[s][1], crossing, s, sources[s].units, docs[s])
            }) {
                continue;
            }
            // Obtain the relative-order inversion fact across the paired range
            // first, before evaluating whether independent page-margin evidence
            // confirms a fixed header or footer role.
            let mut switched = word_pairs().filter(|pair| {
                (words[0][pair[0]].span.unit < row[0][0]) != (words[1][pair[1]].span.unit < row[1][0])
            });
            let Some(first) = switched.next() else { continue };
            let baseline_before = words[0][first[0]].span.unit < row[0][0];
            let mut unit_last = first;
            let mut phrase_last = first;
            let mut unit_contiguous = true;
            for next in switched {
                if (0..2).all(|s| next[s] == phrase_last[s] + 1)
                    && (words[0][next[0]].span.unit < row[0][0]) == baseline_before
                {
                    phrase_last = next;
                    if unit_contiguous
                        && (0..2).all(|s| words[s][next[s]].span.unit == words[s][first[s]].span.unit)
                    {
                        unit_last = next;
                    } else {
                        unit_contiguous = false;
                    }
                } else {
                    break;
                }
            }
            let smaller_stamp = self.is_smaller_stamp(row, crossing, sources, docs);
            if smaller_stamp
                && (0..2).all(|s| {
                    self.stamp_is_top_or_outdented(
                        row[s][0]..row[s][1],
                        crossing,
                        s,
                        sources[s].units,
                        docs[s],
                    )
                })
            {
                continue;
            }
            let phrases = [0, 1].map(|s| {
                words[s][first[s]..=phrase_last[s]]
                    .iter()
                    .map(|w| w.text)
                    .collect::<Vec<_>>()
                    .join(" ")
            });
            let exact_words = both_cross.then(|| {
                [0, 1].map(|s| {
                    let beginning = &words[s][first[s]].span;
                    WordSpan {
                        unit: beginning.unit,
                        range: beginning.range.start..words[s][unit_last[s]].span.range.end,
                    }
                })
            });
            conflicts.push(OrderConflict {
                rows: row,
                words: exact_words,
                phrases,
                baseline_before,
                ambiguous_margin: smaller_stamp,
            });
        }
        conflicts.sort_unstable_by_key(|conflict| conflict.rows);
        conflicts
    }

    pub fn reordered(
        &self,
        crossing: &Crossing,
        sources: [&SourceIndex; 2],
        docs: [&Doc; 2],
        remaining: &mut u64,
    ) -> Option<bool> {
        // An established same-lane correspondence after the closing bound on
        // one side and before the opening bound on the other witnesses an
        // order inversion across the bounded passage. Smaller-type page-edge
        // stamps lack independent body-order proof and never force Moved.
        for side in 0..2 {
            let peer = 1 - side;
            let end = crossing.bounds[side][1];
            let start = crossing.bounds[peer][0];
            let rows = &self.by_side[side];
            let offset = rows.partition_point(|row| row[side][0] <= end);
            let mut tail = crossing.bounds.map(|bounds| [bounds[1], bounds[1] + 1]);
            for &row in &rows[offset..] {
                crate::checkpoint();
                if self.is_smaller_stamp(row, crossing, sources, docs) {
                    continue;
                }
                *remaining = remaining.checked_sub(1)?;
                let here = sources[side].units;
                let there = sources[peer].units;
                if !in_body_lane(row[side][0]..row[side][1], crossing, side, here, docs[side]) {
                    continue;
                }
                if !in_body_lane(row[peer][0]..row[peer][1], crossing, peer, there, docs[peer]) {
                    break;
                }
                if row[peer][1] <= start {
                    return Some(true);
                }
                // The end of a discovered passage can still have local
                // continuation lines. Extend through the next paired
                // range on the same or adjacent page and lane on both sides.
                if !self.follows_tail(crossing, tail, row, sources, docs, remaining)? {
                    break;
                }
                tail = row;
            }
        }
        Some(false)
    }

    pub fn body_inversion(
        &self,
        crossing: &Crossing,
        sources: [&SourceIndex; 2],
        docs: [&Doc; 2],
    ) -> BodyInversion {
        let [old, new] = &crossing.spans;
        let [[b0, a0], [b1, a1]] = crossing.bounds;
        let (old_start, old_end) = (old[0], *old.last().unwrap());
        let (new_start, new_end) = (new[0], *new.last().unwrap());
        let rows0 = &self.by_side[0];
        let is_stationary_within_bounds = |row: [[usize; 2]; 2]| -> bool {
            if !(row[0][0] > b0
                && row[0][1] <= a0
                && row[1][0] > b1
                && row[1][1] <= a1
                && same_glyph_positions(row, sources, docs))
            {
                return false;
            }
            for &other in &rows0[rows0.partition_point(|r| r[0][0] <= b0)..] {
                if other[0][0] >= a0 {
                    break;
                }
                crate::checkpoint();
                if !(other[1][0] > b1 && other[1][1] <= a1) {
                    continue;
                }
                let monotone_with_crossing = (other[0][1] <= old_start && other[1][1] <= new_start)
                    || (other[0][0] > old_end && other[1][0] > new_end);
                if !monotone_with_crossing {
                    continue;
                }
                let inverts_other = (row[0][1] <= other[0][0] && row[1][0] >= other[1][1])
                    || (row[0][0] >= other[0][1] && row[1][1] <= other[1][0]);
                if inverts_other
                    && !self.is_smaller_stamp(other, crossing, sources, docs)
                    && (0..2).all(|s| {
                        in_body_lane(
                            other[s][0]..other[s][1],
                            crossing,
                            s,
                            sources[s].units,
                            docs[s],
                        )
                    })
                {
                    return false;
                }
            }
            true
        };
        let mut inv = BodyInversion::default();
        let mut record = |row: [[usize; 2]; 2]| -> bool {
            if !self.is_smaller_stamp(row, crossing, sources, docs)
                && (0..2).all(|s| {
                    in_body_lane(row[s][0]..row[s][1], crossing, s, sources[s].units, docs[s])
                })
            {
                inv.any = true;
                if is_stationary_within_bounds(row) {
                    inv.against_stationary = true;
                    return true;
                }
            }
            false
        };
        for &row in &rows0[rows0.partition_point(|r| r[0][0] <= b0)..] {
            if row[0][0] >= old_start {
                break;
            }
            crate::checkpoint();
            if row[0][1] <= old_start && row[1][0] > new_end && record(row) {
                return inv;
            }
        }
        for &row in &rows0[rows0.partition_point(|r| r[0][0] <= old_end)..] {
            if row[0][0] >= a0 {
                break;
            }
            crate::checkpoint();
            if row[1][1] <= new_start && record(row) {
                return inv;
            }
        }
        let rows1 = &self.by_side[1];
        for &row in &rows1[rows1.partition_point(|r| r[1][0] <= b1)..] {
            if row[1][0] >= new_start {
                break;
            }
            crate::checkpoint();
            if row[1][1] <= new_start && row[0][0] > old_end && record(row) {
                return inv;
            }
        }
        for &row in &rows1[rows1.partition_point(|r| r[1][0] <= new_end)..] {
            if row[1][0] >= a1 {
                break;
            }
            crate::checkpoint();
            if row[0][1] <= old_start && record(row) {
                return inv;
            }
        }
        inv
    }

    pub fn ambiguous_passage_stamps(
        &self,
        crossing: &Crossing,
        sources: [&SourceIndex; 2],
        docs: [&Doc; 2],
        remaining: &mut u64,
    ) -> Option<Vec<OrderConflict>> {
        let phrases = [0, 1].map(|s| words(&passage(sources[s].units, &crossing.spans[s]).m.raw));
        let mut out = Vec::new();
        for side in 0..2 {
            let peer = 1 - side;
            let end = crossing.bounds[side][1];
            let start = crossing.bounds[peer][0];
            let here = sources[side].units;
            let rows = &self.by_side[side];
            let offset = rows.partition_point(|row| row[side][0] <= end);
            let mut cursor = end + 1;
            let ignorable = |i: usize| {
                self.one_sided_edits[side].contains(&i)
                    || self.running[side].contains(&i)
                    || (self.stamp_units[side].contains(&i)
                        && self.has_smaller_type(i..i + 1, crossing, side, here, docs[side]))
                    || !in_body_lane(i..i + 1, crossing, side, here, docs[side])
            };
            'rows: for &row in &rows[offset..] {
                crate::checkpoint();
                *remaining = remaining.checked_sub(1)?;
                while cursor < row[side][0] {
                    crate::checkpoint();
                    if !ignorable(cursor) {
                        break 'rows;
                    }
                    cursor += 1;
                }
                if !self.is_smaller_stamp(row, crossing, sources, docs) {
                    if in_body_lane(row[side][0]..row[side][1], crossing, side, here, docs[side]) {
                        break;
                    }
                    cursor = cursor.max(row[side][1]);
                    continue;
                }
                cursor = cursor.max(row[side][1]);
                let stacked_in_body_col = (0..2).all(|s| {
                    let u = sources[s].units;
                    let range = row[s][0]..row[s][1];
                    range.clone().any(|k| self.stacked_bottom_stamps[s].contains(&k))
                        && !self.stamp_is_top_or_outdented(range.clone(), crossing, s, u, docs[s])
                        && in_body_lane(range, crossing, s, u, docs[s])
                });
                if stacked_in_body_col && row[peer][1] <= start {
                    out.push(OrderConflict {
                        rows: row,
                        words: None,
                        phrases: phrases.clone(),
                        baseline_before: side == 0,
                        ambiguous_margin: true,
                    });
                }
            }
        }
        out.sort_unstable_by_key(|c| c.rows);
        out.dedup_by_key(|c| c.rows);
        Some(out)
    }

    fn follows_tail(
        &self,
        crossing: &Crossing,
        tail: [[usize; 2]; 2],
        row: [[usize; 2]; 2],
        sources: [&SourceIndex; 2],
        docs: [&Doc; 2],
        remaining: &mut u64,
    ) -> Option<bool> {
        for side in 0..2 {
            let units = sources[side].units;
            let previous = &units[tail[side][1] - 1];
            let next = &units[row[side][0]];
            if row[side][0] < tail[side][1]
                || next.page() > previous.page() + 1
                || !in_body_lane(row[side][0]..row[side][1], crossing, side, units, docs[side])
            {
                return Some(false);
            }
            for i in tail[side][1]..row[side][0] {
                crate::checkpoint();
                *remaining = remaining.checked_sub(1)?;
                let exempt_stamp_unit = self.stamp_units[side].contains(&i)
                    && self.has_smaller_type(i..i + 1, crossing, side, units, docs[side]);
                if !self.one_sided_edits[side].contains(&i)
                    && !self.running[side].contains(&i)
                    && !exempt_stamp_unit
                    && in_body_lane(i..i + 1, crossing, side, units, docs[side])
                {
                    return Some(false);
                }
            }
        }
        Some(true)
    }
}

fn preserved_inner_anchors(
    scope: Scope,
    sources: [&SourceIndex; 2],
    boundaries: [&[bool]; 2],
    docs: [&Doc; 2],
    running: &[RunningMatter; 2],
) -> Vec<[usize; 2]> {
    let [[b0, a0], [b1, a1]] = scope;
    let is_excluded = |side: usize, k: usize| {
        let units = sources[side].units;
        let b = boundaries[side];
        let wrapped_fragment = (!completes_sentence(&units[k]) && k < b.len() && b[k])
            || (k > 0 && b[k - 1] && !completes_sentence(&units[k - 1]));
        wrapped_fragment
            || running[side].units.contains(&k)
            || running[side].stamp_units.contains(&k)
    };
    let mut raw = Vec::new();
    for k0 in (b0 + 1)..a0 {
        if is_excluded(0, k0) {
            continue;
        }
        let u_b0 = &sources[0].units[b0];
        let u_k0 = &sources[0].units[k0];
        if !same_column(u_b0, u_k0, docs[0]) && !heads_body_table(sources[0], docs[0], k0, u_b0) {
            continue;
        }
        let Some(k1) = peer_anchor(u_k0, sources[0], sources[1]) else {
            continue;
        };
        if !(b1 + 1..a1).contains(&k1) || is_excluded(1, k1) {
            continue;
        }
        let u_b1 = &sources[1].units[b1];
        let u_k1 = &sources[1].units[k1];
        if !same_column(u_b1, u_k1, docs[1]) && !heads_body_table(sources[1], docs[1], k1, u_b1) {
            continue;
        }
        raw.push([k0, k1]);
    }
    if raw.len() <= 1 {
        return raw;
    }
    // Keep the strongest order-preserving chain of intermediate bilateral
    // anchors so a relocated single line cannot cancel stationary section bounds.
    let n = raw.len();
    let mut best = vec![(0usize, 0usize); n];
    let mut prev = vec![None::<usize>; n];
    let mut end = 0;
    for i in 0..n {
        let len = sources[0].units[raw[i][0]].m.raw.len().max(1);
        best[i] = (1, len);
        for j in 0..i {
            if raw[j][0] < raw[i][0] && raw[j][1] < raw[i][1] {
                let cand = (best[j].0 + 1, best[j].1 + len);
                if cand > best[i] {
                    best[i] = cand;
                    prev[i] = Some(j);
                }
            }
        }
        if best[i] > best[end] {
            end = i;
        }
    }
    let mut chain = Vec::new();
    let mut cur = Some(end);
    while let Some(i) = cur {
        chain.push(raw[i]);
        cur = prev[i];
    }
    chain.reverse();
    chain
}

pub fn plan(
    sources: [&SourceIndex; 2],
    boundaries: [&[bool]; 2],
    docs: [&Doc; 2],
    candidates: &mut u64,
    limit: u64,
    products: &mut u64,
    token_limit: u64,
) -> Option<PaginationPlan> {
    let mut seeds = Vec::new();
    for side in 0..2 {
        collect_crossings(&mut seeds, sources, docs, side);
    }
    let running = (!seeds.is_empty())
        .then(|| [0, 1].map(|s| running_page_slots(sources[s].units, boundaries[s], docs[s])));
    let mut seed_done = vec![false; seeds.len()];
    let mut tested_pairs = Map::<[Span; 2], bool>::new();
    let mut tested_local = Map::<[Span; 2], u64>::new();
    let mut tested_retained = Set::<[Span; 2]>::new();
    let mut pair_scopes = Map::<[Span; 2], Scope>::new();
    let mut step = 0;
    loop {
        let mut batch = Map::<Scope, ([Vec<Span>; 2], Vec<usize>)>::new();
        for (idx, seed) in seeds.iter().enumerate() {
            if !seed_done[idx]
                && let Some(&scope) = seed.scopes.get(step)
            {
                let entry = batch.entry(scope).or_default();
                entry.0[seed.side].push(seed.span.clone());
                entry.1.push(idx);
            }
        }
        if batch.is_empty() {
            break;
        }
        step += 1;
        let mut batch: Vec<_> = batch.into_iter().collect();
        batch.sort_unstable_by_key(|(scope, _)| *scope);
        for (scope, (mut spans, seed_indices)) in batch {
            for side in 0..2 {
                scope_passages(
                    sources[side],
                    boundaries[side],
                    docs[side],
                    scope[side],
                    &mut spans[side],
                );
            }
            let inner_anchors = if let Some(ref running) = running {
                preserved_inner_anchors(scope, sources, boundaries, docs, running)
            } else {
                Vec::new()
            };
            let crosses_anchor = |a: &[usize], b: &[usize], [k0, k1]: [usize; 2]| {
                (*a.last().unwrap() < k0 && b[0] > k1) || (a[0] > k0 && *b.last().unwrap() < k1)
            };
            let crosses_section = |a: &[usize], b: &[usize]| {
                inner_anchors.iter().any(|&anc| crosses_anchor(a, b, anc))
            };
            let same_section = |a: &[usize], b: &[usize]| {
                !crosses_section(a, b)
                    && inner_anchors.iter().all(|&[k0, k1]| {
                        a.contains(&k0)
                            || b.contains(&k1)
                            || ((*a.last().unwrap() < k0) == (*b.last().unwrap() < k1)
                                && (a[0] > k0) == (b[0] > k1))
                    })
            };
            let anchor_consistent = |a: &[usize], b: &[usize]| {
                !inner_anchors
                    .iter()
                    .any(|&[k0, k1]| (a == [k0]) != (b == [k1]))
            };
            let disjoint = |a: &[usize], b: &[usize]| !a.iter().any(|u| b.contains(u));
            let texts = [0, 1].map(|side| {
                let units = sources[side].units;
                spans[side]
                    .iter()
                    .map(|span| {
                        let parts: Vec<_> = span
                            .iter()
                            .map(|&i| words(&units[i].m.raw))
                            .collect();
                        let crosses = units[span[0]].page() != units[*span.last().unwrap()].page();
                        let seam = crosses.then(|| parts[0].split(' ').count());
                        let wording = parts.join(" ");
                        let length = wording.split(' ').count();
                        (wording, seam, length)
                    })
                    .collect::<Vec<_>>()
            });
            let mut local_weight = |i_loc: usize,
                                    j_loc: usize,
                                    candidates: &mut u64,
                                    products: &mut u64|
             -> Option<u64> {
                let old_loc = &spans[0][i_loc];
                let new_loc = &spans[1][j_loc];
                let (old_t, old_s, _) = &texts[0][i_loc];
                let (new_t, new_s, _) = &texts[1][j_loc];
                if old_t == new_t {
                    return Some(10_000);
                }
                let key = [old_loc.clone(), new_loc.clone()];
                if let Some(&cached) = tested_local.get(&key) {
                    return Some(cached);
                }
                if (old_loc.len() > 1 && old_s.is_none()) || (new_loc.len() > 1 && new_s.is_none())
                {
                    if *candidates >= limit {
                        return None;
                    }
                    if bounded_edit(old_t, new_t, [*old_s, *new_s]) {
                        *candidates += 1;
                        let w = bounded_word_weight(old_t, new_t);
                        tested_local.insert(key, w);
                        return Some(w);
                    }
                    return Some(0);
                }
                if *candidates >= limit {
                    return None;
                }
                if bounded_edit(old_t, new_t, [*old_s, *new_s]) {
                    *candidates += 1;
                    let w = bounded_word_weight(old_t, new_t);
                    tested_local.insert(key, w);
                    return Some(w);
                }
                if old_loc.len() == 1 && new_loc.len() == 1 {
                    let ta = tokenize(&sources[0].units[old_loc[0]].m.text);
                    let tb = tokenize(&sources[1].units[new_loc[0]].m.text);
                    let work = work_product(ta.len(), tb.len());
                    if work > token_limit.saturating_sub(*products) {
                        return None;
                    }
                    *candidates += 1;
                    *products += work;
                    let score = if !ta.is_empty() && !tb.is_empty() {
                        token_score(lcs_length(&ta, &tb), ta.len(), tb.len())
                    } else {
                        0.0
                    };
                    let w = if score >= MIN_SCORE {
                        ((score * 10_000.0).round() as u64).clamp(1, 9_999)
                    } else {
                        0
                    };
                    tested_local.insert(key, w);
                    return Some(w);
                }
                *candidates += 1;
                tested_local.insert(key, 0);
                Some(0)
            };
            let mut matches = [Set::new(), Set::new()];
            let mut retained_splits = vec![];
            let mut matched_pairs = Vec::new();
            let mut matched_indices = Vec::new();
            for (i, old) in spans[0].iter().enumerate() {
                for (j, new) in spans[1].iter().enumerate() {
                    let (old_text, old_seam, old_len) = &texts[0][i];
                    let (new_text, new_seam, new_len) = &texts[1][j];
                    if old_seam.is_none() && new_seam.is_none() {
                        continue;
                    }
                    crate::checkpoint();
                    let same_text = old_text == new_text;
                    if same_text && old_seam.is_some() && old_seam == new_seam {
                        retained_splits.push((i, j));
                        continue;
                    }
                    // Same-page multi-row chains participate as exact-wording reflow
                    // competitors; wording edits remain on single-row or cross-page spans.
                    if !same_text
                        && ((old.len() > 1 && old_seam.is_none())
                            || (new.len() > 1 && new_seam.is_none()))
                    {
                        continue;
                    }
                    // Check the necessary length and prefix before spending a
                    // shared candidate on a possible wording correspondence.
                    if !same_text {
                        let allowed_length = if old_seam.is_some() && new_seam.is_some() {
                            (1..=4).contains(&old_len.abs_diff(*new_len))
                        } else {
                            old_len == new_len
                        };
                        if !allowed_length
                            || !old_text.split(' ').take(3).eq(new_text.split(' ').take(3))
                        {
                            continue;
                        }
                    }
                    let key = [old.clone(), new.clone()];
                    let mut ok = if let Some(&cached) = tested_pairs.get(&key) {
                        cached
                    } else {
                        if *candidates >= limit {
                            return None;
                        }
                        *candidates += 1;
                        let matched =
                            same_text || bounded_edit(old_text, new_text, [*old_seam, *new_seam]);
                        tested_pairs.insert(key.clone(), matched);
                        matched
                    };
                    if ok && crosses_section(old, new) {
                        let w_cross = if same_text {
                            10_000
                        } else {
                            bounded_word_weight(old_text, new_text)
                        };
                        let base0 = scope[0][0] + 1;
                        let base1 = scope[1][0] + 1;
                        let mut preempted = false;

                        let mut touches_new = false;
                        for i_loc in 0..spans[0].len() {
                            crate::checkpoint();
                            if disjoint(&spans[0][i_loc], old)
                                && same_section(&spans[0][i_loc], new)
                                && anchor_consistent(&spans[0][i_loc], new)
                                && local_weight(i_loc, j, candidates, products)? > 0
                            {
                                touches_new = true;
                                break;
                            }
                        }
                        if touches_new {
                            let mut all_edges = Vec::new();
                            let mut free_edges = Vec::new();
                            for i_s in 0..spans[0].len() {
                                if !disjoint(&spans[0][i_s], old)
                                    || !same_section(&spans[0][i_s], new)
                                {
                                    continue;
                                }
                                let m0 = span_mask(&spans[0][i_s], base0);
                                for j_s in 0..spans[1].len() {
                                    crate::checkpoint();
                                    if !same_section(&spans[0][i_s], &spans[1][j_s])
                                        || !anchor_consistent(&spans[0][i_s], &spans[1][j_s])
                                    {
                                        continue;
                                    }
                                    let w = local_weight(i_s, j_s, candidates, products)?;
                                    if w > 0 {
                                        let m1 = span_mask(&spans[1][j_s], base1);
                                        all_edges.push((m0, m1, w));
                                        if disjoint(&spans[1][j_s], new) {
                                            free_edges.push((m0, m1, w));
                                        }
                                    }
                                }
                            }
                            let without = best_disjoint_matching(&all_edges);
                            let with = best_disjoint_matching(&free_edges);
                            if with.0 < without.0 || with.1 + w_cross <= without.1 {
                                preempted = true;
                            }
                        }

                        if !preempted {
                            let mut touches_old = false;
                            for j_loc in 0..spans[1].len() {
                                crate::checkpoint();
                                if disjoint(&spans[1][j_loc], new)
                                    && same_section(old, &spans[1][j_loc])
                                    && anchor_consistent(old, &spans[1][j_loc])
                                    && local_weight(i, j_loc, candidates, products)? > 0
                                {
                                    touches_old = true;
                                    break;
                                }
                            }
                            if touches_old {
                                let mut all_edges = Vec::new();
                                let mut free_edges = Vec::new();
                                for j_s in 0..spans[1].len() {
                                    if !disjoint(&spans[1][j_s], new)
                                        || !same_section(old, &spans[1][j_s])
                                    {
                                        continue;
                                    }
                                    let m1 = span_mask(&spans[1][j_s], base1);
                                    for i_s in 0..spans[0].len() {
                                        crate::checkpoint();
                                        if !same_section(&spans[0][i_s], &spans[1][j_s])
                                            || !anchor_consistent(&spans[0][i_s], &spans[1][j_s])
                                        {
                                            continue;
                                        }
                                        let w = local_weight(i_s, j_s, candidates, products)?;
                                        if w > 0 {
                                            let m0 = span_mask(&spans[0][i_s], base0);
                                            all_edges.push((m0, m1, w));
                                            if disjoint(&spans[0][i_s], old) {
                                                free_edges.push((m0, m1, w));
                                            }
                                        }
                                    }
                                }
                                let without = best_disjoint_matching(&all_edges);
                                let with = best_disjoint_matching(&free_edges);
                                if with.0 < without.0 || with.1 + w_cross <= without.1 {
                                    preempted = true;
                                }
                            }
                        }
                        if preempted {
                            ok = false;
                        }
                    }
                    if ok {
                        matches[0].insert(i);
                        matches[1].insert(j);
                        matched_pairs.push(key);
                        matched_indices.push((i, j));
                    }
                }
            }
            if matched_pairs.is_empty() {
                continue;
            }
            // Ordinary matching handles a retained split or same-page peer in
            // isolation. Include it here when a cross-page candidate in the
            // same local section competes for one of its occurrences.
            let mut competitors: Vec<_> = retained_splits
                .into_iter()
                .filter(|(i, j)| matches[0].contains(i) || matches[1].contains(j))
                .collect();
            let mut degree = [Map::<usize, usize>::new(), Map::new()];
            for &(i_m, j_m) in &matched_indices {
                *degree[0].entry(i_m).or_default() += 1;
                *degree[1].entry(j_m).or_default() += 1;
            }
            let mut same_page_seen = Set::new();
            for &(i_m, j_m) in &matched_indices {
                let in_same = same_section(&spans[0][i_m], &spans[1][j_m]);
                if (in_same || degree[0][&i_m] > 1) && texts[1][j_m].1.is_none() {
                    for i_c in 0..spans[0].len() {
                        crate::checkpoint();
                        if texts[0][i_c].1.is_none()
                            && disjoint(&spans[0][i_c], &spans[0][i_m])
                            && same_section(&spans[0][i_c], &spans[1][j_m])
                            && (texts[0][i_c].0 == texts[1][j_m].0
                                || (spans[0][i_c].len() == 1
                                    && spans[1][j_m].len() == 1
                                    && texts[0][i_c].2 == texts[1][j_m].2
                                    && texts[0][i_c]
                                        .0
                                        .split(' ')
                                        .take(3)
                                        .eq(texts[1][j_m].0.split(' ').take(3))
                                    && bounded_edit(
                                        &texts[0][i_c].0,
                                        &texts[1][j_m].0,
                                        [None, None],
                                    )))
                            && same_page_seen.insert((i_c, j_m))
                        {
                            competitors.push((i_c, j_m));
                        }
                    }
                }
                if (in_same || degree[1][&j_m] > 1) && texts[0][i_m].1.is_none() {
                    for j_c in 0..spans[1].len() {
                        crate::checkpoint();
                        if texts[1][j_c].1.is_none()
                            && disjoint(&spans[1][j_c], &spans[1][j_m])
                            && same_section(&spans[0][i_m], &spans[1][j_c])
                            && (texts[0][i_m].0 == texts[1][j_c].0
                                || (spans[0][i_m].len() == 1
                                    && spans[1][j_c].len() == 1
                                    && texts[0][i_m].2 == texts[1][j_c].2
                                    && texts[0][i_m]
                                        .0
                                        .split(' ')
                                        .take(3)
                                        .eq(texts[1][j_c].0.split(' ').take(3))
                                    && bounded_edit(
                                        &texts[0][i_m].0,
                                        &texts[1][j_c].0,
                                        [None, None],
                                    )))
                            && same_page_seen.insert((i_m, j_c))
                        {
                            competitors.push((i_m, j_c));
                        }
                    }
                }
            }
            for (i, j) in competitors {
                let key = [spans[0][i].clone(), spans[1][j].clone()];
                if tested_retained.insert(key.clone()) {
                    if *candidates >= limit {
                        return None;
                    }
                    *candidates += 1;
                }
                matches[0].insert(i);
                matches[1].insert(j);
                matched_pairs.push(key);
            }
            for &idx in &seed_indices {
                let seed = &seeds[idx];
                if matched_pairs.iter().any(|pair| pair[seed.side] == seed.span) {
                    seed_done[idx] = true;
                }
            }
            for pair in matched_pairs {
                pair_scopes.entry(pair).or_insert(scope);
            }
        }
    }
    let mut entries: Vec<_> = pair_scopes.into_iter().collect();
    entries.sort_unstable_by(|a, b| a.1.cmp(&b.1).then_with(|| a.0.cmp(&b.0)));
    let mut claims = [Map::<usize, usize>::new(), Map::new()];
    let mut witnesses = [Set::new(), Set::new()];
    let mut scope_counts = Map::<Scope, usize>::new();
    for (pair, scope) in &entries {
        *scope_counts.entry(*scope).or_default() += 1;
        for side in 0..2 {
            witnesses[side].extend(scope[side]);
            for &i in &pair[side] {
                *claims[side].entry(i).or_default() += 1;
            }
        }
    }
    let mut result = PaginationPlan {
        confirmed: vec![],
        uncertain: vec![],
        page_rows: vec![],
    };
    let mut forward = Map::<usize, Set<usize>>::new();
    let mut backward = Map::<usize, Set<usize>>::new();
    let mut joined_rows = [Set::new(), Set::new()];
    let mut uncertain_entries = Vec::<([Span; 2], Scope)>::new();
    for (pair, scope) in entries {
        if scope_counts[&scope] != 1
            || (0..2).any(|s| {
                pair[s]
                    .iter()
                    .any(|i| claims[s][i] > 1 || witnesses[s].contains(i))
            })
            || (0..2).any(|s| scope[s].iter().any(|i| claims[s].contains_key(i)))
        {
            uncertain_entries.push((pair, scope));
            continue;
        }
        for anchor in 0..2 {
            let old = sources[0].units[scope[0][anchor]].page();
            let new = sources[1].units[scope[1][anchor]].page();
            forward.entry(old).or_default().insert(new);
            backward.entry(new).or_default().insert(old);
        }
        for side in 0..2 {
            joined_rows[side].extend(pair[side].iter().copied());
        }
        result.confirmed.push(Crossing { spans: pair, bounds: scope });
    }
    if !uncertain_entries.is_empty() {
        let n = uncertain_entries.len();
        let mut parent: Vec<usize> = (0..n).collect();
        fn find(parent: &mut [usize], mut x: usize) -> usize {
            while parent[x] != x {
                parent[x] = parent[parent[x]];
                x = parent[x];
            }
            x
        }
        fn unite(parent: &mut [usize], a: usize, b: usize) {
            let ra = find(parent, a);
            let rb = find(parent, b);
            if ra < rb {
                parent[rb] = ra;
            } else if rb < ra {
                parent[ra] = rb;
            }
        }
        let mut scope_owner = Map::<Scope, usize>::new();
        let mut unit_owner = [Map::<usize, usize>::new(), Map::new()];
        for (idx, (pair, scope)) in uncertain_entries.iter().enumerate() {
            crate::checkpoint();
            if let Some(&prev) = scope_owner.get(scope) {
                unite(&mut parent, idx, prev);
            } else {
                scope_owner.insert(*scope, idx);
            }
            for side in 0..2 {
                for &u in &pair[side] {
                    if let Some(&prev) = unit_owner[side].get(&u) {
                        unite(&mut parent, idx, prev);
                    } else {
                        unit_owner[side].insert(u, idx);
                    }
                }
            }
        }
        let mut groups = vec![None::<[Vec<Span>; 2]>; n];
        for (idx, ([p0, p1], _)) in uncertain_entries.into_iter().enumerate() {
            crate::checkpoint();
            let root = find(&mut parent, idx);
            let group = groups[root].get_or_insert_with(Default::default);
            group[0].push(p0);
            group[1].push(p1);
        }
        for mut group in groups.into_iter().flatten() {
            crate::checkpoint();
            for spans in &mut group {
                spans.sort_unstable();
                spans.dedup();
            }
            result.uncertain.push(group);
        }
    }

    // Same-slot page text can have its own edit. Only use a one-to-one page
    // relation witnessed by the passages' independent, unchanged bounds.
    for (old, peers) in forward {
        if peers.len() != 1 {
            continue;
        }
        let new = *peers.iter().next().unwrap();
        if backward[&new].len() != 1 {
            continue;
        }
        let pages = [&docs[0].pages[old], &docs[1].pages[new]];
        if pages[0].width != pages[1].width || pages[0].height != pages[1].height {
            continue;
        }
        let rows = [
            page_range(sources[0].units, old),
            page_range(sources[1].units, new),
        ];
        let at_edge = |side: usize, i: usize| {
            let unit = &sources[side].units[i];
            let doc = docs[side];
            let ch = unit.m.refs.iter().flatten().next().unwrap().ch(doc);
            let y = ch.origin[1];
            (prose(unit, doc)
                && !claims[side].contains_key(&i)
                && y.min(pages[side].height - y) <= 8. * ch.size)
                .then_some(ch.origin)
        };
        let indexed: Vec<_> = rows[1]
            .clone()
            .filter_map(|j| at_edge(1, j).map(|p| (j, p)))
            .collect();
        for i in rows[0].clone() {
            let Some(origin) = at_edge(0, i) else {
                continue;
            };
            for &(j, position) in &indexed {
                crate::checkpoint();
                if *candidates >= limit {
                    return None;
                }
                *candidates += 1;
                if origin != position {
                    continue;
                }
                let a = &sources[0].units[i];
                let b = &sources[1].units[j];
                let shared_label = label(a).filter(|key| label(b) == Some(*key));
                if a.m.raw != b.m.raw && shared_label.is_none() {
                    continue;
                }
                if old == new
                    && a.m.raw == b.m.raw
                    && running.as_ref().is_some_and(|rm| {
                        rm[0].spans.contains(&[i, i + 1]) && rm[1].spans.contains(&[j, j + 1])
                    })
                {
                    result.page_rows.push([i, j]);
                    continue;
                }
                // Matching text at the same page slot still needs independent
                // local context. Step past fragments already paired as body
                // text and running page-slot furniture, since neither
                // identifies an independent local record on this page.
                let is_running_unit = |side: usize, k: usize| {
                    running
                        .as_ref()
                        .is_some_and(|rm| rm[side].units.contains(&k))
                };
                let preceding = [0, 1].map(|side| {
                    (rows[side].start..[i, j][side])
                        .rev()
                        .find(|&k| !joined_rows[side].contains(&k) && !is_running_unit(side, k))
                });
                // Identical text at the start of both pages can use a shared
                // following source. Existing preceding text takes priority.
                let context = if preceding == [None, None] && shared_label.is_none() {
                    [0, 1].map(|side| {
                        ([i, j][side] + 1..rows[side].end)
                            .find(|&k| !joined_rows[side].contains(&k) && !is_running_unit(side, k))
                    })
                } else {
                    preceding
                };
                let [Some(left), Some(right)] = context else {
                    continue;
                };
                if claims[0].contains_key(&left)
                    || claims[1].contains_key(&right)
                    || peer_anchor(&sources[0].units[left], sources[0], sources[1]) != Some(right)
                {
                    continue;
                }
                let unique_label = shared_label.is_some_and(|key| {
                    rows.iter().enumerate().all(|(side, row)| {
                        row.clone()
                            .filter(|&k| label(&sources[side].units[k]) == Some(key))
                            .take(2)
                            .count()
                            == 1
                    })
                });
                if a.m.raw == b.m.raw || unique_label {
                    result.page_rows.push([i, j]);
                }
            }
        }
    }
    result.page_rows.sort_unstable();
    Some(result)
}
