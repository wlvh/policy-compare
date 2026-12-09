import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium, expect, type Browser, type Page } from '@playwright/test';
import { resolveLocation, snapshotDigest, type CompareResultV2, type DifferenceV2, type DocInput, type SourceLocation } from '../../../packages/contracts/index';
import { extractPdf } from '../../../engines/mupdf/adapter';
import { fieldGroups, fieldLayouts, formalLayouts } from './field-layout';
import { checkMarkerRendering, inspectFieldLayout } from './field-browser';

let output = '';

const A = 'The operator must log each inspection and report any observed defects';
const B = 'within two working days';
const C = 'to the designated supervisor.';
export type Source = readonly [text: string, page: number, y: number];
export type HeadingSource = Source | readonly Source[];
type FixedEdit = {
  left?: Source;
  right?: Source;
  deleted?: string;
  inserted?: string;
};
type OfficeSource = { amount: Source; title: Source; digits: string; signature?: Source };
type OfficeRecord = { left: OfficeSource; right: OfficeSource };
export type TestCase = {
  id: string;
  reverse?: boolean;
  left?: Source;
  right?: Source;
  oldBody?: Source[];
  newBody?: Source[];
  ambiguous?: boolean;
  offices?: OfficeRecord[];
  retainedCopy?: 'before' | 'after' | { placement: 'before' | 'after'; retainedY: number; copyY: number };
  footers?: number;
  footerX?: number;
  footerHasFolio?: boolean;
  footerFolioY?: number;
  capitalFooterRows?: readonly number[];
  dottedFooterRows?: readonly number[];
  folioCheck?: { x?: number; y: number };
  pageNumbers?: { x?: number; centerX?: number; y: number; sequence?: (number | null)[] };
  runningHeader?: {text: string; x: number; y: number};
  headingFontSize?: number;
  allowKnownAmountGap?: boolean;
  requirePassageEvidence?: boolean;
  bodyMoved?: boolean;
  fixedEdits?: FixedEdit[];
  lookup?: readonly [text: string, page: number];
  horizontalAlignment?: { edge: "center" | "right"; x: number };
  headingOrder?: { headings: [HeadingSource, HeadingSource]; conflict: boolean; crossedWords?: [Source, Source] };
  paragraphOrder?: { notes: [Source, Source]; crossed: boolean; noteX?: number; anchorPages?: [readonly [number, number], readonly [number, number]] };
  retainedRows?: [Source, Source][];
  reflowedFooters?: [readonly Source[], readonly Source[]][];
  diagnostic?: boolean;
};
export type AmountAssessment = { expected: number; actual: number; status: 'PASS' | 'KNOWN_FAIL' };
const body = (side: 'old' | 'new', distance = 70, middle = B): Source[] => side === 'old'
  ? [[A, 1, 792 - distance], [middle, 2, 62], [C, 2, 77]]
  : [[A, 2, 62], [middle, 2, 77], [C, 2, 92]];
export const reversed = (pair: TestCase): TestCase => ({
  ...pair, reverse: true, left: pair.right, right: pair.left,
  oldBody: pair.newBody, newBody: pair.oldBody,
  headingOrder: pair.headingOrder && {
    ...pair.headingOrder, headings: [pair.headingOrder.headings[1], pair.headingOrder.headings[0]],
    crossedWords: pair.headingOrder.crossedWords && [pair.headingOrder.crossedWords[1], pair.headingOrder.crossedWords[0]],
  },
  paragraphOrder: pair.paragraphOrder && {
    ...pair.paragraphOrder, notes: [pair.paragraphOrder.notes[1], pair.paragraphOrder.notes[0]],
    anchorPages: pair.paragraphOrder.anchorPages && [pair.paragraphOrder.anchorPages[1], pair.paragraphOrder.anchorPages[0]],
  },
  retainedRows: pair.retainedRows?.map(([left, right]) => [right, left]),
  reflowedFooters: pair.reflowedFooters?.map(([left, right]) => [right, left]),
  offices: pair.offices?.map(({left, right}) => ({left: right, right: left})),
  fixedEdits: pair.fixedEdits?.map(({left, right, deleted, inserted}) =>
    ({left: right, right: left, deleted: inserted, inserted: deleted})),
});
const near: TestCase = { id: 'one-near', oldBody: body('old'), newBody: body('new') };
const footer: TestCase = { ...near, id: 'one-footer' };
const edit: TestCase = {
  id: 'one-edit', left: ['two', 2, 62], right: ['three', 2, 77],
  oldBody: body('old'), newBody: body('new', 70, 'within three working days'),
};
const editFooter: TestCase = { ...edit, id: 'one-edit-footer' };
const both: TestCase = {
  id: 'both-breaks', oldBody: body('old'),
  newBody: [[A, 1, 707], [B, 1, 722], [C, 2, 62]],
};
const deletion: TestCase = {
  id: 'both-delete', left: [B, 2, 62], oldBody: body('old'),
  newBody: [[A, 1, 722], [C, 2, 62]],
};
const amountsWithColon = ['Limit: USD 100', 'Limit: USD 200'] as const;
const amountsWithoutColon = ['Limit USD 100', 'Limit USD 200'] as const;
function officeCase(id: string, edited: boolean, amounts = amountsWithColon as readonly [string, string],
  {suffix = '', y = 744, signed = false, south = 'South office', firstPage = 1} = {}): TestCase {
  const offices = ['North office', south].map((title, i) => {
    const source = (page: number, value: number): OfficeSource => ({
      amount: [amounts[value], page, 769],
      title: [title + suffix, page, y],
      digits: ['100', '200'][value],
      signature: signed ? [`Approved by ${title}.`, page, 787] : undefined,
    });
    return {left: source(firstPage + i, i), right: source(firstPage + 1 - i, edited ? 1 - i : i)};
  });
  return {
    id,
    oldBody: [[A, firstPage, 722], [B, firstPage + 1, 62], [C, firstPage + 1, 77]],
    newBody: [[A, firstPage + 1, 62], [B, firstPage + 1, 77], [C, firstPage + 1, 92]],
    offices,
  };
}
const officesMove = officeCase('offices-move', false);
const officesEdit = officeCase('offices-edit', true);
const retainedCopy: TestCase = { id: 'retained-plus-copy', retainedCopy: 'after' };
const leadingCopy: TestCase = { id: 'retained-plus-copy-before', retainedCopy: 'before' };
const officeVariants = [
  ['colon', {suffix: ':', y: 744}],
  ['gap40', {suffix: '', y: 729}],
] as const;
const signedMove = officeCase('offices-move-no-colon-signed', false, amountsWithoutColon, {signed: true});
const signedEdit = officeCase('offices-edit-no-colon-signed', true, amountsWithoutColon, {signed: true});
const unsignedDiagnostic = officeCase('offices-edit-no-colon-unsigned', true, amountsWithoutColon);
const bulletin: TestCase = { ...footer, id: 'footer-bulletin',
  left: ['See safety bulletin.', 1, 392], pageNumbers: { x: 291.74, y: 774 } };
const centeredMove: TestCase = {
  ...officeCase('offices-move-centered', false, amountsWithoutColon, {signed: true}),
  pageNumbers: { x: 291.74, y: 754 },
};
const centeredEdit: TestCase = {
  ...officeCase('offices-edit-centered', true, amountsWithoutColon, {signed: true}),
  pageNumbers: centeredMove.pageNumbers,
};
const longSouth = 'South Regional Office for Aviation Operations, Maintenance Oversight and Commercial Insurance Administration';
const longOfficeCases = [false, true].flatMap(edited => {
  const sample = { ...officeCase(`offices-${edited ? 'edit' : 'move'}-long`, edited, amountsWithoutColon,
    {signed: true, south: longSouth}), requirePassageEvidence: true };
  return [sample, reversed(sample)];
});
const centerStatus: TestCase = {
  id: 'center-status', lookup: ['Inspection procedure.', 1], horizontalAlignment: {edge: 'center', x: 306},
  fixedEdits: [{left: ['Draft', 1, 132], right: ['Approved for issue', 1, 132]}],
};
const rightAmount: TestCase = {
  id: 'right-amount', lookup: ['Record retention.', 1], horizontalAlignment: {edge: 'right', x: 504},
  fixedEdits: [{left: ['Nil', 1, 132], right: ['USD 1,250,000', 1, 132]}],
};
const footerTotal: TestCase = {
  ...near, id: 'footer-total', lookup: ['Record retention.', 2],
  fixedEdits: [
    {left: ['See safety bulletin.', 1, 392]},
    ...[1, 2].map((p): FixedEdit => ({
      left: [`Page ${p} of 2`, p, 774], right: [`Page ${p} of 3`, p, 774],
      deleted: '2', inserted: '3',
    })),
    {right: ['Appendix.', 3, 142]},
    {right: ['Page 3 of 3', 3, 774]},
  ],
};
const sectionSwap: TestCase = {
  ...near, id: 'section-swap', bodyMoved: true, requirePassageEvidence: true,
  newBody: [[A, 2, 142], [B, 2, 157], [C, 2, 172]],
};
const listBudget: TestCase = {
  id: 'unchanged-list-budget', lookup: ['Record 182', 8],
  fixedEdits: [180, 181].map(n => ({
    left: [`Record ${n} requires inspection before dispatch`, 8, 52 + 30 * (n - 169)],
    right: [`Record ${n} requires inspection after dispatch`, 8, 52 + 30 * (n - 169)],
    deleted: 'before', inserted: 'after',
  })),
};
const refBulletin: TestCase = {
  ...bulletin, id: 'one-ref-bulletin', diagnostic: true,
};
const renewalNotices: FixedEdit[] = [
  {right: ['Renewal notice enclosed.', 1, 112]}, {right: ['Additional terms apply.', 1, 147]},
];
const valuePlacement: TestCase[] = [
  { id: 'value-down', lookup: ['Section 1. Coverage.', 1],
    fixedEdits: [{left: ['TBD', 1, 277], right: ['Approved', 1, 317]}, ...renewalNotices] },
  { id: 'value-next-page', lookup: ['Section 1. Coverage.', 1],
    fixedEdits: [{left: ['TBD', 1, 724], right: ['Approved', 2, 82]}, ...renewalNotices] },
];
const mixedLayouts: TestCase[] = [
  {...centerStatus, id: 'center-status-mixed'},
  {...rightAmount, id: 'right-amount-mixed'},
  {...sectionSwap, id: 'section-swap-note'},
];
const sectionSwapTitle: TestCase = {
  ...sectionSwap, id: 'section-swap-title', lookup: ['Record retention.', 2],
  fixedEdits: [{
    left: ['General administrative conditions.', 2, 360],
    right: ['Updated administrative conditions.', 1, 115],
    deleted: 'General', inserted: 'Updated',
  }],
};
const reversedHeading = 'South inspection.';
const firstFragment = 'Workers must report observed faults';
const lastFragment = 'to their supervisor.';
const headingCases: TestCase[] = ['cross-heading', 'pure-break', 'fixed-heading'].map(id => ({
  id,
  oldBody: [[firstFragment, 1, 677], [lastFragment, 2, id === 'fixed-heading' ? 182 : 77]],
  newBody: [[firstFragment + ' ' + lastFragment, 2, id === 'fixed-heading' ? 42 : 77]],
  headingOrder: {
    headings: [[reversedHeading, id === 'cross-heading' ? 1 : 2,
      id === 'cross-heading' ? 737 : id === 'fixed-heading' ? 112 : 187],
    [reversedHeading, 2, id === 'fixed-heading' ? 112 : 187]],
    conflict: id !== 'pure-break',
  },
}));
const localSourceFollowups: TestCase[] = [
  {...valuePlacement[0], id: 'value-down-appendix'},
  {...valuePlacement[0], id: 'value-down-footer', pageNumbers: {x: 291.74, y: 774}},
  {...centerStatus, id: 'center-status-shifted', fixedEdits: [
    {left: ['Draft', 1, 132], right: ['Approved for issue', 1, 167]},
    {right: ['Renewal notice enclosed.', 1, 37]},
  ]},
  {...centerStatus, id: 'center-status-first'},
  {...sectionSwapTitle, id: 'section-swap-edited-row', fixedEdits: [{
    left: ['Claims correspondence shall identify the responsible department.', 2, 420],
    right: ['Updated correspondence shall identify the responsible department.', 1, 175],
    deleted: 'Claims', inserted: 'Updated',
  }]},
];
const crossedHeading = (id: string, heading: TestCase['headingOrder'], first = firstFragment, tail = lastFragment): TestCase => ({
  id, headingOrder: heading,
  oldBody: [[firstFragment, 1, 677], [lastFragment, 2, 77]],
  newBody: [[first + ' ' + tail, 2, 77]],
  lookup: ['North inspection.', 1],
});
const colonHeading = 'Section: South inspection.';
const commonCondition = 'Standard underwriting conditions apply.';
const localAndOrderFollowups: TestCase[] = [
  crossedHeading('heading-colon', {headings: [[colonHeading, 1, 737], [colonHeading, 2, 187]], conflict: true}),
  crossedHeading('pure-colon', {headings: [[colonHeading, 2, 187], [colonHeading, 2, 187]], conflict: false}),
  {...footer, id: 'footer-left', pageNumbers: {x: 108, y: 774}, requirePassageEvidence: true},
  {...crossedHeading('word-cross', headingCases[0].headingOrder, 'Workers must report visible faults'),
    left: ['observed', 1, 677], right: ['visible', 2, 77]},
  {...crossedHeading('C2', {headings: [['South site inspection.', 1, 737], ['South area inspection.', 2, 187]], conflict: true}),
    fixedEdits: [{left: ['South site inspection.', 1, 737], right: ['South area inspection.', 2, 187],
      deleted: 'site', inserted: 'area'}]},
  {...crossedHeading('C3', headingCases[0].headingOrder, firstFragment, 'to their manager.'),
    left: ['supervisor', 2, 77], right: ['manager', 2, 77]},
  {...centerStatus, id: 'A5b', fixedEdits: [
    {left: ['Draft', 1, 180], right: ['Approved for issue', 1, 215]},
    {right: ['Renewal notice enclosed.', 1, 37]},
  ], retainedRows: [
    [[commonCondition, 1, 118], [commonCondition, 1, 153]],
    [[commonCondition, 1, 417], [commonCondition, 1, 452]],
  ]},
  {...valuePlacement[0], id: 'A6', fixedEdits: [
    {left: ['TBD', 1, 682], right: ['Approved', 1, 722]}, ...renewalNotices,
  ]},
  {...centerStatus, id: 'A7', fixedEdits: [
    {left: ['General Policy Schedule', 1, 58], right: ['Updated Policy Schedule', 1, 93],
      deleted: 'General', inserted: 'Updated'},
    {left: ['Draft', 1, 132], right: ['Approved for issue', 1, 167]},
    {right: ['Renewal notice enclosed.', 1, 37]},
  ]},
  {...valuePlacement[1], id: 'A8'},
  {...sectionSwap, id: 'B2'},
  {...sectionSwap, id: 'B3b', lookup: ['Record retention.', 2], fixedEdits: [
    {left: ['Claims correspondence shall identify the responsible department.', 2, 400],
      right: ['Updated correspondence shall identify the responsible department.', 1, 155],
      deleted: 'Claims', inserted: 'Updated'},
    {left: ['Keep the interim administrative notice on file.', 2, 440]},
    {left: ['Annual reports shall list all outstanding administrative reviews.', 2, 480],
      right: ['Quarterly reports shall list all outstanding administrative reviews.', 1, 195],
      deleted: 'Annual', inserted: 'Quarterly'},
  ]},
];
const interiorControls: TestCase[] = [
  {id: 'interior-edit-and-move', move: true, insert: true, y: 702},
  {id: 'interior-move-only', move: true, insert: false, y: 702},
  {id: 'interior-edit-only', move: false, insert: true, y: 702},
  {id: 'edge-move-only', move: true, insert: false, y: 737},
].map(({id, move, insert, y}) => ({
  id, lookup: ['North inspection.', 1],
  oldBody: [[firstFragment, 1, 677], ['to their supervisor and retain records.', 2, 77]],
  newBody: [
    [firstFragment + (insert ? ' immediately' : '') + (move ? ' to their' : ''), 1, 677],
    [(move ? '' : 'to their ') + 'supervisor and retain records.', 2, 77],
  ],
  right: insert ? ['immediately', 1, 677] : undefined,
  headingOrder: {headings: [[reversedHeading, 1, y], [reversedHeading, 1, y]], conflict: move,
    crossedWords: move ? [['to their', 2, 77], ['to their', 1, 677]] : undefined},
}));
const distantHeading = 'Section 2: Southern facility inspection requirements.';
const foldedLine = 'Section 1. Coverage applies to all scheduled commercial aviation';
const foldedContinuation = 'operations conducted within the approved regional territory.';
const nextFollowups: TestCase[] = [
  ...interiorControls,
  {...valuePlacement[1], id: 'short-A8', lookup: ['I.', 1]},
  crossedHeading('R9-2', {headings: [[distantHeading, 1, 737], [distantHeading, 2, 282]], conflict: true}),
  {...centerStatus, id: 'R9-4', lookup: [foldedContinuation, 1],
    retainedRows: [[[foldedLine, 1, 172], [foldedLine, 1, 212]]],
    fixedEdits: [
      {left: ['Draft', 1, 242], right: ['Approved for issue', 1, 282]},
      {right: ['Renewal notice enclosed.', 1, 82]}, {right: ['Additional terms apply.', 1, 107]},
    ]},
  {...rightAmount, id: 'R9-5', lookup: ['Deductible schedule.', 1],
    fixedEdits: [{left: ['Nil', 1, 724], right: ['USD 1,250,000', 2, 82]}, ...renewalNotices]},
  {...sectionSwap, id: 'R9-6', newBody: [[A, 2, 132], [B, 2, 147], [C, 2, 162]]},
];
const coverDiagnostics: TestCase[] = [
  {id: 'footer-cover-offset', sequence: [null, 1, 2]},
  {id: 'footer-cover-counted', sequence: [null, 2, 3]},
].map(({id, sequence}) => ({
  ...footer, id, pageNumbers: {x: 108, y: 774, sequence}, requirePassageEvidence: true,
  oldBody: footer.oldBody!.map(([text, p, y]) => [text, p + 1, y]),
  newBody: footer.newBody!.map(([text, p, y]) => [text, p + 1, y]),
}));
function headingPosition(id: string, oldBody: Source[], newBody: Source[],
  headings: [Source, Source], conflict = true): TestCase {
  return {id, oldBody, newBody, headingOrder: {headings, conflict}};
}
const coverageHeading = 'Section 1. Coverage.';
const numberedCross = headingPosition('numbered-cross',
  [[firstFragment, 1, 670], [lastFragment, 2, 105]], [[firstFragment + ' ' + lastFragment, 1, 670]],
  [[coverageHeading, 1, 774], [coverageHeading, 1, 774]]);
