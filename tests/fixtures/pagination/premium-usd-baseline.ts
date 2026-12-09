import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CompareResultV2, DifferenceV2 } from '../../../packages/contracts/index';
import type { Checks } from './field-layout';
import {
  observedTokenEdits,
  premiumUsdAddedLayouts,
  premiumUsdFollowupLayouts,
  premiumUsdHistoricalLayouts,
  premiumUsdLayouts,
} from './premium-usd';

// 8bcb53b is the repository snapshot. Its shipped manifest names the merge
// commit that actually built the product. Never apply these outcomes to a new core.
export const premiumUsdBaseline = {
  releaseId: 'r-axa-660c2d5c9c-20261208123221',
  revision: '660c2d5c9c9674de2a50a99f2e6939157f2b1e74',
  wasm: '872fbb6f62817e2dbd1266d695d14fce79a2b14476ce5c2f01ceaed66b3fe107',
};

type Run = {key: string; pass: boolean; fieldStatus: string; releaseId: string; revision: string; coreArtifact: {sha256: string}};
type Mark = ReturnType<typeof observedTokenEdits>[number] & {visible: boolean; highlighted: boolean};
type Report = {id: string; reverse: boolean; checks: Checks; tokenEvidence: Mark[]};

function confirmSignature(key: string, report: Report, result: CompareResultV2) {
  const premium = report.id.startsWith('field-premium-');
  const oldSide = report.reverse ? 'right' : 'left';
  const sides = [oldSide, report.reverse ? 'left' : 'right'] as const;
  if (
    report.id === 'field-premium-archive-removed-eur'
    || report.id === 'field-premium-archive-removed-usd'
  ) {
    const newSide = report.reverse ? 'left' : 'right';
    const expectedOp = oldSide === 'left' ? 'delete' : 'insert';
    const oldMarks = report.tokenEvidence.filter(m => m.side === oldSide);
    assert.equal(oldMarks.length, 1, key + ': expected orphaned old PREMIUM token mark');
    const mark = oldMarks[0];
    assert.ok(mark.visible && mark.highlighted, key + ': orphaned old PREMIUM must open on the default card');
    assert.equal(mark.operation, expectedOp);
    assert.deepEqual([mark.token, mark.page, mark.x, mark.y], ['PREMIUM:', 1, 65, 400]);
    const textOn = (d: DifferenceV2, side: 'left' | 'right') => (side === 'left' ? d.oldText : d.newText).trim();
    const orphanCard = result.differences.find(d => d.id === mark.id);
    assert.ok(orphanCard && orphanCard[newSide].length === 0 && textOn(orphanCard, oldSide) === 'PREMIUM:',
      key + ': expected orphaned current PREMIUM label');
    const currency = report.id.endsWith('-eur') ? 'EUR' : 'USD';
    const crossMoved = result.differences.find(d =>
      d.kind === 'Moved'
      && textOn(d, oldSide) === `PREMIUM: Closed charge ${currency} 900.`
      && textOn(d, newSide) === 'PREMIUM: Annual fee USD 40,000.');
    assert.ok(crossMoved, key + ': baseline cross-links removed archive row to current PREMIUM row');
    return 'removed archive PREMIUM cross-linked to current PREMIUM while old current label/value orphaned';
  }
  if (report.id === 'field-premium-fees-stable-archive') {
    const newSide = report.reverse ? 'left' : 'right';
    const marks = [oldSide, newSide].map((side, idx) => {
      const matches = report.tokenEvidence.filter(m => m.side === side);
      assert.equal(matches.length, 1, key + ': expected one token edit on ' + side);
      const m = matches[0];
      if (idx === 0) {
        assert.ok(m.visible && m.highlighted, key + ': orphaned old PREMIUM must open on the default card');
      } else {
        assert.ok(!m.visible && !m.highlighted, key + ': baseline hides revised PREMIUM row duplicating archive text');
      }
      assert.equal(m.operation, side === 'left' ? 'delete' : 'insert');
      return m;
    });
    assert.deepEqual(marks.map(m => [m.token, m.page, m.x, m.y]),
      [['PREMIUM:', 1, 65, 400], ['PREMIUM:', 2, 65, 400]]);
    const textOn = (d: DifferenceV2, side: 'left' | 'right') => (side === 'left' ? d.oldText : d.newText).trim();
    const upper = result.differences.find(d => d.id === marks[0].id);
    const lower = result.differences.find(d => d.id === marks[1].id);
    assert.ok(upper && upper[newSide].length === 0 && textOn(upper, oldSide) === 'PREMIUM:');
    assert.ok(lower && lower[oldSide].length === 0 && textOn(lower, newSide) === 'PREMIUM: Annual fee USD 45,000.');
    return 'stable archive stole revised value context, orphaning both old and revised current fields';
  }
  const marks = sides.map(side => {
    const matches = report.tokenEvidence.filter(m => m.side === side);
    assert.equal(matches.length, 1, key + ': expected one token edit on ' + side);
    const m = matches[0];
    assert.ok(m.visible && m.highlighted, key + ': token edit must open on the default card');
    assert.equal(m.operation, side === 'left' ? 'delete' : 'insert');
    return m;
  });
  assert.notEqual(marks[0].id, marks[1].id, key + ': expected two separate change cards');
  const [upper, lower] = marks.map(m => {
    const d = result.differences.find(d => d.id === m.id);
    assert.ok(d, key + ': missing token record in the actual download');
    assert.ok(d[m.side].some(loc => loc.charIds.includes(m.charId)) && d.textOps.some(op =>
      op.kind === m.operation && op.text === m.text && op[m.side].some(loc => loc.charIds.includes(m.charId))),
    key + ': the clicked glyph must participate in the same downloaded record and text operation');
    return d;
  });
  const textOn = (d: DifferenceV2, side: 'left'|'right') => (side === 'left' ? d.oldText : d.newText).trim();
  if (premium) {
    const isFeeVariant = report.id.includes('-current-')
      || report.id.includes('-distinct-both-edits')
      || report.id.includes('-fees-')
      || report.id === 'field-premium-archive-not-removed'
      || report.id === 'field-premium-archive-removed-different-label';
    const middle = report.id.includes('-middle-') || report.id.includes('-archive-') || isFeeVariant;
    assert.deepEqual(marks.map(m => [m.token, m.page, m.x, m.y]),
      [['PREMIUM:', 1, 65, middle ? 400 : 640], ['PREMIUM:', 2, 65, middle ? 400 : 90]]);
    assert.equal(upper[sides[1]].length, 0, key + ': original label must be orphaned');
    assert.equal(textOn(upper, oldSide), 'PREMIUM:');
    const oldVal = isFeeVariant ? 'Annual fee USD 40,000.' : 'As filed in the register.';
    const newVal = isFeeVariant
      && (report.id.includes('current-1')
        || report.id.includes('-distinct-both-edits')
        || report.id.includes('-fees-'))
      ? 'Annual fee USD 45,000.'
      : oldVal;
    assert.equal(textOn(lower, oldSide), oldVal);
    assert.equal(textOn(lower, sides[1]), 'PREMIUM: ' + newVal);
    return 'original label unmatched and revised label inserted into the value';
  }
  const newCurrency = report.id.endsWith('-currency') ? 'EUR' : 'USD';
  assert.deepEqual(marks.map(m => [m.token, m.page, m.y]), [['USD', 1, 210], [newCurrency, 1, 222]]);
  assert.ok(textOn(upper, oldSide).startsWith('(a)') && textOn(upper, oldSide).endsWith(' USD'));
  assert.equal(textOn(upper, sides[1]), textOn(upper, oldSide).slice(0, -4));
  assert.equal(textOn(lower, oldSide), '50,000,000 for any one shipment.');
  const amount = report.id.endsWith('-amount') ? '55,000,000' : '50,000,000';
  assert.equal(textOn(lower, sides[1]), newCurrency + ' ' + amount + ' for any one shipment.');
  return newCurrency === 'USD' ? 'unchanged USD deleted and reinserted across two lines of (a)'
    : 'real currency substitution split across two different line pairs of (a)';
}

