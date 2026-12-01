import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium, expect, type Page } from '@playwright/test';
import type { CompareResultV2, SourceLocation } from '../../../packages/contracts/index';

const [url, input, output, mode = 'candidate'] = process.argv.slice(2);
assert(url && input && output, 'Usage: tsx replay.ts URL INPUT_DIR OUTPUT_DIR [baseline]');
mkdirSync(output, { recursive: true });

const A = 'The operator must log each inspection and report any observed defects';
const B = 'within two working days';
const C = 'to the designated supervisor.';
type Source = readonly [text: string, page: number, y: number];
type TestCase = {
  id: string;
  reverse?: boolean;
  left?: Source;
  right?: Source;
  oldBody?: Source[];
  newBody?: Source[];
  ambiguous?: boolean;
};
const body = (side: 'old' | 'new', distance = 70, middle = B): Source[] => side === 'old'
  ? [[A, 1, 792 - distance], [middle, 2, 62], [C, 2, 77]]
  : [[A, 2, 62], [middle, 2, 77], [C, 2, 92]];
const reversed = (pair: TestCase): TestCase => ({
  ...pair, reverse: true, left: pair.right, right: pair.left,
  oldBody: pair.newBody, newBody: pair.oldBody,
});
const near: TestCase = { id: 'one-near', oldBody: body('old'), newBody: body('new') };
const footer: TestCase = { ...near, id: 'one-footer' };
const edit: TestCase = {
  id: 'one-edit', left: ['two', 2, 62], right: ['three', 2, 77],
  oldBody: body('old'), newBody: body('new', 70, 'within three working days'),
};
const editFooter: TestCase = { ...edit, id: 'one-edit-footer' };
const both: TestCase = {
  id: 'both-breaks', oldBody: body('old'),
  newBody: [[A, 1, 707], [B, 1, 722], [C, 2, 62]],
};
const deletion: TestCase = {
  id: 'both-delete', left: [B, 2, 62], oldBody: body('old'),
  newBody: [[A, 1, 722], [C, 2, 62]],
};
const cases: TestCase[] = [
  near, footer, reversed(footer),
  { ...near, id: 'one-wide', oldBody: body('old', 130) },
  { ...near, id: 'one-header' },
  { ...near, id: 'one-ref', left: ['QA-730', 1, 756], right: ['QA-731', 1, 756] },
  { ...near, id: 'margin-deletion', left: ['except during maintenance', 1, 764] },
  edit, editFooter, reversed(editFooter),
  { ...edit, id: 'north-south' },
  both, reversed(both), deletion, reversed(deletion),
  { id: 'ambiguous', ambiguous: true },
];

function assertSource(loc: SourceLocation, [text, page, y]: Source) {
  assert.equal(loc.text, text);
  assert.equal(loc.pageIndex, page - 1);
  assert.ok(loc.rawRange[1] > loc.rawRange[0] && loc.charIds.length && loc.quads.length);
  for (const q of loc.quads) {
    assert.ok(Math.min(q[1], q[3], q[5], q[7]) < y && Math.max(q[1], q[3], q[5], q[7]) > y,
      `${text} does not intersect authored baseline y=${y}`);
  }
}

async function returnToItem(page: Page, item: ReturnType<Page['locator']>) {
  const back = page.getByRole('button', { name: 'Return to selected change' });
  await expect(back).toBeVisible();
  await back.click();
  await expect(item).toBeFocused();
  await expect(item).toHaveClass(/selected/);
}