const indentCross = headingPosition('indent-cross',
  [[firstFragment, 1, 660], [lastFragment, 2, 105]], [[firstFragment + ' ' + lastFragment, 2, 105]],
  [[reversedHeading, 1, 730], [reversedHeading, 2, 240]]);
const roleFollowups: TestCase[] = [
  numberedCross, indentCross,
  {...footer, id: 'R10-1', requirePassageEvidence: true,
    runningHeader: {text: 'Workshop handbook', x: 108, y: 22}},
  {...sectionSwap, id: 'R10-3', newBody: [[A, 2, 132], [B, 2, 147], [C, 2, 162]],
    lookup: ['Record retention.', 2], fixedEdits: [{left: ['Keep signed inspection logs on site.', 2, 187]}]},
  {...nextFollowups.find(s => s.id === 'R9-5')!, id: 'R10-4'},
];
const roleDiagnostics: TestCase[] = [
  {...numberedCross, id: 'number-gap'},
  {...numberedCross, id: 'numbered-with-folio', pageNumbers: {x: 291.74, y: 830}},
  {...indentCross, id: 'aligned-cross'},
  {...indentCross, id: 'indent-pure',
    headingOrder: {headings: [[reversedHeading, 2, 240], [reversedHeading, 2, 240]], conflict: false}},
  {...indentCross, id: 'other-column',
    headingOrder: {...indentCross.headingOrder!, conflict: false}},
  headingPosition('R10-2b', [[firstFragment, 1, 677], [lastFragment, 2, 77]],
    [[firstFragment + ' ' + lastFragment, 1, 677]], [[coverageHeading, 1, 737], [coverageHeading, 1, 737]]),
  crossedHeading('R10-5b', headingCases[0].headingOrder),
];
const fontAndCopyFollowups: TestCase[] = [
  {...indentCross, id: 'font-cross', headingFontSize: 12},
  {id: 'copy-after', retainedCopy: {placement: 'after', retainedY: 45, copyY: 195}},
  {id: 'copy-before', retainedCopy: {placement: 'before', retainedY: 45, copyY: 15}},
  {...footer, id: 'footer-below', pageNumbers: {x: 108, y: 774},
    runningHeader: {text: 'File copy.', x: 430, y: 785}, requirePassageEvidence: true},
];
const isolationDiagnostics: TestCase[] = [
  {...indentCross, id: 'font-pure', headingFontSize: 12,
    headingOrder: {headings: [[reversedHeading, 2, 240], [reversedHeading, 2, 240]], conflict: false}},
  {...indentCross, id: 'font-note', headingFontSize: 12,
    headingOrder: {...indentCross.headingOrder!, conflict: false}},
  {...footer, id: 'footer-above', pageNumbers: {x: 108, y: 774},
    runningHeader: {text: 'File copy.', x: 430, y: 760}, requirePassageEvidence: true},
  {id: 'copy-none', requirePassageEvidence: true,
    oldBody: [[firstFragment, 1, 790], [lastFragment, 2, 75]],
    newBody: [[firstFragment, 2, 45], [lastFragment, 2, 75]]},
  {id: 'copy-tight', retainedCopy: {placement: 'after', retainedY: 60, copyY: 195}},
];
const wrappedHeadingFollowups: TestCase[] = [
  {
    id: 'wrap-cross', lookup: ['North inspection.', 1],
    oldBody: [[firstFragment, 1, 635], [lastFragment, 2, 105]],
    newBody: [[`${firstFragment} ${lastFragment}`, 2, 105]],
    headingOrder: {
      headings: [[['South', 1, 710], ['inspection.', 1, 740]], [reversedHeading, 2, 240]],
      conflict: true,
    },
  },
  {
    id: 'wrap-pure', lookup: ['North inspection.', 1],
    oldBody: [[firstFragment, 1, 635], [lastFragment, 2, 105]],
    newBody: [[`${firstFragment} ${lastFragment}`, 2, 105]],
    headingOrder: {
      headings: [[['South', 2, 220], ['inspection.', 2, 250]], [reversedHeading, 2, 240]],
      conflict: false,
    },
  },
];
const wrappedHeadingDiagnostic: TestCase = {
  ...wrappedHeadingFollowups[0],
  id: 'tight-cross',
  headingOrder: {
    headings: [[['South', 1, 710], ['inspection.', 1, 725]], [reversedHeading, 2, 240]],
    conflict: true,
  },
};
const firstOnlyFooter: TestCase = {
  id: 'first-only', lookup: ['North inspection.', 1], requirePassageEvidence: true,
  oldBody: [[firstFragment, 1, 635], [lastFragment, 2, 105]],
  newBody: [[`${firstFragment} ${lastFragment}`, 2, 105]],
  reflowedFooters: [
    [[['Page 1', 1, 770], ['of 2', 1, 800]], [['Page 1 of 2', 1, 770]]],
    [[['Page 2', 2, 770], ['of 2', 2, 800]], [['Page 2', 2, 770], ['of 2', 2, 800]]],
  ],
};
const bothPagesFooterDiagnostic: TestCase = {
  ...firstOnlyFooter, id: 'both-pages',
  reflowedFooters: [
    [[['Page 1', 1, 770], ['of 2', 1, 800]], [['Page 1 of 2', 1, 770]]],
    [[['Page 2', 2, 770], ['of 2', 2, 800]], [['Page 2 of 2', 2, 770]]],
  ],
};
function scheduleHeadingCase(id: string, suffix: string): TestCase {
  const secondLine = `Coverage under Schedule ${suffix}`;
  return {
    id, lookup: ['North inspection.', 1],
    oldBody: [[firstFragment, 1, 635], [lastFragment, 2, 105]],
    newBody: [[`${firstFragment} ${lastFragment}`, 1, 635]],
    headingOrder: {
      headings: [[['Section 1.', 1, 770], [secondLine, 1, 800]], [`Section 1. ${secondLine}`, 1, 770]],
      conflict: true,
    },
  };
}
const scheduleSevenHeading = scheduleHeadingCase('schedule-7', '7');
const scheduleAHeadingDiagnostic = scheduleHeadingCase('schedule-A', 'A');
const shortOrderNote = 'Keep a signed copy.';
const longOrderNote = 'Keep all original inspection records with the signed policy and give a copy to the issuing office for review.';
function paragraphOrderCase(id: string, note: string, crossed: boolean): TestCase {
  return {
    id,
    oldBody: [[firstFragment, 1, 790], [lastFragment, 2, 65]],
    newBody: [[`${firstFragment} ${lastFragment}`, 2, 65]],
    paragraphOrder: {
      notes: [[note, crossed ? 2 : 1, crossed ? 590 : 95], [note, 1, 95]],
      crossed,
    },
  };
}
function headingOutdentCase(id: string, crossed: boolean): TestCase {
  return {
    id, lookup: ['North inspection.', 1],
    oldBody: [[firstFragment, 1, 660], [lastFragment, 2, 105]],
    newBody: [[`${firstFragment} ${lastFragment}`, 2, 105]],
    headingOrder: {
      headings: [['South inspection.', crossed ? 1 : 2, crossed ? 730 : 240], ['South inspection.', 2, 240]],
      conflict: crossed,
    },
  };
}
const paragraphLong = paragraphOrderCase('paragraph-long', longOrderNote, true);
const heading41 = headingOutdentCase('heading-41', true);
const orderControlDiagnostics: TestCase[] = [
  paragraphOrderCase('paragraph-short', shortOrderNote, true),
  paragraphOrderCase('paragraph-pure', longOrderNote, false),
  headingOutdentCase('heading-40', true),
  headingOutdentCase('heading-41-pure', false),
];
const riskClauses: readonly Source[] = [
  ['Risk 1 covers scheduled inspections.', 1, 282],
  ['Risk 1 excludes unscheduled repairs.', 1, 312],
];
function footerCapCase(id: string, capitalFooterRows: readonly number[]): TestCase {
  return { ...near, id, footers: 3, capitalFooterRows, requirePassageEvidence: true };
}
function bodyConnectedCase(id: string): TestCase {
  return {
    id, lookup: ['North inspection.', 1],
    oldBody: [[firstFragment, 1, 252], [lastFragment, 2, 40]],
    newBody: [[`${firstFragment} ${lastFragment}`, 1, 252]],
    headingOrder: { headings: [riskClauses, riskClauses], conflict: true },
  };
}
const footerFirstCap = footerCapCase('footer-first-cap', [1]);
const bodyConnected = bodyConnectedCase('body-connected');
const marginRoleDiagnostics: TestCase[] = [
  footerCapCase('footer-all-cap', [1, 2, 3]),
  bodyConnectedCase('body-separated'),
];
function footerDotCase(id: string, dottedFooterRows: readonly number[]): TestCase {
  return { ...near, id, footers: 3, dottedFooterRows, requirePassageEvidence: true };
}
function edgeClauseCase(id: string, clauses: readonly [string, string], folioCheck?: { x?: number; y: number }): TestCase {
  const sources: readonly Source[] = [
    [`Risk 1 ${clauses[0]}`, 1, 760],
    [`Risk 1 ${clauses[1]}`, 1, 790],
  ];
  return {
    id, lookup: ['North inspection.', 1],
    oldBody: [[firstFragment, 1, 635], [lastFragment, 2, 105]],
    newBody: [[`${firstFragment} ${lastFragment}`, 1, 635]],
    headingOrder: { headings: [sources, sources], conflict: true },
    folioCheck,
  };
}
const footerDot = footerDotCase('footer-dot', [1]);
const folioLeft = edgeClauseCase('folio-left', ['covers Schedule A', 'excludes Schedule B'], { x: 108, y: 820 });
const footerCaseEditDiagnostic: TestCase = {
  ...near, id: 'footer-case-edit', requirePassageEvidence: true,
  fixedEdits: [1, 2].map(page => ({
    left: [`Page ${page} archive marker 1`, page, 726] as Source,
    right: [`Page ${page} Archive marker 1`, page, 726] as Source,
    deleted: 'archive', inserted: 'Archive',
  })),
};
const relocatedFooterDiagnostic: TestCase = {
  id: 'relocated-footer',
  oldBody: [[firstFragment, 1, 635], [lastFragment, 2, 105]],
  newBody: [[`${firstFragment} ${lastFragment}`, 3, 260]],
  retainedRows: [
    [['Page 3 archive printed copy', 3, 800], ['Page 3 archive printed copy', 3, 800]],
  ],
  paragraphOrder: {
    notes: [['Page 2 archive printed copy', 2, 800], ['Page 2 archive printed copy', 2, 800]],
    crossed: false,
    noteX: 75,
    anchorPages: [[1, 2], [3, 3]],
  },
};
const edgeRepeatBodyDiagnostic: TestCase = {
  id: 'edge-repeat-body', lookup: ['North inspection.', 1],
  oldBody: [[firstFragment, 1, 635], [lastFragment, 2, 105]],
  newBody: [[`${firstFragment} ${lastFragment}`, 1, 635]],
  retainedRows: [
    [['South inspection.', 2, 750], ['South inspection.', 2, 750]],
    [['South supervisor signs the log.', 2, 810], ['South supervisor signs the log.', 2, 810]],
  ],
  headingOrder: {
    headings: [[['Original logs remain on site.', 1, 780]], [['Original logs remain on site.', 1, 780]]],
    conflict: true,
  },
};
function pageScheduleControlCase(
  id: string,
  lookupTitle: string,
  clauseTexts: readonly [string, string],
  secondY = 790,
): TestCase {
  const sources: readonly Source[] = [
    [clauseTexts[0], 1, 760],
    [clauseTexts[1], 1, secondY],
  ];
  return {
    id, lookup: [lookupTitle, 1],
    oldBody: [[firstFragment, 1, 635], [lastFragment, 2, 105]],
    newBody: [[`${firstFragment} ${lastFragment}`, 1, 635]],
    headingOrder: { headings: [sources, sources], conflict: true },
  };
}
function repeatAboveFolioCase(id: string, folioCheck: { x?: number; y: number }): TestCase {
  return {
    id, lookup: ['North inspection.', 1],
    oldBody: [[firstFragment, 1, 750], [lastFragment, 2, 105]],
    newBody: [[`${firstFragment} ${lastFragment}`, 1, 750]],
    folioCheck,
    headingOrder: {
      headings: [[['Original logs remain on site.', 1, 780]], [['Original logs remain on site.', 1, 780]]],
      conflict: true,
    },
  };
}
const edgeEvidenceDiagnostics: TestCase[] = [
  edgeClauseCase('folio-center', ['covers Schedule A', 'excludes Schedule B'], { y: 820 }),
  footerDotCase('footer-all-dots', [1, 2, 3]),
  edgeClauseCase('near-sentences', ['covers scheduled inspections.', 'excludes unscheduled repairs.']),
  footerCaseEditDiagnostic,
  relocatedFooterDiagnostic,
  edgeRepeatBodyDiagnostic,
  pageScheduleControlCase('page-clauses', 'North inspection.', ['Page 1 covers Schedule 1.', 'Page 1 covers Schedule 2.']),
  pageScheduleControlCase('page-bound', 'Page 1 coverage conditions.', ['Page 1 covers Schedule 1.', 'Page 1 covers Schedule 2.']),
  pageScheduleControlCase('see-page', 'North inspection.', ['See Page 1 for Schedule 1.', 'See Page 1 for Schedule 2.']),
  repeatAboveFolioCase('repeat-center', { y: 810 }),
  repeatAboveFolioCase('repeat-left', { x: 108, y: 810 }),
];
const stampX90Controls: TestCase[] = [
  pageScheduleControlCase('stamp-x90-8pt', 'North inspection.', ['Page 1 covers Schedule 1.', 'Page 1 covers Schedule 2.']),
  pageScheduleControlCase('stamp-x90-12pt', 'North inspection.', ['Page 1 covers Schedule 1.', 'Page 1 covers Schedule 2.']),
  pageScheduleControlCase('order-68-8', 'North inspection.', ['Page 1 covers Schedule 1.', 'Page 1 covers Schedule 2.']),
  pageScheduleControlCase('order-67-8', 'North inspection.', ['Page 1 covers Schedule 1.', 'Page 1 covers Schedule 2.']),
  {
    ...officeCase('office-edit-eight-nine', true, amountsWithoutColon, { signed: true }),
    pageNumbers: { centerX: 306, y: 754, sequence: [8, 9] },
  },
  {
    ...officeCase('office-edit-nine-ten', true, amountsWithoutColon, { signed: true }),
    pageNumbers: { centerX: 306, y: 754, sequence: [9, 10] },
  },
  {
    ...officeCase('office-edit-nine-ten-left', true, amountsWithoutColon, { signed: true }),
    pageNumbers: { x: 291.741, y: 754, sequence: [9, 10] },
  },
  {
    ...officeCase('office-edit-full-nine-ten', true, amountsWithoutColon, { signed: true, firstPage: 9 }),
    pageNumbers: { centerX: 306, y: 754 },
  },
  {
    ...officeCase('office-move-full-nine-ten', false, amountsWithoutColon, { signed: true, firstPage: 9 }),
    pageNumbers: { centerX: 306, y: 754 },
  },
  {
    id: 'fixed-footer-clear-45-folio',
    oldBody: body('old', 120),
    newBody: body('new', 120),
    footers: 3,
    footerX: 45,
    footerHasFolio: true,
  },
  {
    id: 'fixed-footer-clear-75-folio',
    oldBody: body('old', 120),
    newBody: body('new', 120),
    footers: 3,
    footerX: 75,
    footerHasFolio: true,
  },
  {
    id: 'footer-plain',
    oldBody: body('old', 120),
    newBody: body('new', 120),
    footers: 3,
    footerX: 75,
    footerHasFolio: true,
    requirePassageEvidence: true,
  },
  {
    id: 'footer-both',
    oldBody: body('old', 120),
    newBody: body('new', 120),
    footers: 3,
    footerX: 75,
    footerHasFolio: true,
    dottedFooterRows: [1],
    requirePassageEvidence: true,
  },
  pageScheduleControlCase('clause-plain-no-folio', 'North inspection.', ['Page 1 covers Schedule 1', 'Page 1 covers Schedule 2']),
  {
    ...pageScheduleControlCase('clause-dot-folio', 'North inspection.', ['Page 1 covers Schedule 1.', 'Page 1 covers Schedule 2.']),
    folioCheck: { x: 75, y: 820 },
  },
  {
    ...pageScheduleControlCase('clause-plain-folio', 'North inspection.', ['Page 1 covers Schedule 1', 'Page 1 covers Schedule 2']),
    folioCheck: { x: 75, y: 820 },
  },
  {
    ...officeCase('office-99-100', true, amountsWithoutColon, { signed: true }),
    pageNumbers: { centerX: 306, y: 754, sequence: [99, 100] },
  },
  {
    ...pageScheduleControlCase('clauses-folio-798', 'North inspection.', ['Page 1 covers Schedule 1.', 'Page 1 covers Schedule 2.'], 778),
    folioCheck: { x: 75, y: 798 },
  },
  {
    ...pageScheduleControlCase('clauses-folio-799', 'North inspection.', ['Page 1 covers Schedule 1.', 'Page 1 covers Schedule 2.'], 778),
    folioCheck: { x: 75, y: 799 },
  },
  pageScheduleControlCase('clauses-without-folio', 'North inspection.', ['Page 1 covers Schedule 1.', 'Page 1 covers Schedule 2.'], 778),
  {
    ...pageScheduleControlCase('clauses-registered-spacing', 'North inspection.', ['Page 1 covers Schedule 1.', 'Page 1 covers Schedule 2.'], 790),
    folioCheck: { x: 75, y: 820 },
  },
  {
    id: 'footer-folio-782',
    oldBody: body('old', 120),
    newBody: body('new', 120),
    footers: 3,
    footerX: 75,
    footerHasFolio: true,
    footerFolioY: 782,
    dottedFooterRows: [1],
    requirePassageEvidence: true,
  },
  {
    id: 'footer-folio-783',
    oldBody: body('old', 120),
    newBody: body('new', 120),
    footers: 3,
    footerX: 75,
    footerHasFolio: true,
    footerFolioY: 783,
    dottedFooterRows: [1],
    requirePassageEvidence: true,
  },
];
export const cases: TestCase[] = [
  near, footer, reversed(footer),
  { ...near, id: 'one-wide', oldBody: body('old', 130) },
  { ...near, id: 'one-header' },
  { ...near, id: 'one-ref', left: ['QA-730', 1, 756], right: ['QA-731', 1, 756] },
  { ...near, id: 'margin-deletion', left: ['except during maintenance', 1, 764] },
  edit, editFooter, reversed(editFooter),
  { ...edit, id: 'north-south' },
  both, reversed(both), deletion, reversed(deletion),
  { id: 'ambiguous', ambiguous: true },
  officesMove, reversed(officesMove), officesEdit, reversed(officesEdit),
  retainedCopy, reversed(retainedCopy),
  { ...near, id: 'three-footers', footers: 3 },
  { ...near, id: 'four-footers', footers: 4 },
  {
    ...near, id: 'sentence-end', left: ['supervisor', 2, 77], right: ['manager', 2, 92],
    newBody: [[A, 2, 62], [B, 2, 77], ['to the designated manager.', 2, 92]],
  },
  ...officeVariants.flatMap(([variant, layout]) => {
    const move = officeCase(`offices-move-${variant}`, false, amountsWithColon, layout);
    const edit = officeCase(`offices-edit-${variant}`, true, amountsWithColon, layout);
    return [move, reversed(move), edit, reversed(edit)];
  }),
  leadingCopy, reversed(leadingCopy),
  signedMove, reversed(signedMove), signedEdit, reversed(signedEdit),
  bulletin, reversed(bulletin),
  centeredMove, reversed(centeredMove), centeredEdit, reversed(centeredEdit),
  ...longOfficeCases,
  ...[centerStatus, rightAmount, footerTotal, sectionSwap, listBudget]
    .flatMap(sample => [sample, reversed(sample)]),
  ...[...mixedLayouts, ...valuePlacement, sectionSwapTitle].flatMap(sample => [sample, reversed(sample)]),
  ...[...headingCases.slice(0, 2), ...localSourceFollowups].flatMap(sample => [sample, reversed(sample)]),
  ...localAndOrderFollowups.flatMap(sample => [sample, reversed(sample)]),
  ...nextFollowups.flatMap(sample => [sample, reversed(sample)]),
  ...roleFollowups.flatMap(sample => [sample, reversed(sample)]),
  ...fontAndCopyFollowups.flatMap(sample => [sample, reversed(sample)]),
  ...wrappedHeadingFollowups.flatMap(sample => [sample, reversed(sample)]),
  firstOnlyFooter, reversed(firstOnlyFooter),
  scheduleSevenHeading, reversed(scheduleSevenHeading),
  paragraphLong, reversed(paragraphLong),
  heading41, reversed(heading41),
  footerFirstCap, reversed(footerFirstCap),
  bodyConnected, reversed(bodyConnected),
  footerDot, reversed(footerDot),
  folioLeft, reversed(folioLeft),
  ...formalLayouts.flatMap(id => [{id}, reversed({id})]),
];

