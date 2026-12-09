use crate::{model::*, text::*};
use serde_json::json;

#[derive(Clone, Debug)]
pub struct Unit {
    pub m: Mapped,
    pub id: String,
    pub order: usize,
    pub path: V,
    pub cells: Vec<String>,
    pub spans: Vec<[f64; 2]>,
    pub split_row_text: Option<String>,
    pub separated_columns: bool,
}
impl Unit {
    pub fn loc(&self, d: &Doc, side: &str) -> Vec<V> {
        locations(&self.m.refs, d, side, &self.id)
    }
    pub fn page(&self) -> usize {
        self.m.refs.iter().flatten().next().unwrap().p
    }
}
fn bounds(rs: &[Ref], d: &Doc) -> [f64; 4] {
    let mut b = [
        f64::INFINITY,
        f64::INFINITY,
        f64::NEG_INFINITY,
        f64::NEG_INFINITY,
    ];
    for r in rs {
        for i in 0..4 {
            b[0] = b[0].min(r.ch(d).quad[i * 2]);
            b[1] = b[1].min(r.ch(d).quad[i * 2 + 1]);
            b[2] = b[2].max(r.ch(d).quad[i * 2]);
            b[3] = b[3].max(r.ch(d).quad[i * 2 + 1]);
        }
    }
    b
}
// Text and geometry only. No field dictionary, business identity, margin role or
// template. Join baseline fragments before making correspondence candidates.
pub fn structure(d: &Doc) -> Vec<Unit> {
    let mut units = vec![];
    for (p, page) in d.pages.iter().enumerate() {
        let ix: Map<_, _> = page
            .chars
            .iter()
            .enumerate()
            .map(|(i, c)| (c.id.as_str(), i))
            .collect();
        let mut rows: Vec<(Vec<Ref>, f64, [f64; 2])> = vec![];
        for (l, line) in page.lines.iter().enumerate() {
            crate::checkpoint();
            let rs: Vec<_> = line
                .char_ids
                .iter()
                .map(|id| Ref {
                    p,
                    c: ix[id.as_str()],
                    l,
                })
                .collect();
            if rs.iter().all(|r| r.ch(d).text.chars().all(ws)) {
                continue;
            }
            let b = bounds(&rs, d);
            let y = line.baseline[1];
            // Only horizontal fragments on the same baseline can form a row.
            if line.direction[0].abs() > 0.98 {
                if let Some(row) = rows
                    .iter_mut()
                    .rev()
                    .find(|row| (row.1 - y).abs() <= 2. && row.2[0].abs() > 0.98)
                {
                    row.0.extend(rs);
                    continue;
                }
            }
            rows.push((rs, if y.is_finite() { y } else { b[1] }, line.direction));
        }
        rows.sort_by(|a, b| a.1.total_cmp(&b.1));
        let mut page_units = vec![];
        for (mut rs, _, dir) in rows {
            if dir[0] > 0.98 {
                rs.sort_by(|a, b| a.ch(d).origin[0].total_cmp(&b.ch(d).origin[0]));
            }
            let mut raw = String::new();
            let mut refs = vec![];
            let mut cells = vec![];
            let mut spans = vec![];
            let mut cell = String::new();
            let mut start = 0.;
            let mut end = 0.;
            let mut prev: Option<Ref> = None;
            for r in rs {
                let c = r.ch(d);
                let b = bounds(&[r], d);
                if let Some(pr) = prev {
                    let gap = b[0] - bounds(&[pr], d)[2];
                    if dir[0] > 0.98 && gap > c.size * 1.5 {
                        cells.push(words(&cell));
                        spans.push([start, end]);
                        cell.clear();
                        if !raw.ends_with(' ') && !c.text.starts_with(' ') {
                            raw.push(' ');
                            refs.push(None)
                        }
                        start = b[0];
                    } else if dir[0] > 0.98
                        && gap > c.size * 0.18
                        && !raw.ends_with(char::is_whitespace)
                        && !c.text.starts_with(char::is_whitespace)
                    {
                        raw.push(' ');
                        refs.push(None);
                        cell.push(' ');
                    }
                } else {
                    start = b[0]
                }
                raw.push_str(&c.text);
                cell.push_str(&c.text);
                refs.extend(c.text.chars().map(|_| Some(r)));
                end = b[2];
                prev = Some(r);
            }
            cells.push(words(&cell));
            spans.push([start, end]);
            if trim(&raw).is_empty() {
                continue;
            }
            let i = units.len() + page_units.len();
            page_units.push(Unit{m:normalize(&raw,refs),id:format!("u{i}"),order:i,path:json!({"section":"document","entity":null,"field":null,"table":null,"rowKey":null,"confidence":"candidate"}),cells,spans,split_row_text:None,separated_columns:false});
        }
        let two_col_same_grid = |a: &Unit, b: &Unit| {
            if a.cells.len() != 2 || b.cells.len() != 2 {
                return false;
            }
            let fa = a.m.refs.iter().flatten().next().unwrap().ch(d);
            let fb = b.m.refs.iter().flatten().next().unwrap().ch(d);
            let tol = fa.size.max(fb.size);
            (fb.origin[1] - fa.origin[1]).abs() <= 6. * tol
                && (a.spans[0][0] - b.spans[0][0]).abs() <= tol
                && (a.spans[1][0] - b.spans[1][0]).abs() <= tol
        };
        let mut collapse_gutter_markers = vec![false; page_units.len()];
        let mut run_start = 0;
        while run_start < page_units.len() {
            if page_units[run_start].cells.len() != 2 {
                run_start += 1;
                continue;
            }
            let mut run_end = run_start + 1;
            while run_end < page_units.len()
                && two_col_same_grid(&page_units[run_end - 1], &page_units[run_end])
            {
                run_end += 1;
            }
            let run_all_markers = page_units[run_start..run_end].iter().all(|u| {
                let size = u.m.refs.iter().flatten().next().unwrap().ch(d).size;
                is_standalone_clause_marker(&u.cells[0])
                    && !u.cells[1].is_empty()
                    && u.spans[1][0] - u.spans[0][0] <= 6. * size
            });
            if run_all_markers {
                for flag in &mut collapse_gutter_markers[run_start..run_end] {
                    *flag = true;
                }
            }
            run_start = run_end;
        }
        for (unit, collapse) in page_units.iter_mut().zip(collapse_gutter_markers) {
            if collapse {
                unit.cells = vec![words(&unit.m.raw)];
                unit.spans = vec![[unit.spans[0][0], unit.spans[1][1]]];
            }
        }
        let mut split = vec![];
        let mut separated_flags = vec![];
        for (i, unit) in page_units.iter().enumerate() {
            let first = unit.m.refs.iter().flatten().next().unwrap();
            let size = first.ch(d).size;
            let y = first.ch(d).origin[1];
            let separated = unit.spans.windows(2).any(|cols| cols[1][0] - cols[0][1] > 8. * size)
                && unit.m.refs.iter().flatten().any(|r| {
                    first.l != r.l || first.line(d).block_id != r.line(d).block_id
                });
            let same_columns = |other: &Unit| {
                let next = other.m.refs.iter().flatten().next().unwrap();
                (next.ch(d).origin[1] - y).abs() <= 6. * size
                    && unit.spans.len() == other.spans.len()
                    && unit.spans.iter().zip(&other.spans)
                        .all(|(a, b)| (a[0] - b[0]).abs() <= size)
            };
            // A wide gap across distinct text lines needs nearby aligned columns.
            // Keep the separate source spans when the baseline is the only witness.
            separated_flags.push(separated);
            split.push(separated && !i.checked_sub(1).is_some_and(|j| same_columns(&page_units[j]))
                && !page_units.get(i + 1).is_some_and(same_columns));
        }
        for ((mut unit, split), separated) in page_units.into_iter().zip(split).zip(separated_flags) {
            if split {
                units.extend((0..unit.cells.len()).map(|k| {
                    let mut cell = cell_unit(&unit, k, d);
                    cell.split_row_text = Some(words(&unit.m.raw));
                    cell.separated_columns = false;
                    cell
                }).filter(|u| !trim(&u.m.raw).is_empty()));
            } else {
                unit.separated_columns = separated;
                units.push(unit);
            }
        }
    }
    let mut merged: Vec<Unit> = vec![];
    for u in units {
        let can_join = merged.last().is_some_and(|prev| {
            let a = prev.m.refs.iter().flatten().last().unwrap();
            let b = u.m.refs.iter().flatten().next().unwrap();
            let dy = b.ch(d).origin[1] - a.ch(d).origin[1];
            let size = a.ch(d).size;
            let same_left = (prev.spans[0][0] - u.spans[0][0]).abs() <= size;
            let prev_last_first = prev
                .m
                .refs
                .iter()
                .flatten()
                .find(|r| (r.p, r.l) == (a.p, a.l))
                .unwrap();
            let prev_last_start = bounds(&[*prev_last_first], d)[0];
            let hanging_continuation = (size - b.ch(d).size).abs() <= 0.5
                && prev.split_row_text.is_none()
                && u.split_row_text.is_none()
                && starts_clause_marker(&prev.m.raw)
                && !starts_clause_marker(&u.m.raw)
                && ((u.spans[0][0] > prev.spans[0][0] + size
                    && u.spans[0][0] <= prev.spans[0][0] + 6. * size
                    && u.spans[0][0] < prev.spans[0][1])
                    || (prev_last_start > prev.spans[0][0] + size
                        && (prev_last_start - u.spans[0][0]).abs() <= size));
            prev.cells.len() == 1
                && u.cells.len() == 1
                && a.p == b.p
                && a.line(d).direction[0] > 0.98
                && b.line(d).direction[0] > 0.98
                && !prev.m.raw.trim_end().ends_with(['.', ':', '!', '?', ';'])
                && dy > 2.
                && dy <= size * 1.75
                && (same_left || hanging_continuation)
        });
        if can_join {
            let prev = merged.pop().unwrap();
            merged.push(joined(&[prev, u]));
        } else {
            merged.push(u)
        }
    }
    for (i, u) in merged.iter_mut().enumerate() {
        u.id = format!("u{i}");
        u.order = i;
    }
    merged
}
pub fn starts_clause_marker(raw: &str) -> bool {
    let s = raw.trim_start_matches(ws);
    let Some(first) = s.chars().next() else {
        return false;
    };
    let after_marker = if ['•', '◦', '▪', '‣', '–', '—', '-', '\u{f0b7}'].contains(&first) {
        Some(&s[first.len_utf8()..])
    } else if first == '(' {
        s[1..].find(')').and_then(|end| {
            let inner = &s[1..1 + end];
            ((1..=6).contains(&inner.len()) && inner.chars().all(|c| c.is_ascii_alphanumeric()))
                .then_some(&s[2 + end..])
        })
    } else {
        s.find(ws).and_then(|end| {
            let token = &s[..end];
            let (body, delim) = token
                .strip_suffix(')')
                .map(|b| (b, ')'))
                .or_else(|| token.strip_suffix('.').map(|b| (b, '.')))?;
            let valid = if delim == ')' {
                (1..=4).contains(&body.len()) && body.chars().all(|c| c.is_ascii_alphanumeric())
            } else {
                (!body.is_empty()
                    && body.len() <= 8
                    && body
                        .split('.')
                        .all(|seg| !seg.is_empty() && seg.chars().all(|c| c.is_ascii_digit())))
                    || body.len() == 1 && body.chars().all(|c| c.is_ascii_alphabetic())
                    || (1..=4).contains(&body.len())
                        && body
                            .chars()
                            .all(|c| matches!(c.to_ascii_uppercase(), 'I' | 'V' | 'X'))
            };
            valid.then_some(&s[end..])
        })
    };
    after_marker.is_some_and(|rest| rest.starts_with(ws) && !rest.trim_start_matches(ws).is_empty())
}