async function inspect(page: Page, result: CompareResultV2, sample: TestCase, key: string) {
  const changes = result.differences.filter(d => d.textOps.some(op => op.kind !== 'equal' && op.text.trim()));
  if (sample.ambiguous) {
    const group = result.unresolved.find(u => u.left.some(x => x.text === A) &&
      u.right.filter(x => x.text === A).length === 2);
    assert.ok(group?.message);
    assertSource(group.left.find(x => x.text === A)!, [A, 1, 722]);
    const candidates = group.right.filter(x => x.text === A);
    assertSource(candidates[0], [A, 2, 62]);
    assertSource(candidates[1], [A, 2, 132]);
    assert.ok(!changes.some(d => d.correspondence === 'established'));
    const notice = page.locator('.match-notices');
    await notice.locator('summary').click();
    const revised = notice.locator('button[data-side="right"]').filter({ hasText: A });
    await expect(revised).toHaveCount(2);
    for (const candidate of await revised.all()) {
      await candidate.click();
      await expect(page.locator('.document').nth(1).locator('[data-ready-page="1"] polygon.highlight-location').first()).toBeInViewport();
    }
    return;
  }
  assert.equal(changes.length, Number(!!(sample.left || sample.right)),
    JSON.stringify(changes.map(d => [d.oldText, d.newText])));
  const locations = (which: 'left' | 'right') =>
    result.differences.filter(d => d.oldText.includes(A) || d.newText.includes(A)).flatMap(d => d[which]);
  for (const [side, body] of [['left', sample.oldBody], ['right', sample.newBody]] as const) {
    for (const source of body ?? []) {
      const location = locations(side).find(x => x.text === source[0] && x.pageIndex === source[1] - 1);
      assert.ok(location, `Missing ${side} passage source ${source}`);
      assertSource(location, source);
    }
  }
  assert.ok(!result.differences.some(d => d.kind === 'Moved' && [A, B, C].some(t =>
    d.oldText.includes(t) || d.newText.includes(t))), 'Unsupported body move');
  const cards = page.locator('.cards .card');
  if (!changes.length) {
    const visible = await cards.evaluateAll(nodes => nodes.map(node => node.getAttribute('data-change-id')));
    for (const id of visible) assert.ok(result.differences.some(d => d.id === id && !d.hasTextChange));
    const layout = result.differences.find(d => d.oldText.includes(A) && d.newText.includes(A));
    assert.ok(layout);
    const item = page.locator(`[data-change-id="${layout.id}"]`);
    await item.getByRole('button', { name: 'View both sources', exact: true }).click();
    for (const [i, side] of [[0, 'left'], [1, 'right']] as const) {
      const loc = layout[side][0];
      await expect(page.locator('.document').nth(i)
        .locator(`[data-ready-page="${loc.pageIndex}"] polygon.highlight-location`).first()).toBeInViewport();
    }
    if (sample.id === 'both-breaks') {
      await page.getByLabel('Search source text').fill(B);
      await page.getByRole('button', { name: 'Search', exact: true }).click();
      for (const [i, side, label] of [[0, 'left', 'Baseline'], [1, 'right', 'Revised']] as const) {
        const loc = layout[side].find(x => x.text === B)!;
        await page.getByRole('button', { name: `${label} P${loc.pageIndex + 1} · ${B}`, exact: true }).click();
        const polygon = page.locator('.document').nth(i)
          .locator(`[data-ready-page="${loc.pageIndex}"] polygon.highlight-old, [data-ready-page="${loc.pageIndex}"] polygon.highlight-new`).first();
        await expect(polygon).toBeInViewport();
        const [q] = loc.quads;
        await expect(polygon).toHaveAttribute('points', `${q[0]},${q[1]} ${q[2]},${q[3]} ${q[6]},${q[7]} ${q[4]},${q[5]}`);
      }
      await returnToItem(page, item);
    }
    return;
  }
  const [change] = changes;
  const card = page.locator(`[data-change-id="${change.id}"]`);
  await expect(card).toBeVisible();
  const edits = change.textOps.filter(op => op.kind !== 'equal');
  const edited = (side: 'left' | 'right') => edits.flatMap(op => op[side]);
  const actualText = (side: 'left' | 'right') => edited(side).map(loc => loc.text).join('').trim();
  let leftText = sample.left?.[0], rightText = sample.right?.[0];
  if (sample.left && sample.right) {
    // A whole word and a change to its inner characters are equivalent when
    // the same unchanged prefix and suffix reconstruct the authored terms.
    const [oldWord] = sample.left, [newWord] = sample.right;
    leftText = actualText('left');
    rightText = actualText('right');
    assert.ok(leftText && rightText && oldWord.includes(leftText));
    const offset = oldWord.indexOf(leftText);
    assert.equal(oldWord.slice(0, offset) + rightText + oldWord.slice(offset + leftText.length), newWord);
    await expect(card.locator('.old')).toContainText(oldWord);
    await expect(card.locator('.new')).toContainText(newWord);
    await expect(card.locator('.source-pages')).toHaveText(`Baseline p. ${sample.left[1]} · Revised p. ${sample.right[1]}`);
  }
  await card.getByRole('button', { name: /^View (both sources|source)$/ }).click();
  for (const [i, side, expected, text] of [[0, 'left', sample.left, leftText], [1, 'right', sample.right, rightText]] as const) {
    const actual = edited(side);
    if (!expected) {
      assert.deepEqual(actual, []);
      continue;
    }
    const withText = actual.filter(loc => loc.text.trim());
    assert.equal(withText.length, 1);
    assertSource(withText[0], [text!, expected[1], expected[2]]);
    assert.equal(actualText(side), text);
    const doc = page.locator('.document').nth(i);
    const polygons = doc.locator(`[data-ready-page="${expected[1] - 1}"] polygon`);
    const quads = actual.flatMap(loc => loc.quads);
    await expect(polygons).toHaveCount(quads.length);
    await expect(polygons.first()).toBeInViewport();
    for (const [index, q] of quads.entries()) {
      await expect(polygons.nth(index)).toHaveAttribute('points',
        `${q[0]},${q[1]} ${q[2]},${q[3]} ${q[6]},${q[7]} ${q[4]},${q[5]}`);
    }
  }
  // A source lookup actually leaves the review anchor. Verify that returning
  // restores both the selected card and its focus.
  const otherSource = sample.id === 'one-ref' ? 'QA-730' : 'Record retention.';
  await page.getByLabel('Search source text').fill(otherSource);
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await page.locator('.hits button').filter({ hasText: /Baseline P2/ }).click();
  if (sample.id === 'one-ref') {
    for (const [i, label] of [[0, 'Baseline'], [1, 'Revised']] as const) {
      await page.locator('.hits button').filter({ hasText: `${label} P2 · QA-730` }).click();
      await expect(page.locator('.document').nth(i).locator('[data-ready-page="1"] polygon').first()).toBeInViewport();
    }
  }
  await returnToItem(page, card);
  await page.screenshot({ path: join(output, key + '.png') });
}