function confirmAddedNearLabelSignature(key: string, report: Report, result: CompareResultV2) {
  const oldSide = report.reverse ? 'right' : 'left';
  const newSide = report.reverse ? 'left' : 'right';
  const expectedOp = newSide === 'left' ? 'delete' : 'insert';
  assert.equal(report.tokenEvidence.length, 1, key + ': baseline has no old PREMIUM label and one new PREMIUM token edit');
  const mark = report.tokenEvidence[0];
  assert.equal(mark.side, newSide, key + ': PREMIUM token edit must appear on the revised side');
  assert.ok(mark.visible && mark.highlighted, key + ': PREMIUM token edit must open on the default card');
  assert.equal(mark.operation, expectedOp);
  assert.deepEqual([mark.token, mark.page, mark.x, mark.y], ['PREMIUM:', 2, 65, 400]);
  const textOn = (d: DifferenceV2, side: 'left' | 'right') => (side === 'left' ? d.oldText : d.newText).trim();
  const premiumRecord = result.differences.find(d => d.id === mark.id);
  assert.ok(premiumRecord, key + ': missing PREMIUM record in the actual download');
  assert.equal(textOn(premiumRecord, oldSide), 'As filed in the register.');
  assert.equal(textOn(premiumRecord, newSide), 'PREMIUM: As filed in the register.');
  const oneSidedOld = result.differences
    .filter(d => d[newSide].length === 0 && d[oldSide].length > 0)
    .map(d => textOn(d, oldSide))
    .sort();
  const oneSidedNew = result.differences
    .filter(d => d[oldSide].length === 0 && d[newSide].length > 0)
    .map(d => textOn(d, newSide))
    .sort();
  assert.deepEqual(oneSidedOld, ['NEXT REVIEW:', 'Review year 2023']);
  assert.deepEqual(oneSidedNew, ['NEXT REVIEW: Review year 2023']);
  return 'added PREMIUM label fused into value while unchanged NEXT REVIEW row split into false one-sided edits';
}

