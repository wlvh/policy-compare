import {readFile,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {arch,cpus,release} from 'node:os';
import {createHash} from 'node:crypto';
import {loadWasm,compareDocs,DEFAULT_BUDGET} from './core/bridge.mjs';
import type {DocInput} from '../../../packages/contracts/index';
import type {EngineName} from '../../../packages/pdf-adapter/node';

const [baselineRepo,baselineArtifact,engineName,output,...inputs] = process.argv.slice(2);
if (!baselineRepo || !baselineArtifact || !output || !inputs.length) {
  throw new Error('Pass baseline repo, baseline WASM, engine, output path and one or more PDF-pair directories.');
}
const engine = engineName as EngineName;
async function variant(repo: string, wasm: string) {
  const {loadEngine} = await import(pathToFileURL(resolve(repo,'packages/pdf-adapter/node.ts')).href);
  const {extractPdf} = await loadEngine(engine);
  return {extractPdf,wasm:await loadWasm(resolve(wasm))};
}
const versions = {
  baseline:await variant(baselineRepo,baselineArtifact),
  revised:await variant('.','packages/rust-core/generated/core.wasm'),
};
const datasets = [];
const hash = (bytes:Uint8Array)=>createHash('sha256').update(bytes).digest('hex');
for (const input of inputs) {
  const bytes = await Promise.all(['baseline.pdf','revised.pdf'].map(name=>readFile(join(input,name))));
  const measure = async (version: keyof typeof versions) => {
    const {extractPdf,wasm}=versions[version];
    const start=performance.now();
    const docs: [DocInput,DocInput] = [await extractPdf(bytes[0]),await extractPdf(bytes[1])];
    const extracted=performance.now();
    const result=await compareDocs(wasm.module,docs[0],docs[1],DEFAULT_BUDGET);
    const end=performance.now();
    return {extractionMs:extracted-start,matchAndDiffMs:end-extracted,totalMs:end-start,
      pages:docs.map(d=>d.pageCount),stats:result.stats,status:result.status};
  };
  await measure('baseline');
  await measure('revised');
  const trials:{version:keyof typeof versions; result:Awaited<ReturnType<typeof measure>>}[]=[];
  for (let i=0;i<5;i++) {
    const order = i%2===0 ? ['baseline','revised'] as const : ['revised','baseline'] as const;
    for(const version of order) trials.push({version,result:await measure(version)});
  }
  datasets.push({input,sha256:bytes.map(hash),trials});
}
await writeFile(output,JSON.stringify({
  machine:{cpu:cpus()[0].model,arch:arch(),release:release(),node:process.version},
  engine,budget:DEFAULT_BUDGET,
  artifacts:{baseline:versions.baseline.wasm.sha256,revised:versions.revised.wasm.sha256},
  method:'One warm-up per version, then five serial trials each, alternating order. Matching includes WASM input submission and result decoding. Total excludes disk reads and rendering.',
  datasets,
},null,2)+'\n');
