import assert from 'node:assert/strict';
import { resolveLocation, snapshotDigest, type Character, type CompareResultV2, type DocInput, type SourceLocation } from '../../../packages/contracts/index';
import { assertPairedFieldEdit, assertPrintedFieldLinks, premiumUsdLayouts, premiumUsdTruth, type PrintedFields } from './premium-usd';

export const formalLayouts = ['field-inventory-side', 'field-inventory-body'];
export const controlLayouts = [
  'field-table-stationary', 'field-table-above-opening', 'field-table-after-opening', 'field-table-true-edits',
  'field-inventory-side-word', 'field-inventory-body-word',
  'field-inventory-side-copy', 'field-inventory-body-copy',
  'field-ending-center-still', 'field-ending-center-moved',
  'field-ending-aligned-still', 'field-ending-aligned-moved',
  'field-ending-side-aligned-moved',
  'field-ending-note-still', 'field-ending-note-moved',
  'field-section-both-retained', 'field-section-north-removed', 'field-section-south-removed',
  'field-section-north-removed-south-edit', 'field-section-north-moved-to-south',
  'field-section-moved-only-north-title', 'field-section-north-stays',
  'field-section-retained-distinct', 'field-section-edited-distinct',
  'field-section-note-crosses', 'field-section-note-crosses-near', 'field-section-note-stays',
];
export const diagnosticLayouts = [
  'field-transfer-side', 'field-transfer-body',
  ...['aligned', 'hanging'].flatMap(layout => ['', '-amount'].map(edit => 'field-usd-' + layout + edit)),
  ...['near', 'far'].flatMap(layout => ['', '-year'].map(edit => 'field-rate-' + layout + edit)),
  ...['plain', 'encoded'].flatMap(layout => ['', '-word'].map(edit => 'field-marker-' + layout + edit)),
];
export const fieldGroups = new Map([
  ['formal', formalLayouts], ['controls', controlLayouts], ['diagnostics', diagnosticLayouts],
  ['premium-usd', premiumUsdLayouts],
]);
export const fieldLayouts = new Set([...fieldGroups.values()].flat());
export type Docs = [DocInput, DocInput];
export type Source = { page: number; chars: Character[]; text: string };
type Edit = { source: Source; changed: Character[] };

export type FieldTruth = {
  printed?: PrintedFields;
  body?: Source[];
  table?: Source[];
  pairedRows?: Source[];
  tableMoved?: boolean;
  movedRows?: Source[];
  orderWitnesses?: Source[];
  oneSidedRow?: Source;
  oneSidedRows?: Source[];
  duplicateHeads?: Source[];
  query: Source[]; // Real user lookups with independently authored page and position.
  edit?: Edit;
  edits?: Edit[];
  marker?: Source;
};

export function editsOf(truth: FieldTruth): Edit[] {
  return [...(truth.edit ? [truth.edit] : []), ...(truth.edits ?? [])];
}

export function oneSidedOf(truth: FieldTruth): Source[] {
  return [...(truth.oneSidedRow ? [truth.oneSidedRow] : []), ...(truth.oneSidedRows ?? [])];
}
export type Checks = { name: string; status: 'PASS' | 'FAIL' | 'NOT_EVALUATED'; detail?: string }[];

const inventory = 'Inventory record Every workshop keeps a daily inventory of its instruments. At closing time the clerk counts the boxes, compares the seals against the register, writes down the storage location, and checks the condition of the remaining instruments before signing the inventory sheet.';
const transfer = 'Tool transfer procedure Each workshop transfers its tools at the end of every shift and records the number of shelves and the condition of each case before the receiving clerk signs for the delivery. The clerk checks that the labels match the entries in the register and that each seal is present on the correct container. Any unexplained shortage is reported to the shift lead before the clerk releases the container to the next team. The lead compares the written count with the physical count and records the result beside the corresponding lot entry. Both clerks keep a signed copy and describe any outstanding items on the transfer sheet before filing the signed copy in the records room.';

// Select from the PDF's extracted glyphs at the position specified by its author.
// A changed fixture must fail here before any product conclusion is scored.
function sourceAt(doc: DocInput, page: number, x: number, y: number, phrase?: string): Source {
  const p = doc.pages[page - 1];
  const lines = p.lines.filter(l => Math.abs(l.baseline[0] - x) < 0.05 && Math.abs(l.baseline[1] - y) < 0.05);
  assert.equal(lines.length, 1, `Fixture needs one source row at p${page} (${x},${y})`);
  const charsById = new Map(p.chars.map(c => [c.id, c]));
  const row = lines[0].charIds.map(id => charsById.get(id)!);
  const text = row.map(c => c.text).join('');
  if (!phrase) return { page, chars: row, text };
  const start = text.indexOf(phrase);
  assert.ok(start >= 0 && start === text.lastIndexOf(phrase), `Fixture needs unique “${phrase}” at p${page} (${x},${y}): ${text}`);
  const chars = row.slice(start, start + phrase.length); // All authored rows use BMP scalars.
  assert.equal(chars.map(c => c.text).join(''), phrase);
  return { page, chars, text: phrase };
}

function expectedEdit(source: Source, start: number, end: number): Edit {
  return {source, changed: source.chars.slice(start, end)};
}