fn is_standalone_clause_marker(cell: &str) -> bool {
    !cell.is_empty() && !cell.contains(ws) && starts_clause_marker(&format!("{cell} x"))
}

pub fn cell_unit(u: &Unit, k: usize, d: &Doc) -> Unit {
    let mut cell = u.clone();
    let span = u.spans[k];
    let in_span = |r: Ref| {
        let x = r.ch(d).origin[0];
        x >= span[0] - 0.1 && x <= span[1] + 0.1
    };
    let first = u.m.refs.iter().position(|r| r.is_some_and(in_span)).unwrap();
    let last = u.m.refs.iter().rposition(|r| r.is_some_and(in_span)).unwrap();
    let raw: String = u.m.raw.chars().skip(first).take(last - first + 1).collect();
    cell.m = normalize(&raw, u.m.refs[first..=last].to_vec());
    cell.id = format!("{}:cell{k}", u.id);
    cell.cells = vec![words(&raw)];
    cell.spans = vec![span];
    cell
}
// Recover the source lines of a wrapped unit without retaining the synthetic
// separator that joined two lines. Each fragment keeps its original references.
pub fn source_lines(u: &Unit) -> Vec<Unit> {
    let mut result = vec![];
    let mut start = 0;
    let mut prior = None;
    let raw: Vec<_> = u.m.raw.chars().collect();
    for (i, reference) in u.m.refs.iter().enumerate() {
        let Some(r) = reference else { continue };
        let line = (r.p, r.l);
        if prior.is_some_and(|p| p != line) {
            let end = u.m.refs[..i].iter().rposition(Option::is_some).unwrap() + 1;
            let mut fragment = u.clone();
            fragment.m = normalize(&raw[start..end].iter().collect::<String>(), u.m.refs[start..end].to_vec());
            result.push(fragment);
            start = i;
        }
        prior = Some(line);
    }
    let mut fragment = u.clone();
    fragment.m = normalize(&raw[start..].iter().collect::<String>(), u.m.refs[start..].to_vec());
    result.push(fragment);
    result
}
pub fn joined(us: &[Unit]) -> Unit {
    let mut u = us[0].clone();
    for next in &us[1..] {
        if !u.m.raw.ends_with(char::is_whitespace) && !next.m.raw.starts_with(char::is_whitespace) {
            u.m.raw.push(' ');
            u.m.refs.push(None)
        }
        u.m.raw.push_str(&next.m.raw);
        u.m.refs.extend(&next.m.refs);
    }
    u.m = normalize(&u.m.raw, u.m.refs.clone());
    u
}
// Lightweight script check, deliberately not language identification. Latin
// accents and combining marks are allowed; unsupported letters get exact ranges.
pub fn language_gaps(d: &Doc, side: &str) -> Vec<V> {
    let mut out = vec![];
    for (p, page) in d.pages.iter().enumerate() {
        let ix: Map<_, _> = page
            .chars
            .iter()
            .enumerate()
            .map(|(i, c)| (c.id.as_str(), i))
            .collect();
        for (l, line) in page.lines.iter().enumerate() {
            let text = line
                .char_ids
                .iter()
                .map(|id| page.chars[ix[id.as_str()]].text.as_str())
                .collect::<String>();
            // Isolated non-Latin letters can be mathematical/unit symbols in an
            // English sentence. Runs of non-Latin letters are a scope gap.
            let script_gap = test(r"[^\p{Latin}\p{M}\P{L}]{2,}", &text);
            // A small admission check, not language identification. Long Latin
            // sentences without any ordinary English function word are left
            // unconfirmed rather than silently declaring English coverage.
            let tokens = tokenize(&text.to_lowercase());
            let prose_gap = text.trim_end().ends_with('.')
                && !text.contains(':')
                && tokens.iter().filter(|t| test(r"^\p{L}+$", t)).count() >= 10
                && !tokens.iter().any(|t| {
                    [
                        "the", "and", "of", "to", "with", "from", "for", "shall", "must", "will",
                        "this", "that", "are", "not", "under",
                    ]
                    .contains(&t.as_str())
                });
            if !script_gap && !prose_gap {
                continue;
            }
            let rs: Vec<_> = line
                .char_ids
                .iter()
                .map(|id| Ref {
                    p,
                    c: ix[id.as_str()],
                    l,
                })
                .filter(|r| !script_gap || test(r"[^\p{Latin}\p{M}\P{L}]", &r.ch(d).text))
                .collect();
            out.push(json!({"side":side,"pageIndex":p,"region":bounds(&rs,d),"reason":"unsupported_language","evidence":text,"message":if script_gap{"English scope: this line contains a run of non-Latin letters that is not covered. The original text remains visible."}else{"English scope could not be confirmed for this long sentence. This lightweight check does not identify its language; the original text remains visible."},"defaultVisible":true}));
        }
    }
    out
}

