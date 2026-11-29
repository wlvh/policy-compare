import {readFileSync} from 'node:fs';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {expect, it} from 'vitest';
import {DifferenceText} from '../apps/web/DifferenceText';
import {compare} from '../packages/compare-core/index';
import {coreOptions} from '../packages/compare-core/options';
import {gradePdf} from './fixtures/review-readability/check-pdf-results';
import {textDoc} from './helpers';

it('retains every competing wrapped occurrence when the preceding text supplies no independent match', () => {
  const single = textDoc(['Former note.', 'Harbor Example Insurance Ltd', 'Former note.',
    'Harbor Example Insurance Ltd'].map(text => ({text})));
  const split = textDoc(['Revised note.', 'Harbor Example', 'Insurance Ltd', 'Revised note.',
    'Harbor Example', 'Insurance Ltd'].map(text => ({text})));
  for (const [left, right] of [[single, split], [split, single]]) {
    const r = compare(left, right);
    const names = [left, right].map(doc => doc.pages[0].lines.filter(line => {
      const text = doc.pages[0].chars.filter(c => line.charIds.includes(c.id)).map(c => c.text).join('');
      return /^(Harbor Example|Insurance Ltd)/.test(text);
    }));
    const group = r.unresolved.find(u => u.reason === 'ambiguous_match' && u.left.some(l => l.text.startsWith('Harbor Example')));
    expect(group).toBeDefined();
    for (const [i, side] of (['left', 'right'] as const).entries()) {
      const retained = new Set(group![side].flatMap(l => l.charIds));
      expect(names[i].flatMap(l => l.charIds).every(id => retained.has(id))).toBe(true);
      const baselines = names[i].map(l => l.baseline[1]);
      expect(r.alignment.some(a => baselines.includes(side === 'left' ? a.leftY : a.rightY))).toBe(false);
    }
  }
});

it('retains a shared line once when two possible wraps overlap', () => {
  const left = textDoc([{text:'word word'}]);
  const right = textDoc(['word','word','word'].map(text => ({text})));
  const result = compare(left, right);
  const group = result.unresolved.find(u => u.reason === 'ambiguous_match');
  expect(group?.right.flatMap(l => l.charIds)).toEqual(right.pages[0].chars.map(c => c.id));
  expect(result.alignment).toHaveLength(0);
});

it('only establishes a repeated wrap under the corresponding nearby heading', () => {
  const name = 'Harbor Example Insurance Ltd';
  const left = textDoc([{text:'North placement.', y:80}, {text:name, y:105},
    {text:'South placement.', y:300}, {text:name, y:325}]);
  const right = textDoc([{text:'South placement.', y:80}, {text:'Harbor Example', y:105}, {text:'Insurance Ltd', y:130},
    {text:'North placement.', y:300}, {text:'Harbor Example', y:325}, {text:'Insurance Ltd', y:350}]);
  const result = compare(left,right);
  for (const y of [105,325]) {
    const ids = new Set(left.pages[0].chars.filter(c => c.origin[1] === y).map(c => c.id));
    const card = result.differences.find(d => d.correspondence === 'established' && d.left.some(l => l.charIds.some(id => ids.has(id))));
    if (card) {
      expect(card.right.map(l => l.text).join(' ')).toBe(name);
      expect(card.right.every(l => (l.quads[0][1] < 200) === (y > 200))).toBe(true);
    } else {
      expect(result.unresolved.some(u => u.reason === 'ambiguous_match' &&
        u.left.some(l => l.charIds.some(id => ids.has(id))) && u.right.some(l => l.text === 'Harbor Example'))).toBe(true);
    }
  }
});

