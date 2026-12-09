//! Indexes for the existing source-text matching rules. Positions in each
//! posting list follow document order; duplicates remain separate occurrences.
use crate::{
    model::{Doc, Map, Set},
    structure::Unit,
    text::{trim, ws},
};
use std::ops::Range;

pub fn label(unit: &Unit) -> Option<&str> {
    unit.m.text
        .split_once(':')
        // A line containing only a name and delimiter can remain a textual
        // anchor. A field candidate must also carry a value on that line.
        .filter(|(_, value)| !trim(value).is_empty())
        .map(|(prefix, _)| prefix)
        .filter(|prefix| !prefix.is_empty() && prefix.len() < 100)
}

pub struct SourceIndex<'a> {
    pub units: &'a [Unit],
    pub by_text: Map<&'a str, Vec<usize>>,
    pub by_label: Map<(&'a str, &'a str), Vec<usize>>,
    pub headers: Vec<Option<usize>>,
    pub contexts: Vec<&'a str>,
}

impl<'a> SourceIndex<'a> {
    pub fn new(units: &'a [Unit], doc: &Doc, running_units: &Set<usize>) -> Self {
        let mut by_text: Map<&str, Vec<usize>> = Map::new();
        let mut by_label: Map<(&str, &str), Vec<usize>> = Map::new();
        let mut headers = Vec::with_capacity(units.len());
        let mut contexts = Vec::with_capacity(units.len());
        let mut first = 0;
        for (i, unit) in units.iter().enumerate() {
            crate::checkpoint();
            let previous = i.checked_sub(1).map(|k| &units[k]);
            let table = unit.cells.len() > 1;
            let continues_table = table && previous.is_some_and(|p| {
                p.cells.len() == unit.cells.len() && p.page() == unit.page()
            });
            if !continues_table {
                first = i;
            }
            headers.push((table && first < i).then_some(first));
            let key = label(unit);
            let context = match key {
                // Skip a contiguous run of the same literal label.
                Some(key) if previous.is_some_and(|p| label(p) == Some(key)) => contexts[i - 1],
                _ => {
                    let start = if table && key.is_none() { first } else { i };
                    let mut ctx_idx = start.checked_sub(1);
                    if let Some(mut k) = ctx_idx
                        && !table
                        && !running_units.contains(&i)
                    {
                        while units[k].page() == unit.page()
                            && running_units.contains(&k)
                            && !crate::pagination::same_body_column(&units[k], unit, doc)
                        {
                            let Some(prev_k) = k.checked_sub(1) else {
                                break;
                            };
                            if units[prev_k].page() != unit.page() {
                                break;
                            }
                            if !running_units.contains(&prev_k) {
                                if crate::pagination::same_body_column(&units[prev_k], unit, doc) {
                                    ctx_idx = Some(prev_k);
                                }
                                break;
                            }
                            k = prev_k;
                        }
                    }
                    ctx_idx.map_or("", |k| trim(&units[k].m.text))
                }
            };
            contexts.push(context);
            if let Some(key) = key {
                by_label.entry((key, context)).or_default().push(i);
            }
            by_text.entry(trim(&unit.m.text)).or_default().push(i);
        }
        Self {
            units,
            by_text,
            by_label,
            headers,
            contexts,
        }
    }

    pub fn count(&self, text: &str) -> usize {
        self.by_text.get(trim(text)).map_or(0, Vec::len)
    }

    pub fn permits_table_pair(&self, i: usize, other: &Self, j: usize) -> bool {
        let a = &self.units[i];
        let b = &other.units[j];
        if a.cells.len() < 2 || b.cells.len() < 2 || label(a).is_some() || label(b).is_some() {
            return true;
        }
        let left = self.contexts[i];
        let right = other.contexts[j];
        left == right
            || left.is_empty()
            || right.is_empty()
            || !self.by_text.contains_key(right)
            || !other.by_text.contains_key(left)
    }
}

// A window key borrows one slice from a single canonical copy of the whole
// side. Even for overlapping eight-unit windows no window owns a text copy.
pub struct WindowText {
    text: String,
    offsets: Vec<Range<usize>>,
}