export async function extractSources(paths: string[], sample: TestCase): Promise<[DocInput, DocInput]> {
  checkMarkerRendering(sample.id, paths);
  const docs: [DocInput, DocInput] = await Promise.all([
    extractPdf(readFileSync(paths[0])),
    extractPdf(readFileSync(paths[1])),
  ]);
  if (sample.offices) {
    for (const [index, side] of (['left', 'right'] as const).entries()) {
      for (const record of sample.offices) {
        const { title, amount, signature }: OfficeSource = record[side];
        const sources: Source[] = signature ? [title, amount, signature] : [title, amount];
        for (const [expected, pageNumber, y] of sources) {
          const page = docs[index].pages[pageNumber - 1];
          const chars = new Map(page.chars.map(ch => [ch.id, ch.text]));
          const lines = page.lines.filter(line => line.baseline[0] === 45 && line.baseline[1] === y);
          assert.deepEqual(lines.map(line => line.charIds.map(id => chars.get(id)).join('')), [expected],
            `Authored source on ${side} p. ${pageNumber} at y=${y}`);
        }
      }
    }
  }
  if (sample.headingFontSize && sample.headingOrder) {
    for (const [index, heading] of sample.headingOrder.headings.entries()) {
      const [expected, pageNumber, y] = (Array.isArray(heading[0]) ? heading[0] : heading) as Source;
      const page = docs[index].pages[pageNumber - 1];
      const chars = new Map(page.chars.map(ch => [ch.id, ch]));
      const lines = page.lines.filter(line => line.baseline[1] === y);
      assert.deepEqual(lines.map(line => line.charIds.map(id => chars.get(id)?.text).join('')), [expected]);
      assert.equal(chars.get(lines[0].charIds[0])?.size, sample.headingFontSize);
    }
  }
  if (!sample.footers) return docs;
  const caps = new Set(sample.capitalFooterRows ?? []);
  const dots = new Set(sample.dottedFooterRows ?? []);
  const fx = sample.footerX ?? 45;
  for (const doc of docs) {
    for (const [index, page] of doc.pages.entries()) {
      const markers = page.lines.filter(line => line.baseline[0] === fx);
      const chars = new Map(page.chars.map(ch => [ch.id, ch.text]));
      const expectedRows: [number, string][] = Array.from({length: sample.footers}, (_, i) => [
        726 + 18 * i,
        `Page ${index + 1} ${caps.has(i + 1) ? 'Archive' : 'archive'} marker ${i + 1}${dots.has(i + 1) ? '.' : ''}`,
      ]);
      if (sample.footerHasFolio) {
        expectedRows.push([sample.footerFolioY ?? 780, `Page ${index + 1} of ${doc.pages.length}`]);
      }
      assert.equal(markers.length, expectedRows.length, `Page ${index + 1}`);
      assert.deepEqual(
        markers.map(line => [line.baseline[1], line.charIds.map(id => chars.get(id)).join('')]),
        expectedRows,
      );
    }
  }
  return docs;
}