it('charges local wording comparisons to the same candidate and token limits as other scores', () => {
  const doc = (revised: boolean) => textDoc([
    'North section.', `North ledger requests ${revised ? 'monthly' : 'annual'} signed copies for every visit`,
    'Harbor Example Insurance Ltd', 'End north.',
    'South section.', `South contract lists ${revised ? 'modern' : 'former'} rules about every local worker`,
    'Harbor Example Insurance Ltd', 'End south.',
  ].map(text => ({text})));
  const left = doc(false), right = doc(true);
  const full = compare(left, right);
  expect(full.differences.filter(d => /^(North ledger|South contract)/.test(d.oldText) && d.newText)).toHaveLength(2);
  expect(full.stats.tokenProducts).toBeGreaterThanOrEqual(2 * 9 * 9);
  for (const limits of [{candidates: 20_000, tokenProducts: 100}, {candidates: 1, tokenProducts: 10_000}]) {
    const r = compare(left, right, coreOptions, {...coreOptions.budget, ...limits});
    expect(r.stats.tokenProducts).toBeLessThanOrEqual(limits.tokenProducts);
    expect(r.stats.candidates).toBeLessThanOrEqual(limits.candidates);
    const unfinished = r.unresolved.find(u => u.reason === 'budget');
    expect(unfinished?.left.some(l => /^(North ledger|South contract)/.test(l.text))).toBe(true);
    expect(unfinished?.right.some(l => /^(North ledger|South contract)/.test(l.text))).toBe(true);
  }
});

it('retains both source texts when a spacing-only edit has no precise word-level detail', () => {
  const oldText = 'Scope: record one two three end.';
  const newText = 'Scope:  record one two three  end.';
  const r = compare(textDoc([{text:oldText}]), textDoc([{text:newText}]), coreOptions,
    {...coreOptions.budget, diffProducts:1});
  const d = r.differences[0];
  expect(d.facts).toContain('whitespace_only');
  expect(r.unresolved.some(u => u.reason === 'word_diff_budget')).toBe(true);
  // Even if a consumer lacks the notice, ordinary words in changed operations
  // cannot be described as inserted or deleted whitespace characters.
  for (const coarse of [true, false]) {
    const html = renderToStaticMarkup(createElement(DifferenceText, {difference:d, coarse, onLocate:()=>{}}));
    expect(html).toContain('coarse-detail');
    expect(html).toContain(oldText);
    expect(html).toContain(newText);
    expect(html).not.toContain('U+0072');
  }
});

it.each(['mupdf', 'pdfjs'])('rejects a real edit reference borrowed from the wrong amount (%s)', engine => {
  const truth = JSON.parse(readFileSync('tests/fixtures/review-readability/d-review-mixed/truth.json','utf8'));
  const input = JSON.parse(readFileSync(`reports/issue-34/current-${engine}.json`,'utf8'));
  const report = input.reports.find((r: {caseId:string}) => r.caseId === 'd-review-mixed');
  const grade = () => gradePdf(report, truth, engine).find(c => c.id === 'D-E07')?.status;
  const north = report.differences.find((d: {oldText:string}) => d.oldText === 'USD 250,000');
  const limit = report.differences.find((d: {oldText:string}) => d.oldText.startsWith('Limit:'));
  expect(grade()).toBe('PASS');
  for (const [kind,side] of [['delete','left'], ['insert','right']]) {
    const edit = north.textOps.find((o: {kind:string}) => o.kind === kind);
    const other = limit.textOps.find((o: {kind:string; text:string}) => o.kind === kind && o.text === edit.text);
    const original = edit[side];
    edit[side] = other[side];
    expect(grade()).toBe('FAIL');
    edit[side] = original;
  }
  expect(grade()).toBe('PASS');
  const period = report.differences.find((d: {oldText:string}) => d.oldText.startsWith('Period:'));
  const changes = period.textOps.filter((o: {kind:string}) => o.kind === 'delete');
  expect(changes.map((o: {text:string}) => o.text)).toEqual(['6', '6']);
  // The two years are on the same physical row. Reusing the first digit's
  // reference for the second must fail even though text, page and box fit.
  changes[1].left = changes[0].left;
  expect(gradePdf(report, truth, engine).find(c => c.id === 'D-E01')?.status).toBe('FAIL');
});
