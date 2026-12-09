import { expect, it } from 'vitest';
import { compare } from '../packages/compare-core/index';
import { resolveLocation, type DocInput } from '../packages/contracts/index';
import { textDoc } from './helpers';

function proportionalDoc(
  lines: { text: string; x: number; y: number; size: number; page: number }[],
  width: number,
  height: number,
): DocInput {
  const doc = textDoc(lines);
  for (const page of doc.pages) {
    page.width = width;
    page.height = height;
    const charsById = new Map(page.chars.map(c => [c.id, c]));
    for (const line of page.lines) {
      let cursor = line.baseline[0];
      for (const id of line.charIds) {
        const ch = charsById.get(id)!;
        const adv = ch.size * 0.45;
        ch.origin = [cursor, line.baseline[1]];
        ch.quad = [
          cursor,
          line.baseline[1] - ch.size,
          cursor + adv,
          line.baseline[1] - ch.size,
          cursor,
          line.baseline[1] + 2,
          cursor + adv,
          line.baseline[1] + 2,
        ];
        cursor += adv;
      }
    }
  }
  return doc;
}

const bodyA = 'The operator must log each inspection and report any observed defects';
const bodyB = 'within two working days';
const bodyC = 'to the designated supervisor.';
const fullBody = `${bodyA} ${bodyB} ${bodyC}`;

const shortFirst = 'Workers must report observed faults';
const shortTail = 'to their supervisor.';
const shortFull = `${shortFirst} ${shortTail}`;

