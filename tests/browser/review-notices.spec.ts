import {test, expect, type Page} from '@playwright/test';
import {readFileSync} from 'node:fs';
import path from 'node:path';

// Controlled presentation input, not a claim about these PDFs' extraction.
// Keep the real workers, PDF rendering and comparison; replace only the review
// records delivered to the UI so the volume and each expected area are fixed.
const notices = (['left', 'right'] as const).flatMap(side => [0, 1].flatMap(pageIndex =>
  Array.from({length: 12}, (_, i) => ({
    side, pageIndex, region: [40, 100 + i * 45, 260, 116 + i * 45],
    reason: 'unsupported_structure',
    layoutHint: i % 2 ? 'varying_cell_boundaries' : 'repeated_tabular_text',
    evidence: `${side} page ${pageIndex + 1}, source area ${i + 1}`,
    message: i % 2 ? 'Nearby lines have different cell counts; cell structure is unverified.' :
      'Tabular text also occurs on another page; a cross-page relationship is unverified.',
    defaultVisible: true,
  })),
));

async function load(page: Page, incomplete = false, columnNotice = false) {
  await page.addInitScript(({notices, incomplete, columnNotice}) => {
    const Native = window.Worker;
    window.Worker = class extends Native {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        if (!String(url).includes('core.worker')) return;
        this.addEventListener('message', event => {
          if (event.data.type !== 'result') return;
          const result = event.data.result;
          result.coverage = structuredClone(notices);
          result.unresolved = [];
          if (incomplete) {
            result.coverage.push({side:'left',pageIndex:1,region:[0,0,600,800],reason:'page_failed',
              evidence:'Controlled page failure',message:'Page could not be read.',defaultVisible:true});
            // An unrecognized structure limitation must not be downgraded to a
            // known layout observation just because it shares a broad reason.
            result.coverage.push({side:'right',pageIndex:0,region:[0,0,600,800],reason:'unsupported_structure',
              evidence:'Other structure limitation',message:'Other structure limitation.',defaultVisible:true});
            const d = result.differences.find((d: any) => d.hasTextChange);
            const sources = structuredClone({left:d.left,right:d.right});
            result.unresolved.push({
              reason:columnNotice ? 'ambiguous_column_mapping' : 'ambiguous_match',
              message:columnNotice ? 'The two fields could not be reliably aligned.' : 'Two source correspondences remain possible.',
              ...sources,defaultVisible:true});
            result.unresolved.push({reason:'budget',message:'Comparison stopped at the work limit.',
              ...structuredClone(sources),defaultVisible:true});
          }
          result.status = 'partial';
          (window as any).__reviewFixture = structuredClone(result);
        });
      }
    };
  }, {notices, incomplete, columnNotice});
  await page.goto('./');
  await expect(page.locator('main')).toHaveAttribute('data-engine-ready', 'true');
  await page.getByLabel('Baseline PDF', {exact:true}).setInputFiles(path.resolve('validation/dataset/cases/R09_header_limit/before.pdf'));
  await page.getByLabel('Revised PDF', {exact:true}).setInputFiles(path.resolve('validation/dataset/cases/R09_header_limit/after.pdf'));
  await page.getByRole('button', {name:'Compare',exact:true}).click();
  await expect(page.locator('[data-status]')).toHaveAttribute('data-status', 'partial');
  for (const side of [0,1]) await expect(page.locator('.document').nth(side).locator('[data-ready-page="0"] img')).toBeVisible();
}

async function exported(page: Page) {
  const pending = page.waitForEvent('download');
  await page.getByRole('button', {name:'Export JSON',exact:true}).click();
  return JSON.parse(readFileSync((await (await pending).path())!, 'utf8'));
}

test('dozens of layout notices leave the changes and source workspace visible by default', async ({page}) => {
  await load(page);
  await page.screenshot({path:test.info().outputPath('notices-default.png'),fullPage:true});
  const panel = page.locator('.structure-notices');
  await expect(panel.locator('summary')).toContainText('48');
  await expect(panel).not.toHaveAttribute('open');
  await expect(panel.locator('.notice-location').first()).not.toBeVisible();
  await expect(page.locator('rect[data-coverage="true"]')).toHaveCount(0);
  await expect(page.locator('.cards .card').first()).toBeInViewport();
  await expect(page.locator('.document-head').first()).toBeInViewport();
  expect((await page.locator('.gaps').boundingBox())!.height).toBeLessThan(140);
  await expect(page.getByRole('status')).not.toContainText('48 coverage gaps');
  const result = await exported(page);
  expect(result.status).toBe('partial');
  expect(result.coverage).toEqual(notices);
});

