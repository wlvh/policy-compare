import assert from 'node:assert/strict';
import type { CompareResultV2, SourceLocation } from '../../../packages/contracts/index';
import { editsOf, type FieldTruth, type Source } from './field-layout';

export const premiumUsdHistoricalLayouts = [
  ...['near', 'far'].flatMap(gap => [
    'field-premium-edge-' + gap, 'field-premium-middle-' + gap, 'field-premium-middle-' + gap + '-year',
  ]),
  'field-premium-middle-far-label-added',
  ...['aligned', 'hanging'].flatMap(layout =>
    ['unchanged', 'amount', 'currency'].map(edit => 'field-usd-repeated-' + layout + '-' + edit)),
];

export const premiumUsdAddedLayouts = [
  'field-premium-middle-near-label-added',
];

export const premiumUsdFollowupLayouts = [
  'field-premium-archive-distinct',
  'field-premium-archive-repeat-label',
  'field-premium-archive-repeat-value',
  'field-premium-current-0-archive-0',
  'field-premium-current-1-archive-0',
  'field-premium-current-0-archive-1',
  'field-premium-current-1-archive-1',
  'field-premium-distinct-both-edits',
  'field-premium-archive-removed-eur',
  'field-premium-archive-removed-usd',
  'field-premium-archive-not-removed',
  'field-premium-archive-removed-different-label',
  'field-premium-fees-distinct',
  'field-premium-fees-equal-other-old',
  'field-premium-fees-stable-archive',
  'field-usd-compact-unchanged',
  'field-usd-gutter-unchanged',
  'field-usd-gutter-amount',
  'field-usd-gutter-currency',
];

export const premiumUsdLayouts = [
  ...premiumUsdHistoricalLayouts.slice(0, 7),
  ...premiumUsdAddedLayouts,
  ...premiumUsdFollowupLayouts.slice(0, 15),
  ...premiumUsdHistoricalLayouts.slice(7),
  ...premiumUsdFollowupLayouts.slice(15),
];

export type PrintedFields = {
  token?: Source;
  records: Record<string, Source[]>;
};