it('pairs signed office amounts across swapped physical pages with centered printed page numbers', () => {
  const makeCenteredOffices = (revised: boolean, edited: boolean) => {
    const officeFor = (page: 1 | 2) => {
      const north = (page === 1) === !revised;
      const office = north ? 'North office' : 'South office';
      const amount = (!revised || !edited)
        ? (north ? 100 : 200)
        : (north ? 200 : 100);
      return [
        { text: office, x: 45, y: 744, size: 9, page: page - 1 },
        { text: `Page ${page}`, x: 291.74, y: 754, size: 9, page: page - 1 },
        { text: `Limit USD ${amount}`, x: 45, y: 769, size: 9, page: page - 1 },
        { text: `Approved by ${office}.`, x: 45, y: 787, size: 9, page: page - 1 },
      ];
    };
    return proportionalDoc(
      [
        { text: 'Inspection procedure.', x: 108, y: 182, size: 11, page: 0 },
        ...(!revised ? [{ text: bodyA, x: 108, y: 722, size: 11, page: 0 }] : []),
        ...officeFor(1),
        ...(revised
          ? [
              { text: bodyA, x: 108, y: 62, size: 11, page: 1 },
              { text: bodyB, x: 108, y: 77, size: 11, page: 1 },
              { text: bodyC, x: 108, y: 92, size: 11, page: 1 },
            ]
          : [
              { text: bodyB, x: 108, y: 62, size: 11, page: 1 },
              { text: bodyC, x: 108, y: 77, size: 11, page: 1 },
            ]),
        { text: 'Record retention.', x: 108, y: 252, size: 11, page: 1 },
        ...officeFor(2),
      ],
      612,
      792,
    );
  };

  // 1. offices-edit-centered: 2/2 amount edits in both directions, paired to North and South.
  const oldEdit = makeCenteredOffices(false, true);
  const newEdit = makeCenteredOffices(true, true);
  for (const [rev, [left, right]] of [
    [false, [oldEdit, newEdit]],
    [true, [newEdit, oldEdit]],
  ] as const) {
    const res = compare(left, right);
    expect(res.status).toBe('complete_for_scope');
    expect(res.unresolved).toEqual([]);
    expect(res.alignment.filter(a => a.passage)).toHaveLength(1);

    const textEdits = res.differences.filter(d => d.hasTextChange);
    expect(textEdits).toHaveLength(2);
    for (const d of textEdits) {
      expect(d.oldText).not.toMatch(/^Page \d+$/);
      expect(d.newText).not.toMatch(/^Page \d+$/);
      for (const loc of [...d.left, ...d.right, ...d.textOps.flatMap(o => [...o.left, ...o.right])]) {
        expect(resolveLocation(loc, [left, right])).toBe(true);
      }
    }

    const expectedEdits = !rev
      ? [
          { oldText: 'Limit USD 100', newText: 'Limit USD 200', leftPage: 0, rightPage: 1, del: '1', ins: '2' },
          { oldText: 'Limit USD 200', newText: 'Limit USD 100', leftPage: 1, rightPage: 0, del: '2', ins: '1' },
        ]
      : [
          { oldText: 'Limit USD 100', newText: 'Limit USD 200', leftPage: 0, rightPage: 1, del: '1', ins: '2' },
          { oldText: 'Limit USD 200', newText: 'Limit USD 100', leftPage: 1, rightPage: 0, del: '2', ins: '1' },
        ];

    for (const exp of expectedEdits) {
      const card = textEdits.find(
        d =>
          d.oldText === exp.oldText
          && d.newText === exp.newText
          && d.left.every(l => l.pageIndex === exp.leftPage)
          && d.right.every(l => l.pageIndex === exp.rightPage),
      );
      expect(card).toBeDefined();
      const nonEqual = card!.textOps.filter(o => o.kind !== 'equal').map(o => [o.kind, o.text]);
      expect(nonEqual).toEqual([
        ['delete', exp.del],
        ['insert', exp.ins],
      ]);
    }
  }

  // 2. offices-move-centered: 0 amount edits and 0 page-number edits in both directions.
  const oldMove = makeCenteredOffices(false, false);
  const newMove = makeCenteredOffices(true, false);
  for (const [left, right] of [
    [oldMove, newMove],
    [newMove, oldMove],
  ] as const) {
    const res = compare(left, right);
    expect(res.status).toBe('complete_for_scope');
    expect(res.unresolved).toEqual([]);
    expect(res.alignment.filter(a => a.passage)).toHaveLength(1);
    expect(res.differences.filter(d => d.hasTextChange)).toEqual([]);
  }

  // 3. 10-page document where centered page numbers transition from 1-digit "Page 9" to 2-digit "Page 10"
  // (shifting the centered folio's left origin while keeping horizontal center 306.0).
  const makeTenPageCenteredOffices = (revised: boolean, edited: boolean) => {
    const centeredX = (text: string) => 306 - (text.length * 9 * 0.45) / 2;
    const preface = Array.from({ length: 8 }, (_, idx) => {
      const p = idx + 1;
      const folio = `Page ${p}`;
      return [
        { text: `Preface part ${p} contains unchanged records.`, x: 108, y: 182, size: 11, page: idx },
        { text: folio, x: centeredX(folio), y: 754, size: 9, page: idx },
      ];
    }).flat();
    const officeFor = (tailIdx: 1 | 2) => {
      const pageNum = 8 + tailIdx; // 9 and 10
      const north = (tailIdx === 1) === !revised;
      const office = north ? 'North office' : 'South office';
      const amount = (!revised || !edited) ? (north ? 100 : 200) : (north ? 200 : 100);
      const folio = `Page ${pageNum}`;
      return [
        { text: office, x: 45, y: 744, size: 9, page: pageNum - 1 },
        { text: folio, x: centeredX(folio), y: 754, size: 9, page: pageNum - 1 },
        { text: `Limit USD ${amount}`, x: 45, y: 769, size: 9, page: pageNum - 1 },
        { text: `Approved by ${office}.`, x: 45, y: 787, size: 9, page: pageNum - 1 },
      ];
    };
    return proportionalDoc(
      [
        ...preface,
        { text: 'Inspection procedure.', x: 108, y: 182, size: 11, page: 8 },
        ...(!revised ? [{ text: bodyA, x: 108, y: 722, size: 11, page: 8 }] : []),
        ...officeFor(1),
        ...(revised
          ? [
              { text: bodyA, x: 108, y: 62, size: 11, page: 9 },
              { text: bodyB, x: 108, y: 77, size: 11, page: 9 },
              { text: bodyC, x: 108, y: 92, size: 11, page: 9 },
            ]
          : [
              { text: bodyB, x: 108, y: 62, size: 11, page: 9 },
              { text: bodyC, x: 108, y: 77, size: 11, page: 9 },
            ]),
        { text: 'Record retention.', x: 108, y: 252, size: 11, page: 9 },
        ...officeFor(2),
      ],
      612,
      792,
    );
  };

  for (const [left, right] of [
    [makeTenPageCenteredOffices(false, true), makeTenPageCenteredOffices(true, true)],
    [makeTenPageCenteredOffices(true, true), makeTenPageCenteredOffices(false, true)],
  ] as const) {
    const res = compare(left, right);
    expect(res.status).toBe('complete_for_scope');
    expect(res.unresolved).toEqual([]);
    const edits = res.differences.filter(d => d.hasTextChange);
    expect(edits).toHaveLength(2);
    expect(
      edits.some(
        d =>
          d.oldText === 'Limit USD 100'
          && d.newText === 'Limit USD 200'
          && d.left.every(l => l.pageIndex === 8)
          && d.right.every(l => l.pageIndex === 9),
      ),
    ).toBe(true);
    expect(
      edits.some(
        d =>
          d.oldText === 'Limit USD 200'
          && d.newText === 'Limit USD 100'
          && d.left.every(l => l.pageIndex === 9)
          && d.right.every(l => l.pageIndex === 8),
      ),
    ).toBe(true);
  }

  for (const [left, right] of [
    [makeTenPageCenteredOffices(false, false), makeTenPageCenteredOffices(true, false)],
    [makeTenPageCenteredOffices(true, false), makeTenPageCenteredOffices(false, false)],
  ] as const) {
    const res = compare(left, right);
    expect(res.status).toBe('complete_for_scope');
    expect(res.unresolved).toEqual([]);
    expect(res.differences.filter(d => d.hasTextChange)).toEqual([]);
  }
});