impl WindowText {
    pub fn from_raw<'a>(raw: impl Iterator<Item = &'a str>) -> Self {
        let mut text = String::new();
        let mut offsets = Vec::new();
        let mut raw_ends_with_space = false;
        for part in raw {
            crate::checkpoint();
            // Mirror joined()'s original boundary rule, then words()'s
            // normalization. Their whitespace definitions deliberately differ.
            if !offsets.is_empty()
                && !raw_ends_with_space
                && !part.starts_with(char::is_whitespace)
            {
                if !text.ends_with(' ') {
                    text.push(' ');
                }
                raw_ends_with_space = true;
            }
            let start = text.len();
            for c in part.chars() {
                if ws(c) {
                    if !text.ends_with(' ') {
                        text.push(' ');
                    }
                } else {
                    text.push(c);
                }
            }
            if !part.is_empty() {
                raw_ends_with_space = part.ends_with(char::is_whitespace);
            }
            offsets.push(start..text.len());
        }
        Self { text, offsets }
    }

    pub fn get(&self, start: usize, length: usize) -> &str {
        self.text[self.offsets[start].start..self.offsets[start + length - 1].end].trim_matches(' ')
    }
}

pub(crate) const MAX_REFLOW: usize = 8;

// Each extension must be a nearby continuation in the same column. Crossing
// a page requires adjacent pages and evidence at both page edges.
pub fn reflow_boundaries(units: &[Unit], doc: &Doc) -> Vec<bool> {
    units.windows(2).map(|pair| {
        let (a, b) = (&pair[0], &pair[1]);
        if a.cells.len() != 1 || b.cells.len() != 1 || a.m.text.trim().is_empty() || b.m.text.trim().is_empty() {
            return false;
        }
        let end = a.m.refs.iter().flatten().last().unwrap();
        let start = b.m.refs.iter().flatten().next().unwrap();
        let old = end.ch(doc);
        let new = start.ch(doc);
        let size = old.size.max(new.size);
        if end.line(doc).direction[0] <= 0.98 || start.line(doc).direction[0] <= 0.98
            || (a.spans[0][0] - b.spans[0][0]).abs() > size
        {
            return false;
        }
        let dy = new.origin[1] - old.origin[1];
        if end.p == start.p {
            dy > 2. && dy <= 4. * size
        } else {
            end.p + 1 == start.p
                && doc.pages[end.p].height - old.origin[1] <= 8. * size
                && new.origin[1] <= 8. * size
        }
    }).collect()
}
type Spans = [Vec<Range<usize>>; 2];

pub struct ReflowPlan {
    pub confirmed: Vec<[Range<usize>; 2]>,
    pub uncertain: Vec<Spans>,
}

// Repeated literal text needs an independent witness. Use the immediately
// preceding, unique, identical source on each side, on the occurrence's own
// page. A fragment of another possible reflow cannot witness a match.
fn scoped_reflows(
    spans: &Spans,
    sources: [&SourceIndex; 2],
    boundaries: [&[bool]; 2],
    claims: &[Vec<usize>; 2],
) -> Option<Vec<[Range<usize>; 2]>> {
    if spans[0].len() != spans[1].len() {
        return None;
    }
    let [left, right] = sources;
    let right_starts: Map<_, _> = spans[1].iter().map(|span| (span.start, span)).collect();
    spans[0].iter().map(|old| {
        let i = old.start.checked_sub(1)?;
        let anchor = &left.units[i];
        if claims[0][i] != 0 || !boundaries[0][i] || anchor.page() != left.units[old.start].page()
            || anchor.split_row_text.is_some()
            || !anchor.m.raw.chars().any(char::is_alphabetic)
            || label(anchor).is_some() || crate::text::test(r"\p{N}", &anchor.m.text)
            || left.count(&anchor.m.text) != 1
        {
            return None;
        }
        let &[j] = right.by_text.get(trim(&anchor.m.text))?.as_slice() else { return None };
        let new = *right_starts.get(&(j + 1))?;
        let witness = &right.units[j];
        (claims[1][j] == 0 && boundaries[1][j] && witness.page() == right.units[new.start].page()
            && witness.split_row_text.is_none()
            && witness.m.raw == anchor.m.raw && (old.len() == 1 || new.len() == 1))
            .then(|| [old.clone(), new.clone()])
    }).collect()
}