// These coordinates and words describe the printed inputs, in either direction.
// They are independent of the engine's units, change IDs and classification.
export function premiumUsdTruth(
  id: string, revised: boolean, at: (page: number, x: number, y: number, phrase?: string) => Source,
): FieldTruth {
  if (id.startsWith('field-premium-current-') || id === 'field-premium-distinct-both-edits') {
    const page = revised ? 2 : 1;
    const nextY = revised ? 444 : 384;
    const changesCurrent = id.includes('current-1') || id === 'field-premium-distinct-both-edits';
    const changesArchive = id.includes('archive-1') || id === 'field-premium-distinct-both-edits';
    const currentNumberText = revised && changesCurrent ? '45,000' : '40,000';
    const archiveYearText = revised && changesArchive ? '2023' : '2022';
    const label = at(page, 65, 400, 'PREMIUM:');
    const value = at(page, 245, 400, `Annual fee USD ${currentNumberText}.`);
    const currentNumber = at(page, 245, 400, currentNumberText);
    const nextLabel = at(2, 65, nextY, 'NEXT REVIEW:');
    const year = at(2, 245, nextY, 'Review year 2023');
    const archiveLabel = at(3, 65, 300, id === 'field-premium-distinct-both-edits' ? 'ARCHIVE FEE:' : 'PREMIUM:');
    const archiveValue = at(3, 245, 300, `Archived charge for ${archiveYearText}.`);
    const archiveYear = at(3, 245, 300, archiveYearText);
    const archiveCodeLabel = at(3, 65, 328, 'ARCHIVE CODE:');
    const archiveCodeValue = at(3, 245, 328, 'Closed lot seven.');
    const records: PrintedFields['records'] = {
      'premium label': [label],
      'premium value': [value],
      'next label': [nextLabel],
      'review year': [year],
      'archive label': [archiveLabel],
      'archive value': [archiveValue],
      'archive code': [archiveCodeLabel, archiveCodeValue],
    };
    const edits = [
      ...(changesCurrent ? [{source: currentNumber, changed: currentNumber.chars.slice(1, 2)}] : []),
      ...(changesArchive ? [{source: archiveYear, changed: archiveYear.chars.slice(3, 4)}] : []),
    ];
    return {
      printed: {token: label, records},
      query: [label, value, nextLabel, year, archiveLabel, archiveValue, archiveCodeLabel, archiveCodeValue],
      edits: edits.length ? edits : undefined,
    };
  }
  if (
    id.startsWith('field-premium-archive-removed-')
    || id === 'field-premium-archive-not-removed'
    || id.startsWith('field-premium-fees-')
  ) {
    const page = revised ? 2 : 1;
    const nextY = revised ? 444 : 384;
    const isFees = id.startsWith('field-premium-fees-');
    const archiveRemoved = id.startsWith('field-premium-archive-removed-');
    const currentNumText = isFees && revised ? '45,000' : '40,000';
    const label = at(page, 65, 400, 'PREMIUM:');
    const value = at(page, 245, 400, `Annual fee USD ${currentNumText}.`);
    const currentNumber = at(page, 245, 400, currentNumText);
    const nextLabel = at(2, 65, nextY, 'NEXT REVIEW:');
    const year = at(2, 245, nextY, 'Review year 2023');
    const archiveCodeLabel = at(3, 65, 328, 'ARCHIVE CODE:');
    const archiveCodeValue = at(3, 245, 328, 'Closed lot seven.');
    const records: PrintedFields['records'] = {
      'premium label': [label],
      'premium value': [value],
      'next label': [nextLabel],
      'review year': [year],
      'archive code': [archiveCodeLabel, archiveCodeValue],
    };
    const query: Source[] = [label, value, nextLabel, year];
    let oneSidedRows: Source[] | undefined;
    const edits: { source: Source; changed: Source['chars'] }[] = [];
    if (isFees) {
      edits.push({ source: currentNumber, changed: currentNumber.chars.slice(1, 2) });
    }
    if (!archiveRemoved || !revised) {
      const archiveLabel = at(
        3,
        65,
        300,
        id === 'field-premium-archive-removed-different-label' ? 'ARCHIVE FEE:' : 'PREMIUM:',
      );
      const archiveNumText = id === 'field-premium-fees-distinct'
        ? (revised ? '50,000' : '46,000')
        : id === 'field-premium-fees-equal-other-old'
          ? (revised ? '50,000' : '45,000')
          : '45,000';
      const archiveValueText = isFees
        ? `Annual fee USD ${archiveNumText}.`
        : `Closed charge ${id.endsWith('-eur') ? 'EUR' : 'USD'} 900.`;
      const archiveValue = at(3, 245, 300, archiveValueText);
      query.push(archiveLabel, archiveValue);
      if (archiveRemoved) {
        oneSidedRows = [archiveLabel, archiveValue];
        edits.push(
          { source: archiveLabel, changed: archiveLabel.chars.filter(c => c.text.trim()) },
          { source: archiveValue, changed: archiveValue.chars.filter(c => c.text.trim()) },
        );
      } else {
        records['archive label'] = [archiveLabel];
        records['archive value'] = [archiveValue];
        if (isFees && id !== 'field-premium-fees-stable-archive') {
          const archiveNumber = at(3, 245, 300, archiveNumText);
          edits.push({ source: archiveNumber, changed: archiveNumber.chars.slice(0, 2) });
        }
      }
    }
    query.push(archiveCodeLabel, archiveCodeValue);
    return {
      printed: { token: label, records },
      query,
      oneSidedRows,
      edits: edits.length ? edits : undefined,
    };
  }
  if (id.startsWith('field-premium-archive-')) {
    const page = revised ? 2 : 1;
    const nextY = revised ? 444 : 384;
    const label = at(page, 65, 400, 'PREMIUM:');
    const value = at(page, 245, 400, 'As filed in the register.');
    const nextLabel = at(2, 65, nextY, 'NEXT REVIEW:');
    const year = at(2, 245, nextY, '2023');
    const archiveLabel = at(3, 65, 300, id.endsWith('-repeat-label') ? 'PREMIUM:' : 'ARCHIVE FEE:');
    const archiveValue = at(
      3,
      245,
      300,
      id.endsWith('-repeat-value') ? 'As filed in the register.' : 'Annual charge for the sealed shed.',
    );
    const archiveCodeLabel = at(3, 65, 328, 'ARCHIVE CODE:');
    const archiveCodeValue = at(3, 245, 328, 'Closed lot seven.');
    const records: PrintedFields['records'] = {
      'premium label': [label],
      'premium value': [value],
      'next label': [nextLabel],
      'review year': [year],
      'archive row': [archiveLabel, archiveValue],
      'archive code': [archiveCodeLabel, archiveCodeValue],
    };
    return {
      printed: {token: label, records},
      query: [label, value, nextLabel, year, archiveLabel, archiveValue, archiveCodeLabel, archiveCodeValue],
    };
  }
  if (id.startsWith('field-premium-')) {
    const page = revised ? 2 : 1;
    const middle = id.includes('-middle-');
    const y = middle ? 400 : revised ? 90 : 640;
    const gap = id.includes('-near') ? 44 : 106;
    const nextY = revised ? y + gap : middle ? 384 : 74;
    const addedLabel = id.endsWith('-label-added');
    const label = !addedLabel || revised ? at(page, 65, y, 'PREMIUM:') : undefined;
    const value = at(page, 245, y, 'As filed in the register.');
    const nextLabel = at(2, 65, nextY, 'NEXT REVIEW:');
    const changesYear = id.endsWith('-year');
    const year = at(2, 245, nextY, revised && changesYear ? '2024' : '2023');
    const records: PrintedFields['records'] = {
      'premium value': [value], 'next label': [nextLabel], 'review year': [year],
    };
    if (label && !addedLabel) records['premium label'] = [label];
    const oneSidedRow = addedLabel ? label : undefined;
    return {printed: {token: label, records}, query: [...(label ? [label] : []), value, nextLabel, year],
      oneSidedRow, edit: oneSidedRow ? {source: oneSidedRow, changed: oneSidedRow.chars}
        : changesYear ? {source: year, changed: year.chars.slice(3)} : undefined};
  }
  if (id === 'field-usd-compact-unchanged') {
    const upper = at(1, 108, 210);
    const lower = at(1, 138, 222, (revised ? 'USD ' : '') + '50,000,000 for any one shipment.');
    const other = at(1, 108, 280);
    const token = revised ? at(1, 138, 222, 'USD') : at(1, 108, 210, 'USD');
    return {
      printed: {token, records: {'clause (a)': [upper, lower], 'clause (e)': [other]}},
      query: [
        at(1, 108, 210, '(a)'),
        at(1, 108, 210, 'The limit for the first batch is' + (revised ? '' : ' USD')),
        lower,
        at(1, 108, 280, '(e)'),
        at(1, 108, 280, 'The limit for spares is USD 50,000,000 for any one shipment.'),
      ],
    };
  }
  if (id.startsWith('field-usd-gutter-')) {
    const currencyEdit = id.endsWith('-currency');
    const amountEdit = id.endsWith('-amount');
    const currency = revised && currencyEdit ? 'EUR' : 'USD';
    const amount = revised && amountEdit ? '55,000,000' : '50,000,000';
    const markerA = at(1, 108, 210, '(a)');
    const upperBody = at(1, 138, 210, 'The limit for the first batch is' + (revised ? '' : ' USD'));
    const lower = at(1, 138, 222, (revised ? currency + ' ' : '') + amount + ' for any one shipment.');
    const markerE = at(1, 108, 280, '(e)');
    const otherBody = at(1, 138, 280, 'The limit for spares is USD 50,000,000 for any one shipment.');
    const token = revised ? at(1, 138, 222, currency) : at(1, 138, 210, currency);
    const number = at(1, 138, 222, amount);
    const edit = currencyEdit ? {source: token, changed: token.chars.filter(c => c.text !== 'U')}
      : amountEdit ? {source: number, changed: number.chars.slice(1, 2)} : undefined;
    return {
      printed: {token, records: {'clause (a)': [markerA, upperBody, lower], 'clause (e)': [markerE, otherBody]}},
      query: [markerA, upperBody, lower, markerE, otherBody],
      edit,
    };
  }
  const x = id.includes('-hanging-') ? 138 : 108;
  const currencyEdit = id.endsWith('-currency');
  const amountEdit = id.endsWith('-amount');
  const currency = revised && currencyEdit ? 'EUR' : 'USD';
  const amount = revised && amountEdit ? '55,000,000' : '50,000,000';
  const upper = at(1, 108, 210, '(a) The limit for the first batch is' + (revised ? '' : ' USD'));
  const lower = at(1, x, 222, (revised ? currency + ' ' : '') + amount + ' for any one shipment.');
  const other = at(1, 108, 280, '(e) The limit for spares is USD 50,000,000 for any one shipment.');
  const token = revised ? at(1, x, 222, currency) : at(1, 108, 210, currency);
  const number = at(1, x, 222, amount);
  // USD and EUR share a U. Either a whole-token edit or a diff retaining that glyph is valid.
  const edit = currencyEdit ? {source: token, changed: token.chars.filter(c => c.text !== 'U')}
    : amountEdit ? {source: number, changed: number.chars.slice(1, 2)} : undefined;
  return {printed: {token, records: {'clause (a)': [upper, lower], 'clause (e)': [other]}},
    query: [upper, lower, other], edit};
}

