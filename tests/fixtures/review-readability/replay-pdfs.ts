import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, resolve, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { compareDocs, loadWasm, DEFAULT_BUDGET } from './core/bridge.mjs';

// Diagnostic replay only. The product receives PDFs, not the authored truth files.
// A completed run is not a repair acceptance PASS. See truth.json and acceptance.md.
const args = process.argv.slice(2);
function arg(name: string, fallback?: string) {
  const i = args.indexOf(name);
  if (i < 0) return fallback;
  if (!args[i + 1] || args[i + 1].startsWith('--')) throw new Error(`Missing ${name} value`);
  return args[i + 1];
}
const wasmPath = arg('--wasm');
const outputPath = arg('--out');
if (!wasmPath || !outputPath) throw new Error('Usage: pnpm exec tsx tests/fixtures/review-readability/replay-pdfs.ts --wasm PATH --out report.json [--repo .] [--fixtures DIR] [--full-results DIR] [--case CASE] [--self baseline|revised] [--assert-self] [--candidates N]');
const repo = resolve(arg('--repo', process.cwd())!);
const fixtureRoot = resolve(arg('--fixtures', dirname(fileURLToPath(import.meta.url)))!);
const engine = arg('--engine', 'mupdf');
const { loadEngine } = await import(pathToFileURL(join(repo, 'packages/pdf-adapter/node.ts')).href);
const { extractPdf } = await loadEngine(engine);
const { parseDoc, resolveLocation, ResultSchemaV2 } = await import(pathToFileURL(join(repo, 'packages/contracts/index.ts')).href);
const loaded = await loadWasm(resolve(wasmPath));
const availableCases = ['a-whitespace', 'b-duplicate-context', 'c-address-reflow', 'd-review-mixed', 'e-header-digit'];
const selectedCase = arg('--case');
if (selectedCase && !availableCases.includes(selectedCase)) throw new Error('Unknown --case');
const cases = selectedCase ? [selectedCase] : availableCases;
const selfSide = arg('--self');
if (selfSide && !['baseline', 'revised'].includes(selfSide)) throw new Error('--self must be baseline or revised');
if (args.includes('--assert-self') && !selfSide) throw new Error('--assert-self requires --self');
const candidateText = arg('--candidates');
const budget = { ...DEFAULT_BUDGET };
if (candidateText !== undefined) {
  const count = Number(candidateText);
  if (!Number.isSafeInteger(count) || count <= 0) throw new Error('--candidates must be a positive safe integer');
  budget.candidates = count;
}
let selfFailure = false;
function blankAt(doc: any, pageIndex: number, y: number): boolean {
  const page = doc.pages[pageIndex];
  if (!page) return false;
  const chars = new Map(page.chars.map((c: any) => [c.id, c.text]));
  const rows = page.lines.filter((line: any) => Math.abs(line.baseline[1] - y) < 0.001);
  return rows.length > 0 && rows.every((line: any) => {
    const text = line.charIds.map((id: string) => chars.get(id)).join('');
    return text.length > 0 && text.trim().length === 0;
  });
}
const sha = (data: any) => createHash('sha256').update(data).digest('hex');
const summarizeLocation = (loc: any) => ({
  side: loc.side, page: loc.pageIndex + 1, text: loc.text, rawRange: loc.rawRange,
  bounds: loc.quads.length ? [
    Math.min(...loc.quads.flatMap((q: number[]) => [q[0], q[2], q[4], q[6]])),
    Math.min(...loc.quads.flatMap((q: number[]) => [q[1], q[3], q[5], q[7]])),
    Math.max(...loc.quads.flatMap((q: number[]) => [q[0], q[2], q[4], q[6]])),
    Math.max(...loc.quads.flatMap((q: number[]) => [q[1], q[3], q[5], q[7]])),
  ] : null,
});
const reports: any[] = [];
for (const caseId of cases) {
  const totalStarted = performance.now();
  const docs: any[] = [];
  const inputs: any[] = [];
  for (const side of ['baseline', 'revised']) {
    const inputName = selfSide ?? side;
    const bytes = await readFile(join(fixtureRoot, caseId, inputName + '.pdf'));
    const extractionStarted = performance.now();
    {
      const doc = parseDoc(await extractPdf(bytes));
      const extractionMs = performance.now() - extractionStarted;
      docs.push(doc);
      const extractedLines = doc.pages.flatMap((page: any) => {
        const chars = new Map<string, any>(page.chars.map((c: any) => [c.id, c]));
        return page.lines.flatMap((line: any) => {
          const source = line.charIds.map((id: string) => chars.get(id));
          const text = source.map((c: any) => c.text).join('');
          if (!text) return [];
          const record = {page: page.pageIndex + 1, lineId: line.id, text, baseline: line.baseline};
          return [{...record, ...(text.trim() ? {} : {chars: source})}];
        });
      });
      inputs.push({ side, extractionMs, file: `${caseId}/${inputName}.pdf`, sha256: sha(bytes), pages: doc.pageCount,
        rawScalarCount: doc.pages.reduce((n: number, p: any) => n + p.chars.reduce((a: number, c: any) => a + Array.from(c.text).length, 0), 0),
        extractor: doc.extractor,
        whitespaceOnlyExtractedLines: extractedLines.filter((line: any) => !line.text.trim()),
        boundaryWhitespaceSources: extractedLines.filter((line: any) => line.text.trim() && line.text !== line.text.trim()),
      });
    }
  }
  const started = performance.now();
  const result = ResultSchemaV2.parse(await compareDocs(loaded.module, docs[0], docs[1], budget));
  const compareMs = performance.now() - started;
  const totalMs = performance.now() - totalStarted;
  let verifiedSourceLocations = 0;
  function verify(pair: any) {
    for (const side of ['left', 'right']) for (const loc of pair[side] ?? []) {
      if (loc.side !== side || !resolveLocation(loc, docs)) throw new Error(`${caseId}: invalid source location`);
      verifiedSourceLocations++;
    }
  }
  for (const d of result.differences) {
    verify(d); for (const op of d.textOps) verify(op); for (const occurrence of d.occurrences) verify(occurrence);
  }
  for (const group of result.unresolved) verify(group);
  const fullDirectory = arg('--full-results');
  if (fullDirectory) {
    await mkdir(fullDirectory, { recursive: true });
    await writeFile(join(fullDirectory, `${caseId}${selfSide ? '-' + selfSide + '-self' : ''}.json`), JSON.stringify(result, null, 2) + '\n');
  }
  const semanticFields = { differences: result.differences, unresolved: result.unresolved, coverage: result.coverage, alignment: result.alignment, status: result.status };
  const selfChecks = selfSide ? {
    identicalPdfBytes: inputs[0].sha256 === inputs[1].sha256 ? 'PASS' : 'FAIL',
    identicalExtractionSnapshots: result.extractionSnapshotHashes[0] === result.extractionSnapshotHashes[1] ? 'PASS' : 'FAIL',
    zeroExportedDifferences: result.differences.length === 0 ? 'PASS' : 'FAIL',
    noBlankAlignment: result.alignment.every((a: any) => !blankAt(docs[0], a.leftPage, a.leftY) && !blankAt(docs[1], a.rightPage, a.rightY)) ? 'PASS' : 'FAIL',
  } : null;
  if (selfChecks && Object.values(selfChecks).some(value => value === 'FAIL')) selfFailure = true;
  reports.push({
    caseId, mode: selfSide ? `${selfSide}-self` : 'baseline-vs-revised', selfChecks, uiReviewItemCount: 'NOT_EVALUATED', inputs, coreVersion: result.coreVersion, configDigest: result.configDigest, documentHashes: result.documentHashes, extractionSnapshotHashes: result.extractionSnapshotHashes,
    status: result.status, stats: result.stats, compareMs, totalMs,
    sourceChecks: { status: 'PASS', verifiedSourceLocations, scope: 'References resolve to extracted characters; this does not establish correct correspondence.' },
    repairAcceptance: 'NOT_EVALUATED', semanticsSHA256: sha(JSON.stringify(semanticFields)),
    differences: result.differences.map((d: any) => ({
      kind: d.kind, oldText: d.oldText, newText: d.newText, facts: d.facts,
      correspondence: d.correspondence, hasTextChange: d.hasTextChange, method: d.matchEvidence.method,
      left: d.left.map(summarizeLocation), right: d.right.map(summarizeLocation),
      repeat: d.repeat, occurrenceCount: d.occurrences.length,
      textOps: d.textOps.map((op: any) => ({ kind: op.kind, text: op.text, left: op.left.map(summarizeLocation), right: op.right.map(summarizeLocation) })),
    })),
    unresolved: result.unresolved.map((u: any) => ({ reason: u.reason, message: u.message, left: u.left.map(summarizeLocation), right: u.right.map(summarizeLocation) })),
    coverage: result.coverage.map((c: any) => ({ side: c.side, page: c.pageIndex + 1, reason: c.reason, region: c.region, layoutHint: c.layoutHint })),
    alignment: result.alignment,
  });
  console.log(JSON.stringify({ caseId, mode: selfSide ? `${selfSide}-self` : 'baseline-vs-revised', selfChecks, differences: result.differences.length, unresolved: result.unresolved.length, coverage: result.coverage.length, sourceChecks: 'PASS', repairAcceptance: 'NOT_EVALUATED' }));
}
await mkdir(dirname(resolve(outputPath)), { recursive: true });
await writeFile(outputPath, JSON.stringify({
  schemaVersion: 'review-readability-pdf-observation/1',
  invocation: `Node + repository ${engine} adapter + Rust/WASM ABI`,
  wasmSHA256: loaded.sha256, nodeVersion: process.version, budget,
  pageNumbering: 'Source summaries use 1-based PDF pages; alignment retains product 0-based indexes.',
  truthUsedByProduct: false, reports,
}, null, 2) + '\n');

if (args.includes('--assert-self') && selfFailure) process.exitCode = 1;