function assertSource(loc: SourceLocation, [text, page, y]: Source, trimSeparators = false) {
  assert.equal(trimSeparators ? loc.text.trim() : loc.text, text);
  assert.equal(loc.pageIndex, page - 1);
  assert.ok(loc.rawRange[1] > loc.rawRange[0] && loc.charIds.length && loc.quads.length);
  for (const q of loc.quads) {
    assert.ok(Math.min(q[1], q[3], q[5], q[7]) < y && Math.max(q[1], q[3], q[5], q[7]) > y,
      `${text} does not intersect authored baseline y=${y}`);
  }
}

async function returnToItem(page: Page, item: ReturnType<Page['locator']>) {
  const back = page.getByRole('button', { name: 'Return to selected change' });
  await expect(back).toBeVisible();
  await back.click();
  await expect(item).toBeFocused();
  await expect(item).toHaveClass(/selected/);
}

async function inspectPageNumbers(page: Page, result: CompareResultV2, docs: [DocInput, DocInput],
  position: NonNullable<TestCase['pageNumbers']>) {
  const sequence = position.sequence ?? docs[0].pages.map((_, i) => i + 1);
  const glyphs = docs.map(doc => doc.pages.map((pdfPage, i) => {
    const charsById = new Map(pdfPage.chars.map(char => [char.id, char]));
    const matches = pdfPage.lines.filter(line => {
      if (line.baseline[1] !== position.y) return false;
      if (position.x !== undefined) return Math.abs(line.baseline[0] - position.x) < 0.01;
      if (position.centerX !== undefined && line.charIds.length > 0) {
        const left = charsById.get(line.charIds[0])!.quad[0];
        const right = charsById.get(line.charIds.at(-1)!)!.quad[2];
        return Math.abs((left + right) / 2 - position.centerX) < 0.05;
      }
      return false;
    });
    if (sequence[i] === null) {
      assert.equal(matches.length, 0, `Unnumbered source page ${i + 1}`);
      return new Set<string>();
    }
    assert.equal(matches.length, 1, `Printed page number on source page ${i + 1}`);
    assert.equal(matches[0].charIds.map(id => charsById.get(id)!.text).join(''), `Page ${sequence[i]}`);
    return new Set(matches[0].charIds);
  }));
  const touchesPrintedNumber = (loc: SourceLocation) =>
    loc.charIds.some(id => glyphs[loc.side === 'left' ? 0 : 1][loc.pageIndex]?.has(id));
  const edits = result.differences.filter(d => d.textOps.some(op =>
    op.kind !== 'equal' && [...op.left, ...op.right].some(touchesPrintedNumber)));
  const visible = await page.locator('.cards .card').evaluateAll(nodes =>
    nodes.map(node => node.getAttribute('data-change-id')));
  assert.equal(edits.length, 0, JSON.stringify(edits.map(d => ({
    old: d.oldText, revised: d.newText, visible: visible.includes(d.id),
  }))));
  assert.ok(!result.unresolved.some(u => [...u.left, ...u.right].some(touchesPrintedNumber)),
    'Printed page numbers were left unresolved');
  // Inspect these independent page locations without one pane following
  // the other pane's scroll position.
  await page.getByRole('checkbox', {name: 'Synchronized scrolling'}).uncheck();
  const sampleIndices = sequence.length > 4
    ? [0, sequence.length - 2, sequence.length - 1]
    : sequence.map((_, idx) => idx);
  for (const i of sampleIndices) {
    const printed = sequence[i];
    if (printed === null || printed === undefined) continue;
    const pageNumber = i + 1;
    await page.getByLabel('Search source text').fill(`Page ${printed}`);
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    for (const [side, label] of [[0, 'Baseline'], [1, 'Revised']] as const) {
      await page.getByRole('button', { name: `${label} P${pageNumber} · Page ${printed}`, exact: true }).click();
      const polys = page.locator('.document').nth(side)
        .locator(`[data-page-index="${pageNumber - 1}"] polygon`);
      const glyph = polys.first();
      await expect(glyph).toBeInViewport();
      const points = (await glyph.getAttribute('points'))!.split(/[ ,]+/).map(Number);
      if (position.x !== undefined) {
        assert.ok(Math.abs(points[0] - position.x) < 0.01);
      } else if (position.centerX !== undefined) {
        const lastPoints = (await polys.last().getAttribute('points'))!.split(/[ ,]+/).map(Number);
        assert.ok(Math.abs((points[0] + lastPoints[2]) / 2 - position.centerX) < 0.05);
      }
      assert.ok(Math.min(points[1], points[3], points[5], points[7]) < position.y
        && Math.max(points[1], points[3], points[5], points[7]) > position.y);
    }
  }
}