export function assertPrintedFieldLinks(result: CompareResultV2, left: PrintedFields, right: PrintedFields) {
  const fields = [left, right];
  const owners = fields.map(f => {
    const map = new Map<string, string>();
    for (const [name, rows] of Object.entries(f.records)) {
      for (const row of rows) for (const c of row.chars) map.set(c.id, name);
    }
    return map;
  });
  function namesIn(locs: SourceLocation[], side: number) {
    const names: string[] = [];
    for (const loc of locs) for (const id of loc.charIds) {
      const name = owners[side].get(id);
      if (name && name !== names.at(-1)) names.push(name);
    }
    return names;
  }
  const linked = new Set<string>();
  const pairs = [
    ...result.alignment.flatMap(a => a.passage ? [a.passage] : []),
    ...result.differences.filter(d => d.left.length && d.right.length
      && d.correspondence !== 'unmatched' && d.correspondence !== 'ambiguous'),
  ];
  for (const pair of pairs) {
    const a = namesIn(pair.left, 0), b = namesIn(pair.right, 1);
    assert.deepEqual(a, b, 'Different printed fields linked: ' + a.join(', ') + ' -> ' + b.join(', '));
    for (const name of a) linked.add(name);
  }
  for (const [name, rows] of Object.entries(left.records)) {
    if (linked.has(name)) continue;
    // Unchanged content may have only a scroll row in the export. Its individual
    // label/value or clause glyphs are checked by source lookups in the browser.
    const a = rows[0], b = right.records[name][0];
    assert.ok(result.alignment.some(anchor => !anchor.passage
      && anchor.leftPage === a.page - 1 && anchor.leftY === a.chars[0].origin[1]
      && anchor.rightPage === b.page - 1 && anchor.rightY === b.chars[0].origin[1]),
    'Missing paired sources or corresponding printed row for ' + name);
  }
  assertNoDuplicateEditedGlyphs(result);
}