export function verifyPremiumUsdBaseline(output: string) {
  const browser = join(output, 'browser');
  const read = (file: string) => JSON.parse(readFileSync(join(browser, file), 'utf8'));
  const runs: Run[] = read('summary.json');
  const keys = premiumUsdLayouts.flatMap(id => [id, id + '-reverse']);
  assert.deepEqual(runs.map(r => r.key).sort(), keys.sort(), 'Incomplete or duplicated baseline replay');
  const addedKeys = new Set(premiumUsdAddedLayouts.flatMap(id => [id, id + '-reverse']));
  const followupKeys = new Set(premiumUsdFollowupLayouts.flatMap(id => [id, id + '-reverse']));
  const historicalKeys = new Set(premiumUsdHistoricalLayouts.flatMap(id => [id, id + '-reverse']));
  const observations = [];
  const supplementalObservations = [];
  for (const run of runs) {
    const {key} = run;
    assert.equal(run.releaseId, premiumUsdBaseline.releaseId);
    assert.equal(run.revision, premiumUsdBaseline.revision);
    assert.equal(run.coreArtifact.sha256, premiumUsdBaseline.wasm);
    const report: Report = read(key + '-checks.json');
    assert.equal(key, report.id + (report.reverse ? '-reverse' : ''));
    for (const name of ['sources resolve in their own PDF', 'authored source lookups on both sides and return to the selected item when present']) {
      assert.ok(report.checks.some(c => c.name === name && c.status === 'PASS'), key + ': ' + name);
    }
    if (addedKeys.has(key)) {
      assert.equal(run.fieldStatus, 'FAIL', key);
      assert.equal(run.pass, false, key);
      supplementalObservations.push({
        key,
        productStatus: run.fieldStatus,
        observed: confirmAddedNearLabelSignature(key, report, read(key + '.json')),
      });
      continue;
    }
    if (followupKeys.has(key)) {
      assert.equal(run.fieldStatus, 'FAIL', key);
      assert.equal(run.pass, false, key);
      supplementalObservations.push({
        key,
        productStatus: run.fieldStatus,
        observed: confirmSignature(key, report, read(key + '.json')),
      });
      continue;
    }
    assert.ok(historicalKeys.has(key), 'Unexpected key: ' + key);
    const expectedFailure = report.id.includes('-near') || report.id.includes('-hanging-');
    assert.equal(run.fieldStatus, expectedFailure ? 'FAIL' : 'PASS', key);
    assert.equal(run.pass, !expectedFailure, key);
    observations.push({key, productStatus: run.fieldStatus, observed: expectedFailure
      ? confirmSignature(key, report, read(key + '.json')) : 'correct control'});
  }
  const historicalPassed = observations.filter(r => r.productStatus === 'PASS').length;
  const historicalFailed = observations.filter(r => r.productStatus === 'FAIL').length;
  assert.equal(historicalPassed, 14);
  assert.equal(historicalFailed, 12);
  assert.equal(supplementalObservations.length, 40);
  writeFileSync(join(output, 'baseline.json'), JSON.stringify({
    baseline: premiumUsdBaseline,
    historicalSummary: {passed: historicalPassed, failed: historicalFailed, total: observations.length},
    observations,
    supplementalSummary: {passed: 0, failed: supplementalObservations.length, total: supplementalObservations.length},
    supplementalObservations,
  }, null, 2) + '\n');
  console.log(
    'Pinned baseline reproduced:',
    `${historicalPassed}/${observations.length} historical passing controls (${historicalFailed} verified product failures);`,
    `supplemental controls: 0/${supplementalObservations.length} passing (${supplementalObservations.length} verified product failures).`,
  );
}
