import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { preview } from 'vite';

const [destination] = process.argv.slice(2);
const build = resolve(process.env.POLICY_FIELD_BUILD_DIR || 'dist/mupdf');
const manifest = JSON.parse(readFileSync(join(build, 'build-info.json'), 'utf8'));
assert.equal(manifest.engine, 'mupdf');

mkdirSync('tmp', { recursive: true });
const output = destination ? resolve(destination) : mkdtempSync(resolve('tmp/page-edge-'));
if (destination) {
  mkdirSync(dirname(output), { recursive: true });
  mkdirSync(output);
}
const input = join(output, 'inputs');
console.log('Page-edge evidence:', output, '\nTested build:', manifest.revision, manifest.coreArtifact.sha256);

async function run(command: string, args: string[], env = process.env) {
  return new Promise<number>((done, reject) => {
    const child = spawn(command, args, { env, stdio: 'inherit' });
    child.on('error', reject);
    child.on('close', code => done(code ?? 1));
  });
}

const python = process.env.POLICY_PYTHON || (existsSync('.venv/bin/python') ? '.venv/bin/python' : 'python3');
assert.equal(await run(python, ['tests/fixtures/pagination/generate.py', input]), 0, 'Fixture construction failed');

const server = await preview({
  configFile: false,
  root: dirname(build),
  base: manifest.base,
  build: { outDir: build },
  preview: {
    host: '127.0.0.1',
    port: 0,
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
    },
  },
});

const formalFilter = '^(one-footer|one-header|one-ref|margin-deletion|one-edit-footer|both-breaks|offices-move-centered|offices-edit-centered|footer-dot|folio-left)$';

try {
  const address = server.httpServer.address();
  assert.ok(address && typeof address !== 'string');
  const url = `http://127.0.0.1:${address.port}${manifest.base}`;
  const formalDir = join(output, 'formal');
  const stampDir = join(output, 'stamp-x90');

  const formalStatus = await run(
    process.execPath,
    ['--import', 'tsx', 'tests/fixtures/pagination/replay.ts', url, input, formalDir],
    {
      ...process.env,
      POLICY_REPLAY_FILTER: formalFilter,
      POLICY_EXPECT_REVISION: process.env.POLICY_EXPECT_REVISION || manifest.revision,
    },
  );
  assert.equal(formalStatus, 0, 'Formal page-edge browser checks failed');

  const stampStatus = await run(
    process.execPath,
    ['--import', 'tsx', 'tests/fixtures/pagination/replay.ts', url, input, stampDir],
    {
      ...process.env,
      POLICY_REPLAY_STAMP_X90_DIAGNOSTIC: '1',
      POLICY_REPLAY_FILTER: '',
      POLICY_EXPECT_REVISION: process.env.POLICY_EXPECT_REVISION || manifest.revision,
    },
  );
  assert.equal(stampStatus, 0, '8pt/12pt stamp-x90 order browser checks failed');

  const formalSummary = JSON.parse(readFileSync(join(formalDir, 'summary.json'), 'utf8'));
  const stampSummary = JSON.parse(readFileSync(join(stampDir, 'summary.json'), 'utf8'));
  assert.equal(formalSummary.length, 17, 'Expected 17 formal page-edge browser runs');
  assert.equal(stampSummary.length, 46, 'Expected 46 supplemental page-edge & stamp-x90 browser runs');
  const combined = [...formalSummary, ...stampSummary];
  for (const entry of combined) {
    assert.equal(entry.pass, true, `Expected strict PASS for ${entry.key}`);
    assert.equal(entry.knownGap, false, `Known-gap waiver must not be used for ${entry.key}`);
  }
  for (const base of [
    'offices-edit-centered',
    'office-edit-eight-nine',
    'office-edit-nine-ten',
    'office-edit-nine-ten-left',
    'office-edit-full-nine-ten',
    'office-99-100',
  ]) {
    for (const key of [base, `${base}-reverse`]) {
      const item = combined.find((entry: { key: string }) => entry.key === key);
      assert.ok(item, `Missing ${key} in page-edge summary`);
      assert.deepEqual(item.amounts, { expected: 2, actual: 2, status: 'PASS' });
    }
  }
  for (const base of ['offices-move-centered', 'office-move-full-nine-ten']) {
    for (const key of [base, `${base}-reverse`]) {
      const item = combined.find((entry: { key: string }) => entry.key === key);
      assert.ok(item, `Missing ${key} in page-edge summary`);
      assert.deepEqual(item.amounts, { expected: 0, actual: 0, status: 'PASS' });
    }
  }

  writeFileSync(
    join(output, 'summary.json'),
    JSON.stringify({ formal: formalSummary, stampX90: stampSummary }, null, 2) + '\n',
  );
} finally {
  await server.close();
}