impl ReflowPlan {
    pub fn new(sources: [&SourceIndex; 2], texts: [&WindowText; 2], boundaries: [&[bool]; 2], used: [&Set<usize>; 2]) -> Self {
        let mut singles: Map<_, [Vec<usize>; 2]> = Map::new();
        for (side, source) in sources.iter().enumerate() {
            for (i, unit) in source.units.iter().enumerate().filter(|(i, u)| u.cells.len() == 1 && !used[side].contains(i)) {
                crate::checkpoint();
                let text = texts[side].get(i, 1);
                if !text.is_empty() {
                    let first = unit.m.text.split_whitespace().next();
                    singles.entry((text, first)).or_default()[side].push(i);
                }
            }
        }
        let mut groups: Map<_, Spans> = Map::new();
        for (side, source) in sources.iter().enumerate() {
            for (i, unit) in source.units.iter().enumerate().filter(|(i, u)| u.cells.len() == 1 && !used[side].contains(i)) {
                crate::checkpoint();
                let first = unit.m.text.split_whitespace().next();
                for len in 2..=MAX_REFLOW.min(source.units.len() - i) {
                    if !boundaries[side][i + len - 2] || used[side].contains(&(i + len - 1)) { break; }
                    let key = (texts[side].get(i, len), first);
                    if singles.contains_key(&key) {
                        groups.entry(key).or_default()[side].push(i..i + len);
                    }
                }
            }
        }
        // Count actual source occurrences, including a mixture of single and
        // wrapped copies. Never enumerate the Cartesian product of duplicates.
        let mut claims = sources.map(|source| vec![0usize; source.units.len()]);
        groups.retain(|key, spans| {
            let single = &singles[key];
            if !(0..2).any(|s| !single[s].is_empty() && !spans[1-s].is_empty()) {
                return false;
            }
            for side in 0..2 {
                spans[side].extend(single[side].iter().map(|&i| i..i+1));
                spans[side].sort_unstable_by_key(|span| span.start);
                for range in &spans[side] {
                    for i in range.clone() { claims[side][i] += 1; }
                }
            }
            true
        });
        let mut plan = Self { confirmed: Vec::new(), uncertain: Vec::new() };
        for mut spans in groups.into_values() {
            crate::checkpoint();
            if spans.iter().enumerate().any(|(side, ranges)|
                ranges.iter().any(|r| claims[side][r.clone()].iter().any(|&n| n > 1))) {
                // Alternative windows can share the same physical line. Show
                // each such source once in this unresolved group.
                for ranges in &mut spans {
                    ranges.dedup_by(|next, previous| {
                        if next.start >= previous.end { return false; }
                        previous.end = previous.end.max(next.end);
                        true
                    });
                }
                plan.uncertain.push(spans);
            } else if spans[0].len() == 1 && spans[1].len() == 1 {
                plan.confirmed.push([spans[0][0].clone(), spans[1][0].clone()]);
            } else if let Some(supported) = scoped_reflows(&spans, sources, boundaries, &claims) {
                plan.confirmed.extend(supported);
            } else {
                plan.uncertain.push(spans);
            }
        }
        plan.confirmed.sort_unstable_by_key(|[old, new]| (old.start, new.start));
        plan
    }
}

fn token_counts(tokens: &[String]) -> Map<&str, usize> {
    let mut counts = Map::new();
    for token in tokens {
        *counts.entry(token.as_str()).or_default() += 1;
    }
    counts
}

// A common subsequence cannot contain more copies of a token than either
// source does. This bound only discards a pair if it cannot reach the existing
// scoring threshold, regardless of where either unit occurs in the document.
pub struct TokenIndex<'a> {
    tokens: &'a [Vec<String>],
    postings: Map<&'a str, Vec<(usize, usize)>>,
}

pub fn token_score(common: usize, left: usize, right: usize) -> f64 {
    2. * common as f64 / (left + right).max(1) as f64
}

pub const MIN_SCORE: f64 = 0.55;

impl<'a> TokenIndex<'a> {
    pub fn new(tokens: &'a [Vec<String>]) -> Self {
        let mut postings: Map<&str, Vec<(usize, usize)>> = Map::new();
        for (j, row) in tokens.iter().enumerate() {
            crate::checkpoint();
            for (word, count) in token_counts(row) {
                postings.entry(word).or_default().push((j, count));
            }
        }
        Self { tokens, postings }
    }

