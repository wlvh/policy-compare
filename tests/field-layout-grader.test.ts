import { describe, expect, it } from 'vitest';
import { compare } from '../packages/compare-core/index';
import type { DifferenceV2, SourceLocation } from '../packages/contracts/index';
import { fieldTruth, gradeExport, type Docs, type FieldTruth, type Source } from './fixtures/pagination/field-layout';
import { textDoc } from './helpers';

function location(row: Source, side: 'left' | 'right'): SourceLocation {
  const cs = row.chars;
  return {side, pageIndex: row.page-1, text: cs.map(c => c.text).join(''),
    charIds: cs.map(c => c.id), quads: cs.map(c => c.quad), rawRange: [cs[0].rawRange[0], cs.at(-1)!.rawRange[1]],
    direction: [1,0], precision: cs[0].precision, unitId: 'test-source'};
}

function difference(left: SourceLocation[], right: SourceLocation[]): DifferenceV2 {
  return {id: 'test-item', kind: 'Replaced', left, right, oldText: left.map(l => l.text).join(' '),
    newText: right.map(l => l.text).join(' '), hasTextChange: false, textOps: [], facts: [], defaultVisible: true,
    structurePath: null, repeat: null, occurrences: [], reviewReasons: [], matchEvidence: {method: 'fixture', details: [], score: null}};
}

const start = 'Records are counted', end = 'before closing.';
const docs: Docs = [
  textDoc([{page:0,y:703,text:start},{page:1,y:61,text:end}]),
  textDoc([{page:1,y:61,text:start},{page:1,y:73,text:end}]),
];
const truth: FieldTruth[] = docs.map(doc => {
  const body = doc.pages.flatMap(p => p.lines.map(line => {
    const chars = p.chars.filter(c => line.charIds.includes(c.id));
    return {page:p.pageIndex+1, text:chars.map(c => c.text).join(''), chars};
  }));
  return {body,query:[body[0],body[1]]};
});
const sources = truth.map((t,i) => t.body!.map(row => location(row,i ? 'right' : 'left')));
const [left,right] = sources;
const anchor = {leftPage:0,leftY:703,rightPage:1,rightY:61};

function blank(inputs: Docs) {
  // Only use the production envelope and snapshot hashes. The verdict and the
  // compared links below are authored independently of the matcher's decisions.
  const r = compare(...inputs);
  return {...r, differences: [] as DifferenceV2[], alignment: [] as typeof r.alignment, unresolved: [] as typeof r.unresolved};
}