export async function inspect(page: Page, result: CompareResultV2, docs: [DocInput, DocInput], sample: TestCase, key: string, outputDir = output) {
  if (outputDir && outputDir !== output) {
    output = outputDir;
    mkdirSync(output, { recursive: true });
  }
  assert.deepEqual(result.extractionSnapshotHashes, docs.map(doc => snapshotDigest(doc)));
  const exportedLocations = [
    ...result.differences.flatMap(d => [...d.left, ...d.right, ...d.textOps.flatMap(op => [...op.left, ...op.right])]),
    ...result.unresolved.flatMap(u => [...u.left, ...u.right]),
    ...result.alignment.flatMap(a => a.passage ? [...a.passage.left, ...a.passage.right] : []),
  ];
  for (const loc of exportedLocations) assert.ok(resolveLocation(loc, docs), `Unverified source ${loc.text}`);
  for (const [old, revised] of sample.retainedRows ?? []) {
    for (const [index, [text, pageNumber, y]] of [old, revised].entries()) {
      const pdfPage = docs[index].pages[pageNumber - 1];
      const chars = new Map(pdfPage.chars.map(char => [char.id, char.text]));
      const lines = pdfPage.lines.filter(line => line.baseline[1] === y);
      assert.deepEqual(lines.map(line => line.charIds.map(id => chars.get(id)).join('')), [text]);
    }
    assert.ok(result.alignment.some(a => a.leftPage === old[1] - 1 && a.leftY === old[2]
      && a.rightPage === revised[1] - 1 && a.rightY === revised[2]), `Unpaired retained row at y=${old[2]}`);
  }
  const changes = result.differences.filter(d => d.textOps.some(op => op.kind !== 'equal' && op.text.trim()));
  if (sample.pageNumbers && sample.headingOrder) await inspectPageNumbers(page, result, docs, sample.pageNumbers);
  if (sample.headingOrder) return inspectHeadingOrder(page, result, changes, sample, key);
  if (sample.paragraphOrder) return inspectParagraphOrder(page, result, changes, sample, key);
  if (sample.runningHeader) {
    const {text, x, y} = sample.runningHeader;
    assert.deepEqual(result.unresolved, [], 'A fixed header must not obstruct the passage correspondence');
    await page.getByRole('checkbox', {name: 'Synchronized scrolling'}).uncheck();
    await page.getByLabel('Search source text').fill(text);
    await page.getByRole('button', {name: 'Search', exact: true}).click();
    for (const [i, label] of [[0, 'Baseline'], [1, 'Revised']] as const) {
      for (let p = 1; p <= docs[i].pages.length; p++) {
        await page.getByRole('button', {name: `${label} P${p} · ${text}`, exact: true}).click();
        const glyph = page.locator('.document').nth(i)
          .locator(`[data-ready-page="${p - 1}"] polygon`).first();
        await expect(glyph).toBeInViewport();
        const points = (await glyph.getAttribute('points'))!.split(/[ ,]+/).map(Number);
        assert.equal(points[0], x);
        assert.ok(Math.min(points[1], points[3], points[5], points[7]) < y &&
          Math.max(points[1], points[3], points[5], points[7]) > y);
        await page.screenshot({path: join(output, `${key}-header-${i}-${p}.png`)});
      }
    }
  }
  if (sample.reflowedFooters) {
    assert.deepEqual(result.unresolved, [], 'Reflowed running footer must not trigger a body order conflict');
    await page.getByRole('checkbox', {name: 'Synchronized scrolling'}).uncheck();
    for (const [pageIdx, [leftSources, rightSources]] of sample.reflowedFooters.entries()) {
      if (leftSources.length === rightSources.length) continue;
      const joinedFooter = `Page ${pageIdx + 1} of 2`;
      const footerPair = result.differences.find(d => !d.hasTextChange &&
        d.oldText === joinedFooter && d.newText === joinedFooter);
      assert.ok(footerPair, `Missing Page ${pageIdx + 1} reflowed footer correspondence`);
      leftSources.forEach((src, i) => assertSource(footerPair.left[i], src));
      rightSources.forEach((src, i) => assertSource(footerPair.right[i], src));
      const footerCard = page.locator(`[data-change-id="${footerPair.id}"]`);
      await footerCard.getByRole('button', {name: 'View both sources', exact: true}).click();
      for (const [i, side] of [[0, 'left'], [1, 'right']] as const) {
        const loc = footerPair[side][0];
        const polygon = page.locator('.document').nth(i)
          .locator(`[data-ready-page="${loc.pageIndex}"] polygon.highlight-location`).first();
        await expect(polygon).toBeInViewport();
      }
    }
    await page.getByLabel('Search source text').fill('Page 2');
    await page.getByRole('button', {name: 'Search', exact: true}).click();
    for (const [i, label] of [[0, 'Baseline'], [1, 'Revised']] as const) {
      await page.getByRole('button', {name: `${label} P2 · Page 2`, exact: true}).click();
      const glyph = page.locator('.document').nth(i).locator('[data-ready-page="1"] polygon').first();
      await expect(glyph).toBeInViewport();
      const points = (await glyph.getAttribute('points'))!.split(/[ ,]+/).map(Number);
      assert.equal(points[0], 40);
      assert.ok(Math.min(points[1], points[3], points[5], points[7]) < 770 &&
        Math.max(points[1], points[3], points[5], points[7]) > 770);
    }
  }
  if (sample.id === 'unchanged-list-budget') assert.equal(result.status, 'complete_for_scope');
  if (sample.diagnostic) {
    const bulletin = changes.find(d => sample.reverse
      ? d.oldText === '' && d.newText === 'See safety bulletin.'
      : d.oldText === 'See safety bulletin.' && d.newText === '');
    assert.ok(bulletin, 'Missing independent bulletin change');
    const referenceSources = [...result.unresolved.flatMap(u => [...u.left, ...u.right]),
      ...result.differences.flatMap(d => [...d.left, ...d.right])];
    for (const [side, text] of [['left', sample.reverse ? 'Form ref: QA-731' : 'Form ref: QA-730'],
      ['right', sample.reverse ? 'Form ref: QA-730' : 'Form ref: QA-731']]) {
      const located = referenceSources.find(loc => loc.side === side && loc.text === text && loc.pageIndex === 0);
      assert.ok(located);
      assertSource(located, [text, 1, 756]);
    }
    return;
  }
  if (sample.retainedCopy) return inspectCopy(page, result, sample, key);
  if (sample.pageNumbers) await inspectPageNumbers(page, result, docs, sample.pageNumbers);
  const amounts = sample.offices
    ? await inspectOffices(page, result, changes, sample.offices, key, sample.allowKnownAmountGap) : undefined;
  if (sample.ambiguous) {
    const group = result.unresolved.find(u => u.left.some(x => x.text === A) &&
      u.right.filter(x => x.text === A).length === 2);
    assert.ok(group?.message);
    assertSource(group.left.find(x => x.text === A)!, [A, 1, 722]);
    const candidates = group.right.filter(x => x.text === A);
    assertSource(candidates[0], [A, 2, 62]);
    assertSource(candidates[1], [A, 2, 132]);
    assert.ok(!changes.some(d => d.correspondence === 'established'));
    const notice = page.locator('.match-notices');
    await notice.locator('summary').click();
    const revised = notice.locator('button[data-side="right"]').filter({ hasText: A });
    await expect(revised).toHaveCount(2);
    for (const candidate of await revised.all()) {
      await candidate.click();
      await expect(page.locator('.document').nth(1).locator('[data-ready-page="1"] polygon.highlight-location').first()).toBeInViewport();
    }
    return;
  }
  assert.equal(changes.length, amounts?.actual ?? sample.fixedEdits?.length ?? Number(!!(sample.left || sample.right)),
    JSON.stringify(changes.map(d => [d.oldText, d.newText])));
  if (sample.fixedEdits) {
    await inspectFixedEdits(page, changes, sample, key);
    if (!sample.oldBody) return;
  }
  const leadText = sample.oldBody?.[0]?.[0] ?? A;
  const bodyChange = result.differences.find(d =>
    d.left.some(loc => loc.text === leadText) && d.right.some(loc => loc.text === leadText));
  const shape = (locs: SourceLocation[]) => locs.map(loc => [loc.text, loc.pageIndex + 1]);
  const authored = (lines: Source[] = []) => lines.map(([text, page]) => [text, page]);
  const accepted = result.alignment.map(entry => entry.passage).find(p => p &&
    JSON.stringify(shape(p.left)) === JSON.stringify(authored(sample.oldBody)) &&
    JSON.stringify(shape(p.right)) === JSON.stringify(authored(sample.newBody)));
  if (sample.requirePassageEvidence) assert.ok(accepted, 'Missing final cross-page correspondence with all original sources');
  if (accepted) {
    for (const [side, sources] of [['left', sample.oldBody!], ['right', sample.newBody!]] as const) {
      accepted[side].forEach((loc, i) => assertSource(loc, sources[i]));
    }
  }
  const passage = bodyChange ?? accepted;
  const locations = (which: 'left' | 'right') => passage?.[which] ?? [];
  for (const [side, body] of [['left', sample.oldBody], ['right', sample.newBody]] as const) {
    for (const source of body ?? []) {
      const location = locations(side).find(x => x.text === source[0] && x.pageIndex === source[1] - 1);
      assert.ok(location, `Missing ${side} passage source ${source}`);
      assertSource(location, source);
    }
  }
  const movesBody = result.differences.some(d => d.kind === 'Moved' && [A, B, C, firstFragment, lastFragment].some(t =>
    d.oldText.includes(t) || d.newText.includes(t)));
  assert.equal(movesBody, !!sample.bodyMoved, sample.bodyMoved ? 'Missing section movement' : 'Unsupported body move');
  const cards = page.locator('.cards .card');
  if (!sample.left && !sample.right) {
    const visible = await cards.evaluateAll(nodes => nodes.map(node => node.getAttribute('data-change-id')));
    if (!sample.offices && !sample.fixedEdits) {
      for (const id of visible) assert.ok(result.differences.some(d => d.id === id && !d.hasTextChange));
    }
    const layout = bodyChange;
    if (!layout || !visible.includes(layout.id)) {
      assert.ok(accepted, 'No review card or accepted passage with complete sources');
      return amounts;
    }
    const item = page.locator(`[data-change-id="${layout.id}"]`);
    if (sample.requirePassageEvidence) {
      await expect(item).toContainText(sample.bodyMoved ? 'Moved, text unchanged' : 'Page break changed');
      if (sample.bodyMoved) await expect(item).toContainText('Same text, different page breaks.');
    }
    await item.getByRole('button', { name: 'View both sources', exact: true }).click();
    for (const [i, side] of [[0, 'left'], [1, 'right']] as const) {
      const loc = layout[side][0];
      const polygon = page.locator('.document').nth(i)
        .locator(`[data-page-index="${loc.pageIndex}"] polygon.highlight-location`).first();
      await expect(polygon).toBeInViewport();
      const [q] = loc.quads;
      await expect(polygon).toHaveAttribute('points', `${q[0]},${q[1]} ${q[2]},${q[3]} ${q[6]},${q[7]} ${q[4]},${q[5]}`);
    }
    if (sample.footers) {
      assert.deepEqual(result.unresolved, [], 'Fixed running footer must not trigger a body order conflict');
      const caps = new Set(sample.capitalFooterRows ?? []);
      const dots = new Set(sample.dottedFooterRows ?? []);
      const customRows = Boolean(sample.capitalFooterRows?.length || sample.dottedFooterRows?.length);
      const targets: [number, number][] = customRows
        ? [[1, 1], [2, 1], [1, sample.footers]]
        : [[1, sample.footers]];
      if (customRows) {
        await page.getByRole('checkbox', {name: 'Synchronized scrolling'}).uncheck();
      }
      for (const [pageNumber, row] of targets) {
        const y = 726 + 18 * (row - 1);
        const marker = `Page ${pageNumber} ${caps.has(row) ? 'Archive' : 'archive'} marker ${row}${dots.has(row) ? '.' : ''}`;
        await page.getByLabel('Search source text').fill(marker);
        await page.getByRole('button', { name: 'Search', exact: true }).click();
        for (const [i, label] of [[0, 'Baseline'], [1, 'Revised']] as const) {
          await page.getByRole('button', { name: `${label} P${pageNumber} · ${marker}`, exact: true }).click();
          const polygon = page.locator('.document').nth(i).locator(`[data-ready-page="${pageNumber - 1}"] polygon`).first();
          await expect(polygon).toBeInViewport();
          const points = (await polygon.getAttribute('points'))!.split(/[ ,]+/).map(Number);
          assert.equal(points[0], sample.footerX ?? 45);
          assert.ok(Math.min(points[1], points[3], points[5], points[7]) < y
            && Math.max(points[1], points[3], points[5], points[7]) > y);
        }
      }
      await returnToItem(page, item);
    }
    if (sample.id === 'both-breaks' || sample.bodyMoved || sample.runningHeader) {
      await page.getByLabel('Search source text').fill(B);
      await page.getByRole('button', { name: 'Search', exact: true }).click();
      for (const [i, side, label] of [[0, 'left', 'Baseline'], [1, 'right', 'Revised']] as const) {
        const loc = layout[side].find(x => x.text === B)!;
        await page.getByRole('button', { name: `${label} P${loc.pageIndex + 1} · ${B}`, exact: true }).click();
        const polygon = page.locator('.document').nth(i)
          .locator(`[data-ready-page="${loc.pageIndex}"] polygon.highlight-old, [data-ready-page="${loc.pageIndex}"] polygon.highlight-new`).first();
        await expect(polygon).toBeInViewport();
        const [q] = loc.quads;
        await expect(polygon).toHaveAttribute('points', `${q[0]},${q[1]} ${q[2]},${q[3]} ${q[6]},${q[7]} ${q[4]},${q[5]}`);
      }
      await returnToItem(page, item);
    }
    if (sample.reflowedFooters && sample.lookup) {
      await page.getByLabel('Search source text').fill(sample.lookup[0]);
      await page.getByRole('button', {name: 'Search', exact: true}).click();
      await page.getByRole('button', {name: `Baseline P${sample.lookup[1]} · ${sample.lookup[0]}`, exact: true}).click();
      await returnToItem(page, item);
    }
    if (sample.requirePassageEvidence || sample.pageNumbers) {
      await page.screenshot({ path: join(output, key + '.png') });
    }
    return amounts;
  }
  await inspectEdit(page, changes[0], sample, key);
  return amounts;
}