export function fieldTruth(id: string, doc: DocInput, revised: boolean): FieldTruth {
  assert.ok(fieldLayouts.has(id), 'Unknown field fixture: ' + id);
  const at = (p: number, x: number, y: number, text?: string) => sourceAt(doc, p, x, y, text);
  if (premiumUsdLayouts.includes(id)) return premiumUsdTruth(id, revised, at);
  if (formalLayouts.includes(id)) {
    const page = revised ? 2 : 1, y = revised ? 61 : 703;
    const body = [0, 10, 20, 30, 40].map(dy => at(page, 213, y + dy));
    if (!revised) body.push(at(2, 213, 61));
    assert.equal(body.map(s => s.text).join(' '), inventory, 'Authored inventory paragraph');
    const headerY = revised ? 135 : 95;
    const table = [
      at(2, id.endsWith('-side') ? 68 : 213, headerY, 'STORAGE TABLE:'),
      at(2, 81, headerY + 26, 'Item'), at(2, 315, headerY + 26, 'Count'),
      at(2, 81, headerY + 41, 'Box A'), at(2, 315, headerY + 41, '19'),
    ];
    return { body, table, query: [
      at(page, 213, y, 'Inventory record'), at(2, 213, revised ? 101 : 61, 'remaining instruments'), ...table,
      at(1, 293, 801, 'Page 1'), at(2, 293, 801, 'Page 2'),
    ] };
  }
  if (id.startsWith('field-table-')) {
    const edited = id === 'field-table-true-edits';
    const tableMoved = id === 'field-table-above-opening' || id === 'field-table-after-opening';
    const page = revised ? 2 : 1, y = revised ? 61 : 703;
    const body = [0, 10, 20, 30, 40].map(dy => at(page, 213, y + dy));
    if (!revised) body.push(at(2, 213, 61));
    assert.equal(body.map(s => s.text).join(' '), revised && edited ? inventory.replace('signing', 'filing') : inventory,
      'Authored inventory paragraph');
    const tablePage = !revised ? 2 : id === 'field-table-above-opening' ? 1 : id === 'field-table-after-opening' ? 1 : 2;
    const headerY = !revised ? 95 : id === 'field-table-above-opening' ? 305 : id === 'field-table-after-opening' ? 690 : 135;
    const countVal = revised && edited ? '27' : '19';
    const folio = revised && edited ? 'Page 3' : 'Page 2';
    const table = [
      at(tablePage, 68, headerY, 'STORAGE TABLE:'),
      at(tablePage, 81, headerY + 26, 'Item'), at(tablePage, 315, headerY + 26, 'Count'),
      at(tablePage, 81, headerY + 41, 'Box A'), at(tablePage, 315, headerY + 41, countVal),
    ];
    const edits = edited ? [
      expectedEdit(at(2, 213, revised ? 101 : 61, revised ? 'filing' : 'signing'), 0, revised ? 3 : 4),
      expectedEdit(table[4], 0, 2),
      expectedEdit(at(2, 293, 801, folio), 5, 6),
    ] : undefined;
    return {
      body: edited ? undefined : body,
      table,
      tableMoved,
      edits,
      query: [
        at(1, 213, 635, 'Access is recorded in the shift register.'),
        at(page, 213, y, 'Inventory record'),
        at(2, 213, revised ? 101 : 61, 'remaining instruments'),
        ...table,
        at(2, 213, 290, 'Stock cards remain on file.'),
        at(1, 293, 801, 'Page 1'),
        at(2, 293, 801, folio),
      ],
    };
  }
  if (id.startsWith('field-ending-')) {
    const moved = id.endsWith('-moved');
    const aligned = id.includes('-aligned-');
    const addedNote = id.includes('-note-');
    const headingX = id.includes('-side-') ? 68 : 213;
    const folioX = aligned ? 213 : 293;
    const page = revised ? 2 : 1, y = revised ? 61 : 703;
    const body = [0, 10, 20, 30, 40].map(dy => at(page, 213, y + dy));
    if (!revised) body.push(at(2, 213, 61));
    assert.equal(body.map(s => s.text).join(' '), inventory, 'Authored inventory paragraph');
    const headerY = revised ? 135 : 95;
    const table = [
      at(2, headingX, headerY, 'STORAGE TABLE:'),
      at(2, 81, headerY + 26, 'Item'), at(2, 315, headerY + 26, 'Count'),
      at(2, 81, headerY + 41, 'Box A'), at(2, 315, headerY + 41, '19'),
    ];
    const stock = at(2, 213, revised && moved ? 30 : 290, 'Stock cards remain on file.');
    const note = revised && addedNote ? at(1, 213, 690, 'The north bay opens on Friday.') : undefined;
    return {
      body,
      table,
      movedRows: moved ? [stock] : undefined,
      oneSidedRow: note,
      edit: note ? expectedEdit(note, 0, note.chars.length) : undefined,
      query: [
        at(1, 213, 635, 'Access is recorded in the shift register.'),
        ...(note ? [note] : []),
        at(page, 213, y, 'Inventory record'),
        at(2, 213, revised ? 101 : 61, 'remaining instruments'),
        ...table,
        stock,
        at(1, folioX, 801, 'Page 1'),
        at(2, folioX, 801, 'Page 2'),
      ],
    };
  }
  if (id.startsWith('field-section-')) {
    const first = 'Workers must report observed faults';
    const tail = 'to their supervisor.';
    const full = `${first} ${tail}`;
    const noteVariants = new Set([
      'field-section-note-crosses',
      'field-section-note-crosses-near',
      'field-section-note-stays',
    ]);
    if (noteVariants.has(id)) {
      const northHead = at(1, 108, 180, 'North inspection.');
      const northEnd = at(2, 108, revised ? 350 : 160, 'End of north inspection.');
      const southHead = at(2, 108, revised ? 390 : 205, 'South inspection.');
      const southEnd = at(2, 108, 550, 'End of south inspection.');
      const folio1 = at(1, 288, 818, 'Page 1');
      const folio2 = at(2, 288, 818, 'Page 2');
      const body = !revised
        ? [at(1, 108, 635, first), at(2, 108, 95, tail)]
        : [at(2, 108, 305, full)];
      const keepY = !revised
        ? 245
        : id === 'field-section-note-stays'
          ? 435
          : id === 'field-section-note-crosses-near'
            ? 246
            : 245;
      const keep = at(2, 108, keepY, 'Keep signed logs.');
      const noteMoved = id !== 'field-section-note-stays';
      const pairedRows = noteMoved
        ? [northHead, northEnd, southHead, southEnd]
        : [northHead, northEnd, southHead, keep, southEnd];
      return {
        body,
        movedRows: noteMoved ? [keep] : undefined,
        orderWitnesses: noteMoved ? [northEnd, southHead] : undefined,
        pairedRows,
        query: [northHead, northEnd, southHead, keep, southEnd, folio1, folio2],
      };
    }
    const northHead = at(1, 108, 180, 'North inspection.');
    const northEnd = at(2, 108, 160, 'End of north inspection.');
    const southHead = at(2, 108, 235, 'South inspection.');
    const southEnd = at(2, 108, 390, 'End of south inspection.');
    const folio1 = at(1, 288, 818, 'Page 1');
    const folio2 = at(2, 288, 818, 'Page 2');
    const moveVariants = new Set([
      'field-section-north-moved-to-south',
      'field-section-moved-only-north-title',
      'field-section-north-stays',
      'field-section-retained-distinct',
      'field-section-edited-distinct',
    ]);
    if (moveVariants.has(id)) {
      const hasCentral = id === 'field-section-north-moved-to-south'
        || id === 'field-section-retained-distinct'
        || id === 'field-section-edited-distinct';
      const hasDrivers = id === 'field-section-retained-distinct' || id === 'field-section-edited-distinct';
      const editedDrivers = id === 'field-section-edited-distinct';
      const movedToSouth = id !== 'field-section-north-stays';
      const central = hasCentral
        ? at(2, 108, 198, 'Central inspection. All gates remained locked throughout the shift.')
        : undefined;
      const body = !revised
        ? [at(1, 108, 635, first), at(2, 108, 95, tail)]
        : [at(2, 108, movedToSouth ? 305 : 95, full)];
      const verb = editedDrivers && revised ? 'log' : 'report';
      const drivers = hasDrivers
        ? at(2, 108, 340, `Drivers must ${verb} observed faults to their supervisor.`)
        : undefined;
      const witnesses = [northEnd, ...(central ? [central] : []), southHead];
      const pairedRows = [
        northHead,
        northEnd,
        ...(central ? [central] : []),
        southHead,
        ...(drivers ? [drivers] : []),
        southEnd,
      ];
      return {
        body,
        movedRows: movedToSouth ? body : undefined,
        orderWitnesses: movedToSouth ? witnesses : undefined,
        pairedRows,
        edit: editedDrivers ? expectedEdit(at(2, 108, 340, verb), 0, verb.length) : undefined,
        query: [...pairedRows, folio1, folio2],
      };
    }
    const keptNorth = id === 'field-section-both-retained' || id === 'field-section-south-removed';
    const keptSouth = id !== 'field-section-south-removed';
    const editedSouth = id === 'field-section-north-removed-south-edit';
    const northBody = !revised
      ? [at(1, 108, 635, first), at(2, 108, 95, tail)]
      : keptNorth
        ? [at(2, 108, 95, full)]
        : [];
    const southRow = !revised
      ? at(2, 108, 305, full)
      : keptSouth
        ? at(2, 108, 305, editedSouth ? full.replace('supervisor', 'manager') : full)
        : undefined;
    const oneSidedRows = !keptNorth && !revised
      ? northBody
      : !keptSouth && !revised && southRow
        ? [southRow]
        : [];
    const edits: Edit[] = oneSidedRows.map(row => expectedEdit(row, 0, row.chars.length));
    if (editedSouth) {
      const word = revised ? 'manager' : 'supervisor';
      edits.push(expectedEdit(at(2, 108, 305, word), 0, word.length - 1));
    }
    return {
      body: keptNorth ? northBody : undefined,
      pairedRows: [northHead, northEnd, southHead, ...(keptSouth && southRow ? [southRow] : []), southEnd],
      oneSidedRows: oneSidedRows.length ? oneSidedRows : undefined,
      edits: edits.length ? edits : undefined,
      query: [
        northHead,
        northEnd,
        southHead,
        ...(editedSouth && revised ? [at(2, 108, 305, 'manager.')] : []),
        southEnd,
        folio1,
        folio2,
      ],
    };
  }
  if (id.endsWith('-word') && id.startsWith('field-inventory-')) {
    const page = revised ? 2 : 1, y = revised ? 61 : 703;
    const headerX = id.includes('-side-') ? 68 : 213, headerY = revised ? 135 : 95;
    const table = [
      at(2, headerX, headerY, 'STORAGE TABLE:'),
      at(2, 81, headerY + 26, 'Item'), at(2, 315, headerY + 26, 'Count'),
      at(2, 81, headerY + 41, 'Box A'), at(2, 315, headerY + 41, '19'),
    ];
    return {
      table,
      edit: expectedEdit(at(2, 213, revised ? 101 : 61, revised ? 'sealing' : 'signing'), 1, 4),
      query: [
        at(page, 213, y, 'Inventory record'),
        at(2, 213, revised ? 101 : 61, 'remaining instruments'),
        ...table,
        at(1, 293, 801, 'Page 1'),
        at(2, 293, 801, 'Page 2'),
      ],
    };
  }
  if (id.endsWith('-copy') && id.startsWith('field-inventory-')) {
    const headerX = id.includes('-side-') ? 68 : 213, headerY = revised ? 209 : 95;
    const duplicateHeads = revised
      ? [at(2, 213, 61, 'Inventory record'), at(2, 213, 135, 'Inventory record')]
      : [at(1, 213, 703, 'Inventory record')];
    const table = [
      at(2, headerX, headerY, 'STORAGE TABLE:'),
      at(2, 81, headerY + 26, 'Item'), at(2, 315, headerY + 26, 'Count'),
      at(2, 81, headerY + 41, 'Box A'), at(2, 315, headerY + 41, '19'),
    ];
    return {
      table,
      duplicateHeads,
      query: [
        at(1, 213, 635, 'Access is recorded in the shift register.'),
        ...table,
        at(1, 293, 801, 'Page 1'),
        at(2, 293, 801, 'Page 2'),
      ],
    };
  }
  if (id.startsWith('field-transfer-')) {
    const page = revised ? 2 : 1, y = revised ? 88 : 510;
    const body = Array.from({length: revised ? 13 : 11}, (_, i) => at(page, 184, y + i*13));
    if (!revised) body.push(at(2, 184, 90), at(2, 184, 103));
    assert.equal(body.map(s => s.text).join(' '), transfer, 'Authored transfer procedure');
    const hy = revised ? 297 : 153;
    return {body, query: [at(page, 184, y, 'Tool transfer procedure'), at(2, 184, revised ? 244 : 103, 'in the records room.'),
      at(2, id.endsWith('-side') ? 55 : 184, hy, 'STORAGE TABLE:'), at(2, 355, hy+32, 'Batch'),
      at(1, 290, 800, 'Page 1'), at(2, 290, 800, 'Page 2')]};
  }
  if (id.startsWith('field-usd-')) {
    const x = id.includes('-hanging') ? 138 : 108, edit = id.endsWith('-amount');
    const amount = at(1, x, 222, revised && edit ? '45,000' : '40,000');
    const usd = revised ? at(1, x, 222, 'USD') : at(1, 108, 210, 'USD');
    return { query: [usd, amount], edit: edit ? expectedEdit(amount, 1, 2) : undefined };
  }
  if (id.startsWith('field-rate-')) {
    const page = revised ? 2 : 1, y = revised ? 90 : 640, edit = id.endsWith('-year');
    const year = at(2, 245, revised ? 90 + (id.includes('-near') ? 44 : 106) : 74,
      revised && edit ? '2024' : '2023');
    return { query: [at(page, 65, y, 'RATE:'), at(page, 245, y, 'As filed in the register.'), year],
      edit: edit ? expectedEdit(year, 3, 4) : undefined };
  }
  const edit = id.endsWith('-word'), encoded = id.includes('-encoded');
  const marker = at(1, 108, 235, revised && encoded ? '\uf0b7' : '•');
  const word = at(1, 132, 235, revised && edit ? 'Check' : 'Count');
  return { query: [marker, word], marker: encoded ? marker : undefined,
    edit: edit ? expectedEdit(word, 1, word.chars.length) : undefined };
}