describe('field-layout grader controls', () => {
  it('accepts complete source evidence without requiring a visible card', () => {
    const r=blank(docs);
    r.alignment.push({...anchor,passage:{left,right}});
    expect(gradeExport(r,docs,truth).every(c => c.status === 'PASS')).toBe(true);
  });
  it('accepts an equivalent partition of explicitly paired pieces', () => {
    const r=blank(docs);
    for (let i=0;i<2;i++) r.differences.push(difference([left[i]],[right[i]]));
    expect(gradeExport(r,docs,truth).every(c => c.status === 'PASS')).toBe(true);
  });
  it.each([
    ['an empty result with only a page scroll anchor', [], []],
    ['missing long first fragment', [left[1]], right],
    ['missing short tail', [left[0]], right],
    ['reversed pieces with all the right words', left, [right[1],right[0]]],
    ['another copy of the start in place of the tail', left, [right[0],right[0]]],
  ] as const)('rejects %s', (_description,l,r) => {
    const result=blank(docs);
    result.alignment.push({...anchor,passage:{left:[...l],right:[...r]}});
    expect(gradeExport(result,docs,truth)).toContainEqual(expect.objectContaining({name:'whole paragraph paired across the page break',status:'FAIL'}));
  });
  it('rejects a false Moved alongside a complete correct pair', () => {
    const r=blank(docs);
    r.alignment.push({...anchor,passage:{left,right}});
    r.differences.push({...difference(left,right),kind:'Moved'});
    expect(gradeExport(r,docs,truth)).toContainEqual(expect.objectContaining({name:'no unsupported movement or unmatched content',status:'FAIL'}));
  });
  it('accepts the real changed digit but rejects silence and a correct digit from the wrong row', () => {
    const inputs: Docs=[false,true].map(newer => textDoc([
      {x:108,y:210,text:'Allowance per crate'+(newer?'':' USD')},
      {x:108,y:222,text:(newer?'USD 45,000':'40,000')+' per shipment.'},
      {x:108,y:310,text:'Other amounts: 40,000 and 45,000.'},
    ])) as Docs;
    const t=inputs.map((doc,i) => fieldTruth('field-usd-aligned-amount',doc,!!i));
    const result=blank(inputs);
    result.alignment.push({leftPage:0,leftY:210,rightPage:0,rightY:210});
    expect(gradeExport(result,inputs,t).filter(c => c.name.includes('true edit')).every(c => c.status==='FAIL')).toBe(true);
    const [oldDigit,newDigit]=t.map((s,i) => location({...s.edit!.source,chars:s.edit!.changed},i?'right':'left'));
    const row=difference([oldDigit],[newDigit]);
    row.hasTextChange=true;
    row.textOps=[{kind:'delete',text:'0',left:[oldDigit],right:[]},{kind:'insert',text:'5',left:[],right:[newDigit]}];
    result.differences.push(row);
    expect(gradeExport(result,inputs,t).every(c => c.status==='PASS')).toBe(true);
    const other=inputs[1].pages[0].chars.find(c => c.text==='5' && c.origin[1]===310)!;
    row.textOps[1].right=[location({chars:[other],page:1,text:'5'},'right')];
    expect(gradeExport(result,inputs,t)).toContainEqual(expect.objectContaining({name:'right true edit found at its own coordinates',status:'FAIL'}));
  });
  it('accepts a relocated table alongside paired cross-page prose and rejects missing or misattributed table movement', () => {
    const tableInputs: Docs = [
      textDoc([
        {page: 0, x: 213, y: 703, text: start},
        {page: 1, x: 213, y: 61, text: end},
        {page: 1, x: 68, y: 95, text: 'STORAGE TABLE:'},
      ]),
      textDoc([
        {page: 0, x: 68, y: 305, text: 'STORAGE TABLE:'},
        {page: 1, x: 213, y: 61, text: start},
        {page: 1, x: 213, y: 73, text: end},
      ]),
    ];
    const tableTruth: FieldTruth[] = tableInputs.map((doc, idx) => {
      const rows = doc.pages.flatMap(p => p.lines.map(line => {
        const chars = p.chars.filter(c => line.charIds.includes(c.id));
        return {page: p.pageIndex + 1, text: chars.map(c => c.text).join(''), chars};
      }));
      const heading = rows.find(r => r.text === 'STORAGE TABLE:')!;
      const bodyRows = rows.filter(r => r.text !== 'STORAGE TABLE:');
      return {body: bodyRows, table: [heading], tableMoved: true, query: [...bodyRows, heading]};
    });
    const bodyLocs = tableTruth.map((t, i) => t.body!.map(row => location(row, i ? 'right' : 'left')));
    const headingLocs = tableTruth.map((t, i) => location(t.table![0], i ? 'right' : 'left'));

    const missingMove = blank(tableInputs);
    missingMove.alignment.push({...anchor, passage: {left: bodyLocs[0], right: bodyLocs[1]}});
    missingMove.alignment.push({leftPage: 1, leftY: 95, rightPage: 0, rightY: 305});
    expect(gradeExport(missingMove, tableInputs, tableTruth)).toContainEqual(
      expect.objectContaining({name: 'moved table reported with both sources', status: 'FAIL'}),
    );

    const validMove = blank(tableInputs);
    validMove.alignment.push({...anchor, passage: {left: bodyLocs[0], right: bodyLocs[1]}});
    validMove.differences.push({...difference([headingLocs[0]], [headingLocs[1]]), kind: 'Moved'});
    expect(gradeExport(validMove, tableInputs, tableTruth).every(c => c.status === 'PASS')).toBe(true);

    const proseMove = blank(tableInputs);
    proseMove.alignment.push({...anchor, passage: {left: bodyLocs[0], right: bodyLocs[1]}});
    proseMove.differences.push({...difference([headingLocs[0]], [headingLocs[1]]), kind: 'Moved'});
    proseMove.differences.push({...difference(bodyLocs[0], bodyLocs[1]), kind: 'Moved'});
    expect(gradeExport(proseMove, tableInputs, tableTruth)).toContainEqual(
      expect.objectContaining({name: 'no unsupported movement or unmatched content', status: 'FAIL'}),
    );
  });
  it('accepts a relocated closing sentence with a genuinely added note and rejects false tail edits or missing movement', () => {
    const noteText = 'The north bay opens on Friday.';
    const closingText = 'Stock cards remain on file.';
    const closingInputs: Docs = [
      textDoc([
        {page: 0, x: 213, y: 703, text: start},
        {page: 1, x: 213, y: 61, text: end},
        {page: 1, x: 213, y: 290, text: closingText},
      ]),
      textDoc([
        {page: 0, x: 213, y: 690, text: noteText},
        {page: 1, x: 213, y: 30, text: closingText},
        {page: 1, x: 213, y: 61, text: start},
        {page: 1, x: 213, y: 73, text: end},
      ]),
    ];
    const closingTruth: FieldTruth[] = closingInputs.map((doc, idx) => {
      const rows = doc.pages.flatMap(p => p.lines.map(line => {
        const chars = p.chars.filter(c => line.charIds.includes(c.id));
        return {page: p.pageIndex + 1, text: chars.map(c => c.text).join(''), chars};
      }));
      const closing = rows.find(r => r.text === closingText)!;
      const note = rows.find(r => r.text === noteText);
      const bodyRows = rows.filter(r => r.text !== closingText && r.text !== noteText);
      return {
        body: bodyRows,
        movedRows: [closing],
        oneSidedRow: note,
        edit: note ? {source: note, changed: note.chars} : undefined,
        query: rows,
      };
    });
    const bodyLocs = closingTruth.map((t, i) => t.body!.map(row => location(row, i ? 'right' : 'left')));
    const closingLocs = closingTruth.map((t, i) => location(t.movedRows![0], i ? 'right' : 'left'));
    const noteLoc = location(closingTruth[1].oneSidedRow!, 'right');

    const valid = blank(closingInputs);
    valid.alignment.push({...anchor, passage: {left: bodyLocs[0], right: bodyLocs[1]}});
    valid.differences.push({...difference([closingLocs[0]], [closingLocs[1]]), kind: 'Moved'});
    valid.differences.push({
      ...difference([], [noteLoc]),
      kind: 'Added',
      correspondence: 'unmatched',
      hasTextChange: true,
      textOps: [{kind: 'insert', text: noteText, left: [], right: [noteLoc]}],
    });
    expect(gradeExport(valid, closingInputs, closingTruth).every(c => c.status === 'PASS')).toBe(true);

    const missingClosingMove = blank(closingInputs);
    missingClosingMove.alignment.push({...anchor, passage: {left: bodyLocs[0], right: bodyLocs[1]}});
    missingClosingMove.differences.push(valid.differences[1]);
    expect(gradeExport(missingClosingMove, closingInputs, closingTruth)).toContainEqual(
      expect.objectContaining({name: 'moved closing sentence reported with both sources', status: 'FAIL'}),
    );

    const falseTailOrphan = blank(closingInputs);
    falseTailOrphan.alignment.push({...anchor, passage: {left: bodyLocs[0], right: bodyLocs[1]}});
    falseTailOrphan.differences.push(...valid.differences, {
      ...difference([bodyLocs[0][1]], []),
      kind: 'Removed',
      correspondence: 'unmatched',
      hasTextChange: true,
      textOps: [{kind: 'delete', text: end, left: [bodyLocs[0][1]], right: []}],
    });
    expect(gradeExport(falseTailOrphan, closingInputs, closingTruth)).toContainEqual(
      expect.objectContaining({name: 'no unsupported movement or unmatched content', status: 'FAIL'}),
    );
  });
});
