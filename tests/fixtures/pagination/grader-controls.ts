import assert from 'node:assert/strict';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, expect } from '@playwright/test';
import { ResultSchemaV2, type SourceLocation } from '../../../packages/contracts/index';
import { cases, extractSources, inspect, type TestCase } from './replay';

type Scenario =
  | 'original'
  | 'equivalent-wording'
  | 'first-next'
  | 'page-break-card-standalone'
  | 'reversed-facts'
  | 'reversed-first-next'
  | 'no-direction'
  | 'missing-one-side-source'
  | 'extra-wrong-move'
  | 'missing-evidence';

const scenarios: readonly { id: Scenario; expectedAccepted: boolean }[] = [
  { id: 'original', expectedAccepted: true },
  { id: 'equivalent-wording', expectedAccepted: true },
  { id: 'first-next', expectedAccepted: true },
  { id: 'page-break-card-standalone', expectedAccepted: true },
  { id: 'reversed-facts', expectedAccepted: false },
  { id: 'reversed-first-next', expectedAccepted: false },
  { id: 'no-direction', expectedAccepted: false },
  { id: 'missing-one-side-source', expectedAccepted: false },
  { id: 'extra-wrong-move', expectedAccepted: false },
  { id: 'missing-evidence', expectedAccepted: false },
];

const wholeSentence = 'Workers must report observed faults to their supervisor.';
const headingText = 'South inspection.';

function findPython(): string {
  const venvPython = resolve('.venv/bin/python');
  return existsSync(venvPython) ? venvPython : 'python3';
}

async function freePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const srv = net.createServer();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const address = srv.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      srv.close(err => (err ? reject(err) : resolvePort(port)));
    });
  });
}

async function waitReady(url: string, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  const health = new URL('/healthz', url).href;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(health);
      if (res.ok) return;
    } catch {
      // retry until server listens
    }
    await new Promise(r => setTimeout(r, 100));
  }
  throw new Error(`Timed out waiting for ${health}`);
}

const [cliUrl, cliInput, cliOutput] = process.argv.slice(2);
const tempRoot = (!cliInput || !cliOutput) ? mkdtempSync(join(tmpdir(), 'policy-grader-controls-')) : '';
const inputDir = cliInput ? resolve(cliInput) : join(tempRoot, 'inputs');
const outputDir = cliOutput ? resolve(cliOutput) : join(tempRoot, 'observations');
mkdirSync(outputDir, { recursive: true });

if (!cliInput) {
  execFileSync(findPython(), [resolve('tests/fixtures/pagination/generate.py'), inputDir], { stdio: 'inherit' });
}

let serverProcess: ChildProcess | undefined;
let targetUrl = cliUrl;
if (!targetUrl) {
  const port = await freePort();
  serverProcess = spawn(process.execPath, [resolve('deploy/server.mjs')], {
    env: { ...process.env, STATIC_ROOT: resolve('dist/mupdf'), HOST: '127.0.0.1', PORT: String(port) },
    stdio: 'ignore',
  });
  targetUrl = `http://127.0.0.1:${port}/`;
  await waitReady(targetUrl);
}

const fixtures: TestCase[] = cases.filter(c => c.id === 'cross-heading');
assert.equal(fixtures.length, 2, 'Expected both forward and reverse cross-heading cases');

const channel = process.env.POLICY_BROWSER_CHANNEL === 'bundled' ? undefined : 'chrome';
const browser = await chromium.launch({ channel });
const summary = [];

