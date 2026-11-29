import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';

type Source = {side: string; page: number; text: string; bounds: number[]; rawRange: number[]};
type Edit = {kind: string; text: string; left: Source[]; right: Source[]};
type Difference = {oldText: string; newText: string; facts: string[]; correspondence?: string;
  repeat: {left: number; right: number} | null; occurrenceCount: number;
  left: Source[]; right: Source[]; textOps: Edit[]};
type Report = {caseId: string;
  inputs: {side:string;boundaryWhitespaceSources:{page:number;text:string;baseline:number[]}[]}[];
  differences: Difference[]; alignment: {leftY:number;rightY:number}[];
  unresolved: {reason: string; left: Source[]; right: Source[]}[];
  coverage: {side: string; page: number; reason: string}[];
  sourceChecks:{status:string}; stats: {candidates:number}};
type Expected = {page:number; text:string; top?:number; region?: number[]};

// Resolve each edit against this card in scalar order. A valid character from
// elsewhere (even the other copy of a digit in this row) is not its evidence.
function ownsEditSources(d: Difference, side: 'left'|'right') {
  const text = side === 'left' ? d.oldText : d.newText;
  const sources = d[side];
  const physical = sources.flatMap(loc => Array.from(loc.text, (char, i) => ({
    char, page:loc.page, offset:loc.rawRange[0]+i,
  })));
  if (sources.some(loc => loc.side !== side || Array.from(loc.text).length !== loc.rawRange[1]-loc.rawRange[0])) return false;
  let next = 0;
  // Joining PDF fragments can introduce a separating space with no PDF glyph.
  const raw = Array.from(text);
  const mapped = raw.map(char => physical[next]?.char === char ? physical[next++] : undefined);
  if (next !== physical.length || raw.some((char,i) => !mapped[i] && char !== ' ')) return false;

  const parts: string[] = [];
  let cursor = 0;
  for (const op of d.textOps) {
    if (op.kind === (side === 'left' ? 'insert' : 'delete')) {
      if (op[side].length) return false;
      continue;
    }
    parts.push(op.text);
    const end = cursor + Array.from(op.text).length;
    if (op.kind !== 'equal') {
      const expected = mapped.slice(cursor, end).filter(origin => origin !== undefined);
      let i = 0;
      for (const loc of op[side]) {
        if (loc.side !== side || Array.from(loc.text).length !== loc.rawRange[1]-loc.rawRange[0]) return false;
        let offset = loc.rawRange[0];
        for (const char of loc.text) {
          const origin = expected[i++];
          if (!origin || origin.char !== char || origin.page !== loc.page || origin.offset !== offset) return false;
          offset++;
        }
      }
      if (i !== expected.length) return false;
    }
    cursor = end;
  }
  return parts.join('') === text;
}

