import { describe, expect, it } from 'vitest';
import { compare } from '../packages/compare-core/index';
import type { DifferenceV2, SourceLocation } from '../packages/contracts/index';
import { fieldTruth, gradeExport, type Docs, type FieldTruth, type Source } from './fixtures/pagination/field-layout';
import { observedTokenEdits } from './fixtures/pagination/premium-usd';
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
  it('rejects a cross-section misattribution that cites North page-2 y=95 instead of South page-2 y=305', () => {
    const first = 'Workers must report observed faults';
    const tail = 'to their supervisor.';
    const full = `${first} ${tail}`;
    const sectionDocs: Docs = [
      textDoc([
        {page: 0, x: 108, y: 180, text: 'North inspection.'},
        {page: 0, x: 108, y: 635, text: first},
        {page: 0, x: 288, y: 818, size: 8, text: 'Page 1'},
        {page: 1, x: 108, y: 95, text: tail},
        {page: 1, x: 108, y: 160, text: 'End of north inspection.'},
        {page: 1, x: 108, y: 235, text: 'South inspection.'},
        {page: 1, x: 108, y: 305, text: full},
        {page: 1, x: 108, y: 390, text: 'End of south inspection.'},
        {page: 1, x: 288, y: 818, size: 8, text: 'Page 2'},
      ]),
      textDoc([
        {page: 0, x: 108, y: 180, text: 'North inspection.'},
        {page: 0, x: 288, y: 818, size: 8, text: 'Page 1'},
        {page: 1, x: 108, y: 160, text: 'End of north inspection.'},
        {page: 1, x: 108, y: 235, text: 'South inspection.'},
        {page: 1, x: 108, y: 305, text: full.replace('supervisor', 'manager')},
        {page: 1, x: 108, y: 390, text: 'End of south inspection.'},
        {page: 1, x: 288, y: 818, size: 8, text: 'Page 2'},
      ]),
    ];
    const sectionTruth = sectionDocs.map((doc, idx) =>
      fieldTruth('field-section-north-removed-south-edit', doc, idx === 1),
    );
    const actual = compare(...sectionDocs);
    expect(gradeExport(actual, sectionDocs, sectionTruth).every(c => c.status === 'PASS')).toBe(true);

    // Fault injection: pair North (P1 y=635 + P2 y=95) with Revised South (P2 y=305)
    // and orphan Baseline South (P2 y=305) as Removed, mirroring the 6e9bc94 defect.
    const misattributed = blank(sectionDocs);
    for (const [lp, ly, rp, ry] of [[0, 180, 0, 180], [1, 160, 1, 160], [1, 235, 1, 235], [1, 390, 1, 390]] as const) {
      misattributed.alignment.push({leftPage: lp, leftY: ly, rightPage: rp, rightY: ry});
    }
    const northHeadLoc = location(sectionTruth[0].oneSidedRows![0], 'left');
    const northTailRow = sectionTruth[0].oneSidedRows![1];
    const northTailLoc = location(northTailRow, 'left');
    const northWordChars = northTailRow.chars.slice(tail.indexOf('supervisor'), tail.indexOf('supervisor') + 'supervisor'.length);
    const northWordLoc = location({page: 2, text: 'supervisor', chars: northWordChars}, 'left');
    const oldSouthLoc = location(sectionTruth[0].pairedRows![3], 'left');
    const newSouthLoc = location(sectionTruth[1].pairedRows![3], 'right');
    const newWordEdit = sectionTruth[1].edits![0];
    const newWordLoc = location({page: 2, text: 'manager', chars: newWordEdit.changed}, 'right');

    misattributed.differences.push({
      ...difference([northHeadLoc, northTailLoc], [newSouthLoc]),
      hasTextChange: true,
      textOps: [
        {kind: 'delete', text: 'supervisor', left: [northWordLoc], right: []},
        {kind: 'insert', text: 'manager', left: [], right: [newWordLoc]},
      ],
    });
    misattributed.differences.push({
      ...difference([oldSouthLoc], []),
      kind: 'Removed',
      correspondence: 'unmatched',
      hasTextChange: true,
      textOps: [{kind: 'delete', text: full, left: [oldSouthLoc], right: []}],
    });
    const failed = gradeExport(misattributed, sectionDocs, sectionTruth);
    expect(failed).toContainEqual(
      expect.objectContaining({name: 'no unsupported movement or unmatched content', status: 'FAIL'}),
    );
    expect(failed).toContainEqual(
      expect.objectContaining({name: 'preserved section rows paired within their own bounds', status: 'FAIL'}),
    );
    expect(failed).toContainEqual(
      expect.objectContaining({name: 'left true edit found at its own coordinates (supervisor)', status: 'FAIL'}),
    );
  });
  it('rejects 773ba19 counterexamples: silent cross-section order loss and cross-section move breaking an in-section verb edit', () => {
    const first = 'Workers must report observed faults';
    const tail = 'to their supervisor.';
    const full = `${first} ${tail}`;

    // Counterexample 1: moved-only-north-title silent order loss (only Page break changed, no Moved or order notice).
    const moveDocs: Docs = [
      textDoc([
        {page: 0, x: 108, y: 180, text: 'North inspection.'},
        {page: 0, x: 108, y: 635, text: first},
        {page: 0, x: 288, y: 818, size: 8, text: 'Page 1'},
        {page: 1, x: 108, y: 95, text: tail},
        {page: 1, x: 108, y: 160, text: 'End of north inspection.'},
        {page: 1, x: 108, y: 235, text: 'South inspection.'},
        {page: 1, x: 108, y: 390, text: 'End of south inspection.'},
        {page: 1, x: 288, y: 818, size: 8, text: 'Page 2'},
      ]),
      textDoc([
        {page: 0, x: 108, y: 180, text: 'North inspection.'},
        {page: 0, x: 288, y: 818, size: 8, text: 'Page 1'},
        {page: 1, x: 108, y: 160, text: 'End of north inspection.'},
        {page: 1, x: 108, y: 235, text: 'South inspection.'},
        {page: 1, x: 108, y: 305, text: full},
        {page: 1, x: 108, y: 390, text: 'End of south inspection.'},
        {page: 1, x: 288, y: 818, size: 8, text: 'Page 2'},
      ]),
    ];
    const moveTruth = moveDocs.map((doc, idx) =>
      fieldTruth('field-section-moved-only-north-title', doc, idx === 1),
    );
    const oldWorkersLocs = moveTruth[0].body!.map(r => location(r, 'left'));
    const newWorkersLocs = moveTruth[1].body!.map(r => location(r, 'right'));
    const silentOrder = blank(moveDocs);
    for (const [lp, ly, rp, ry] of [[0, 180, 0, 180], [1, 160, 1, 160], [1, 235, 1, 235], [1, 390, 1, 390]] as const) {
      silentOrder.alignment.push({leftPage: lp, leftY: ly, rightPage: rp, rightY: ry});
    }
    silentOrder.alignment.push({leftPage: 0, leftY: 635, rightPage: 1, rightY: 305, passage: {left: oldWorkersLocs, right: newWorkersLocs}});
    silentOrder.differences.push({
      ...difference(oldWorkersLocs, newWorkersLocs),
      reviewReasons: ['Same text, different page breaks.'],
    });
    expect(gradeExport(silentOrder, moveDocs, moveTruth)).toContainEqual(
      expect.objectContaining({name: 'cross-section order change reported with both sources', status: 'FAIL'}),
    );

    // Accepting either presentation: standalone Moved OR page-break card with linked order notice.
    const asMoved = structuredClone(silentOrder);
    asMoved.differences[0].kind = 'Moved';
    expect(gradeExport(asMoved, moveDocs, moveTruth).every(c => c.status === 'PASS')).toBe(true);

    const asOrderNotice = structuredClone(silentOrder);
    asOrderNotice.differences[0].reviewReasons.push('The passage also has a source-order conflict. See Correspondence to review.');
    asOrderNotice.unresolved.push({
      reason: 'ambiguous_match',
      message: 'Source order differs: Baseline places “Workers must report observed faults to their supervisor.” before “End of north inspection.”; Revised places “Workers must report observed faults to their supervisor.” after “South inspection.”.',
      left: [...oldWorkersLocs, location(moveTruth[0].orderWitnesses![0], 'left')],
      right: [...newWorkersLocs, location(moveTruth[1].orderWitnesses![1], 'right')],
      defaultVisible: true,
    });
    expect(gradeExport(asOrderNotice, moveDocs, moveTruth).every(c => c.status === 'PASS')).toBe(true);

    // Counterexample 2: edited-distinct pairing North tail to Revised Drivers and orphaning Baseline Drivers.
    const distinctDocs: Docs = [
      textDoc([
        {page: 0, x: 108, y: 180, text: 'North inspection.'},
        {page: 0, x: 108, y: 635, text: first},
        {page: 0, x: 288, y: 818, size: 8, text: 'Page 1'},
        {page: 1, x: 108, y: 95, text: tail},
        {page: 1, x: 108, y: 160, text: 'End of north inspection.'},
        {page: 1, x: 108, y: 198, text: 'Central inspection. All gates remained locked throughout the shift.'},
        {page: 1, x: 108, y: 235, text: 'South inspection.'},
        {page: 1, x: 108, y: 340, text: 'Drivers must report observed faults to their supervisor.'},
        {page: 1, x: 108, y: 390, text: 'End of south inspection.'},
        {page: 1, x: 288, y: 818, size: 8, text: 'Page 2'},
      ]),
      textDoc([
        {page: 0, x: 108, y: 180, text: 'North inspection.'},
        {page: 0, x: 288, y: 818, size: 8, text: 'Page 1'},
        {page: 1, x: 108, y: 160, text: 'End of north inspection.'},
        {page: 1, x: 108, y: 198, text: 'Central inspection. All gates remained locked throughout the shift.'},
        {page: 1, x: 108, y: 235, text: 'South inspection.'},
        {page: 1, x: 108, y: 305, text: full},
        {page: 1, x: 108, y: 340, text: 'Drivers must log observed faults to their supervisor.'},
        {page: 1, x: 108, y: 390, text: 'End of south inspection.'},
        {page: 1, x: 288, y: 818, size: 8, text: 'Page 2'},
      ]),
    ];
    const distinctTruth = distinctDocs.map((doc, idx) =>
      fieldTruth('field-section-edited-distinct', doc, idx === 1),
    );
    const brokenDistinct = blank(distinctDocs);
    for (const [lp, ly, rp, ry] of [[0, 180, 0, 180], [1, 160, 1, 160], [1, 198, 1, 198], [1, 235, 1, 235], [1, 390, 1, 390]] as const) {
      brokenDistinct.alignment.push({leftPage: lp, leftY: ly, rightPage: rp, rightY: ry});
    }
    const dOldHead = location(distinctTruth[0].body![0], 'left');
    const dOldTail = location(distinctTruth[0].body![1], 'left');
    const dNewWorkers = location(distinctTruth[1].body![0], 'right');
    const dOldDrivers = location(distinctTruth[0].pairedRows![4], 'left');
    const dNewDrivers = location(distinctTruth[1].pairedRows![4], 'right');
    brokenDistinct.differences.push(
      {
        ...difference([dOldHead], [dNewWorkers]),
        kind: 'Moved',
        hasTextChange: true,
        textOps: [{kind: 'insert', text: ` ${tail}`, left: [], right: [dNewWorkers]}],
      },
      {
        ...difference([dOldTail], [dNewDrivers]),
        kind: 'Moved',
        hasTextChange: true,
        textOps: [{kind: 'insert', text: 'Drivers must log observed faults ', left: [], right: [dNewDrivers]}],
      },
      {
        ...difference([dOldDrivers], []),
        kind: 'Removed',
        correspondence: 'unmatched',
        hasTextChange: true,
        textOps: [{kind: 'delete', text: dOldDrivers.text, left: [dOldDrivers], right: []}],
      },
    );
    const brokenChecks = gradeExport(brokenDistinct, distinctDocs, distinctTruth);
    expect(brokenChecks).toContainEqual(
      expect.objectContaining({name: 'no unsupported movement or unmatched content', status: 'FAIL'}),
    );
    expect(brokenChecks).toContainEqual(
      expect.objectContaining({name: 'whole paragraph paired across the page break', status: 'FAIL'}),
    );
    expect(brokenChecks).toContainEqual(
      expect.objectContaining({name: 'preserved section rows paired within their own bounds', status: 'FAIL'}),
    );
    expect(brokenChecks).toContainEqual(
      expect.objectContaining({name: 'left true edit found at its own coordinates', status: 'FAIL'}),
    );
  });
  it('verifies actual order direction on order-review notices (rejecting backwards and directionless wording, accepting first-then) and rejects y=245 Workers misattribution', () => {
    const first = 'Workers must report observed faults';
    const tail = 'to their supervisor.';
    const full = `${first} ${tail}`;
    const keep = 'Keep signed logs.';

    // 1. Order-notice calibration in both forward and reverse directions on moved-only-north-title.
    const oldMove = textDoc([
      {page: 0, x: 108, y: 180, text: 'North inspection.'},
      {page: 0, x: 108, y: 635, text: first},
      {page: 0, x: 288, y: 818, size: 8, text: 'Page 1'},
      {page: 1, x: 108, y: 95, text: tail},
      {page: 1, x: 108, y: 160, text: 'End of north inspection.'},
      {page: 1, x: 108, y: 235, text: 'South inspection.'},
      {page: 1, x: 108, y: 390, text: 'End of south inspection.'},
      {page: 1, x: 288, y: 818, size: 8, text: 'Page 2'},
    ]);
    const newMove = textDoc([
      {page: 0, x: 108, y: 180, text: 'North inspection.'},
      {page: 0, x: 288, y: 818, size: 8, text: 'Page 1'},
      {page: 1, x: 108, y: 160, text: 'End of north inspection.'},
      {page: 1, x: 108, y: 235, text: 'South inspection.'},
      {page: 1, x: 108, y: 305, text: full},
      {page: 1, x: 108, y: 390, text: 'End of south inspection.'},
      {page: 1, x: 288, y: 818, size: 8, text: 'Page 2'},
    ]);
    for (const reverse of [false, true]) {
      const inputs: Docs = reverse ? [newMove, oldMove] : [oldMove, newMove];
      const t = inputs.map((doc, i) => fieldTruth('field-section-moved-only-north-title', doc, reverse ? i === 0 : i === 1));
      const leftWorkers = t[0].body!.map(r => location(r, 'left'));
      const rightWorkers = t[1].body!.map(r => location(r, 'right'));
      const leftWitness = location(t[0].orderWitnesses![0], 'left');
      const rightWitness = location(t[1].orderWitnesses![0], 'right');
      const q = `“${full}”`;
      const h = '“End of north inspection.”';
      const [lDir, rDir] = reverse ? ['after', 'before'] : ['before', 'after'];
      const listFirst = (side: string, dir: string) =>
        `${side} lists ${dir === 'before' ? q : h} first, then ${dir === 'before' ? h : q}.`;
      const colonFirst = (side: string, dir: string) =>
        `${side}: first ${dir === 'before' ? q : h}, then ${dir === 'before' ? h : q}.`;

      const cases: [string, string, boolean][] = [
        ['correct', `Source order differs: Baseline places ${q} ${lDir} ${h}. Revised places ${q} ${rDir} ${h}.`, true],
        ['backwards', `Source order differs: Baseline places ${q} ${rDir} ${h}. Revised places ${q} ${lDir} ${h}.`, false],
        ['no-direction', `Source order differs: Open the locations for ${q} and ${h} in both documents.`, false],
        ['lists-first-then', `${listFirst('Baseline', lDir)} ${listFirst('Revised', rDir)}`, true],
        ['colon-first-then', `${colonFirst('Baseline', lDir)} ${colonFirst('Revised', rDir)}`, true],
        ['backwards-first-then', `${listFirst('Baseline', rDir)} ${listFirst('Revised', lDir)}`, false],
      ];
      for (const [label, message, expectedPass] of cases) {
        const res = blank(inputs);
        for (const [lp, ly, rp, ry] of [[0, 180, 0, 180], [1, 160, 1, 160], [1, 235, 1, 235], [1, 390, 1, 390]] as const) {
          res.alignment.push({leftPage: lp, leftY: ly, rightPage: rp, rightY: ry});
        }
        res.alignment.push({
          leftPage: leftWorkers[0].pageIndex,
          leftY: reverse ? 305 : 635,
          rightPage: rightWorkers[0].pageIndex,
          rightY: reverse ? 635 : 305,
          passage: {left: leftWorkers, right: rightWorkers},
        });
        res.differences.push({
          ...difference(leftWorkers, rightWorkers),
          reviewReasons: ['Same text, different page breaks.', 'Review the passage order with both sources.', message],
        });
        res.unresolved.push({
          reason: 'ambiguous_match',
          defaultVisible: true,
          message,
          left: [...leftWorkers, leftWitness],
          right: [...rightWorkers, rightWitness],
        });
        res.status = 'partial';
        const checks = gradeExport(res, inputs, t);
        expect(checks.every(c => c.status === 'PASS'), `${reverse ? 'rev' : 'fwd'}:${label}`).toBe(expectedPass);
      }
    }

    // 2. Rejects f4f7b7a's Workers-Moved misattribution and 773ba19's silent omission on field-section-note-crosses (y=245).
    const noteDocs: Docs = [
      textDoc([
        {page: 0, x: 108, y: 180, text: 'North inspection.'},
        {page: 0, x: 108, y: 635, text: first},
        {page: 0, x: 288, y: 818, size: 8, text: 'Page 1'},
        {page: 1, x: 108, y: 95, text: tail},
        {page: 1, x: 108, y: 160, text: 'End of north inspection.'},
        {page: 1, x: 108, y: 205, text: 'South inspection.'},
        {page: 1, x: 108, y: 245, text: keep},
        {page: 1, x: 108, y: 550, text: 'End of south inspection.'},
        {page: 1, x: 288, y: 818, size: 8, text: 'Page 2'},
      ]),
      textDoc([
        {page: 0, x: 108, y: 180, text: 'North inspection.'},
        {page: 0, x: 288, y: 818, size: 8, text: 'Page 1'},
        {page: 1, x: 108, y: 245, text: keep},
        {page: 1, x: 108, y: 305, text: full},
        {page: 1, x: 108, y: 350, text: 'End of north inspection.'},
        {page: 1, x: 108, y: 390, text: 'South inspection.'},
        {page: 1, x: 108, y: 550, text: 'End of south inspection.'},
        {page: 1, x: 288, y: 818, size: 8, text: 'Page 2'},
      ]),
    ];
    const noteTruth = noteDocs.map((doc, idx) => fieldTruth('field-section-note-crosses', doc, idx === 1));
    const actualNote = compare(...noteDocs);
    expect(gradeExport(actualNote, noteDocs, noteTruth).every(c => c.status === 'PASS')).toBe(true);

    const wrongWorkersMoved = structuredClone(actualNote);
    wrongWorkersMoved.differences = wrongWorkersMoved.differences.filter(d => d.oldText !== keep);
    wrongWorkersMoved.differences[0].kind = 'Moved';
    expect(gradeExport(wrongWorkersMoved, noteDocs, noteTruth)).toContainEqual(
      expect.objectContaining({name: 'no unsupported movement or unmatched content', status: 'FAIL'}),
    );
    expect(gradeExport(wrongWorkersMoved, noteDocs, noteTruth)).toContainEqual(
      expect.objectContaining({name: 'cross-section order change reported with both sources', status: 'FAIL'}),
    );
  });
});