test('expanded groups keep every side, page and area, navigate to the actual region, and preserve exports', async ({page}) => {
  await load(page);
  const panel = page.locator('.structure-notices');
  await panel.locator('summary').click();
  await expect(panel.locator('.notice-group')).toHaveCount(2);
  await expect(panel.locator('.notice-location')).toHaveCount(48);
  for (const side of ['left','right']) for (const pageIndex of [0,1]) {
    await expect(panel.locator(`.notice-location[data-side="${side}"][data-page="${pageIndex}"]`)).toHaveCount(12);
  }
  const target = notices.at(-1)!;
  await panel.locator('.notice-location[data-notice-index="47"]').click();
  const marker = page.locator('.document').nth(1).locator('rect[data-review-focus="true"]');
  await expect(marker).toBeVisible();
  expect(await marker.evaluate(el => [Number(el.getAttribute('x')),Number(el.getAttribute('y')),
    Number(el.getAttribute('width')),Number(el.getAttribute('height'))])).toEqual([40,595,220,16]);
  await expect(page.locator('.document').nth(1).locator('[data-review-focus-label]')).toBeInViewport();
  await expect(page.locator('.location-hint')).toContainText('Revised PDF page 2');
  await page.screenshot({path:test.info().outputPath('notices-region.png'),fullPage:true});
  const result = await exported(page);
  expect(result.coverage).toEqual(notices);
  expect(result.coverage[47].region).toEqual(target.region);
  expect(result.status).toBe('partial');
  await page.setViewportSize({width:650,height:700});
  await panel.locator('.notice-location[data-notice-index="47"]').click();
  await expect(page.locator('.document').nth(1).locator('[data-review-focus-label]')).toBeInViewport();
  await page.locator('.cards .card').first().click();
  await expect(page.locator('rect[data-review-focus="true"]')).toHaveCount(0);
});

test('page failure and unfinished comparison stay prominent among layout notices, with ambiguity beside its change', async ({page}) => {
  await load(page, true);
  const coverage = page.getByRole('region', {name:'Comparison coverage',exact:true});
  await expect(coverage).toBeVisible();
  await expect(coverage.locator('> summary')).toContainText('Page could not be read');
  await expect(coverage.locator('> summary')).toContainText('Comparison unfinished');
  await coverage.locator('> summary').click();
  await expect(coverage.getByText('Page could not be read', {exact:true})).toBeVisible();
  await expect(coverage.getByRole('button', {name:'Baseline · Page 2',exact:true})).toBeVisible();
  await expect(coverage.getByText('Comparison unfinished', {exact:true})).toBeVisible();
  await expect(coverage.getByText('Structure coverage unconfirmed', {exact:true})).toBeVisible();
  await expect(page.locator('.structure-notices')).not.toHaveAttribute('open');
  await expect(page.locator('.cards .card .match-notice').first()).toBeVisible();
  await expect(page.locator('[data-status]')).toHaveAttribute('data-status', 'partial');
  await page.screenshot({path:test.info().outputPath('notices-with-page-failure.png'),fullPage:true});
  const result = await exported(page);
  const original = await page.evaluate(() => (window as any).__reviewFixture);
  expect(result.coverage).toEqual(original.coverage);
  expect(result.unresolved).toEqual(original.unresolved);
  expect(result.status).toBe('partial');
});

test('a column correspondence notice opens the sources and returns to the same change', async ({page}) => {
  await load(page, true, true);
  const selected = page.locator('.card.selected');
  const before = await selected.getAttribute('data-change-id');
  const notice = selected.locator('.match-notice');
  await expect(notice).toHaveAttribute('title', /correspondence between these table fields could not be determined/);
  await notice.click();
  await expect(page.locator('.location-hint')).toContainText('Both source rows are retained.');
  await page.getByRole('button', {name:'Return to selected change',exact:true}).click();
  await expect(selected).toHaveAttribute('data-change-id', before!);
  const result = await exported(page);
  expect(result.unresolved).toContainEqual(expect.objectContaining({
    reason:'ambiguous_column_mapping',
    left:expect.arrayContaining([expect.objectContaining({side:'left'})]),
    right:expect.arrayContaining([expect.objectContaining({side:'right'})]),
  }));
});