export function check(checks: Checks, name: string, verify: () => void) {
  try { verify(); checks.push({name, status: 'PASS'}); }
  catch (error) { checks.push({name, status: 'FAIL', detail: String(error)}); }
}

// Accept either a complete pair or ordered, explicitly paired pieces covering it.
// Two independently collected bags of glyphs could claim opposite halves correspond.
function fullCorrespondence(result: CompareResultV2, truth: FieldTruth[]) {
  const expected = truth.map(t => t.body!.flatMap(row => row.chars.map(c => c.id)));
  const links = [
    ...result.alignment.flatMap(a => a.passage ? [a.passage] : []),
    ...result.differences.filter(d => d.correspondence !== 'ambiguous' && d.correspondence !== 'unmatched'),
  ];
  const intervals: {start: number[]; end: number[]}[] = [];
  for (const pair of links) {
    const sides = [pair.left, pair.right];
    const wording = sides.map(locs => locs.map(l => l.text).join('').replace(/\s/g, ''));
    if (!wording[0] || wording[0] !== wording[1]) continue;
    const ids = sides.map(locs => locs.flatMap(l => l.charIds));
    const start = ids.map((list, side) => expected[side].indexOf(list[0]));
    if (start.includes(-1)) continue;
    if (ids.every((list, side) => list.every((id, j) => id === expected[side][start[side] + j]))) {
      intervals.push({start, end: start.map((pos, side) => pos + ids[side].length)});
    }
  }
  const reached = new Set(['0,0']);
  for (const part of intervals.sort((a, b) => a.start[0] - b.start[0])) {
    if (reached.has(part.start.join(','))) reached.add(part.end.join(','));
  }
  assert.ok(reached.has(expected.map(ids => ids.length).join(',')),
    'The complete paragraph must have corresponding glyphs on both sides in reading order');
}