describe('printed PREMIUM and USD field controls', () => {
  function printedCase(id: string, inputs: Docs) {
    const t = inputs.map((doc, i) => fieldTruth(id, doc, i === 1));
    const result = blank(inputs);
    for (const name of Object.keys(t[0].printed!.records)) {
      const [a, b] = t.map(s => s.printed!.records[name][0]);
      result.alignment.push({leftPage: a.page - 1, leftY: a.chars[0].origin[1],
        rightPage: b.page - 1, rightY: b.chars[0].origin[1]});
    }
    const failures = () => gradeExport(result, inputs, t).filter(c => c.status !== 'PASS').map(c => c.name);
    return {t, result, failures};
  }
  function premium(labelAdded = false) {
    const next = labelAdded ? 506 : 444;
    const inputs = [false, true].map(revised => textDoc([
      {page: 0, x: 245, y: 60, text: 'The register is available for inspection.'},
      ...(!labelAdded || revised ? [{page: revised ? 1 : 0, x: 65, y: 400, text: 'PREMIUM:'}] : []),
      {page: revised ? 1 : 0, x: 245, y: 400, text: 'As filed in the register.'},
      {page: 1, x: 65, y: revised ? next : 384, text: 'NEXT REVIEW:'},
      {page: 1, x: 245, y: revised ? next : 384, text: 'Review year 2023'},
    ])) as Docs;
    return printedCase(labelAdded ? 'field-premium-middle-far-label-added' : 'field-premium-middle-near', inputs);
  }
  function usd(edit: 'unchanged' | 'amount' | 'currency') {
    const inputs = [false, true].map(revised => textDoc([
      {x: 108, y: 210, text: '(a) The limit for the first batch is' + (revised ? '' : ' USD')},
      {x: 138, y: 222, text: (revised ? (edit === 'currency' ? 'EUR ' : 'USD ') : '')
        + (revised && edit === 'amount' ? '55,000,000' : '50,000,000') + ' for any one shipment.'},
      {x: 108, y: 280, text: '(e) The limit for spares is USD 50,000,000 for any one shipment.'},
    ])) as Docs;
    return printedCase('field-usd-repeated-hanging-' + edit, inputs);
  }
  function changedPair(l: SourceLocation, r: SourceLocation) {
    const d = difference([l], [r]);
    d.hasTextChange = true;
    d.textOps = [{kind: 'delete', text: l.text, left: [l], right: []}, {kind: 'insert', text: r.text, left: [], right: [r]}];
    return d;
  }

  it('rejects a label fused to its value in a silent alignment with no change card', () => {
    const {t, result, failures} = premium();
    expect(failures()).toEqual([]);
    const [oldValue, newValue] = t.map((s, i) => location(s.printed!.records['premium value'][0], i ? 'right' : 'left'));
    const newLabel = location(t[1].printed!.token!, 'right');
    result.alignment.push({leftPage: 0, leftY: 400, rightPage: 1, rightY: 400,
      passage: {left: [oldValue], right: [newLabel, newValue]}});
    expect(failures()).toContain('correspondence of the printed field rows');
  });

  it('rejects a silently discarded result and accepts a single evidence link spanning both correct columns', () => {
    const {t, result, failures} = premium();
    result.alignment = [];
    expect(failures()).toContain('correspondence of the printed field rows');
    const sides = ['left', 'right'] as const;
    const sources = t.map((s, i) => ['premium label', 'premium value', 'next label', 'review year']
      .flatMap(name => s.printed!.records[name].map(row => location(row, sides[i]))));
    result.alignment.push({leftPage: 0, leftY: 400, rightPage: 1, rightY: 400, passage: {left: sources[0], right: sources[1]}});
    expect(failures()).toEqual([]);
  });

  it('requires a genuinely new printed label while accepting its own single-sided source', () => {
    const {t, result, failures} = premium(true);
    expect(failures()).toContain('right true edit found at its own coordinates');
    const label = location(t[1].printed!.token!, 'right');
    result.differences.push({...difference([], [label]), kind: 'Added', hasTextChange: true, correspondence: 'unmatched',
      textOps: [{kind: 'insert', text: label.text, left: [], right: [label]}]});
    expect(failures()).toEqual([]);
  });

  it('records and rejects the two USD edits on their actual separate lines', () => {
    const {t, result, failures} = usd('unchanged');
    expect(failures()).toEqual([]);
    const [l, r] = t.map((s, i) => location(s.printed!.token!, i ? 'right' : 'left'));
    const rows = t.map((s, i) => s.printed!.records['clause (a)'].map(row => location(row, i ? 'right' : 'left')));
    result.differences.push(
      {...difference([rows[0][0]], [rows[1][0]]), id: 'upper', hasTextChange: true,
        textOps: [{kind: 'delete', text: 'USD', left: [l], right: []}]},
      {...difference([rows[0][1]], [rows[1][1]]), id: 'lower', hasTextChange: true,
        textOps: [{kind: 'insert', text: 'USD', left: [], right: [r]}]},
    );
    expect(observedTokenEdits(result, t).map(m => [m.id, m.side, m.operation, m.page, m.y])).toEqual([
      ['upper', 'left', 'delete', 1, 210], ['lower', 'right', 'insert', 1, 222],
    ]);
    expect(failures()).toEqual(expect.arrayContaining(['left edits confined to authored changes', 'right edits confined to authored changes']));
  });

  it('accepts digit or whole-amount evidence and rejects an identical amount borrowed from clause (e)', () => {
    const {t, result, failures} = usd('amount');
    for (const whole of [false, true]) {
      const [l, r] = t.map((s, i) => location(whole ? s.edit!.source : {...s.edit!.source, chars: s.edit!.changed}, i ? 'right' : 'left'));
      result.differences = [changedPair(l, r)];
      expect(failures()).toEqual([]);
    }
    const other = t[0].printed!.records['clause (e)'][0];
    const offset = other.text.indexOf('50,000,000');
    const otherAmount = location({...other, chars: other.chars.slice(offset, offset + 10)}, 'left');
    const newAmount = location(t[1].edit!.source, 'right');
    result.differences = [changedPair(otherAmount, newAmount)];
    expect(failures()).toContain('left true edit found at its own coordinates');
    expect(failures()).toContain('correspondence of the printed field rows');
  });

  it('requires both halves of USD to EUR on the same field edit even with valid coordinates on separate cards', () => {
    const {t, result, failures} = usd('currency');
    const [l, r] = t.map((s, i) => location(s.edit!.source, i ? 'right' : 'left'));
    const edited = changedPair(l, r);
    result.differences = [edited];
    expect(failures()).toEqual([]);
    result.differences = edited.textOps.map((op, i) => ({...edited, id: 'split-' + i, textOps: [op]}));
    expect(failures()).toEqual(['both sides of the real edit belong to the same field change']);
  });

  it('rejects duplicate USD to EUR change cards in both directions while allowing an independent edit in another clause', () => {
    for (const reverse of [false, true]) {
      const rawInputs = [false, true].map(revised => textDoc([
        {x: 108, y: 210, text: '(a) The limit for the first batch is' + (revised ? '' : ' USD')},
        {x: 138, y: 222, text: (revised ? 'EUR ' : '') + '50,000,000 for any one shipment.'},
        {x: 108, y: 280, text: '(e) The limit for spares is USD 50,000,000 for any one shipment.'},
      ]));
      const inputs = (reverse ? [rawInputs[1], rawInputs[0]] : rawInputs) as Docs;
      const t = inputs.map((doc, i) => fieldTruth('field-usd-repeated-hanging-currency', doc, reverse ? i === 0 : i === 1));
      const result = blank(inputs);
      for (const name of Object.keys(t[0].printed!.records)) {
        const [a, b] = t.map(s => s.printed!.records[name][0]);
        result.alignment.push({leftPage: a.page - 1, leftY: a.chars[0].origin[1],
          rightPage: b.page - 1, rightY: b.chars[0].origin[1]});
      }
      const failures = () => gradeExport(result, inputs, t).filter(c => c.status !== 'PASS').map(c => c.name);
      const [lTok, rTok] = t.map((s, i) => location(s.edit!.source, i ? 'right' : 'left'));
      const rows = t.map((s, i) => s.printed!.records['clause (a)'].map(row => location(row, i ? 'right' : 'left')));
      const completeCard: DifferenceV2 = {...difference(rows[0], rows[1]), id: 'complete-a', hasTextChange: true,
        textOps: [{kind: 'delete', text: lTok.text, left: [lTok], right: []}, {kind: 'insert', text: rTok.text, left: [], right: [rTok]}]};
      result.differences = [completeCard];
      expect(failures()).toEqual([]);

      // Adding the old two split line cards back alongside the valid complete card must fail.
      const oldSplitUpper: DifferenceV2 = reverse
        ? {...difference([rows[0][0]], [rows[1][0]]), id: 'old-upper', hasTextChange: true,
          textOps: [{kind: 'insert', text: 'USD', left: [], right: [rTok]}]}
        : {...difference([rows[0][0]], [rows[1][0]]), id: 'old-upper', hasTextChange: true,
          textOps: [{kind: 'delete', text: 'USD', left: [lTok], right: []}]};
      const oldSplitLower: DifferenceV2 = reverse
        ? {...difference([rows[0][1]], [rows[1][1]]), id: 'old-lower', hasTextChange: true,
          textOps: [{kind: 'delete', text: 'EUR', left: [lTok], right: []}]}
        : {...difference([rows[0][1]], [rows[1][1]]), id: 'old-lower', hasTextChange: true,
          textOps: [{kind: 'insert', text: 'EUR', left: [], right: [rTok]}]};
      result.differences = [completeCard, oldSplitUpper, oldSplitLower];
      expect(failures()).toEqual(expect.arrayContaining([
        'correspondence of the printed field rows',
        'both sides of the real edit belong to the same field change',
      ]));

      // Even if the complete card only marks the non-U glyphs (SD/ER) and an extra card marks U
      // of the same token in clause (a), the duplicate report of (a)'s currency edit must fail.
      const [lNonU, rNonU] = t.map((s, i) => location({...s.edit!.source, chars: s.edit!.changed}, i ? 'right' : 'left'));
      const [lOnlyU, rOnlyU] = t.map((s, i) => location({...s.edit!.source, chars: s.edit!.source.chars.filter(c => c.text === 'U')}, i ? 'right' : 'left'));
      const minimalComplete: DifferenceV2 = {...difference(rows[0], rows[1]), id: 'minimal-a', hasTextChange: true,
        textOps: [{kind: 'delete', text: lNonU.text, left: [lNonU], right: []}, {kind: 'insert', text: rNonU.text, left: [], right: [rNonU]}]};
      const extraSameTokenGlyph: DifferenceV2 = {...difference([rows[0][0]], [rows[1][0]]), id: 'extra-u', hasTextChange: true,
        textOps: [{kind: 'delete', text: 'U', left: [lOnlyU], right: []}, {kind: 'insert', text: 'U', left: [], right: [rOnlyU]}]};
      result.differences = [minimalComplete, extraSameTokenGlyph];
      expect(failures()).toContain('both sides of the real edit belong to the same field change');

      // An independent real edit in another clause (clause (e)) at its own distinct glyphs remains allowed.
      const rawTwoClauseEdits = [false, true].map(revised => textDoc([
        {x: 108, y: 210, text: '(a) The limit for the first batch is' + (revised ? '' : ' USD')},
        {x: 138, y: 222, text: (revised ? 'EUR ' : '') + '50,000,000 for any one shipment.'},
        {x: 108, y: 280, text: `(e) The limit for spares is USD ${revised ? '60,000,000' : '50,000,000'} for any one shipment.`},
      ]));
      const twoEditInputs = (reverse ? [rawTwoClauseEdits[1], rawTwoClauseEdits[0]] : rawTwoClauseEdits) as Docs;
      const tWithClauseEEdit: FieldTruth[] = twoEditInputs.map((doc, i) => {
        const isRev = reverse ? i === 0 : i === 1;
        const page = doc.pages[0];
        const rowAt = (y: number): Source => {
          const chars = page.chars.filter(c => c.origin[1] === y);
          return {page: 1, chars, text: chars.map(c => c.text).join('')};
        };
        const upper = rowAt(210), lower = rowAt(222), other = rowAt(280);
        const cur = isRev ? 'EUR' : 'USD';
        const curLine = isRev ? lower : upper;
        const curStart = curLine.text.indexOf(cur);
        const token: Source = {page: 1, chars: curLine.chars.slice(curStart, curStart + 3), text: cur};
        const amt = isRev ? '60,000,000' : '50,000,000';
        const amtStart = other.text.indexOf(amt);
        return {
          printed: {token, records: {'clause (a)': [upper, lower], 'clause (e)': [other]}},
          query: [upper, lower, other],
          edit: {source: token, changed: token.chars.filter(c => c.text !== 'U')},
          edits: [
            {source: token, changed: token.chars.filter(c => c.text !== 'U')},
            {source: other, changed: other.chars.slice(amtStart, amtStart + 1)},
          ],
        };
      });
      const twoEditResult = compare(twoEditInputs[0], twoEditInputs[1]);
      expect(twoEditResult.differences).toHaveLength(2);
      expect(gradeExport(twoEditResult, twoEditInputs, tWithClauseEEdit).filter(c => c.status !== 'PASS')).toEqual([]);
    }
  });

  it('verifies field-premium-middle-near-label-added in both directions while protecting neighboring NEXT REVIEW rows', () => {
    const rawInputs = [false, true].map(revised => textDoc([
      {page: 0, x: 245, y: 60, text: 'The register is available for inspection.'},
      ...(revised ? [{page: 1, x: 65, y: 400, text: 'PREMIUM:'}] : []),
      {page: revised ? 1 : 0, x: 245, y: 400, text: 'As filed in the register.'},
      {page: 1, x: 65, y: revised ? 444 : 384, text: 'NEXT REVIEW:'},
      {page: 1, x: 245, y: revised ? 444 : 384, text: 'Review year 2023'},
      {page: 1, x: 245, y: 620, text: 'The clerk retains the register.'},
    ]));
    for (const reverse of [false, true]) {
      const inputs = (reverse ? [rawInputs[1], rawInputs[0]] : rawInputs) as Docs;
      const t = inputs.map((doc, i) => fieldTruth('field-premium-middle-near-label-added', doc, reverse ? i === 0 : i === 1));
      const actual = compare(inputs[0], inputs[1]);
      expect(gradeExport(actual, inputs, t).filter(c => c.status !== 'PASS')).toEqual([]);
    }
  });
});