try {
  for (const fixture of fixtures) {
    const direction = fixture.reverse ? 'reverse' : 'forward';
    const paths = (fixture.reverse ? ['new.pdf', 'old.pdf'] : ['old.pdf', 'new.pdf'])
      .map(file => resolve(inputDir, fixture.id, file));
    const docs = await extractSources(paths, fixture);
    const actualForward = !fixture.reverse;
    const quotedHeading = '“South inspection.”';
    const quotedTail = '“to their supervisor.”';
    const actualLeft = actualForward ? [quotedHeading, quotedTail] : [quotedTail, quotedHeading];
    const actualRight = actualForward ? [quotedTail, quotedHeading] : [quotedHeading, quotedTail];
    const customMessages: Partial<Record<Scenario, string>> = {
      'equivalent-wording': actualForward
        ? 'The baseline places the sentence ending “to their supervisor.” after “South inspection.”. The revision places the same ending before “South inspection.”. Open the sources on each side to verify.'
        : 'The baseline places the sentence ending “to their supervisor.” before “South inspection.”. The revision places the same ending after “South inspection.”. Open the sources on each side to verify.',
      'first-next': `Baseline: first ${actualLeft[0]}, then ${actualLeft[1]}. Revised: first ${actualRight[0]}, then ${actualRight[1]}.`,
      'reversed-facts': actualForward
        ? 'The baseline places the sentence ending “to their supervisor.” before “South inspection.”. The revision places the same ending after “South inspection.”. Open the sources on each side to verify.'
        : 'The baseline places the sentence ending “to their supervisor.” after “South inspection.”. The revision places the same ending before “South inspection.”. Open the sources on each side to verify.',
      'reversed-first-next': `Baseline: first ${actualLeft[1]}, then ${actualLeft[0]}. Revised: first ${actualRight[1]}, then ${actualRight[0]}.`,
      'no-direction': 'Review the position of “South inspection.” and the sentence ending “to their supervisor.”. Open both sources.',
    };

    for (const { id: scenario, expectedAccepted } of scenarios) {
      const key = `cross-heading-${direction}-${scenario}`;
      const customMessage = customMessages[scenario];
      const page = await browser.newPage({ viewport: { width: 1500, height: 1000 } });
      page.setDefaultTimeout(8000);
      if (scenario !== 'original') {
        // Real PDF extraction and WASM comparison execute unchanged; only the
        // returned display/export record is varied to calibrate the grader.
        await page.addInitScript(({ scenario, customMessage, wholeSentence, headingText }) => {
          const Native = window.Worker;
          window.Worker = class extends Native {
            constructor(scriptUrl: string | URL, options?: WorkerOptions) {
              super(scriptUrl, options);
              if (!String(scriptUrl).includes('core.worker')) return;
              this.addEventListener('message', event => {
                if (event.data.type !== 'result') return;
                const result = event.data.result;
                if (customMessage) {
                  result.unresolved[0].message = customMessage;
                } else if (scenario === 'extra-wrong-move') {
                  const notice = result.unresolved[0];
                  const bodyLeft = notice.left.filter((l: SourceLocation) => l.text !== headingText);
                  const bodyRight = notice.right.filter((l: SourceLocation) => l.text !== headingText);
                  result.differences.push({
                    id: 'controlled-extraneous-whole-move',
                    kind: 'Moved',
                    structurePath: {
                      section: 'document', entity: null, field: null, table: null, rowKey: null, confidence: 'candidate',
                    },
                    left: structuredClone(bodyLeft),
                    right: structuredClone(bodyRight),
                    oldText: wholeSentence,
                    newText: wholeSentence,
                    textOps: [{
                      kind: 'equal',
                      text: wholeSentence,
                      left: structuredClone(bodyLeft),
                      right: structuredClone(bodyRight),
                    }],
                    hasTextChange: false,
                    defaultVisible: true,
                    matchEvidence: {
                      method: 'cross-page-text-and-clause-bounds',
                      score: null,
                      details: [
                        'Engineering correspondence from source text and local context; no business identity or probability is asserted',
                        'cross-page-text-and-clause-bounds',
                      ],
                    },
                    reviewReasons: [
                      'Order changed relative to neighboring clauses.',
                      'Same text, different page breaks.',
                    ],
                    occurrences: [],
                    facts: ['whitespace_only'],
                    repeat: null,
                    correspondence: 'established',
                  });
                  result.stats.differenceCount = result.differences.length;
                  result.stats.occurrenceCount = result.differences.length;
                } else if (scenario === 'page-break-card-standalone') {
                  const notice = result.unresolved[0];
                  result.differences.push({
                    id: 'controlled-standalone-page-break-order',
                    kind: 'Replaced',
                    structurePath: {
                      section: 'document', entity: null, field: null, table: null, rowKey: null, confidence: 'candidate',
                    },
                    left: structuredClone(notice.left),
                    right: structuredClone(notice.right),
                    oldText: wholeSentence,
                    newText: wholeSentence,
                    textOps: [{
                      kind: 'equal',
                      text: wholeSentence,
                      left: structuredClone(notice.left.filter((l: SourceLocation) => l.text !== headingText)),
                      right: structuredClone(notice.right.filter((l: SourceLocation) => l.text !== headingText)),
                    }],
                    hasTextChange: false,
                    defaultVisible: true,
                    matchEvidence: {
                      method: 'cross-page-text-and-clause-bounds',
                      score: null,
                      details: [
                        'Engineering correspondence from source text and local context; no business identity or probability is asserted',
                        'cross-page-text-and-clause-bounds',
                      ],
                    },
                    reviewReasons: [
                      'Same text, different page breaks.',
                      notice.message,
                    ],
                    occurrences: [
                      ...notice.left.map((loc: SourceLocation) => ({ left: [structuredClone(loc)], right: [], context: true })),
                      ...notice.right.map((loc: SourceLocation) => ({ left: [], right: [structuredClone(loc)], context: true })),
                    ],
                    facts: ['whitespace_only'],
                    repeat: null,
                    correspondence: 'established',
                  });
                  result.unresolved = [];
                  result.stats.differenceCount = result.differences.length;
                  result.stats.occurrenceCount = result.differences.length;
                } else if (scenario === 'missing-one-side-source') {
                  result.unresolved[0].right = result.unresolved[0].right.filter(
                    (l: SourceLocation) => l.text !== headingText,
                  );
                } else if (scenario === 'missing-evidence') {
                  result.unresolved = [];
                  result.status = 'complete_for_scope';
                }
              });
            }
          };
        }, { scenario, customMessage, wholeSentence, headingText });
      }

      const loadedCore = page.waitForResponse(r => /\/assets\/core-[^/]+\.wasm$/.test(r.url()));
      await page.goto(targetUrl);
      const manifest = await (await page.request.get(new URL('build-info.json', page.url()).href)).json();
      assert.equal(manifest.engine, 'mupdf');
      if (process.env.POLICY_EXPECT_REVISION) {
        assert.equal(manifest.revision, process.env.POLICY_EXPECT_REVISION);
      }
      await page.getByLabel('Baseline PDF', { exact: true }).setInputFiles(paths[0]);
      await page.getByLabel('Revised PDF', { exact: true }).setInputFiles(paths[1]);
      await page.getByRole('button', { name: 'Compare', exact: true }).click();
      const actualWasmSha = createHash('sha256').update(await (await loadedCore).body()).digest('hex');
      assert.equal(actualWasmSha, manifest.coreArtifact.sha256,
        'Browser WASM SHA-256 must match the served candidate build manifest');

      const download = page.waitForEvent('download');
      await page.getByRole('button', { name: 'Export JSON', exact: true }).click();
      const bytes = readFileSync((await (await download).path())!);
      const result = ResultSchemaV2.parse(JSON.parse(bytes.toString()));
      const observedBadges = await page.locator('.cards .badge').allTextContents();

      if (scenario === 'extra-wrong-move') {
        assert.ok(observedBadges.includes('Moved, text unchanged'));
        assert.equal(result.unresolved.length, 1);
      }
      if (scenario === 'missing-evidence') {
        assert.equal(result.unresolved.length, 0);
      }
      if (scenario === 'page-break-card-standalone') {
        assert.ok(observedBadges.includes('Page break changed'));
        assert.equal(result.unresolved.length, 0);
      }
      if (scenario === 'missing-one-side-source') {
        assert.equal(result.unresolved.length, 1);
      }
      let manualLocations = 0;
      if (customMessage) {
        assert.equal(result.unresolved[0].message, customMessage);
        const panel = page.locator('.match-notices');
        await expect(panel.locator('summary')).toBeVisible();
        await panel.locator('summary').click();
        const group = panel.locator('#correspondence-0');
        await expect(group).toContainText(customMessage);
        for (const [side, field] of (['left', 'right'] as const).entries()) {
          for (const loc of result.unresolved[0][field].filter(
            l => l.text === headingText || l.text.includes('to their supervisor.'),
          )) {
            const btn = group.locator(`button[data-side="${field}"][data-page="${loc.pageIndex}"]`)
              .filter({ has: page.getByText(loc.text, { exact: true }) });
            await btn.click();
            const polygon = page.locator('.document').nth(side)
              .locator(`[data-ready-page="${loc.pageIndex}"] polygon.highlight-location`).first();
            const [q] = loc.quads;
            await expect(polygon).toBeInViewport();
            await expect(polygon).toHaveAttribute(
              'points',
              `${q[0]},${q[1]} ${q[2]},${q[3]} ${q[6]},${q[7]} ${q[4]},${q[5]}`,
            );
            await expect(btn).toBeFocused();
            manualLocations++;
          }
        }
        assert.equal(manualLocations, 4);
        await panel.locator('summary').click();
        await expect(panel.locator('summary')).toBeFocused();
      }

      let accepted = true;
      let reason = '';
      try {
        await inspect(page, result, docs, fixture, `judgement-${direction}-${scenario}`, outputDir);
      } catch (error) {
        accepted = false;
        reason = String(error).split('\n')[0];
      }

      writeFileSync(join(outputDir, `result-${direction}-${scenario}.json`), bytes);
      const record = {
        direction,
        scenario,
        expectedAccepted,
        accepted,
        matchesExpectation: accepted === expectedAccepted,
        reason,
        defaultCards: observedBadges,
        unresolved: result.unresolved.map(u => u.message),
        manualLocations,
        revision: manifest.revision,
        actualWasmSha,
      };
      summary.push(record);
      writeFileSync(join(outputDir, 'summary.json'), JSON.stringify(summary, null, 2) + '\n');
      console.log(record.matchesExpectation ? 'PASS' : 'FAIL', key, `accepted=${accepted}`, reason);
      assert.equal(accepted, expectedAccepted,
        `Grader control ${key} expected accepted=${expectedAccepted}, got ${accepted} (${reason})`);
      await page.close();
    }
  }
} finally {
  await browser.close();
  serverProcess?.kill();
  if (tempRoot && !cliOutput) {
    rmSync(tempRoot, { recursive: true, force: true });
  }
}
