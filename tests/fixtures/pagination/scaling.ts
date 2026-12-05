import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { CoreSession } from '../../../packages/rust-core/index';
import { coreOptions, type CoreOptions } from '../../../packages/compare-core/options';
import { textDoc } from '../../helpers';

const first = 'Workers must report observed faults';
const last = 'to their supervisor.';

export type ScalePoint = {
  pages: number;
  leftLines: number;
  rightLines: number;
  checkpoints: number;
  candidates: number;
  structureMs: number;
  matchingMs: number;
};

export type ScalingAssessment = {
  singleColumn: {
    points: ScalePoint[];
    checkpointRatios: [number, number];
    candidateRatios: [number, number];
  };
  distinctIndents: {
    points: ScalePoint[];
    checkpointRatios: [number, number];
    candidateRatios: [number, number];
    medianMatchingToStructure42: number;
    samplesMatchingToStructure42: number[];
  };
  passes: boolean;
};

function buildPassageDocs(trailingPages: number, distinctIndents: boolean) {
  const build = (revised: boolean) => {
    const rows: Parameters<typeof textDoc>[0] = [
      { text: 'North inspection.', x: 108, y: 80, size: 10, page: 0 },
      { text: revised ? `${first} ${last}` : first, x: 108, y: 780, size: 10, page: 0 },
      ...(revised ? [] : [{ text: last, x: 108, y: 60, size: 10, page: 1 }]),
      { text: 'Retain inspection records.', x: 108, y: 100, size: 10, page: 1 },
    ];
    for (let page = 2; page < 2 + trailingPages; page++) {
      for (let r = 0; r < 50; r++) {
        const idx = (page - 2) * 50 + r;
        rows.push(
          distinctIndents
            ? { text: `R_${page}_${r}.`, x: 40 + idx * 12, y: 120 + 12 * r, size: 10, page }
            : { text: `Item_${page}_${r}.`, x: 108, y: 60 + 14 * r, size: 10, page },
        );
      }
    }
    return textDoc(rows);
  };
  return [build(false), build(true)] as const;
}

function runOnce(
  wasmModule: WebAssembly.Module,
  left: ReturnType<typeof textDoc>,
  right: ReturnType<typeof textDoc>,
  profile: CoreOptions,
): ScalePoint {
  let checkpoints = 0;
  const phaseTimes: Record<string, number> = {};
  let currentPhase = 'init';
  let lastMark = performance.now();
  const session = new CoreSession(
    wasmModule,
    profile,
    profile.budget,
    (name) => {
      const now = performance.now();
      phaseTimes[currentPhase] = (phaseTimes[currentPhase] ?? 0) + (now - lastMark);
      currentPhase = name;
      lastMark = now;
    },
    () => {
      checkpoints++;
    },
  );
  session.document(0, left);
  session.document(1, right);
  currentPhase = 'pre';
  lastMark = performance.now();
  const res = session.compare();
  session.dispose();
  assert.equal(res.status, 'complete_for_scope');
  assert.deepEqual(res.unresolved, []);
  assert.ok(res.alignment.some(entry => entry.passage));
  assert.ok(res.differences.every(d => d.kind !== 'Moved' && !d.hasTextChange));
  return {
    pages: left.pages.length,
    leftLines: left.pages.reduce((acc, p) => acc + p.lines.length, 0),
    rightLines: right.pages.reduce((acc, p) => acc + p.lines.length, 0),
    checkpoints,
    candidates: res.stats.candidates,
    structureMs: phaseTimes.structure ?? 0,
    matchingMs: phaseTimes.matching ?? 0,
  };
}