it('surfaces relative order across 8pt and 12pt x=90 page-prefixed lines while keeping x=45 outdented footers clear', () => {
  const makeStampDoc = (revised: boolean, x: number, stampSize: number, wording: (page: number, row: number) => string) =>
    textDoc([
      { text: 'North inspection.', x: 108, y: 180, size: 10, page: 0 },
      { text: revised ? shortFull : shortFirst, x: 108, y: 635, size: 10, page: 0 },
      { text: wording(1, 1), x, y: 760, size: stampSize, page: 0 },
      { text: wording(1, 2), x, y: 790, size: stampSize, page: 0 },
      ...(!revised ? [{ text: shortTail, x: 108, y: 105, size: 10, page: 1 }] : []),
      { text: 'Retain inspection records.', x: 108, y: 410, size: 10, page: 1 },
      { text: wording(2, 1), x, y: 760, size: stampSize, page: 1 },
      { text: wording(2, 2), x, y: 790, size: stampSize, page: 1 },
    ]);

  // 1. order-90-8 / order-68-8 / order-67-8 and 12pt x=90: all body-lane-overlapping lines without a folio anchor surface relative order.
  for (const [xPos, stampSize] of [
    [90, 8],
    [68, 8],
    [67, 8],
    [90, 12],
  ] as const) {
    const oldDoc = makeStampDoc(false, xPos, stampSize, (p, i) => `Page ${p} covers Schedule ${i}.`);
    const newDoc = makeStampDoc(true, xPos, stampSize, (p, i) => `Page ${p} covers Schedule ${i}.`);
    for (const [rev, [left, right]] of [
      [false, [oldDoc, newDoc]],
      [true, [newDoc, oldDoc]],
    ] as const) {
      const res = compare(left, right);
      expect(res.differences.filter(d => d.hasTextChange)).toEqual([]);
      expect(res.differences.filter(d => d.kind === 'Moved')).toEqual([]);
      expect(res.unresolved).toHaveLength(1);

      const notice = res.unresolved[0];
      expect(notice.reason).toBe('ambiguous_match');
      const expectedDirection = !rev
        ? 'Baseline places “to their supervisor.” after “Page 1 covers Schedule 1.”, “Page 1 covers Schedule 2.”; Revised places “to their supervisor.” before “Page 1 covers Schedule 1.”, “Page 1 covers Schedule 2.”.'
        : 'Baseline places “to their supervisor.” before “Page 1 covers Schedule 1.”, “Page 1 covers Schedule 2.”; Revised places “to their supervisor.” after “Page 1 covers Schedule 1.”, “Page 1 covers Schedule 2.”.';
      expect(notice.message).toContain(expectedDirection);
      for (const sideLocs of [notice.left, notice.right]) {
        expect(sideLocs.some(l => l.text === 'Page 1 covers Schedule 1.' && l.pageIndex === 0)).toBe(true);
        expect(sideLocs.some(l => l.text === 'Page 1 covers Schedule 2.' && l.pageIndex === 0)).toBe(true);
        expect(sideLocs.some(l => l.text.includes('Workers must report observed faults'))).toBe(true);
        expect(sideLocs.some(l => l.text.includes('to their supervisor.'))).toBe(true);
      }
      for (const loc of [...notice.left, ...notice.right]) {
        expect(resolveLocation(loc, [left, right])).toBe(true);
      }

      if (stampSize === 8) {
        expect(res.alignment.filter(a => a.passage)).toHaveLength(1);
        expect(res.differences).toHaveLength(1);
        expect(res.differences[0].oldText).toBe(shortFull);
        expect(res.differences[0].reviewReasons.some(r => r.includes(expectedDirection))).toBe(true);
      } else {
        expect(res.differences).toEqual([]);
      }
    }
  }

  // 2. Outdented x=45 8pt markers and folio-anchored x=45/x=75 8pt footer stacks remain established margin furniture with zero order conflicts.
  const oldOutdented = makeStampDoc(false, 45, 8, (p, i) => `Page ${p} archive marker ${i}.`);
  const newOutdented = makeStampDoc(true, 45, 8, (p, i) => `Page ${p} archive marker ${i}.`);
  for (const [left, right] of [
    [oldOutdented, newOutdented],
    [newOutdented, oldOutdented],
  ] as const) {
    const res = compare(left, right);
    expect(res.status).toBe('complete_for_scope');
    expect(res.unresolved).toEqual([]);
    expect(res.differences.filter(d => d.hasTextChange)).toEqual([]);
    expect(res.differences.filter(d => d.kind === 'Moved')).toEqual([]);
    expect(res.alignment.filter(a => a.passage)).toHaveLength(1);
  }

  for (const xFooter of [45, 75]) {
    const makeFolioFooterDoc = (revised: boolean) =>
      proportionalDoc(
        [
          { text: 'Inspection procedure.', x: 108, y: 182, size: 11, page: 0 },
          ...(!revised ? [{ text: bodyA, x: 108, y: 672, size: 11, page: 0 }] : []),
          { text: 'Page 1 archive marker 1', x: xFooter, y: 726, size: 8, page: 0 },
          { text: 'Page 1 archive marker 2', x: xFooter, y: 744, size: 8, page: 0 },
          { text: 'Page 1 archive marker 3', x: xFooter, y: 762, size: 8, page: 0 },
          { text: 'Page 1 of 2', x: xFooter, y: 780, size: 8, page: 0 },
          ...(revised
            ? [
                { text: bodyA, x: 108, y: 62, size: 11, page: 1 },
                { text: bodyB, x: 108, y: 77, size: 11, page: 1 },
                { text: bodyC, x: 108, y: 92, size: 11, page: 1 },
              ]
            : [
                { text: bodyB, x: 108, y: 62, size: 11, page: 1 },
                { text: bodyC, x: 108, y: 77, size: 11, page: 1 },
              ]),
          { text: 'Record retention.', x: 108, y: 252, size: 11, page: 1 },
          { text: 'Page 2 archive marker 1', x: xFooter, y: 726, size: 8, page: 1 },
          { text: 'Page 2 archive marker 2', x: xFooter, y: 744, size: 8, page: 1 },
          { text: 'Page 2 archive marker 3', x: xFooter, y: 762, size: 8, page: 1 },
          { text: 'Page 2 of 2', x: xFooter, y: 780, size: 8, page: 1 },
        ],
        612,
        792,
      );
    for (const [left, right] of [
      [makeFolioFooterDoc(false), makeFolioFooterDoc(true)],
      [makeFolioFooterDoc(true), makeFolioFooterDoc(false)],
    ] as const) {
      const res = compare(left, right);
      expect(res.status).toBe('complete_for_scope');
      expect(res.unresolved).toEqual([]);
      expect(res.differences.filter(d => d.hasTextChange)).toEqual([]);
      expect(res.differences.filter(d => d.kind === 'Moved')).toEqual([]);
      expect(res.alignment.filter(a => a.passage)).toHaveLength(1);
    }
  }
});