    pub fn candidates(&self, left: &[String]) -> Vec<usize> {
        let mut overlap: Map<usize, usize> = Map::new();
        for (word, count) in token_counts(left) {
            crate::checkpoint();
            if let Some(rows) = self.postings.get(word) {
                for &(j, right_count) in rows {
                    *overlap.entry(j).or_default() += count.min(right_count);
                }
            }
        }
        let mut possible: Vec<_> = overlap
            .into_iter()
            .filter(|&(j, n)| token_score(n, left.len(), self.tokens[j].len()) >= MIN_SCORE)
            .map(|(j, _)| j)
            .collect();
        possible.sort_unstable();
        possible
    }

    // An upper bound can only increase as more shared tokens are counted.
    // For an unfinished search, stop at the first eligible candidate.
    pub fn any_candidate(
        &self,
        left: &[String],
        range: Range<usize>,
        eligible: impl Fn(usize) -> bool,
    ) -> bool {
        if range.is_empty() {
            return false;
        }
        let mut overlap: Map<usize, usize> = Map::new();
        for (word, count) in token_counts(left) {
            crate::checkpoint();
            if let Some(rows) = self.postings.get(word) {
                let start = rows.partition_point(|&(j, _)| j < range.start);
                let end = rows.partition_point(|&(j, _)| j < range.end);
                for &(j, right_count) in &rows[start..end] {
                    let shared = overlap.entry(j).or_default();
                    *shared += count.min(right_count);
                    if token_score(*shared, left.len(), self.tokens[j].len()) >= MIN_SCORE
                        && eligible(j)
                    {
                        return true;
                    }
                }
            }
        }
        false
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::text::words;

    #[test]
    fn borrowed_windows_match_source_joins_including_unusual_whitespace() {
        let parts = [
            "", "Lúa", "\u{85}", "B", "  ", "q\u{feff}", "z", "", "\n hi", "\t", "",
        ];
        let windows = WindowText::from_raw(parts.iter().copied());
        for i in 0..parts.len() {
            let mut raw = parts[i].to_owned();
            for j in i..parts.len() {
                if j > i {
                    if !raw.ends_with(char::is_whitespace)
                        && !parts[j].starts_with(char::is_whitespace)
                    {
                        raw.push(' ');
                    }
                    raw.push_str(parts[j]);
                }
                assert_eq!(windows.get(i, j - i + 1), words(&raw));
            }
        }
    }

    #[test]
    fn shortlist_keeps_every_qualifying_lcs_and_all_ties_in_source_order() {
        use crate::text::lcs_length;

        let mut rows = Vec::new();
        for length in 0..=5 {
            for mask in 0..(1 << length) {
                let tokens = (0..length)
                    .map(|bit| if mask & (1 << bit) == 0 { "a" } else { "b" })
                    .map(str::to_owned)
                    .collect::<Vec<_>>();
                rows.push(tokens);
            }
        }
        let index = TokenIndex::new(&rows);
        for left in &rows {
            let qualifies = |j: usize| {
                token_score(lcs_length(left, &rows[j]), left.len(), rows[j].len()) >= MIN_SCORE
            };
            let expected: Vec<_> = (0..rows.len()).filter(|&j| qualifies(j)).collect();
            let candidates = index.candidates(left);
            let actual: Vec<_> = candidates.iter().copied().filter(|&j| qualifies(j)).collect();
            assert_eq!(actual, expected);
            for start in 0..rows.len() {
                let end = (start + 4).min(rows.len());
                assert_eq!(
                    index.any_candidate(left, start..end, |j| j % 2 == 0),
                    candidates.iter().any(|&j| (start..end).contains(&j) && j % 2 == 0)
                );
            }
        }

        let repeated = |common: usize, filler: &str| {
            std::iter::repeat_n("x".to_owned(), common)
                .chain(std::iter::repeat_n(filler.to_owned(), 20 - common))
                .collect::<Vec<_>>()
        };
        let left = repeated(11, "a");
        let right = vec![
            repeated(11, "b"),
            repeated(10, "c"),
            repeated(11, "d"),
        ];
        // 11 common tokens / 20 = 0.55. Both ties survive. A single token's
        // presence is insufficient: 10 usable copies among 20 miss the cutoff.
        assert_eq!(TokenIndex::new(&right).candidates(&left), vec![0, 2]);
    }
}
