import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CompareResultV2, DifferenceV2 } from '../../../packages/contracts/index';
import type { Checks } from './field-layout';
import { observedTokenEdits, premiumUsdLayouts } from './premium-usd';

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
    const middle = report.id.includes('-middle-');
    assert.deepEqual(marks.map(m => [m.token, m.page, m.x, m.y]),
      [['PREMIUM:', 1, 65, middle ? 400 : 640], ['PREMIUM:', 2, 65, middle ? 400 : 90]]);
    assert.equal(upper[sides[1]].length, 0, key + ': original label must be orphaned');
    assert.equal(textOn(upper, oldSide), 'PREMIUM:');
    assert.equal(textOn(lower, oldSide), 'As filed in the register.');
    assert.equal(textOn(lower, sides[1]), 'PREMIUM: As filed in the register.');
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

export function verifyPremiumUsdBaseline(output: string) {
  const browser = join(output, 'browser');
  const read = (file: string) => JSON.parse(readFileSync(join(browser, file), 'utf8'));
  const runs: Run[] = read('summary.json');
  const keys = premiumUsdLayouts.flatMap(id => [id, id + '-reverse']);
  assert.deepEqual(runs.map(r => r.key).sort(), keys.sort(), 'Incomplete or duplicated baseline replay');
  const observations = runs.map(run => {
    const {key} = run;
    assert.equal(run.releaseId, premiumUsdBaseline.releaseId);
    assert.equal(run.revision, premiumUsdBaseline.revision);
    assert.equal(run.coreArtifact.sha256, premiumUsdBaseline.wasm);
    const report: Report = read(key + '-checks.json');
    assert.equal(key, report.id + (report.reverse ? '-reverse' : ''));
    const expectedFailure = report.id.includes('-near') || report.id.includes('-hanging-');
    assert.equal(run.fieldStatus, expectedFailure ? 'FAIL' : 'PASS', key);
    assert.equal(run.pass, !expectedFailure, key);
    for (const name of ['sources resolve in their own PDF', 'authored source lookups on both sides and return to the selected item when present']) {
      assert.ok(report.checks.some(c => c.name === name && c.status === 'PASS'), key + ': ' + name);
    }
    return {key, productStatus: run.fieldStatus, observed: expectedFailure
      ? confirmSignature(key, report, read(key + '.json')) : 'correct control'};
  });
  writeFileSync(join(output, 'baseline.json'), JSON.stringify({baseline: premiumUsdBaseline, observations}, null, 2) + '\n');
  console.log('Pinned baseline reproduced:', observations.filter(r => r.productStatus === 'FAIL').length,
    'product failures with verified browser signatures,', observations.filter(r => r.productStatus === 'PASS').length, 'passing controls.');
}
