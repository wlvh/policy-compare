import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { PdfSession } from '../../../engines/mupdf/adapter';
import type { CompareResultV2 } from '../../../packages/contracts/index';
import { editsOf, fieldTruth, gradeExport, oneSidedOf, type Docs, type Source, type Checks } from './field-layout';
import { observedTokenEdits } from './premium-usd';

export function checkMarkerRendering(id: string, paths: string[]) {
  if (!id.startsWith('field-marker-')) return;
  const render = (file: string) => {
    const pdf = new PdfSession(readFileSync(file));
    try { return createHash('sha256').update(pdf.render(0, 2).png).digest('hex'); }
    finally { pdf.destroy(); }
  };
  const images = paths.map(render);
  assert.equal(images[0] !== images[1], id.endsWith('-word'), 'Authored visible word change vs identical page pixels');
  for (const [i, path] of paths.entries()) {
    const plain = join(dirname(dirname(path)), id.replace('-encoded', '-plain'), basename(path));
    assert.equal(images[i], render(plain), 'Changing the Unicode map must preserve every pixel');
  }
}

async function glyphInView(page: Page, index: number, source: Source, char = source.chars[0]) {
  const q = char.quad;
  const points = `${q[0]},${q[1]} ${q[2]},${q[3]} ${q[6]},${q[7]} ${q[4]},${q[5]}`;
  const poly = page.locator('.document').nth(index).locator(`[data-ready-page="${source.page-1}"] polygon[points="${points}"]`).first();
  await expect(poly).toBeInViewport();
}

// In the repeated-amount fixture, identical search buttons can lead to (a) and
// (e). Accept either display order, but verify the selected physical occurrence.
async function openPrintedHit(page: Page, index: number, source: Source, hits: Locator) {
  await expect(hits.first()).toBeVisible();
  const buttons = await hits.all();
  for (const [j, hit] of buttons.entries()) {
    await hit.click();
    try {
      await glyphInView(page, index, source);
      return;
    } catch (error) {
      if (j === buttons.length - 1) throw error;
    }
  }
  assert.fail('No source search hit for ' + source.text);
}