export function gradeExport(result: CompareResultV2, docs: Docs, truth: FieldTruth[]): Checks {
  const checks: Checks = [];
  const pairs = result.differences;
  const locations = [
    ...pairs.flatMap(d => [...d.left, ...d.right, ...d.textOps.flatMap(o => [...o.left, ...o.right])]),
    ...result.unresolved.flatMap(u => [...u.left, ...u.right]),
    ...result.alignment.flatMap(a => a.passage ? [...a.passage.left, ...a.passage.right] : []),
  ];
  check(checks, 'sources resolve in their own PDF', () => {
    assert.deepEqual(result.documentHashes, docs.map(doc => doc.contentHash));
    assert.deepEqual(result.extractionSnapshotHashes, docs.map(doc => snapshotDigest(doc)));
    assert.ok(['partial', 'complete_for_scope'].includes(result.status));
    for (const loc of locations) assert.ok(resolveLocation(loc, docs), 'Wrong source for ' + loc.text);
  });
  const expectsTableMove = truth.some(t => t.tableMoved);
  const movedTargets = truth.map(t => t.movedRows ?? (t.tableMoved ? t.table ?? [] : []));
  const expectsMove = movedTargets.some(rows => rows.length > 0);
  const allowsOrderNoticeForMove = expectsMove && truth.every(t => (t.orderWitnesses?.length ?? 0) > 0);
  const expectsAmbiguous = truth.some(t => (t.duplicateHeads?.length ?? 0) > 1);
  const movedCharIds = movedTargets.map(rows => new Set(rows.flatMap(row => row.chars.map(c => c.id))));
  const witnessCharIds = truth.map(t => new Set((t.orderWitnesses ?? []).flatMap(row => row.chars.map(c => c.id))));
  const touchesRow = (locs: SourceLocation[], row: Source) =>
    locs.some(l => l.pageIndex === row.page - 1 && l.charIds.includes(row.chars[0].id));
  const normWs = (s: string) => s.trim().replace(/\s+/g, ' ');
  const rowBefore = (a: Source, b: Source) =>
    a.page < b.page || (a.page === b.page && a.chars[0].origin[1] < b.chars[0].origin[1]);
  const expectedMovedBefore = (side: 0 | 1, witness: Source): boolean | null => {
    if (movedTargets[side].every(m => rowBefore(m, witness))) return true;
    if (movedTargets[side].every(m => rowBefore(witness, m))) return false;
    return null;
  };
  function evaluateOrderDirection(message: string, citedBySide: [number[], number[]]): 'valid' | 'invalid' | 'none' {
    const quotes: string[] = [];
    const masked = message.replace(/“([^”]*)”|"([^"]*)"/g, (_, curly?: string, straight?: string) => {
      const idx = quotes.push(normWs(curly ?? straight ?? '')) - 1;
      return `\uE000${idx}\uE001`;
    });
    const unmask = (seg: string) => seg.replace(/\uE000(\d+)\uE001/g, (_, idx) => `“${quotes[Number(idx)]}”`);
    const quoteIndices = (seg: string) => Array.from(seg.matchAll(/\uE000(\d+)\uE001/g), m => Number(m[1]));
    const clauses = masked.split(
      /(?:[.;]|\b(?:and|while|whereas)\b(?=\s+(?:in\s+)?(?:the\s+)?(?:baseline|revised|revision)\b)|,\s*(?=(?:while|whereas)\s+(?:in\s+)?(?:the\s+)?(?:baseline|revised|revision)\b))/i,
    );
    const baselineRe = /\bbaseline\b/i;
    const revisedRe = /\b(?:revised|revision)\b/i;
    const verified = [0, 0];
    for (const clause of clauses) {
      const hasBase = baselineRe.test(clause);
      const hasRev = revisedRe.test(clause);
      if (!hasBase && !hasRev) continue;
      if (hasBase && hasRev) return 'invalid';
      const side: 0 | 1 = hasBase ? 0 : 1;
      const movedFull = normWs(movedTargets[side].map(r => r.text).join(' '));
      const witnesses = citedBySide[side].map(k => {
        const row = truth[side].orderWitnesses![k];
        return { text: normWs(row.text), expectedBefore: expectedMovedBefore(side, row) };
      });
      if (!witnesses.length || witnesses.some(w => w.expectedBefore === null)) return 'invalid';
      const witnessesIn = (seg: string) => {
        const qs = quoteIndices(seg).map(i => quotes[i]);
        const plain = normWs(unmask(seg));
        return witnesses.filter(w => qs.includes(w.text) || plain.includes(w.text));
      };
      for (const idx of quoteIndices(clause)) {
        const q = quotes[idx];
        if (!q) return 'invalid';
        if (!witnesses.some(w => w.text === q) && !movedFull.includes(q)) return 'invalid';
      }
      const refersToMoved = (seg: string) => {
        const nonWitnessQuotes = quoteIndices(seg)
          .map(i => quotes[i])
          .filter(q => !witnesses.some(w => w.text === q));
        if (nonWitnessQuotes.length > 0) return nonWitnessQuotes.every(q => movedFull.includes(q));
        if (witnessesIn(seg).length > 0) return false;
        return normWs(unmask(seg)).includes(movedFull)
          || /\b(?:sentence|ending|tail|passage|clause|fragment|text|words?|it|same)\b/i.test(seg);
      };
      const checkPair = (firstSeg: string, secondSeg: string, firstIsBefore: boolean) => {
        const w1 = witnessesIn(firstSeg);
        const w2 = witnessesIn(secondSeg);
        if (w1.length === 0 && w2.length > 0 && refersToMoved(firstSeg) && !refersToMoved(secondSeg)) {
          return w2.every(w => w.expectedBefore === firstIsBefore);
        }
        if (w1.length > 0 && w2.length === 0 && !refersToMoved(firstSeg) && refersToMoved(secondSeg)) {
          return w1.every(w => w.expectedBefore === !firstIsBefore);
        }
        return false;
      };
      const postFirst = /^(.*?\uE000\d+\uE001[^\uE000]*?)\bfirst\b(?:,\s*|\s+)(?:and\s+)?\b(?:then|next|followed by)\b(.*)$/i.exec(clause);
      const preFirst = !postFirst
        ? /\bfirst\b(.*?)(?:,\s*|\s+)(?:and\s+)?\b(?:then|next|followed by)\b(.*)$/i.exec(clause)
        : null;
      if (postFirst || preFirst) {
        const [, seg1, seg2] = (postFirst ?? preFirst)!;
        if (/\b(?:not|never)\b/i.test(clause)) return 'invalid';
        if (!checkPair(seg1, seg2, true)) return 'invalid';
        verified[side]++;
        continue;
      }
      const rel = /^(.*?)\b(before|after|precedes?|follows?|earlier than|later than)\b(.*)$/i.exec(clause);
      if (rel) {
        const [, leftSeg, verb, rightSeg] = rel;
        if (/\b(?:not|never)\s*$/i.test(leftSeg)) return 'invalid';
        const verbBefore = /^(?:before|precedes?|earlier than)$/i.test(verb);
        if (!checkPair(leftSeg, rightSeg, verbBefore)) return 'invalid';
        verified[side]++;
      }
    }
    if (verified[0] > 0 && verified[1] > 0) return 'valid';
    if (verified[0] > 0 || verified[1] > 0) return 'invalid';
    return 'none';
  }
  function citedWitnessIndicesFor(notice: CompareResultV2['unresolved'][number]): [number[], number[]] {
    const witnesses0 = truth[0].orderWitnesses ?? [];
    const witnesses1 = truth[1].orderWitnesses ?? [];
    const leftIndices: number[] = [];
    const rightIndices: number[] = [];
    for (let k = 0; k < Math.min(witnesses0.length, witnesses1.length); k++) {
      const b0 = expectedMovedBefore(0, witnesses0[k]);
      const b1 = expectedMovedBefore(1, witnesses1[k]);
      if (b0 === null || b1 === null || b0 === b1) continue;
      if (touchesRow(notice.left, witnesses0[k])) leftIndices.push(k);
      if (touchesRow(notice.right, witnesses1[k])) rightIndices.push(k);
    }
    return [leftIndices, rightIndices];
  }
  function isValidOrderNotice(notice: CompareResultV2['unresolved'][number]) {
    if (!allowsOrderNoticeForMove || notice.reason !== 'ambiguous_match' || !notice.defaultVisible) return false;
    const allowedLeft = (loc: SourceLocation) => loc.charIds.every(id => movedCharIds[0].has(id) || witnessCharIds[0].has(id));
    const allowedRight = (loc: SourceLocation) => loc.charIds.every(id => movedCharIds[1].has(id) || witnessCharIds[1].has(id));
    if (!notice.left.length || !notice.right.length) return false;
    if (!notice.left.every(allowedLeft) || !notice.right.every(allowedRight)) return false;
    const citesMoved = movedTargets[0].some(r => touchesRow(notice.left, r))
      && movedTargets[1].some(r => touchesRow(notice.right, r));
    if (!citesMoved) return false;
    const citedBySide = citedWitnessIndicesFor(notice);
    if (!citedBySide[0].length || !citedBySide[1].length) return false;
    return evaluateOrderDirection(notice.message, citedBySide) === 'valid';
  }
  check(checks, 'no unsupported movement or unmatched content', () => {
    for (const d of pairs) {
      if (d.kind === 'Moved') {
        assert.ok(expectsMove, 'No content changed its relative order');
        assert.ok(
          d.left.length && d.right.length
          && d.left.every(l => l.charIds.every(id => movedCharIds[0].has(id)))
          && d.right.every(l => l.charIds.every(id => movedCharIds[1].has(id))),
          'Moved reported outside the relocated content: ' + (d.oldText || d.newText),
        );
      }
      const oneSided = !d.left.length || !d.right.length || d.correspondence === 'unmatched' || d.correspondence === 'ambiguous';
      if (oneSided) {
        // A separately displayed raw marker or authored one-sided note must match its exact source.
        const sources = [...d.left, ...d.right];
        assert.ok(
          sources.length && sources.every(loc => isMarkerSource(loc) || isOneSidedSource(loc)),
          'Unexpected one-sided record: ' + (d.oldText || d.newText),
        );
      }
      if (d.hasTextChange && !truth.some(t => editsOf(t).length || t.marker)) {
        assert.equal(d.oldText.replace(/\s/g, ''), d.newText.replace(/\s/g, ''), 'Unexpected text change');
      }
    }
    for (const notice of result.unresolved) {
      if (expectsAmbiguous && notice.reason === 'ambiguous_match') continue;
      if (isValidOrderNotice(notice)) continue;
      const sources = [...notice.left, ...notice.right];
      assert.ok(sources.length && sources.every(isMarkerSource), 'Unexpected unresolved content: ' + notice.message);
    }
  });
  function isMarkerSource(loc: SourceLocation) {
    const marker = truth[loc.side === 'left' ? 0 : 1].marker;
    return marker && loc.charIds.every(id => marker.chars.some(c => c.id === id));
  }
  function isOneSidedSource(loc: SourceLocation) {
    return oneSidedOf(truth[loc.side === 'left' ? 0 : 1]).some(
      row => loc.pageIndex === row.page - 1 && loc.charIds.every(id => row.chars.some(c => c.id === id)),
    );
  }
  if (truth[0].body) {
    check(checks, 'whole paragraph paired across the page break', () => fullCorrespondence(result, truth));
  }
  if (truth[0].table) {
    check(checks, 'separate table rows in the exported correspondence', () => {
      for (const [i, left] of truth[0].table!.entries()) {
        const right = truth[1].table![i];
        assert.ok(hasRowPair(left, right), 'Missing independent table row for ' + left.text);
      }
    });
  }
  if (truth[0].pairedRows) {
    check(checks, 'preserved section rows paired within their own bounds', () => {
      for (const [i, left] of truth[0].pairedRows!.entries()) {
        const right = truth[1].pairedRows![i];
        assert.ok(hasRowPair(left, right), 'Missing in-section pair for ' + left.text);
      }
      const oneSidedIds = truth.map(t => new Set(oneSidedOf(t).flatMap(r => r.chars.map(c => c.id))));
      const pairedIds = truth.map(t => new Set(t.pairedRows!.flatMap(r => r.chars.map(c => c.id))));
      const established = [
        ...result.alignment.flatMap(a => a.passage ? [a.passage] : []),
        ...pairs.filter(d => d.left.length && d.right.length && d.correspondence !== 'ambiguous' && d.correspondence !== 'unmatched'),
      ];
      for (const link of established) {
        const leftIds = link.left.flatMap(l => l.charIds);
        const rightIds = link.right.flatMap(l => l.charIds);
        assert.ok(
          !(leftIds.some(id => oneSidedIds[0].has(id)) && rightIds.some(id => pairedIds[1].has(id)))
          && !(rightIds.some(id => oneSidedIds[1].has(id)) && leftIds.some(id => pairedIds[0].has(id))),
          'Established correspondence crosses preserved section boundaries',
        );
      }
    });
  }
  if (expectsMove) {
    const moveCheckName = expectsTableMove
      ? 'moved table reported with both sources'
      : allowsOrderNoticeForMove
        ? 'cross-section order change reported with both sources'
        : 'moved closing sentence reported with both sources';
    check(checks, moveCheckName, () => {
      const movedPairs = pairs.filter(d => d.kind === 'Moved' && d.defaultVisible);
      const hasMovedCard = movedPairs.some(d => touchesRow(d.left, movedTargets[0][0]) && touchesRow(d.right, movedTargets[1][0]))
        && movedTargets[0].every(row => movedPairs.some(d => touchesRow(d.left, row)))
        && movedTargets[1].every(row => movedPairs.some(d => touchesRow(d.right, row)));
      const validNotices = result.unresolved.filter(isValidOrderNotice);
      const hasLinkedOrderNotice = allowsOrderNoticeForMove
        && validNotices.length > 0
        && pairs.some(d => {
          if (!d.defaultVisible) return false;
          if (!movedTargets[0].every(row => touchesRow(d.left, row))) return false;
          if (!movedTargets[1].every(row => touchesRow(d.right, row))) return false;
          return validNotices.some(notice => {
            const cited = citedWitnessIndicesFor(notice);
            return d.reviewReasons.every(r => evaluateOrderDirection(r, cited) !== 'invalid')
              && d.reviewReasons.some(r => evaluateOrderDirection(r, cited) === 'valid' || /order|correspondence/i.test(r));
          });
        });
      assert.ok(
        hasMovedCard || hasLinkedOrderNotice,
        'Relocated content must be reported as Moved or via a default-visible linked order notice with both sources',
      );
    });
  }
  if (expectsAmbiguous) {
    check(checks, 'competing paragraph candidates retained without guessing', () => {
      assert.equal(result.status, 'partial');
      const notice = result.unresolved.find(u => u.reason === 'ambiguous_match');
      assert.ok(notice, 'Expected ambiguous_match unresolved notice');
      for (const [i, side] of (['left', 'right'] as const).entries()) {
        for (const head of truth[i].duplicateHeads!) {
          assert.ok(
            notice[side].some(l => l.pageIndex === head.page - 1 && l.charIds.includes(head.chars[0].id)),
            `Missing candidate heading on ${side} at p${head.page}`,
          );
        }
      }
    });
  }
  if (truth[0].printed && truth[1].printed) {
    const left = truth[0].printed, right = truth[1].printed;
    check(checks, 'correspondence of the printed field rows', () => assertPrintedFieldLinks(result, left, right));
    if (editsOf(truth[0]).length && editsOf(truth[0]).length === editsOf(truth[1]).length) {
      check(checks, 'both sides of the real edit belong to the same field change', () => assertPairedFieldEdit(result, truth));
    }
  } else if (!truth[0].body && !truth[0].table && !truth[0].pairedRows && !expectsAmbiguous) {
    check(checks, 'export contains the corresponding field row or explicit paired sources', () => {
      const rows = truth.map(t => t.query[0]);
      // For the currency wrap the numbered field starts on the upper line in both PDFs.
      assert.ok(hasRowPair(rows[0], rows[1], rows[0].text === 'USD' ? [210,210] : undefined), 'Missing field row');
    });
  }
  function hasRowPair(left: Source, right: Source, y = [left.chars[0].origin[1], right.chars[0].origin[1]]) {
    const touches = (locs: SourceLocation[], row: Source) =>
      locs.some(l => l.pageIndex === row.page - 1 && l.charIds.includes(row.chars[0].id));
    return result.alignment.some(a => a.leftPage === left.page-1 && a.rightPage === right.page-1 &&
      a.leftY === y[0] && a.rightY === y[1]) || pairs.some(d => touches(d.left, left) && touches(d.right, right)) ||
      result.alignment.some(a => a.passage && touches(a.passage.left, left) && touches(a.passage.right, right));
  }
  for (const [i, side] of (['left', 'right'] as const).entries()) {
    const edits = editsOf(truth[i]);
    const {marker} = truth[i];
    const ops = pairs.flatMap(d => d.textOps.filter(o => o.kind === (i ? 'insert' : 'delete')));
    const changes = ops.flatMap(o => o[side]).flatMap(l => l.charIds);
    const allowed = new Set([...edits.flatMap(e => e.source.chars), ...(marker?.chars ?? [])].map(c => c.id));
    check(checks, side + ' edits confined to authored changes', () => {
      const nonspace = new Set(docs[i].pages.flatMap(p => p.chars.filter(c => c.text.trim()).map(c => c.id)));
      for (const op of ops) if (op.text.trim()) {
        assert.ok(op[side].length, 'Edit without its source: ' + op.text);
        assert.equal(op[side].map(l => l.text).join('').replace(/\s/g, ''), op.text.replace(/\s/g, ''), 'Operation and cited source differ');
      }
      assert.ok(changes.every(id => !nonspace.has(id) || allowed.has(id)), 'Unchanged glyphs reported as an edit');
    });
    const oneSidedCharIds = new Set(oneSidedOf(truth[i]).flatMap(r => r.chars.map(c => c.id)));
    const pairedChanges = pairs
      .filter(d => d.left.length && d.right.length && d.correspondence !== 'unmatched' && d.correspondence !== 'ambiguous')
      .flatMap(d => d.textOps.filter(o => o.kind === (i ? 'insert' : 'delete')))
      .flatMap(o => o[side])
      .flatMap(l => l.charIds);
    for (const edit of edits) {
      const label = edits.length > 1
        ? `${side} true edit found at its own coordinates (${edit.source.text})`
        : `${side} true edit found at its own coordinates`;
      const isOneSidedEdit = edit.changed.every(c => oneSidedCharIds.has(c.id));
      const pool = isOneSidedEdit ? changes : pairedChanges;
      check(checks, label, () => {
        assert.ok(edit.changed.every(c => pool.includes(c.id)), 'Lost the actual edit in ' + edit.source.text);
      });
    }
    if (marker) check(checks, side + ' raw list marker retained in the export', () => {
      const evidence = [...pairs.flatMap(d => d[side]), ...ops.flatMap(o => o[side]), ...result.unresolved.flatMap(u => u[side])];
      assert.ok(evidence.some(l => marker.chars.every(c => l.charIds.includes(c.id))), 'Lost raw marker and its source');
    });
  }
  return checks;
}