async function inspectHeadingOrder(page: Page, result: CompareResultV2, changes: DifferenceV2[],
  sample: TestCase, key: string) {
  assert.equal(changes.length, sample.fixedEdits?.length ?? Number(!!(sample.left || sample.right)),
    'Expected text edits must be retained independently of order');
  assert.ok(result.differences.every(d => d.kind !== 'Moved'),
    'Unsupported Moved card reported alongside a passage-fragment order relation');
  const cardBadges = await page.locator('.cards .badge').allTextContents();
  assert.ok(cardBadges.every(badge => !badge.startsWith('Moved')),
    `Unsupported Moved badge rendered: ${JSON.stringify(cardBadges)}`);
  if (sample.fixedEdits) await inspectFixedEdits(page, changes, sample, key);
  if (sample.left || sample.right) {
    const edit = changes.find(d => d.oldText === sample.oldBody!.map(s => s[0]).join(' ') &&
      d.newText === sample.newBody!.map(s => s[0]).join(' '));
    assert.ok(edit, 'Missing actual words changed in the passage');
    await inspectEdit(page, edit, sample, key);
  }
  const {headings, conflict, crossedWords} = sample.headingOrder!;
  const headingSources = headings.map(h => (Array.isArray(h[0]) ? h : [h]) as readonly Source[]);
  const bodies = [sample.oldBody!, sample.newBody!];
  const checkSources = (locations: SourceLocation[], expected: readonly Source[]) => {
    for (const source of expected) {
      const loc = locations.find(l => l.text === source[0] && l.pageIndex === source[1] - 1);
      assert.ok(loc, `Missing reviewed source ${source}`);
      assertSource(loc, source);
    }
  };
  if (conflict) {
    assert.ok(!result.unresolved.some(u => [...u.left, ...u.right].some(l => /^Page \d+ of \d+$/.test(l.text))),
      'Printed page counters must not be reported as unresolved');
    if (headingSources[0].length !== headingSources[1].length) {
      const headingPair = result.differences.find(d => !d.hasTextChange &&
        headingSources[0].every(h => d.left.some(l => l.text === h[0] && l.pageIndex === h[1] - 1)));
      assert.ok(headingPair, 'Missing established reflowed heading correspondence');
      checkSources(headingPair.left, headingSources[0]);
      checkSources(headingPair.right, headingSources[1]);
    }
    const normWs = (s: string) => s.trim().replace(/\s+/g, ' ');
    const joinedHeading = (i: 0 | 1) => normWs(headingSources[i].map(h => h[0]).join(' '));
    const fullBody = (i: 0 | 1) => normWs(bodies[i].map(([t]) => t).join(' '));
    const mentionsSideHeading = (text: string, i: 0 | 1) => {
      const normalized = normWs(text);
      return normalized.includes(joinedHeading(i)) ||
        headingSources[i].every(([h]) => normalized.includes(normWs(h)));
    };
    const tailAnchor = (i: 0 | 1): Source => crossedWords?.[i] ?? bodies[i].at(-1)!;
    const beforeSource = ([, p1, y1]: Source, [, p2, y2]: Source) => p1 < p2 || (p1 === p2 && y1 < y2);
    const expectedTailBefore = [
      beforeSource(tailAnchor(0), headingSources[0][0]),
      beforeSource(tailAnchor(1), headingSources[1][0]),
    ] as const;
    const matchesOrderStatement = (message: string) => {
      if (!([0, 1] as const).every(i => mentionsSideHeading(message, i))) return false;
      const quotes: string[] = [];
      const masked = message.replace(/“([^”]*)”|"([^"]*)"/g, (_, curly?: string, straight?: string) => {
        const idx = quotes.push(normWs(curly ?? straight ?? '')) - 1;
        return `\uE000${idx}\uE001`;
      });
      const unmask = (segment: string) =>
        segment.replace(/\uE000(\d+)\uE001/g, (_, idx) => `“${quotes[Number(idx)]}”`);
      const quoteIndices = (segment: string) =>
        Array.from(segment.matchAll(/\uE000(\d+)\uE001/g), m => Number(m[1]));
      // Split clauses only outside quotation marks so periods inside quoted
      // policy lines never break a Baseline/Revised relative-order clause.
      const clauses = masked.split(/(?:[.;]|\band\b(?=\s+(?:the\s+)?(?:baseline|revised|revision)\b))/i);
      const checkSide = (sideRe: RegExp, side: 0 | 1, expected: boolean) => {
        const isSideHeadingQuote = (q: string) =>
          q === joinedHeading(side) || headingSources[side].some(([h]) => q === normWs(h));
        const bodyText = fullBody(side);
        const refersToPassage = (maskedPart: string) => {
          const qs = quoteIndices(maskedPart).map(idx => quotes[idx]).filter(q => !isSideHeadingQuote(q));
          if (qs.length) return qs.every(q => q.length > 0 && bodyText.includes(q));
          return /\b(?:sentence|ending|tail|passage|clause|fragment|text|words?|it|same)\b/i.test(maskedPart);
        };
        let verified = 0;
        for (const maskedClause of clauses) {
          if (!sideRe.test(maskedClause)) continue;
          for (const idx of quoteIndices(maskedClause)) {
            const q = quotes[idx];
            if (!isSideHeadingQuote(q) && (!q || !bodyText.includes(q))) return false;
          }
          let claimed: boolean | null = null;
          const seq = /\bfirst\b(.*?)(?:,\s*|\s+)(?:and\s+)?\b(?:then|next|followed by)\b(.*)$/i.exec(maskedClause);
          if (seq) {
            const [, firstMasked, secondMasked] = seq;
            const firstHeading = mentionsSideHeading(unmask(firstMasked), side);
            const secondHeading = mentionsSideHeading(unmask(secondMasked), side);
            if (firstHeading && !secondHeading && refersToPassage(secondMasked)) claimed = false;
            else if (secondHeading && !firstHeading && refersToPassage(firstMasked)) claimed = true;
            else return false;
          } else {
            const rel = /^(.*?)\b(before|after|precedes?|follows?|earlier than|later than)\b(.*)$/i.exec(maskedClause);
            if (!rel) continue;
            const [, leftMasked, verb, rightMasked] = rel;
            const leftHeading = mentionsSideHeading(unmask(leftMasked), side);
            const rightHeading = mentionsSideHeading(unmask(rightMasked), side);
            const verbBefore = /^(?:before|precedes?|earlier than)$/i.test(verb);
            if (rightHeading && !leftHeading && refersToPassage(leftMasked)) claimed = verbBefore;
            else if (leftHeading && !rightHeading && refersToPassage(rightMasked)) claimed = !verbBefore;
            else return false;
          }
          if (claimed !== expected) return false;
          verified++;
        }
        return verified > 0;
      };
      return checkSide(/\bbaseline\b/i, 0, expectedTailBefore[0]) &&
        checkSide(/\b(?:revised|revision)\b/i, 1, expectedTailBefore[1]);
    };
    const index = result.unresolved.findIndex(u => matchesOrderStatement(u.message) &&
      [u.left, u.right].every((side, i) => headingSources[i].every(h =>
        side.some(l => l.text === h[0] && l.pageIndex === h[1] - 1))));
    const standaloneCard = index < 0
      ? result.differences.find(d => d.kind !== 'Moved' && !d.hasTextChange &&
          d.matchEvidence.method === 'cross-page-text-and-clause-bounds' &&
          matchesOrderStatement(d.reviewReasons.join('; ')) &&
          [d.left, d.right].every((side, i) => headingSources[i].every(h =>
            side.some(l => l.text === h[0] && l.pageIndex === h[1] - 1))))
      : undefined;
    assert.ok(index >= 0 || standaloneCard, 'Sentence tail and heading change order without a review notice');
    if (standaloneCard) {
      for (const [i, locations] of [standaloneCard.left, standaloneCard.right].entries()) {
        checkSources(locations, [...bodies[i], ...headingSources[i]]);
        const [phraseText, phrasePage, phraseY] = crossedWords?.[i] ?? ['to their'];
        const phrase = locations.find(l => l.text === phraseText && l.pageIndex === phrasePage! - 1);
        if (phrase) assertSource(phrase, [phraseText, phrasePage!, phraseY!]);
      }
      const card = page.locator(`[data-change-id="${standaloneCard.id}"]`);
      await expect(card).toBeVisible();
      assert.ok(matchesOrderStatement((await card.textContent()) ?? ''),
        'Page-break card did not describe the order relation');
      const occButtons = card.locator('.occurrences button');
      if (await occButtons.count()) {
        for (const [i, side, locations] of [
          [0, 'left', standaloneCard.left] as const,
          [1, 'right', standaloneCard.right] as const,
        ]) {
          const headingTexts = new Set(headingSources[i].map(h => h[0]));
          const [phraseText] = crossedWords?.[i] ?? ['to their'];
          for (const loc of locations.filter(l => headingTexts.has(l.text) || l.text.includes(phraseText))) {
            const occIdx = standaloneCard.occurrences.findIndex(
              o => o[side].some(s => s.pageIndex === loc.pageIndex && s.text === loc.text),
            );
            assert.ok(occIdx >= 0, `Standalone card missing occurrence button for ${side} ${loc.text}`);
            await occButtons.nth(occIdx).click();
            const [q] = loc.quads;
            const pts = `${q[0]},${q[1]} ${q[2]},${q[3]} ${q[6]},${q[7]} ${q[4]},${q[5]}`;
            const polygon = page.locator('.document').nth(i)
              .locator(`[data-ready-page="${loc.pageIndex}"] polygon[points="${pts}"]`).first();
            await expect(polygon).toBeInViewport();
          }
        }
      } else {
        await card.getByRole('button', {name: 'View both sources'}).click();
      }
      await page.getByLabel('Search source text').fill(sample.lookup?.[0] ?? 'North inspection.');
      await page.getByRole('button', {name: 'Search', exact: true}).click();
      await page.getByRole('button', {name: `Baseline P${sample.lookup?.[1] ?? 1} · ${sample.lookup?.[0] ?? 'North inspection.'}`, exact: true}).click();
      await returnToItem(page, card);
    } else {
      if (changes.length) {
        const card = page.locator(`[data-change-id="${changes[0].id}"]`);
        await card.getByRole('button', {name: 'Correspondence to review', exact: true}).click();
        await expect(page.locator('.location-hint')).toBeVisible();
        assert.ok(matchesOrderStatement((await page.locator('.location-hint').textContent()) ?? ''),
          'Location hint did not describe the order relation');
        await returnToItem(page, card);
      } else if (await page.locator('.cards .card').count()) {
        const card = page.locator('.cards .card').first();
        const cardOrderSources = card.locator('details.order-review-sources');
        if (await cardOrderSources.count()) {
          await cardOrderSources.locator('summary').click();
          const {left, right} = result.unresolved[index];
          for (const [i, locations] of [left, right].entries()) {
            const [phraseText, phrasePage] = crossedWords?.[i] ?? ['to their'];
            const phrase = locations.find(l => l.text === phraseText && l.pageIndex === phrasePage! - 1);
            const headingTexts = new Set(headingSources[i].map(h => h[0]));
            for (const loc of locations.filter(l => headingTexts.has(l.text) ||
              (phrase ? l === phrase : l.text.includes(phraseText)))) {
              const button = cardOrderSources.locator(`button[data-side="${loc.side}"][data-page="${loc.pageIndex}"]`)
                .filter({has: page.getByText(loc.text, {exact: true})});
              await button.click();
              const polygon = page.locator('.document').nth(i)
                .locator(`[data-ready-page="${loc.pageIndex}"] polygon.highlight-location`).first();
              await expect(polygon).toBeInViewport();
              const [q] = loc.quads;
              await expect(polygon).toHaveAttribute('points', `${q[0]},${q[1]} ${q[2]},${q[3]} ${q[6]},${q[7]} ${q[4]},${q[5]}`);
            }
          }
          await returnToItem(page, card);
        } else {
          await card.getByRole('button', {name: 'View both sources'}).click();
          await page.getByLabel('Search source text').fill(sample.lookup?.[0] ?? 'North inspection.');
          await page.getByRole('button', {name: 'Search', exact: true}).click();
          await page.getByRole('button', {name: `Baseline P${sample.lookup?.[1] ?? 1} · ${sample.lookup?.[0] ?? 'North inspection.'}`, exact: true}).click();
          await returnToItem(page, card);
        }
      }
      const notice = page.locator('.match-notices');
      await notice.locator('summary').click();
      const group = notice.locator(`#correspondence-${index}`);
      for (const sideHeadings of headingSources) {
        for (const [text] of sideHeadings) await expect(group).toContainText(text);
      }
      const {left, right} = result.unresolved[index];
      for (const [i, locations] of [left, right].entries()) {
        checkSources(locations, [...bodies[i], ...headingSources[i]]);
        const [phraseText, phrasePage, phraseY] = crossedWords?.[i] ?? ['to their'];
        const phrase = locations.find(l => l.text === phraseText && l.pageIndex === phrasePage! - 1);
        if (phrase) assertSource(phrase, [phraseText, phrasePage!, phraseY!]);
        const headingTexts = new Set(headingSources[i].map(h => h[0]));
        let headingShot = 0;
        for (const loc of locations.filter(l => headingTexts.has(l.text) ||
          (phrase ? l === phrase : l.text.includes(phraseText)))) {
          const button = group.locator(`button[data-side="${loc.side}"][data-page="${loc.pageIndex}"]`)
            .filter({has: page.getByText(loc.text, {exact: true})});
          await button.click();
          const polygon = page.locator('.document').nth(i)
            .locator(`[data-ready-page="${loc.pageIndex}"] polygon.highlight-location`).first();
          await expect(polygon).toBeInViewport();
          const [q] = loc.quads;
          await expect(polygon).toHaveAttribute('points', `${q[0]},${q[1]} ${q[2]},${q[3]} ${q[6]},${q[7]} ${q[4]},${q[5]}`);
          await expect(button).toBeFocused();
          await expect(notice).toHaveAttribute('open', '');
          const tag = headingTexts.has(loc.text)
            ? (headingSources[i].length > 1 ? `heading-${++headingShot}` : 'heading')
            : 'tail';
          await page.screenshot({path: join(output, `${key}-${loc.side}-${tag}.png`)});
        }
        if (crossedWords && !phrase) {
          await page.getByLabel('Search source text').fill(phraseText);
          await page.getByRole('button', {name: 'Search', exact: true}).click();
          await page.getByRole('button', {name: `${i === 0 ? 'Baseline' : 'Revised'} P${phrasePage} · ${phraseText}`, exact: true}).click();
          await expect(page.locator('.document').nth(i)
            .locator(`[data-ready-page="${phrasePage! - 1}"] polygon`).first()).toBeInViewport();
          await expect(notice).toHaveAttribute('open', '');
        }
      }
    }
    if (sample.folioCheck) {
      await page.getByRole('checkbox', {name: 'Synchronized scrolling'}).uncheck();
      for (const pageNumber of [1, 2]) {
        const folio = `Page ${pageNumber} of 2`;
        await page.getByLabel('Search source text').fill(folio);
        await page.getByRole('button', {name: 'Search', exact: true}).click();
        for (const [i, label] of [[0, 'Baseline'], [1, 'Revised']] as const) {
          await page.getByRole('button', {name: `${label} P${pageNumber} · ${folio}`, exact: true}).click();
          const glyph = page.locator('.document').nth(i).locator(`[data-ready-page="${pageNumber - 1}"] polygon`).first();
          await expect(glyph).toBeInViewport();
          const points = (await glyph.getAttribute('points'))!.split(/[ ,]+/).map(Number);
          if (sample.folioCheck.x !== undefined) assert.equal(points[0], sample.folioCheck.x);
          assert.ok(Math.min(points[1], points[3], points[5], points[7]) < sample.folioCheck.y &&
            Math.max(points[1], points[3], points[5], points[7]) > sample.folioCheck.y);
        }
      }
      if (!standaloneCard) {
        const notice = page.locator('.match-notices');
        const group = notice.locator(`#correspondence-${index}`);
        const anchorBtn = group.locator('button[data-side="left"]').first();
        await anchorBtn.click();
        await expect(anchorBtn).toBeFocused();
        await expect(notice).toHaveAttribute('open', '');
      }
    }
    return;
  }
  assert.deepEqual(result.unresolved, []);
  assert.ok(result.differences.every(d => d.kind !== 'Moved'));
  const proof = changes[0] ?? result.alignment.find(entry => entry.passage)?.passage;
  assert.ok(proof, 'Missing adopted passage and its sources');
  checkSources(proof.left, bodies[0]);
  checkSources(proof.right, bodies[1]);
  if (headingSources[0].length !== headingSources[1].length) {
    const headingPair = result.differences.find(d => !d.hasTextChange &&
      headingSources[0].every(h => d.left.some(l => l.text === h[0] && l.pageIndex === h[1] - 1)));
    assert.ok(headingPair, 'Missing established reflowed heading correspondence');
    checkSources(headingPair.left, headingSources[0]);
    checkSources(headingPair.right, headingSources[1]);
  }
  const layout = result.differences.find(d => d.left.some(l => l.text.includes(firstFragment)));
  if (layout && !layout.hasTextChange) {
    const card = page.locator(`[data-change-id="${layout.id}"]`);
    await expect(card).toContainText('Page break changed');
    await card.getByRole('button', {name: 'View both sources'}).click();
    for (const [i, loc] of [layout.left[0], layout.right[0]].entries()) {
      const polygon = page.locator('.document').nth(i)
        .locator(`[data-ready-page="${loc.pageIndex}"] polygon.highlight-location`).first();
      await expect(polygon).toBeInViewport();
      const [q] = loc.quads;
      await expect(polygon).toHaveAttribute('points', `${q[0]},${q[1]} ${q[2]},${q[3]} ${q[6]},${q[7]} ${q[4]},${q[5]}`);
    }
    const firstHeading = headingSources[0][0];
    await page.getByLabel('Search source text').fill(firstHeading[0]);
    await page.getByRole('button', {name: 'Search', exact: true}).click();
    await page.getByRole('button', {name: `Baseline P${firstHeading[1]} · ${firstHeading[0]}`, exact: true}).click();
    await returnToItem(page, card);
    await page.screenshot({path: join(output, key + '.png')});
  }
}

