import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { preview } from 'vite';
import { fieldGroups } from './field-layout';
import { premiumUsdBaseline, verifyPremiumUsdBaseline } from './premium-usd-baseline';

const [command = 'formal', destination] = process.argv.slice(2);
const reproduce = command === 'premium-usd-baseline';
const group = reproduce ? 'premium-usd' : command;
assert.ok(fieldGroups.has(group), 'Usage: pnpm test:field-layout [formal|controls|diagnostics|premium-usd|premium-usd-baseline] [new output directory]');
const build = resolve(process.env.POLICY_FIELD_BUILD_DIR || (reproduce ? 'prebuilt/mupdf' : 'dist/mupdf'));
const manifest = JSON.parse(readFileSync(join(build, 'build-info.json'), 'utf8'));
assert.equal(manifest.engine, 'mupdf');
if (reproduce) {
  assert.equal(manifest.releaseId, premiumUsdBaseline.releaseId, 'Select the prebuilt/mupdf tree shipped at 8bcb53b');
  assert.equal(manifest.revision, premiumUsdBaseline.revision);
  assert.equal(manifest.coreArtifact.sha256, premiumUsdBaseline.wasm);
}
mkdirSync('tmp', {recursive: true});
const output = destination ? resolve(destination) : mkdtempSync(resolve('tmp/field-layout-'));
if (destination) {
  mkdirSync(dirname(output), {recursive: true});
  mkdirSync(output); // Never overwrite another run's inputs or evidence.
}
const input = join(output, 'inputs');
console.log('Field-layout evidence:', output, '\nTested build:', manifest.revision, manifest.coreArtifact.sha256);

async function run(command: string, args: string[], env = process.env) {
  return new Promise<number>((done, reject) => {
    const child = spawn(command, args, {env, stdio: 'inherit'});
    child.on('error', reject);
    child.on('close', code => done(code ?? 1));
  });
}

const python = process.env.POLICY_PYTHON || (existsSync('.venv/bin/python') ? '.venv/bin/python' : 'python3');
assert.equal(await run(python, ['tests/fixtures/pagination/field_layout.py', input, group]), 0, 'Fixture construction failed');
const server = await preview({configFile: false, root: dirname(build), base: manifest.base, build: {outDir: build},
  preview: {host: '127.0.0.1', port: 0, headers: {'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp'}}});
try {
  const address = server.httpServer.address();
  assert.ok(address && typeof address !== 'string');
  const url = `http://127.0.0.1:${address.port}${manifest.base}`;
  const status = await run(process.execPath, ['--import', 'tsx', 'tests/fixtures/pagination/replay.ts', url, input, join(output, 'browser')],
    {...process.env, POLICY_REPLAY_FIELD: group, POLICY_REPLAY_FILTER: '',
      POLICY_EXPECT_REVISION: process.env.POLICY_EXPECT_REVISION || manifest.revision});
  if (reproduce) {
    assert.equal(status, 1, 'The pinned product should fail strict acceptance');
    verifyPremiumUsdBaseline(output);
  } else {
    process.exitCode = status;
  }
} finally {
  await server.close();
}