function minimalTwoPagePdf(pages: Array<Array<[number, number, number, string]>>): Buffer {
  const objects: string[] = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    `2 0 obj\n<< /Type /Pages /Kids [${pages.map((_, i) => `${4 + i * 2} 0 R`).join(' ')}] /Count ${pages.length} >>\nendobj\n`,
    '3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
  ];
  for (const [idx, rows] of pages.entries()) {
    const pageObj = 4 + idx * 2;
    const streamObj = pageObj + 1;
    const content = rows
      .map(([x, y, size, text]) => `BT /F1 ${size} Tf ${x} ${y} Td (${text.replace(/[()\\]/g, '\\$&')}) Tj ET`)
      .join('\n');
    objects.push(
      `${pageObj} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 850] /Resources << /Font << /F1 3 0 R >> >> /Contents ${streamObj} 0 R >>\nendobj\n`,
      `${streamObj} 0 obj\n<< /Length ${Buffer.byteLength(content, 'utf8')} >>\nstream\n${content}\nendstream\nendobj\n`,
    );
  }
  let body = '%PDF-1.4\n';
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(body, 'utf8'));
    body += obj;
  }
  const xrefStart = Buffer.byteLength(body, 'utf8');
  body += `xref\n0 ${offsets.length}\n0000000000 65535 f \n`;
  for (const off of offsets.slice(1)) {
    body += `${String(off).padStart(10, '0')} 00000 n \n`;
  }
  body += `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  return Buffer.from(body, 'utf8');
}

test('a page-break card opens order sources on both sides, returns to the card, and exports the same order evidence', async ({page}) => {
  const baseline = minimalTwoPagePdf([
    [
      [108, 850 - 180, 10, 'North inspection.'],
      [108, 850 - 635, 10, 'Workers must report observed faults'],
      [108, 850 - 800, 8, 'Page 1 covers Schedule 1.'],
    ],
    [
      [108, 850 - 105, 10, 'to their supervisor.'],
      [108, 850 - 410, 10, 'Retain inspection records.'],
      [108, 850 - 800, 8, 'Page 2 covers Schedule 1.'],
    ],
  ]);
  const revised = minimalTwoPagePdf([
    [
      [108, 850 - 180, 10, 'North inspection.'],
      [108, 850 - 635, 10, 'Workers must report observed faults to their supervisor.'],
      [108, 850 - 800, 8, 'Page 1 covers Schedule 1.'],
    ],
    [
      [108, 850 - 410, 10, 'Retain inspection records.'],
      [108, 850 - 800, 8, 'Page 2 covers Schedule 1.'],
    ],
  ]);

  await page.goto('./');
  await expect(page.locator('main')).toHaveAttribute('data-engine-ready', 'true');
  await page.getByLabel('Baseline PDF', {exact: true}).setInputFiles({name: 'old.pdf', mimeType: 'application/pdf', buffer: baseline});
  await page.getByLabel('Revised PDF', {exact: true}).setInputFiles({name: 'new.pdf', mimeType: 'application/pdf', buffer: revised});
  await page.getByRole('button', {name: 'Compare', exact: true}).click();
  await expect(page.locator('[data-status]')).toHaveAttribute('data-status', 'partial');
  for (const side of [0, 1]) await expect(page.locator('.document').nth(side).locator('[data-ready-page="0"] img')).toBeVisible();

  await expect(page.locator('.cards .badge')).toHaveText(['Page break changed']);
  const card = page.locator('.cards .card').first();
  await expect(card).toHaveClass(/\bselected\b/);
  await expect(card).toContainText('Baseline places “to their supervisor.” after “Page 1 covers Schedule 1.”');
  await expect(card).toContainText('Revised places “to their supervisor.” before “Page 1 covers Schedule 1.”');

  const result = await exported(page);
  expect(result.differences.map((d: any) => d.kind)).toEqual(['Replaced']);
  expect(result.alignment.filter((a: any) => a.passage)).toHaveLength(1);
  expect(result.unresolved).toHaveLength(1);
  const u = result.unresolved[0];
  expect(u.message).toContain('Baseline places “to their supervisor.” after “Page 1 covers Schedule 1.”');
  expect(u.message).toContain('Revised places “to their supervisor.” before “Page 1 covers Schedule 1.”');

  const orderSources = card.locator('details.order-review-sources');
  await orderSources.locator('summary').click();
  for (const [sideIdx, sideField] of (['left', 'right'] as const).entries()) {
    for (const loc of u[sideField]) {
      const btn = orderSources
        .locator(`button[data-side="${sideField}"][data-page="${loc.pageIndex}"]`)
        .filter({has: page.getByText(loc.text, {exact: true})})
        .first();
      await btn.click();
      const poly = page
        .locator('.document')
        .nth(sideIdx)
        .locator(`[data-ready-page="${loc.pageIndex}"] polygon.highlight-location`)
        .first();
      await expect(poly).toBeInViewport();
    }
  }
  await page.getByRole('button', {name: 'Return to selected change', exact: true}).click();
  await expect(card).toHaveClass(/\bselected\b/);
  await expect(card).toBeFocused();
  await expect(orderSources).not.toHaveAttribute('open', '');
});