async function inspectEdit(page: Page, change: DifferenceV2, sample: Pick<TestCase, 'id' | 'left' | 'right' | 'lookup'>, key: string, office?: { text: string; y: number }) {
  const card = page.locator(`[data-change-id="${change.id}"]`);
  await expect(card).toBeVisible();
  const edits = change.textOps.filter(op => op.kind !== 'equal');
  const edited = (side: 'left' | 'right') => edits.flatMap(op => op[side]);
  const actualText = (side: 'left' | 'right') => edited(side).map(loc => loc.text).join('').trim();
  let leftText = sample.left?.[0], rightText = sample.right?.[0];
  if (sample.left && sample.right) {
    // A whole word and a change to its inner characters are equivalent when
    // the same unchanged prefix and suffix reconstruct the authored terms.
    const [oldWord] = sample.left, [newWord] = sample.right;
    leftText = actualText('left');
    rightText = actualText('right');
    assert.ok(leftText && rightText && oldWord.includes(leftText));
    const offset = oldWord.indexOf(leftText);
    assert.equal(oldWord.slice(0, offset) + rightText + oldWord.slice(offset + leftText.length), newWord);
    await expect(card.locator('.old')).toContainText(oldWord);
    await expect(card.locator('.new')).toContainText(newWord);
    await expect(card.locator('.source-pages')).toHaveText(`Baseline p. ${sample.left[1]} · Revised p. ${sample.right[1]}`);
  }
  await card.getByRole('button', { name: /^View (both sources|source)$/ }).click();
  for (const [i, side, expected, text] of [[0, 'left', sample.left, leftText], [1, 'right', sample.right, rightText]] as const) {
    const actual = edited(side);
    if (!expected) {
      assert.deepEqual(actual, []);
      continue;
    }
    const withText = actual.filter(loc => loc.text.trim());
    assert.equal(withText.length, 1);
    assertSource(withText[0], [text!, expected[1], expected[2]], true);
    assert.equal(actualText(side), text);
    const doc = page.locator('.document').nth(i);
    const polygons = doc.locator(`[data-page-index="${expected[1] - 1}"] polygon`);
    const quads = actual.flatMap(loc => loc.quads);
    await expect(polygons).toHaveCount(quads.length);
    await expect(polygons.first()).toBeInViewport();
    for (const [index, q] of quads.entries()) {
      await expect(polygons.nth(index)).toHaveAttribute('points',
        `${q[0]},${q[1]} ${q[2]},${q[3]} ${q[6]},${q[7]} ${q[4]},${q[5]}`);
    }
  }
  // A source lookup actually leaves the review anchor. Verify that returning
  // restores both the selected card and its focus.
  const otherSource = office?.text ?? sample.lookup?.[0] ?? (sample.id === 'one-ref' ? 'QA-730' : 'Record retention.');
  await page.getByLabel('Search source text').fill(otherSource);
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  if (office) {
    for (const [i, label, expected] of [[0, 'Baseline', sample.left!], [1, 'Revised', sample.right!]] as const) {
      // The same wording can also occur in a signature below the title.
      // Verify the clicked occurrence against the authored title coordinates.
      const hit = page.getByRole('button', {name: `${label} P${expected[1]} · ${office.text}`, exact: true}).first();
      await hit.click();
      const polygon = page.locator('.document').nth(i).locator(`[data-ready-page="${expected[1] - 1}"] polygon`).first();
      await expect(polygon).toBeInViewport();
      const points = (await polygon.getAttribute('points'))!.split(/[ ,]+/).map(Number);
      assert.equal(points[0], 45);
      assert.ok(Math.min(points[1], points[3], points[5], points[7]) < office.y
        && Math.max(points[1], points[3], points[5], points[7]) > office.y);
    }
  } else {
    await page.locator('.hits button').filter({ hasText: `Baseline P${sample.lookup?.[1] ?? 2} ·` }).click();
  }
  if (sample.id === 'one-ref') {
    for (const [i, label] of [[0, 'Baseline'], [1, 'Revised']] as const) {
      await page.locator('.hits button').filter({ hasText: `${label} P2 · QA-730` }).click();
      await expect(page.locator('.document').nth(i).locator('[data-ready-page="1"] polygon').first()).toBeInViewport();
    }
  }
  await returnToItem(page, card);
  await page.screenshot({ path: join(output, key + '.png') });
}

async function inspectFixedEdits(page: Page, changes: DifferenceV2[], sample: TestCase, key: string) {
  if (sample.id === 'footer-total' || sample.id === 'footer-case-edit') {
    await page.getByRole('checkbox', {name: 'Synchronized scrolling'}).uncheck();
  }
  for (const [index, {left, right, deleted, inserted}] of sample.fixedEdits!.entries()) {
    const match = changes.find(d => d.oldText === (left?.[0] ?? '') && d.newText === (right?.[0] ?? ''));
    assert.ok(match, `Missing authored edit ${left?.[0] ?? '(empty)'} → ${right?.[0] ?? '(empty)'}`);
    if (left) assertSource(match.left[0], left);
    if (right) assertSource(match.right[0], right);
    if (sample.horizontalAlignment && left && right) {
      for (const locations of [match.left, match.right]) {
        const x = locations.flatMap(loc => loc.quads.flatMap(q => [q[0], q[2], q[4], q[6]]));
        const end = Math.max(...x);
        const at = sample.horizontalAlignment.edge === 'center' ? (Math.min(...x) + end) / 2 : end;
        assert.ok(Math.abs(at - sample.horizontalAlignment.x) < 1);
      }
    }
    await inspectEdit(page, match, {
      id: key,
      left: left && [deleted ?? left[0], left[1], left[2]],
      right: right && [inserted ?? right[0], right[1], right[2]],
      lookup: sample.lookup,
    }, `${key}-${index + 1}`);
  }
}

async function inspectOffices(page: Page, result: CompareResultV2, changes: DifferenceV2[],
  offices: OfficeRecord[], key: string, allowKnownGap = false): Promise<AmountAssessment> {
  const amountTexts = new Set(offices.flatMap(({left, right}) => [left.amount[0], right.amount[0]]));
  const refersToAmount = (text: string) => [...amountTexts].some(amount => text.includes(amount));
  const expected = offices.filter(({left, right}) => left.amount[0] !== right.amount[0]);
  const actual = changes.filter(d => refersToAmount(d.oldText) || refersToAmount(d.newText));
  if (allowKnownGap && expected.length === 2 && actual.length === 0) {
    return { expected: expected.length, actual: actual.length, status: 'KNOWN_FAIL' };
  }
  assert.equal(actual.length, expected.length, JSON.stringify(actual.map(d => [d.oldText, d.newText])));
  assert.ok(!result.unresolved.some(u => [...u.left, ...u.right].some(loc => refersToAmount(loc.text))),
    'Amount correspondence remains unresolved');
  for (const {left, right} of expected) {
    const title = left.title[0];
    const change = actual.find(d => d.oldText === left.amount[0] && d.newText === right.amount[0]
      && d.left.some(loc => loc.pageIndex + 1 === left.amount[1])
      && d.right.some(loc => loc.pageIndex + 1 === right.amount[1]));
    assert.ok(change, `Missing ${title} amount edit on the authored pages`);
    assertSource(change.left[0], left.amount);
    assertSource(change.right[0], right.amount);
    await inspectEdit(page, change, {
      id: key,
      left: [left.digits, left.amount[1], left.amount[2]],
      right: [right.digits, right.amount[1], right.amount[2]],
    }, key + '-' + title.split(' ')[0], {text: title, y: left.title[2]});
  }
  return { expected: expected.length, actual: actual.length, status: 'PASS' };
}

async function inspectCopy(page: Page, result: CompareResultV2, sample: TestCase, key: string) {
  const custom = typeof sample.retainedCopy === 'object' ? sample.retainedCopy : undefined;
  const placement = custom ? custom.placement : sample.retainedCopy!;
  const lead = custom ? firstFragment : A;
  const original: Source[] = custom
    ? [[firstFragment, 1, 790], [lastFragment, 2, 75]]
    : body('old');
  const retained: Source[] = custom
    ? [[firstFragment, 2, custom.retainedY], [lastFragment, 2, 75]]
    : original;
  const copy: Source[] = custom
    ? [[`${firstFragment} ${lastFragment}`, 2, custom.copyY]]
    : placement === 'before'
      ? [[A, 1, 340], [B, 1, 355], [C, 1, 370]]
      : [[A, 2, 132], [B, 2, 147], [C, 2, 162]];
  const combined = placement === 'before' ? [...copy, ...retained] : [...retained, ...copy];
  const expected = sample.reverse ? [combined, original] : [original, combined];
  const counts = sample.reverse ? [2, 1] : [1, 2];
  const group = result.unresolved.find(u => [...u.left, ...u.right].some(loc => loc.text.startsWith(lead)));
  if (group) {
    const notice = page.locator('.match-notices');
    await notice.locator('summary').click();
    const reviewGroup = notice.locator(`#correspondence-${result.unresolved.indexOf(group)}`);
    await expect(reviewGroup).toContainText(`baseline ${counts[0]}, revised ${counts[1]}`);
    for (const [i, side] of (['left', 'right'] as const).entries()) {
      const locs: SourceLocation[] = group[side];
      assert.equal(locs.length, expected[i].length);
      for (const source of expected[i]) {
        const match = locs.find(loc => loc.text === source[0] && loc.pageIndex === source[1] - 1 &&
          Math.min(...loc.quads.flatMap(q => [q[1], q[3], q[5], q[7]])) < source[2] &&
          Math.max(...loc.quads.flatMap(q => [q[1], q[3], q[5], q[7]])) > source[2]);
        assert.ok(match, `Missing candidate location ${source}`);
        assertSource(match, source);
      }
      const pane = page.locator('.document').nth(i);
      const buttons = reviewGroup.locator(`button[data-side="${side}"]`);
      const inPageOrder = [...locs].sort((a, b) => a.pageIndex - b.pageIndex);
      await expect(buttons).toHaveCount(expected[i].length);
      for (const [j, button] of (await buttons.all()).entries()) {
        await button.click();
        const loc = inPageOrder[j];
        await expect(button).toContainText(loc.text);
        const polygon = pane.locator(`[data-ready-page="${loc.pageIndex}"] polygon.highlight-location`).first();
        await expect(polygon).toBeInViewport();
        const [q] = loc.quads;
        await expect(polygon).toHaveAttribute('points', `${q[0]},${q[1]} ${q[2]},${q[3]} ${q[6]},${q[7]} ${q[4]},${q[5]}`);
        await expect(notice).toHaveAttribute('open', '');
      }
    }
    assert.ok(result.differences.every(d => !d.hasTextChange), 'Candidate sources also reported as text edits');
    await page.screenshot({ path: join(output, key + '.png') });
    return;
  }
  // Accept an established original and a single, source-located added copy.
  const expectedPair = sample.reverse ? [retained, original] : [original, retained];
  const originalProof = result.alignment.map(entry => entry.passage).find(p => p &&
    p.left.length === expectedPair[0].length && p.right.length === expectedPair[1].length &&
    p.left[0].text === lead && p.right[0].text === lead);
  assert.ok(originalProof, 'The original passage was neither retained nor reported as a candidate');
  originalProof.left.forEach((loc, i) => assertSource(loc, expectedPair[0][i]));
  originalProof.right.forEach((loc, i) => assertSource(loc, expectedPair[1][i]));
  const changes = result.differences.filter(d => d.hasTextChange);
  assert.equal(changes.length, 1);
  const [change] = changes;
  const side = sample.reverse ? change.left : change.right;
  assert.deepEqual(sample.reverse ? change.right : change.left, []);
  assert.equal(side.length, copy.length);
  side.forEach((loc, i) => assertSource(loc, copy[i]));
  const card = page.locator(`[data-change-id="${change.id}"]`);
  await card.getByRole('button', { name: 'View source', exact: true }).click();
  await expect(page.locator('.document').nth(sample.reverse ? 0 : 1)
    .locator(`[data-ready-page="${copy[0][1] - 1}"] polygon.highlight-location`).first()).toBeInViewport();
  const closing = custom ? 'Retain inspection records.' : 'Record retention.';
  await page.getByLabel('Search source text').fill(closing);
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await page.getByRole('button', {name: `Baseline P2 · ${closing}`, exact: true}).click();
  await returnToItem(page, card);
}