// These are observations, not proof of a continued table or merged cells.
// Keep the range and partial status; local text comparison still runs.
pub fn structure_gaps(us: &[Unit], d: &Doc, side: &str) -> Vec<V> {
    let mut gaps = vec![];
    for (i, u) in us.iter().enumerate() {
        let prev = us.get(i.wrapping_sub(1));
        let cross = u.cells.len() > 1
            && us[..i]
                .iter()
                .any(|p| p.page() != u.page() && p.cells == u.cells);
        let wrap = prev.is_some_and(|p| {
            p.cells.len() >= 3 && u.cells.len() != p.cells.len() && p.page() == u.page() && {
                let a = p.m.refs.iter().flatten().last().unwrap();
                let b = u.m.refs.iter().flatten().next().unwrap();
                (b.ch(d).origin[1] - a.ch(d).origin[1]).abs() <= a.ch(d).size * 1.8
            }
        });
        if cross || wrap {
            let rs: Vec<_> = u.m.refs.iter().flatten().copied().collect();
            gaps.push(json!({"side":side,"pageIndex":u.page(),"region":bounds(&rs,d),"reason":"unsupported_structure","layoutHint":if cross{"repeated_tabular_text"}else{"varying_cell_boundaries"},"evidence":u.m.raw,"message":if cross{"Tabular text also occurs on another page. This alone does not establish a continued table; cross-page relationships are unverified. Original text is still compared locally."}else{"Nearby lines have different cell counts. This alone does not establish wrapped or merged cells; cell structure is unverified. Original text is still compared locally."},"defaultVisible":true}));
        }
    }
    gaps
}