it('preserves opposite page-edge controls: fixed header/footer, P1-only QA-730->QA-731, margin deletion, and Page 3 whitespace/digit edits', () => {
  const makeBase = (
    revised: boolean,
    opts: { header?: boolean; footer?: boolean; refEdit?: boolean; marginDel?: boolean },
  ) =>
    proportionalDoc(
      [
        ...(opts.header ? [{ text: 'Workshop handbook', x: 45, y: 22, size: 9, page: 0 }] : []),
        { text: 'Inspection procedure.', x: 108, y: 182, size: 11, page: 0 },
        ...(!revised ? [{ text: bodyA, x: 108, y: 722, size: 11, page: 0 }] : []),
        ...(opts.refEdit
          ? [{ text: `Form ref: ${revised ? 'QA-731' : 'QA-730'}`, x: 45, y: 756, size: 9, page: 0 }]
          : []),
        ...(!revised && opts.marginDel
          ? [{ text: 'except during maintenance', x: 108, y: 764, size: 11, page: 0 }]
          : []),
        ...(opts.footer || opts.refEdit ? [{ text: 'Page 1', x: 291.74, y: 774, size: 9, page: 0 }] : []),
        ...(opts.header ? [{ text: 'Workshop handbook', x: 45, y: 22, size: 9, page: 1 }] : []),
        ...(revised
          ? [
              { text: bodyA, x: 108, y: 62, size: 11, page: 1 },
              { text: bodyB, x: 108, y: 77, size: 11, page: 1 },
              { text: bodyC, x: 108, y: 92, size: 11, page: 1 },
            ]
          : [
              { text: bodyB, x: 108, y: 62, size: 11, page: 1 },
              { text: bodyC, x: 108, y: 77, size: 11, page: 1 },
            ]),
        { text: 'Record retention.', x: 108, y: 252, size: 11, page: 1 },
        ...(opts.refEdit ? [{ text: 'Form ref: QA-730', x: 45, y: 756, size: 9, page: 1 }] : []),
        ...(opts.footer || opts.refEdit ? [{ text: 'Page 2', x: 291.74, y: 774, size: 9, page: 1 }] : []),
      ],
      612,
      792,
    );

  // Fixed header and fixed footer repagination only.
  for (const opts of [{ header: true }, { footer: true }]) {
    const oldDoc = makeBase(false, opts);
    const newDoc = makeBase(true, opts);
    for (const [left, right] of [[oldDoc, newDoc], [newDoc, oldDoc]] as const) {
      const res = compare(left, right);
      expect(res.status).toBe('complete_for_scope');
      expect(res.unresolved).toEqual([]);
      expect(res.differences.filter(d => d.hasTextChange)).toEqual([]);
      expect(res.alignment.filter(a => a.passage)).toHaveLength(1);
      expect(res.alignment.find(a => a.passage)!.passage!.left.map(l => l.text).join(' ')).toBe(fullBody);
    }
  }

  // one-ref: QA-730 -> QA-731 strictly on Page 1; Page 2's QA-730 does not substitute for it.
  const oldRef = makeBase(false, { refEdit: true });
  const newRef = makeBase(true, { refEdit: true });
  for (const [rev, [left, right]] of [[false, [oldRef, newRef]], [true, [newRef, oldRef]]] as const) {
    const res = compare(left, right);
    expect(res.status).toBe('complete_for_scope');
    expect(res.unresolved).toEqual([]);
    const edits = res.differences.filter(d => d.hasTextChange);
    expect(edits).toHaveLength(1);
    expect(edits[0].oldText).toBe(rev ? 'Form ref: QA-731' : 'Form ref: QA-730');
    expect(edits[0].newText).toBe(rev ? 'Form ref: QA-730' : 'Form ref: QA-731');
    expect(edits[0].left.every(l => l.pageIndex === 0)).toBe(true);
    expect(edits[0].right.every(l => l.pageIndex === 0)).toBe(true);
    const nonEqual = edits[0].textOps.filter(o => o.kind !== 'equal').map(o => [o.kind, o.text]);
    expect(nonEqual).toEqual(rev ? [['delete', '1'], ['insert', '0']] : [['delete', '0'], ['insert', '1']]);
  }

  // margin-deletion: except during maintenance stays visible on Page 1.
  const oldMargin = makeBase(false, { marginDel: true });
  const newMargin = makeBase(true, { marginDel: true });
  const fwdMargin = compare(oldMargin, newMargin);
  expect(fwdMargin.differences.filter(d => d.hasTextChange).map(d => [d.kind, d.oldText, d.left[0]?.pageIndex])).toEqual([
    ['Removed', 'except during maintenance', 0],
  ]);
  const revMargin = compare(newMargin, oldMargin);
  expect(revMargin.differences.filter(d => d.hasTextChange).map(d => [d.kind, d.newText, d.right[0]?.pageIndex])).toEqual([
    ['Added', 'except during maintenance', 0],
  ]);

  // Page-number character controls: identical -> 0 edits; extra space -> whitespace_only; Page 3 -> Page 4 -> digit edit.
  const makeCounterDoc = (folio: string) =>
    proportionalDoc(
      [
        { text: 'Inspection procedure.', x: 108, y: 182, size: 11, page: 0 },
        { text: folio, x: 291.74, y: 774, size: 9, page: 0 },
      ],
      612,
      792,
    );
  const page3 = makeCounterDoc('Page 3');
  const pageDoubleSpace3 = makeCounterDoc('Page  3');
  const page4 = makeCounterDoc('Page 4');

  expect(compare(page3, makeCounterDoc('Page 3')).differences).toEqual([]);

  const spaceRes = compare(page3, pageDoubleSpace3);
  expect(spaceRes.differences).toHaveLength(1);
  expect(spaceRes.differences[0].facts).toEqual(['whitespace_only']);
  expect(spaceRes.differences[0].textOps.map(o => [o.kind, o.text])).toEqual([
    ['equal', 'Page '],
    ['insert', ' '],
    ['equal', '3'],
  ]);

  const numRes = compare(page3, page4);
  expect(numRes.differences).toHaveLength(1);
  expect(numRes.differences[0].facts).toEqual([]);
  expect(numRes.differences[0].textOps.map(o => [o.kind, o.text])).toEqual([
    ['equal', 'Page '],
    ['delete', '3'],
    ['insert', '4'],
  ]);

  // Body-column or paragraph-spaced 8pt clauses stacked above an equally sized
  // running folio (`Page N of 2`) retain their relative-order review notice
  // whether or not the clauses end with a period, while compact outdented
  // folio-anchored footers (`dy = 18`) remain pure page breaks even when a
  // footer row ends with an unchanged period on both sides.
  for (const [clauseX, dot] of [[108, '.'], [108, ''], [75, '.'], [75, '']] as const) {
    const head = 'Workers must report observed faults';
    const tail = 'to their supervisor.';
    const makeFolioClauseDoc = (revised: boolean) =>
      proportionalDoc(
        [
          { text: 'North inspection.', x: 108, y: 180, size: 10, page: 0 },
          { text: revised ? `${head} ${tail}` : head, x: 108, y: 635, size: 10, page: 0 },
          { text: `Page 1 covers Schedule 1${dot}`, x: clauseX, y: 760, size: 8, page: 0 },
          { text: `Page 1 covers Schedule 2${dot}`, x: clauseX, y: 790, size: 8, page: 0 },
          { text: 'Page 1 of 2', x: clauseX, y: 820, size: 8, page: 0 },
          ...(revised ? [] : [{ text: tail, x: 108, y: 105, size: 10, page: 1 }]),
          { text: 'Retain inspection records.', x: 108, y: 410, size: 10, page: 1 },
          { text: `Page 2 covers Schedule 1${dot}`, x: clauseX, y: 760, size: 8, page: 1 },
          { text: `Page 2 covers Schedule 2${dot}`, x: clauseX, y: 790, size: 8, page: 1 },
          { text: 'Page 2 of 2', x: clauseX, y: 820, size: 8, page: 1 },
        ],
        612,
        850,
      );
    const oldFolioClause = makeFolioClauseDoc(false);
    const newFolioClause = makeFolioClauseDoc(true);
    for (const [left, right] of [[oldFolioClause, newFolioClause], [newFolioClause, oldFolioClause]] as const) {
      const res = compare(left, right);
      expect(res.status).toBe('partial');
      expect(res.differences.filter(d => d.hasTextChange)).toEqual([]);
      expect(res.unresolved).toHaveLength(1);
      expect(res.unresolved[0]?.message).toContain(`“Page 1 covers Schedule 1${dot}”`);
      expect(res.unresolved[0]?.message).toContain(`“Page 1 covers Schedule 2${dot}”`);
    }
  }

  for (const firstRowDot of ['', '.'] as const) {
    const makeDottedFolioFooter = (revised: boolean) =>
      proportionalDoc(
        [
          { text: 'Inspection procedure.', x: 108, y: 182, size: 11, page: 0 },
          ...(revised ? [] : [{ text: bodyA, x: 108, y: 672, size: 11, page: 0 }]),
          { text: `Page 1 archive marker 1${firstRowDot}`, x: 75, y: 726, size: 8, page: 0 },
          { text: 'Page 1 archive marker 2', x: 75, y: 744, size: 8, page: 0 },
          { text: 'Page 1 archive marker 3', x: 75, y: 762, size: 8, page: 0 },
          { text: 'Page 1 of 2', x: 75, y: 780, size: 8, page: 0 },
          ...(revised
            ? [
                { text: bodyA, x: 108, y: 62, size: 11, page: 1 },
                { text: bodyB, x: 108, y: 77, size: 11, page: 1 },
                { text: bodyC, x: 108, y: 92, size: 11, page: 1 },
              ]
            : [
                { text: bodyB, x: 108, y: 62, size: 11, page: 1 },
                { text: bodyC, x: 108, y: 77, size: 11, page: 1 },
              ]),
          { text: 'Record retention.', x: 108, y: 252, size: 11, page: 1 },
          { text: `Page 2 archive marker 1${firstRowDot}`, x: 75, y: 726, size: 8, page: 1 },
          { text: 'Page 2 archive marker 2', x: 75, y: 744, size: 8, page: 1 },
          { text: 'Page 2 archive marker 3', x: 75, y: 762, size: 8, page: 1 },
          { text: 'Page 2 of 2', x: 75, y: 780, size: 8, page: 1 },
        ],
        612,
        792,
      );
    const oldFooter = makeDottedFolioFooter(false);
    const newFooter = makeDottedFolioFooter(true);
    for (const [left, right] of [[oldFooter, newFooter], [newFooter, oldFooter]] as const) {
      const res = compare(left, right);
      expect(res.status).toBe('complete_for_scope');
      expect(res.unresolved).toEqual([]);
      expect(res.differences.filter(d => d.hasTextChange)).toEqual([]);
      expect(res.alignment.some(a => a.passage)).toBe(true);
    }
  }

  for (const folioY of [798, 799] as const) {
    const makeShiftedFolioClauseDoc = (revised: boolean) =>
      proportionalDoc(
        [
          { text: 'North inspection.', x: 108, y: 180, size: 10, page: 0 },
          { text: revised ? shortFull : shortFirst, x: 108, y: 635, size: 10, page: 0 },
          { text: 'Page 1 covers Schedule 1.', x: 75, y: 760, size: 8, page: 0 },
          { text: 'Page 1 covers Schedule 2.', x: 75, y: 778, size: 8, page: 0 },
          { text: 'Page 1 of 2', x: 75, y: folioY, size: 8, page: 0 },
          ...(revised ? [] : [{ text: shortTail, x: 108, y: 105, size: 10, page: 1 }]),
          { text: 'Retain inspection records.', x: 108, y: 410, size: 10, page: 1 },
          { text: 'Page 2 covers Schedule 1.', x: 75, y: 760, size: 8, page: 1 },
          { text: 'Page 2 covers Schedule 2.', x: 75, y: 778, size: 8, page: 1 },
          { text: 'Page 2 of 2', x: 75, y: folioY, size: 8, page: 1 },
        ],
        612,
        850,
      );
    const oldDoc = makeShiftedFolioClauseDoc(false);
    const newDoc = makeShiftedFolioClauseDoc(true);
    for (const [left, right] of [[oldDoc, newDoc], [newDoc, oldDoc]] as const) {
      const res = compare(left, right);
      expect(res.status).toBe('partial');
      expect(res.differences.filter(d => d.hasTextChange)).toEqual([]);
      expect(res.unresolved).toHaveLength(1);
      expect(res.unresolved[0]?.message).toContain('“Page 1 covers Schedule 1.”');
      expect(res.unresolved[0]?.message).toContain('“Page 1 covers Schedule 2.”');
    }
  }

  for (const folioY of [782, 783] as const) {
    const makeShiftedFolioFooter = (revised: boolean) =>
      proportionalDoc(
        [
          { text: 'Inspection procedure.', x: 108, y: 182, size: 11, page: 0 },
          ...(revised ? [] : [{ text: bodyA, x: 108, y: 672, size: 11, page: 0 }]),
          { text: 'Page 1 archive marker 1.', x: 75, y: 726, size: 8, page: 0 },
          { text: 'Page 1 archive marker 2', x: 75, y: 744, size: 8, page: 0 },
          { text: 'Page 1 archive marker 3', x: 75, y: 762, size: 8, page: 0 },
          { text: 'Page 1 of 2', x: 75, y: folioY, size: 8, page: 0 },
          ...(revised
            ? [
                { text: bodyA, x: 108, y: 62, size: 11, page: 1 },
                { text: bodyB, x: 108, y: 77, size: 11, page: 1 },
                { text: bodyC, x: 108, y: 92, size: 11, page: 1 },
              ]
            : [
                { text: bodyB, x: 108, y: 62, size: 11, page: 1 },
                { text: bodyC, x: 108, y: 77, size: 11, page: 1 },
              ]),
          { text: 'Record retention.', x: 108, y: 252, size: 11, page: 1 },
          { text: 'Page 2 archive marker 1.', x: 75, y: 726, size: 8, page: 1 },
          { text: 'Page 2 archive marker 2', x: 75, y: 744, size: 8, page: 1 },
          { text: 'Page 2 archive marker 3', x: 75, y: 762, size: 8, page: 1 },
          { text: 'Page 2 of 2', x: 75, y: folioY, size: 8, page: 1 },
        ],
        612,
        792,
      );
    const oldFooter = makeShiftedFolioFooter(false);
    const newFooter = makeShiftedFolioFooter(true);
    for (const [left, right] of [[oldFooter, newFooter], [newFooter, oldFooter]] as const) {
      const res = compare(left, right);
      expect(res.status).toBe('complete_for_scope');
      expect(res.unresolved).toEqual([]);
      expect(res.differences.filter(d => d.hasTextChange)).toEqual([]);
      expect(res.alignment.some(a => a.passage)).toBe(true);
    }
  }
});