// Expectations come from each authored PDF's text and physical coordinates.
// A source's claimed match method, category and result ID are never the oracle.
export function gradePdf(report: Report, truth: any, engine: string) {
  const checks: {id:string; status:'PASS'|'FAIL'|'NOT_EVALUATED'; detail?:string}[] = [];
  const {differences, unresolved, coverage} = report;
  const owned = new Set(differences.filter(d => ownsEditSources(d, 'left') && ownsEditSources(d, 'right')));
  const events = truth.events;
  const check = (id: string, actual: boolean, gap?: string) =>
    checks.push({id, status:actual ? 'PASS' : gap ? 'NOT_EVALUATED' : 'FAIL', detail:actual ? undefined : gap});
  const located = (loc: Source, target: Expected) => {
    if (loc.page !== target.page || !loc.bounds) return false;
    if (target.region) {
      const [x,y,x2,y2] = target.region, [a,b,c,d] = loc.bounds;
      return a >= x-3 && b >= y-3 && c <= x2+3 && d <= y2+3;
    }
    return target.top === undefined || loc.bounds[1] >= target.top - 18 && loc.bounds[3] <= target.top + 9;
  };
  const inEvent = (locations: Source[], source: Expected) =>
    locations.length > 0 && locations.every(loc => located(loc, source));
  const pair = (e: {baseline: Expected; revised: Expected}) => differences.find(d =>
    owned.has(d) && d.oldText === e.baseline.text && d.newText === e.revised.text
    && d.textOps.every(op => op.kind === 'equal' || (op.kind === 'delete'
      ? op.left.every(loc => located(loc,e.baseline)) : op.right.every(loc => located(loc,e.revised))))
    && inEvent(d.left,e.baseline) && inEvent(d.right,e.revised));
  const changed = (d: Difference) => d.textOps.filter(op=>op.kind !== 'equal');
  const extractionGap = (event: Expected) => {
    if (engine !== 'pdfjs') return undefined;
    const extracted = report.inputs.find(input=>input.side==='revised');
    if (!extracted?.boundaryWhitespaceSources) throw new Error('Missing extraction evidence for the revised PDF');
    const retained = extracted.boundaryWhitespaceSources.some(source=>source.page===event.page && source.text===event.text
      && (!event.region || source.baseline[1]>=event.region[1] && source.baseline[1]<=event.region[3]));
    return retained ? undefined : 'The expected spaces are absent from the actual PDF.js extraction at this source.';
  };

  check('source references resolve', report.sourceChecks.status === 'PASS');
  check('edit highlights belong to their own source characters', owned.size === differences.length);
  check('no blank comparison records', differences.every(d=>d.oldText.trim() || d.newText.trim()));
  check('no matching budget stop', unresolved.every(u=>u.reason !== 'budget'));
  if (report.caseId === 'a-whitespace') {
    for (const e of events.slice(0,2)) check(e.id, !!pair(e)?.facts.includes('whitespace_only'), extractionGap(e.revised));
    const e = events[2];
    check(e.id, differences.some(d=>d.oldText === e.baseline.text && d.newText === e.baseline.text
      && d.facts.includes('whitespace_only') && inEvent(d.left,e.baseline) && inEvent(d.right,e.revised)
      && d.right.length > d.left.length));
    check('A-C01 to A-C03', differences.every(d => d.facts.includes('whitespace_only'))
      && unresolved.every(u=>u.reason !== 'ambiguous_match'));
    check('A-F04 and A-U01', report.alignment.every(a=>Math.abs(a.leftY-535)>1 && Math.abs(a.rightY-535)>1));
  }
  if (report.caseId === 'b-duplicate-context') {
    for (const e of events) check(e.id, !!pair(e) && changed(pair(e)!).length > 0);
    const name = truth.controls[0].baseline.text as string;
    const nameSources = (sources: Source[]) => sources.filter(x=>x.text === name && located(x,{page:x.page,text:name,top:275}));
    const pages = (sources: Source[])=>Array.from(new Set(nameSources(sources).map(x=>x.page))).sort().join(',');
    const candidates = unresolved.find(u=>u.reason==='ambiguous_match' && pages(u.left)==='1,2' && pages(u.right)==='1,2');
    check('B-C01, B-C02 and B-U01', !!candidates && nameSources(candidates.left).length===2 && nameSources(candidates.right).length===2
      && differences.filter(d=>d.oldText===name || d.newText===name).every(d=>d.correspondence==='ambiguous'));
  }
  if (report.caseId === 'c-address-reflow') {
    for (const event of events) {
      const fields = (event.revised.text as string).split('\n');
      check(event.id, fields.every(field=>{
        const label = field.slice(0,field.indexOf(':')+1);
        const value = field.slice(label.length).trim();
        const d = pair({baseline:{...event.baseline,text:value}, revised:{...event.revised,text:field}});
        return !!d && changed(d).map(op=>op.kind==='insert'?op.text:'').join('').trim() === label &&
          !changed(d).some(op=>op.kind==='delete' && op.text.trim());
      }));
    }
    check('C-C03 and C-C04', truth.controls.slice(2).every((control: any)=>
      differences.every(d=>!d.oldText.includes(control.baseline.text) && !d.newText.includes(control.revised.text))));
  }
  if (report.caseId === 'd-review-mixed') {
    for (const e of events.filter((item:any)=>['D-E01','D-E02','D-E03','D-E07','D-E08'].includes(item.id))) {
      const d = pair(e);
      check(e.id, !!d && changed(d).length>0 && (e.id !== 'D-E01' ||
        ['insert','delete'].every(kind=>changed(d).filter(op=>op.kind===kind).length===2)));
    }
    for (const [index,side,kind] of [[3,'right','insert'],[4,'left','delete']] as const) {
      const e=events[index], target=side==='right'?e.revised:e.baseline;
      check(e.id, differences.some(d=>changed(d).some(op=>op.kind===kind && op.text===target.text && inEvent(op[side],target))));
    }
    const repeat = differences.find(d=>d.oldText==='SERVICE COPY' && d.newText==='SERVICE COPY' && d.repeat);
    check('D-E06 and D-U02', repeat?.repeat?.left===6 && repeat.repeat.right===7 && repeat.occurrenceCount===7
      && repeat.correspondence !== 'established');
    check('D-C01 and D-C05', differences.every(d=>!/(Deductible:|DOC-0042|\b812\b)/.test(d.oldText+d.newText)));
    check('D-C02', differences.some(d=>d.facts.includes('whitespace_only') && d.oldText.includes('signed inspection register') && d.right.length>1));
    check('D-C03', differences.some(d=>d.facts.includes('whitespace_only') && d.newText===truth.controls[2].revised.text),extractionGap(truth.controls[2].revised));
    check('D-C04', ['left','right'].every(side=>new Set(coverage.filter(c=>c.side===side && c.reason==='unverified_image_text_region').map(c=>c.page)).size===6));
    check('D-C06', report.alignment.every(a=>Math.abs(a.leftY-565)>1 && Math.abs(a.rightY-565)>1));
  }
  if (report.caseId === 'e-header-digit') {
    const e = events[0];
    const d = differences.find(d=>d.oldText.includes(e.baseline.text) && d.newText.includes(e.revised.text));
    check(e.id, !!d && changed(d).some(o=>o.kind==='delete' && o.text.includes('2'))
      && changed(d).some(o=>o.kind==='insert' && o.text.includes('3')));
    check('E unchanged number', differences.every(d=>changed(d).every(op=>!op.text.includes('812')
      && [...op.left,...op.right].every(l=>!l.text.includes('812') && l.bounds?.[0]<350))));
  }
  return checks;
}

if (process.argv[1]?.endsWith('check-pdf-results.ts')) {
  const [path,engine] = process.argv.slice(2);
  const observations = JSON.parse(readFileSync(path,'utf8'));
  const checks = observations.reports.map((report:Report)=>({caseId:report.caseId, checks:gradePdf(report,
    JSON.parse(readFileSync(new URL(`./${report.caseId}/truth.json`,import.meta.url),'utf8')),engine)}));
  console.log(JSON.stringify(checks,null,2));
  assert.ok(checks.every((c:{checks:{status:string}[]})=>c.checks.every(({status})=>status!=='FAIL')));
}