export async function inspectFieldLayout(page: Page, result: CompareResultV2, docs: Docs,
  id: string, reverse: boolean, key: string, output: string, build: unknown, exportBytes: Buffer) {
  const truth = docs.map((doc, i) => fieldTruth(id, doc, reverse ? i === 0 : i === 1));
  const checks = gradeExport(result, docs, truth);
  const cards = page.locator('.cards [data-change-id]');
  const visible = await cards.evaluateAll(ns => ns.map(n => ({id: n.getAttribute('data-change-id'), text: (n as HTMLElement).innerText})));
  const allEdits = truth.flatMap(t => editsOf(t));
  const edits = allEdits.flatMap(e => e.changed);
  const movedTargets = truth.map(t => t.movedRows ?? (t.tableMoved ? t.table ?? [] : []));
  const expectsMove = movedTargets.some(rows => rows.length > 0);
  // A genuinely added field label may be displayed on its own or as an insertion beside its value.
  const expectsOneSidedOnly = !truth[0].printed && truth.some(t => oneSidedOf(t).length > 0)
    && truth.every(t => editsOf(t).length === oneSidedOf(t).length);
  const expectedOneSidedCount = truth.reduce((sum, t) => sum + oneSidedOf(t).length, 0);
  const expectsAmbiguous = truth.some(t => (t.duplicateHeads?.length ?? 0) > 1);
  const bodyAnchor = truth.map(t => t.body?.[0] ?? t.query[0]);
  const nonMovedRelevant = result.differences.find(d => visible.some(c => c.id === d.id) && (
    edits.length ? d.textOps.some(o => o.kind !== 'equal' && [...o.left, ...o.right].some(l => edits.some(c => l.charIds.includes(c.id)))) :
      d.kind !== 'Moved' && (
        d.left.some(l => l.charIds.includes(bodyAnchor[0].chars[0].id)) ||
        d.right.some(l => l.charIds.includes(bodyAnchor[1].chars[0].id)))));
  const movedRelevant = expectsMove
    ? result.differences.find(d => visible.some(c => c.id === d.id) && d.kind === 'Moved' && (
      d.left.some(l => l.charIds.includes(movedTargets[0][0].chars[0].id)) ||
      d.right.some(l => l.charIds.includes(movedTargets[1][0].chars[0].id))))
    : undefined;
  const relevant = nonMovedRelevant ?? movedRelevant;
  const card = relevant && page.locator(`.cards [data-change-id="${relevant.id}"]`);
  const tokenEvidence = truth[0].printed ? observedTokenEdits(result, truth).map(edit => ({
    ...edit, visible: visible.some(c => c.id === edit.id), highlighted: false,
  })) : undefined;
  if (tokenEvidence?.some(e => e.visible)) {
    try {
      for (const mark of tokenEvidence.filter(e => e.visible)) {
        const index = mark.side === 'left' ? 0 : 1;
        const token = truth[index].printed!.token!;
        const selected = page.locator(`.cards [data-change-id="${mark.id}"]`);
        await selected.click();
        const view = selected.getByRole('button', {name: /View (both sources|source)/}).first();
        if (await view.count()) await view.click();
        await glyphInView(page, index, token, token.chars.find(c => c.id === mark.charId)!);
        mark.highlighted = true;
      }
      checks.push({name: 'visible token edits open their cited glyphs', status: 'PASS'});
    } catch (error) {
      checks.push({name: 'visible token edits open their cited glyphs', status: 'FAIL', detail: String(error)});
    }
  }
  try {
    if (expectsMove) {
      await page.getByRole('checkbox', {name: 'Synchronized scrolling'}).uncheck();
      const movedBadges = cards.filter({has: page.locator('.badge', {hasText: /^Moved\b/})}).filter({hasText: movedTargets[0][0].text});
      if (await movedBadges.count()) {
        const movedCard = movedBadges.first();
        await expect(movedCard).toBeVisible();
        await movedCard.click();
        const viewMoved = movedCard.getByRole('button', {name: /View (both sources|source)/}).first();
        if (await viewMoved.count()) await viewMoved.click();
        for (const [i, rows] of movedTargets.entries()) await glyphInView(page, i, rows[0]);
      } else {
        const orderCard = cards.filter({hasText: movedTargets[0][0].text}).first();
        await expect(orderCard).toBeVisible();
        const details = orderCard.locator('details.order-review-sources');
        await expect(details).toBeVisible();
        await details.locator('summary').click();
        for (const [i, side] of (['left', 'right'] as const).entries()) {
          const witness = truth[i].orderWitnesses![0];
          await details.locator(`button[data-side="${side}"]`).filter({hasText: witness.text}).first().click();
          await glyphInView(page, i, witness);
        }
      }
    } else {
      await expect(cards.locator('.badge').filter({hasText: /^Moved\b/})).toHaveCount(0);
    }
    if (!edits.length && !truth[0].marker) {
      await expect(cards.locator('.badge').filter({hasText: /^(Text changed|No correspondence established)$/})).toHaveCount(0, {timeout: 1000});
    } else if (expectsOneSidedOnly) {
      await expect(cards.locator('.badge').filter({hasText: /^Text changed$/})).toHaveCount(0, {timeout: 1000});
      await expect(cards.locator('.badge').filter({hasText: /^No correspondence established$/})).toHaveCount(expectedOneSidedCount);
    }
    if (expectsAmbiguous) {
      const manyIndex = truth.findIndex(t => (t.duplicateHeads?.length ?? 0) > 1);
      const manySide = manyIndex === 1 ? 'right' : 'left';
      const panel = page.locator('.match-notices');
      await panel.locator('summary').click();
      const hits = panel.locator(`button[data-side="${manySide}"]`).filter({has: page.locator('span', {hasText: /^Inventory record$/})});
      await expect(hits).toHaveCount(truth[manyIndex].duplicateHeads!.length);
      for (const [j, head] of truth[manyIndex].duplicateHeads!.entries()) {
        await hits.nth(j).click();
        await glyphInView(page, manyIndex, head);
      }
    }
    if (edits.length) assert.ok(card, 'Actual word or amount must be discoverable in the default results');
    if (edits.length) {
      for (const [i, t] of truth.entries()) {
        for (const edit of editsOf(t)) {
          const editDiff = result.differences.find(d => visible.some(c => c.id === d.id) &&
            d.textOps.some(o => o.kind !== 'equal' && [...o.left, ...o.right].some(l => edit.changed.some(c => l.charIds.includes(c.id)))));
          assert.ok(editDiff, 'Visible card required for authored edit in ' + edit.source.text);
          const editCard = page.locator(`.cards [data-change-id="${editDiff.id}"]`);
          await editCard.click();
          const action = editCard.getByRole('button', {name: /View (both sources|source)/}).first();
          if (await action.count()) await action.click();
          await glyphInView(page, i, edit.source, edit.changed[0]);
        }
      }
      if (truth[0].body) {
        const bodyDiff = result.differences.find(d => visible.some(c => c.id === d.id) && d.kind !== 'Moved' && !d.hasTextChange &&
          d.left.some(l => l.charIds.includes(truth[0].body![0].chars[0].id)));
        if (bodyDiff) {
          const bodyCard = page.locator(`.cards [data-change-id="${bodyDiff.id}"]`);
          await bodyCard.click();
          const action = bodyCard.getByRole('button', {name: /View (both sources|source)/}).first();
          if (await action.count()) await action.click();
          for (const [i, t] of truth.entries()) await glyphInView(page, i, t.body![0]);
        }
      }
    } else if (card) {
      await card.click();
      const action = card.getByRole('button', {name: /View (both sources|source)/}).first();
      if (await action.count()) await action.click();
      for (const [i, t] of truth.entries()) {
        if (t.body) await glyphInView(page, i, t.body[0]);
      }
    }
    checks.push({name: 'default review and direct highlight', status: 'PASS'});
  } catch (error) {
    checks.push({name: 'default review and direct highlight', status: 'FAIL', detail: String(error)});
  }

  try {
    if (card) await card.click();
    await page.getByRole('checkbox', {name: 'Synchronized scrolling'}).uncheck();
    const search = page.getByLabel('Search source text');
    for (const [i, t] of truth.entries()) {
      for (const src of t.query) {
        await search.fill(src.text);
        await page.getByRole('button', {name: 'Search', exact: true}).click();
        const label = i ? 'Revised' : 'Baseline';
        const hits = page.getByRole('button', {name: `${label} P${src.page} · ${src.text}`, exact: true});
        if (t.printed) {
          await openPrintedHit(page, i, src, hits);
        } else {
          await hits.click();
          await glyphInView(page, i, src);
        }
      }
    }
    if (card) {
      await page.getByRole('button', {name: 'Return to selected change'}).click();
      await expect(card).toBeFocused();
      await expect(card).toHaveClass(/selected/);
    }
    checks.push({name: 'authored source lookups on both sides and return to the selected item when present', status: 'PASS'});
  } catch (error) {
    checks.push({name: 'authored source lookups and return', status: 'FAIL', detail: String(error)});
  }
  let reviewKey: string | undefined;
  if (truth[0].marker) {
    // A localized raw glyph difference is verifiable. Whether the default explanation
    // communicates that distinction to a reader needs a human reading of this UI.
    reviewKey = createHash('sha256').update(JSON.stringify([key, build, page.context().browser()?.version(), visible]))
      .update(exportBytes).digest('hex');
    const pending: Checks[number] = {name: 'reader can distinguish list marker encoding from body wording', status: 'NOT_EVALUATED',
      detail: 'Review the default cards, source locations, screenshot and actual word control.'};
    const file = process.env.POLICY_FIELD_MARKER_REVIEWS;
    const review = file && JSON.parse(readFileSync(file, 'utf8'))[reviewKey];
    if (review) {
      assert.ok(['PASS','FAIL'].includes(review.status) && typeof review.reason === 'string' && review.reason.trim(),
        'A marker review requires a decision and grounds for this exact evidence');
      checks.push({...pending, status: review.status, detail: review.reason});
    } else {
      checks.push(pending);
    }
  }
  await page.screenshot({path: join(output, key + '.png')});
  writeFileSync(join(output, key + '-checks.json'), JSON.stringify({id, reverse, checks, defaultCards: visible, tokenEvidence, reviewKey}, null, 2) + '\n');
  const failures = checks.filter(c => c.status === 'FAIL');
  if (failures.length) throw new Error(failures.map(c => c.name + ': ' + c.detail).join('\n'));
  return checks.some(c => c.status === 'NOT_EVALUATED') ? 'NOT_EVALUATED' as const : 'PASS' as const;
}