async function inspectParagraphOrder(page: Page, result: CompareResultV2, changes: DifferenceV2[],
  sample: TestCase, key: string) {
  assert.equal(changes.length, 0, 'Pure paragraph/clause order control must not fabricate text edits');
  const {notes, crossed} = sample.paragraphOrder!;
  const bodies = [sample.oldBody!, sample.newBody!];
  const checkSources = (locations: SourceLocation[], expected: readonly Source[]) => {
    for (const source of expected) {
      const loc = locations.find(l => l.text === source[0] && l.pageIndex === source[1] - 1);
      assert.ok(loc, `Missing reviewed source ${source}`);
      assertSource(loc, source);
    }
  };
  const conflictIndex = crossed ? result.unresolved.findIndex(u => /order/i.test(u.message) &&
    [u.left, u.right].every((side, i) => side.some(l => l.text === notes[i][0] && l.pageIndex === notes[i][1] - 1))) : -1;
  if (conflictIndex >= 0) {
    const notice = page.locator('.match-notices');
    await notice.locator('summary').click();
    const group = notice.locator(`#correspondence-${conflictIndex}`);
    await expect(group).toContainText(notes[0][0]);
    const {left, right} = result.unresolved[conflictIndex];
    for (const [i, locations] of [left, right].entries()) {
      checkSources(locations, [...bodies[i], notes[i]]);
      for (const loc of locations.filter(l => l.text === notes[i][0] || l.text.includes(lastFragment))) {
        const button = group.locator(`button[data-side="${loc.side}"][data-page="${loc.pageIndex}"]`)
          .filter({has: page.getByText(loc.text, {exact: true})});
        await button.click();
        const polygon = page.locator('.document').nth(i)
          .locator(`[data-ready-page="${loc.pageIndex}"] polygon.highlight-location`).first();
        await expect(polygon).toBeInViewport();
        const [q] = loc.quads;
        await expect(polygon).toHaveAttribute('points', `${q[0]},${q[1]} ${q[2]},${q[3]} ${q[6]},${q[7]} ${q[4]},${q[5]}`);
        if (loc.text === notes[i][0]) {
          assert.equal(q[0], 96);
          assert.ok(Math.min(q[1], q[3], q[5], q[7]) < notes[i][2] && Math.max(q[1], q[3], q[5], q[7]) > notes[i][2]);
        }
        await expect(button).toBeFocused();
        await expect(notice).toHaveAttribute('open', '');
      }
    }
    await page.getByRole('checkbox', {name: 'Synchronized scrolling'}).uncheck();
    for (const [clause, pageNumber] of [['North inspection.', 1], ['Retain inspection records.', 2]] as const) {
      await page.getByLabel('Search source text').fill(clause);
      await page.getByRole('button', {name: 'Search', exact: true}).click();
      await page.getByRole('button', {name: `Baseline P${pageNumber} · ${clause}`, exact: true}).click();
      await expect(page.locator('.document').nth(0).locator(`[data-ready-page="${pageNumber - 1}"] polygon`).first()).toBeInViewport();
    }
    const anchorBtn = group.locator('button[data-side="left"]').first();
    await anchorBtn.click();
    await expect(anchorBtn).toBeFocused();
    await expect(notice).toHaveAttribute('open', '');
    await page.screenshot({path: join(output, key + '.png')});
    return;
  }
  const accepted = result.alignment.find(entry => entry.passage)?.passage;
  assert.ok(accepted, 'Missing adopted cross-page passage sources');
  checkSources(accepted.left, bodies[0]);
  checkSources(accepted.right, bodies[1]);
  const bodyCardData = result.differences.find(d => !d.hasTextChange &&
    d.left.some(l => l.text.includes(firstFragment)));
  assert.ok(bodyCardData, 'Missing cross-page passage review card');
  checkSources(bodyCardData.left, bodies[0]);
  checkSources(bodyCardData.right, bodies[1]);
  if (crossed) {
    const noteMoved = result.differences.find(d => d.kind === 'Moved' &&
      d.oldText === notes[0][0] && d.newText === notes[1][0]);
    const passageMoved = bodyCardData.kind === 'Moved';
    assert.ok(noteMoved || passageMoved, 'Order inversion between paragraph and bounded clause was not reported');
    if (noteMoved) {
      assertSource(noteMoved.left[0], notes[0]);
      assertSource(noteMoved.right[0], notes[1]);
      await expect(page.locator(`[data-change-id="${noteMoved.id}"]`)).toContainText('Moved, text unchanged');
    } else {
      assert.ok(result.alignment.some(a => a.leftPage === notes[0][1] - 1 && a.leftY === notes[0][2] &&
        a.rightPage === notes[1][1] - 1 && a.rightY === notes[1][2]), 'Unpaired note anchor');
    }
    if (passageMoved) {
      const card = page.locator(`[data-change-id="${bodyCardData.id}"]`);
      await expect(card).toContainText('Moved, text unchanged');
      await expect(card).toContainText('Same text, different page breaks.');
    }
  } else {
    assert.deepEqual(result.unresolved, []);
    assert.ok(result.differences.every(d => d.kind !== 'Moved'), 'Pure repagination must not report movement');
    await expect(page.locator(`[data-change-id="${bodyCardData.id}"]`)).toContainText('Page break changed');
  }
  const card = page.locator(`[data-change-id="${bodyCardData.id}"]`);
  await card.getByRole('button', {name: 'View both sources', exact: true}).click();
  for (const [i, loc] of [bodyCardData.left[0], bodyCardData.right[0]].entries()) {
    const polygon = page.locator('.document').nth(i)
      .locator(`[data-ready-page="${loc.pageIndex}"] polygon.highlight-location`).first();
    await expect(polygon).toBeInViewport();
    const [q] = loc.quads;
    await expect(polygon).toHaveAttribute('points', `${q[0]},${q[1]} ${q[2]},${q[3]} ${q[6]},${q[7]} ${q[4]},${q[5]}`);
  }
  await page.getByRole('checkbox', {name: 'Synchronized scrolling'}).uncheck();
  await page.getByLabel('Search source text').fill(notes[0][0]);
  await page.getByRole('button', {name: 'Search', exact: true}).click();
  for (const [i, label] of [[0, 'Baseline'], [1, 'Revised']] as const) {
    const [text, pageNumber, y] = notes[i];
    await page.getByRole('button', {name: `${label} P${pageNumber} · ${text}`, exact: true}).click();
    const glyph = page.locator('.document').nth(i).locator(`[data-ready-page="${pageNumber - 1}"] polygon`).first();
    await expect(glyph).toBeInViewport();
    const points = (await glyph.getAttribute('points'))!.split(/[ ,]+/).map(Number);
    assert.equal(points[0], sample.paragraphOrder?.noteX ?? 96);
    assert.ok(Math.min(points[1], points[3], points[5], points[7]) < y &&
      Math.max(points[1], points[3], points[5], points[7]) > y);
  }
  const [northPage, retainPage] = sample.paragraphOrder?.anchorPages?.[0] ?? [1, 2];
  await page.getByLabel('Search source text').fill('North inspection.');
  await page.getByRole('button', {name: 'Search', exact: true}).click();
  await page.getByRole('button', {name: `Baseline P${northPage} · North inspection.`, exact: true}).click();
  await page.getByLabel('Search source text').fill('Retain inspection records.');
  await page.getByRole('button', {name: 'Search', exact: true}).click();
  await page.getByRole('button', {name: `Baseline P${retainPage} · Retain inspection records.`, exact: true}).click();
  await returnToItem(page, card);
  await page.screenshot({path: join(output, key + '.png')});
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [url, input, cliOutput, mode = 'candidate'] = process.argv.slice(2);
  assert(url && input && cliOutput, 'Usage: tsx replay.ts URL INPUT_DIR OUTPUT_DIR [baseline]');
  output = cliOutput;
  mkdirSync(output, { recursive: true });

  const filter = new RegExp(process.env.POLICY_REPLAY_FILTER ?? '');
  const replayCases = process.env.POLICY_REPLAY_KNOWN_GAP === '1'
    ? [unsignedDiagnostic, reversed(unsignedDiagnostic)]
    : process.env.POLICY_REPLAY_REF_DIAGNOSTIC === '1' ? [refBulletin, reversed(refBulletin)]
    : process.env.POLICY_REPLAY_HEADING_DIAGNOSTIC === '1' ? [headingCases[2], reversed(headingCases[2])]
    : process.env.POLICY_REPLAY_COVER_DIAGNOSTIC === '1' ? coverDiagnostics.flatMap(s => [s, reversed(s)])
    : process.env.POLICY_REPLAY_ROLE_DIAGNOSTIC === '1' ? roleDiagnostics.flatMap(s => [s, reversed(s)])
    : process.env.POLICY_REPLAY_ISOLATION_DIAGNOSTIC === '1' ? isolationDiagnostics.flatMap(s => [s, reversed(s)])
    : process.env.POLICY_REPLAY_WRAP_DIAGNOSTIC === '1' ? [wrappedHeadingDiagnostic, reversed(wrappedHeadingDiagnostic)]
    : process.env.POLICY_REPLAY_FOOTER_UNWRAP_DIAGNOSTIC === '1' ? [bothPagesFooterDiagnostic, reversed(bothPagesFooterDiagnostic)]
    : process.env.POLICY_REPLAY_SCHEDULE_DIAGNOSTIC === '1' ? [scheduleAHeadingDiagnostic, reversed(scheduleAHeadingDiagnostic)]
    : process.env.POLICY_REPLAY_ORDER_CONTROL_DIAGNOSTIC === '1' ? orderControlDiagnostics.flatMap(s => [s, reversed(s)])
    : process.env.POLICY_REPLAY_MARGIN_ROLE_DIAGNOSTIC === '1' ? marginRoleDiagnostics.flatMap(s => [s, reversed(s)])
    : process.env.POLICY_REPLAY_EDGE_EVIDENCE_DIAGNOSTIC === '1' ? edgeEvidenceDiagnostics.flatMap(s => [s, reversed(s)])
    : process.env.POLICY_REPLAY_STAMP_X90_DIAGNOSTIC === '1' ? stampX90Controls.flatMap(s => [s, reversed(s)]) : cases;
  const fieldGroup = process.env.POLICY_REPLAY_FIELD;
  const fieldCases = fieldGroup ? fieldGroups.get(fieldGroup) : undefined;
  assert.ok(!fieldGroup || fieldCases, 'Unknown field test group: ' + fieldGroup);
  const selectedCases = (fieldCases ? fieldCases.flatMap(id => [{id}, reversed({id})] as TestCase[]) : replayCases)
    .filter(sample => filter.test(sample.id));
  assert.ok(selectedCases.length, 'POLICY_REPLAY_FILTER did not select any cases');
  let browser: Browser | undefined;
  const summary = [];
  try {
    const batchSize = fieldGroup ? 4 : 12;
    for (const [index, sample] of selectedCases.entries()) {
      // Long replays repeatedly load the PDF engines. Restart Chrome in
      // bounded batches while keeping the same server and revision witness.
      if (!browser || index % batchSize === 0) {
        await browser?.close();
        browser = await chromium.launch({ channel: process.env.POLICY_BROWSER_CHANNEL === 'bundled' ? undefined : 'chrome' });
      }
      const key = sample.id + (sample.reverse ? '-reverse' : '');
      const page = await browser.newPage({ viewport: { width: 1500, height: 1000 } });
      page.setDefaultTimeout(8000);
      const loadedCore = page.waitForResponse(response => /\/assets\/core-[^/]+\.wasm$/.test(response.url()));
      await page.goto(url);
      const manifest = await (await page.request.get(new URL('build-info.json', page.url()).href)).json();
      assert.equal(manifest.engine, 'mupdf');
      if (process.env.POLICY_EXPECT_REVISION) assert.equal(manifest.revision, process.env.POLICY_EXPECT_REVISION);
      const paths = (sample.reverse ? ['new.pdf', 'old.pdf'] : ['old.pdf', 'new.pdf'])
        .map(file => resolve(input, sample.id, file));
      const docs = await extractSources(paths, sample);
      await page.getByLabel('Baseline PDF', { exact: true }).setInputFiles(paths[0]);
      await page.getByLabel('Revised PDF', { exact: true }).setInputFiles(paths[1]);
      await page.getByRole('button', { name: 'Compare', exact: true }).click();
      const core = await loadedCore;
      assert.equal(createHash('sha256').update(await core.body()).digest('hex'), manifest.coreArtifact.sha256);
      const download = page.waitForEvent('download');
      await page.getByRole('button', { name: 'Export JSON', exact: true }).click();
      const bytes = readFileSync((await (await download).path())!);
      writeFileSync(join(output, key + '.json'), bytes);
      const result: CompareResultV2 = JSON.parse(bytes.toString());
      const { releaseId, revision, engineVersion, coreArtifact } = manifest;
      const browserVersion = fieldGroup === 'premium-usd' ? browser.version() : undefined;
      try {
        const field = fieldLayouts.has(sample.id);
        const fieldStatus = field ? await inspectFieldLayout(page, result, docs, sample.id, !!sample.reverse, key, output, manifest, bytes) : undefined;
        const amounts = field ? undefined : await inspect(page, result, docs, sample, key, output);
        const knownGap = amounts?.status === 'KNOWN_FAIL';
        const pending = fieldStatus === 'NOT_EVALUATED';
        summary.push({ key, pass: !knownGap && !pending, knownGap, amounts, fieldStatus,
          pageNumbers: sample.pageNumbers ? 'PASS' : undefined, releaseId, revision, engineVersion, coreArtifact, browserVersion });
        console.log(pending ? 'NOT_EVALUATED' : knownGap ? 'PARTIAL (known amount failure)' : 'PASS', key);
      } catch (error) {
        summary.push({ key, pass: false, fieldStatus: fieldLayouts.has(sample.id) ? 'FAIL' : undefined,
          error: String(error), releaseId, revision, engineVersion, coreArtifact, browserVersion });
        console.log('FAIL', key, String(error).split('\n')[0]);
      }
      if (!page.isClosed()) await page.goto('about:blank').catch(() => {});
      await page.close();
    }
  } finally {
    await browser?.close();
    writeFileSync(join(output, 'summary.json'), JSON.stringify(summary, null, 2) + '\n');
  }
  if (fieldGroup) {
    const passed = summary.filter(s => s.pass).length;
    const pending = summary.filter(s => s.fieldStatus === 'NOT_EVALUATED').length;
    console.log(`${fieldGroup}: ${passed} passed, ${summary.length - passed - pending} failed, ${pending} not evaluated (${summary.length}/${selectedCases.length} executed)`);
    if (mode !== 'baseline' && passed !== selectedCases.length) process.exitCode = 1;
  } else if (mode !== 'baseline') {
    assert.equal(summary.filter(x => !x.pass && !x.knownGap).length, 0);
  }
}