export function assertNoDuplicateEditedGlyphs(result: CompareResultV2) {
  for (const [side, kind] of [['left', 'delete'], ['right', 'insert']] as const) {
    const seen = new Map<string, string>();
    for (const d of result.differences) {
      const editedInRecord = new Set(
        d.textOps.filter(o => o.kind === kind).flatMap(o => o[side]).flatMap(l => l.charIds),
      );
      for (const id of editedInRecord) {
        const prior = seen.get(id);
        assert.ok(!prior, `Source glyph ${id} on ${side} reported as edited in multiple records (${prior}, ${d.id})`);
        seen.set(id, d.id);
      }
    }
  }
}

export function assertPairedFieldEdit(result: CompareResultV2, truth: FieldTruth[]) {
  assertNoDuplicateEditedGlyphs(result);
  const leftEdits = editsOf(truth[0]);
  const rightEdits = editsOf(truth[1]);
  assert.equal(leftEdits.length, rightEdits.length, 'Mismatched authored bilateral edit count');
  const pairEdits = leftEdits.map((lEdit, k) => [lEdit, rightEdits[k]] as const);
  for (const edits of pairEdits) {
    const matching = result.differences.filter(d => d.defaultVisible && d.hasTextChange
      && d.correspondence !== 'unmatched' && d.correspondence !== 'ambiguous'
      && (['left', 'right'] as const).every((side, i) => {
        const record = new Set(d[side].flatMap(l => l.charIds));
        const edited = new Set(d.textOps.filter(o => o.kind === (i ? 'insert' : 'delete'))
          .flatMap(o => o[side]).flatMap(l => l.charIds));
        return edits[i].changed.every(c => record.has(c.id) && edited.has(c.id));
      }));
    assert.equal(matching.length, 1, 'The two sides of the real edit must be locatable together in a single field change');
    const primary = matching[0];
    for (const [i, side] of (['left', 'right'] as const).entries()) {
      const tokenGlyphs = new Set(edits[i].source.chars.map(c => c.id));
      const kind = i ? 'insert' : 'delete';
      const extra = result.differences.find(d => d.id !== primary.id && d.textOps.some(o =>
        o.kind === kind && o[side].some(l => l.charIds.some(id => tokenGlyphs.has(id)))));
      assert.ok(!extra, `Authored field edit on ${side} reported again on record ${extra?.id}`);
    }
  }
}

// Record mutations of the token on the photographed row only. The identical
// amount and currency in clause (e) cannot witness a change in clause (a).
export function observedTokenEdits(result: CompareResultV2, truth: FieldTruth[]) {
  return result.differences.flatMap(d => (['left', 'right'] as const).flatMap((side, i) => {
    const target = truth[i].printed!.token;
    if (!target) return [];
    return d.textOps.filter(o => o.kind === (i ? 'insert' : 'delete')).flatMap(op => {
      const ids = new Set(op[side].flatMap(l => l.charIds));
      const char = target.chars.find(c => ids.has(c.id));
      return char ? [{id: d.id, side, operation: op.kind, text: op.text, token: target.text,
        charId: char.id, page: target.page, x: char.origin[0], y: char.origin[1]}] : [];
    });
  }));
}