const browser = await chromium.launch({ channel: 'chrome' });
const summary = [];
try {
  for (const sample of cases) {
    const key = sample.id + (sample.reverse ? '-reverse' : '');
    const page = await browser.newPage({ viewport: { width: 1500, height: 1000 } });
    page.setDefaultTimeout(8000);
    const loadedCore = page.waitForResponse(response => /\/assets\/core-[^/]+\.wasm$/.test(response.url()));
    await page.goto(url);
    const manifest = await (await page.request.get(new URL('build-info.json', page.url()).href)).json();
    assert.equal(manifest.engine, 'mupdf');
    if (process.env.POLICY_EXPECT_REVISION) assert.equal(manifest.revision, process.env.POLICY_EXPECT_REVISION);
    await page.getByLabel('Baseline PDF', { exact: true }).setInputFiles(resolve(input, sample.id, sample.reverse ? 'new.pdf' : 'old.pdf'));
    await page.getByLabel('Revised PDF', { exact: true }).setInputFiles(resolve(input, sample.id, sample.reverse ? 'old.pdf' : 'new.pdf'));
    await page.getByRole('button', { name: 'Compare', exact: true }).click();
    const core = await loadedCore;
    assert.equal(createHash('sha256').update(await core.body()).digest('hex'), manifest.coreArtifact.sha256);
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export JSON', exact: true }).click();
    const bytes = readFileSync((await (await download).path())!);
    writeFileSync(join(output, key + '.json'), bytes);
    const result: CompareResultV2 = JSON.parse(bytes.toString());
    const { releaseId, revision, engineVersion, coreArtifact } = manifest;
    try {
      await inspect(page, result, sample, key);
      summary.push({ key, pass: true, releaseId, revision, engineVersion, coreArtifact });
      console.log('PASS', key);
    } catch (error) {
      summary.push({ key, pass: false, error: String(error), releaseId, revision, engineVersion, coreArtifact });
      console.log('FAIL', key, String(error).split('\n')[0]);
    }
    await page.close();
  }
} finally {
  await browser.close();
  writeFileSync(join(output, 'summary.json'), JSON.stringify(summary, null, 2) + '\n');
}
if (mode !== 'baseline') assert.equal(summary.filter(x => !x.pass).length, 0);