export function evaluatePassageScaling(
  wasmModule: WebAssembly.Module,
  profile: CoreOptions = coreOptions,
): ScalingAssessment {
  const singlePoints = ([10, 20, 40] as const).map(trailing => {
    const [left, right] = buildPassageDocs(trailing, false);
    return runOnce(wasmModule, left, right, profile);
  });
  const indentDocs = new Map(([10, 20, 40] as const).map(t => [t, buildPassageDocs(t, true)]));
  const indentPoints = ([10, 20] as const).map(trailing => {
    const [left, right] = indentDocs.get(trailing)!;
    return runOnce(wasmModule, left, right, profile);
  });
  const [left42, right42] = indentDocs.get(40)!;
  const samples42 = Array.from({ length: 5 }, () => runOnce(wasmModule, left42, right42, profile));
  indentPoints.push(samples42[0]);
  const ratios42 = samples42
    .map(p => p.matchingMs / Math.max(0.01, p.structureMs))
    .sort((a, b) => a - b);
  const medianMatchingToStructure42 = ratios42[2];

  const singleCheckpointRatios: [number, number] = [
    singlePoints[1].checkpoints / singlePoints[0].checkpoints,
    singlePoints[2].checkpoints / singlePoints[1].checkpoints,
  ];
  const singleCandidateRatios: [number, number] = [
    singlePoints[1].candidates / singlePoints[0].candidates,
    singlePoints[2].candidates / singlePoints[1].candidates,
  ];
  const indentCheckpointRatios: [number, number] = [
    indentPoints[1].checkpoints / indentPoints[0].checkpoints,
    indentPoints[2].checkpoints / indentPoints[1].checkpoints,
  ];
  const indentCandidateRatios: [number, number] = [
    indentPoints[1].candidates / indentPoints[0].candidates,
    indentPoints[2].candidates / indentPoints[1].candidates,
  ];

  const linearCounts = [
    ...singleCheckpointRatios,
    ...singleCandidateRatios,
    ...indentCheckpointRatios,
    ...indentCandidateRatios,
  ].every(r => r < 2.4);
  const passes = linearCounts && medianMatchingToStructure42 < 2.5;

  return {
    singleColumn: {
      points: singlePoints,
      checkpointRatios: singleCheckpointRatios,
      candidateRatios: singleCandidateRatios,
    },
    distinctIndents: {
      points: indentPoints,
      checkpointRatios: indentCheckpointRatios,
      candidateRatios: indentCandidateRatios,
      medianMatchingToStructure42,
      samplesMatchingToStructure42: ratios42,
    },
    passes,
  };
}

export function assertPassageScaling(
  wasmModule: WebAssembly.Module,
  profile: CoreOptions = coreOptions,
): ScalingAssessment {
  const report = evaluatePassageScaling(wasmModule, profile);
  for (const r of [
    ...report.singleColumn.checkpointRatios,
    ...report.singleColumn.candidateRatios,
    ...report.distinctIndents.checkpointRatios,
    ...report.distinctIndents.candidateRatios,
  ]) {
    assert.ok(r < 2.4, `Expected doubling work ratio < 2.4, got ${r}`);
  }
  assert.ok(
    report.distinctIndents.medianMatchingToStructure42 < 2.5,
    `Expected 42-page matching/structure phase ratio < 2.5 (linear matching relative to linear structure), got ${report.distinctIndents.medianMatchingToStructure42.toFixed(2)}`,
  );
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  let wasmPath = 'packages/rust-core/generated/core.wasm';
  let outPath: string | undefined;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--wasm') wasmPath = args[++i];
    else if (args[i] === '--out') outPath = args[++i];
    else throw new Error(`Unknown argument: ${args[i]}`);
  }
  const bytes = readFileSync(wasmPath);
  const wasmModule = await WebAssembly.compile(bytes);
  const assessment = evaluatePassageScaling(wasmModule, coreOptions);
  const output = {
    wasmPath,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    ...assessment,
  };
  if (outPath) writeFileSync(outPath, JSON.stringify(output, null, 2) + '\n');
  console.log(JSON.stringify(output, null, 2));
  process.exit(assessment.passes ? 0 : 1);
}
