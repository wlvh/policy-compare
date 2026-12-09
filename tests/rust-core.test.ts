import {it,expect} from 'vitest';
import {compare} from '../packages/compare-core/index';
import {CoreSession,loadCore,coreArtifact} from '../packages/rust-core/index';
import {coreOptions as aviationProfile} from '../packages/compare-core/options';
import {textDoc} from './helpers';
import {assertPassageScaling} from './fixtures/pagination/scaling';
import {digest,snapshotDigest,resolveLocation} from '../packages/contracts/index';
const module=await loadCore();
it('Rust validates page order, character ownership and UTF-16 source mapping before comparing',()=>{
 for(const mutation of [
  (d:any)=>d.pages[0].pageIndex=1,
  (d:any)=>d.pages[0].lines[0].charIds.pop(),
  (d:any)=>{d.pages[0].chars[0].sourceRef={itemId:'source',scalarRange:[2**32,2**32+1],utf16Range:[0,2]};d.pages[0].textItems=[{id:'source',text:'😀'}]},
  (d:any)=>{d.pages[0].chars[0].sourceRef={itemId:'source',scalarRange:[0,1],utf16Range:[2**32,2**32+2]};d.pages[0].textItems=[{id:'source',text:'😀'}]},
  (d:any)=>{d.pages[0].chars[0].sourceRef={itemId:'source',scalarRange:[0,1],utf16Range:[0,1]};d.pages[0].textItems=[{id:'source',text:'😀'}]},
 ]){const s=new CoreSession(module);const d=textDoc([{text:'😀 insured'}]);mutation(d);expect(()=>s.document(0,d)).toThrow();s.dispose();}
});
it('Rust search preserves scalar to UTF-16 references for a non-BMP, combining mark and ligature',()=>{
 const d=textDoc([{text:'😀e\u0301ﬁ 😀e\u0301ﬁ'}]);const page=d.pages[0];const source=page.chars.map(c=>c.text).join('');page.textItems=[{id:'source',text:source}];let off=0;
 for(const c of page.chars){c.sourceRef={itemId:'source',scalarRange:[c.rawRange[0],c.rawRange[1]],utf16Range:[off,off+c.text.length]};off+=c.text.length;}
 const s=new CoreSession(module);s.document(0,d);s.document(1,d);const result=s.compare();expect(result.coreVersion).toBe(coreArtifact.coreVersion);expect(result.extractionSnapshotHashes).toEqual([snapshotDigest(d),snapshotDigest(d)]);expect(result.configDigest).toBe(digest({profile:aviationProfile,budget:aviationProfile.budget}));
 const hits=s.search('😀éfi','left');expect(hits).toHaveLength(2);for(const hit of hits){expect(hit.map(l=>l.text).join('')).toBe('😀e\u0301ﬁ');for(const l of hit)expect(resolveLocation(l,[d,d])).toBe(true);expect(hit[0].sourceRanges?.[0].utf16Range[1]! - hit[0].sourceRanges?.[0].utf16Range[0]!).toBe(5);}
 s.dispose();expect(()=>s.search('insured')).toThrow('disposed');
});
it('Rust session rejects incomplete documents, mismatched extractors and pages after done',()=>{
 const s=new CoreSession(module);expect(()=>s.compare()).toThrow('complete');const d=textDoc([{text:'Unchanged input'}]);s.document(0,d);expect(()=>s.page(0,d.pages[0])).toThrow('outside');const other={...d,extractor:{...d.extractor,version:'different'}};s.document(1,other);expect(()=>s.compare()).toThrow('same engine');s.dispose();
});

it('WASM rejects an actual scoring pair above 2^32 operations before starting its LCS', () => {
  const make = (marker: string) => {
    // A multi-scalar run avoids constructing 130k test glyph objects per side.
    const doc = textDoc([{ text: marker, y: 100 }, { text: marker, y: 200 }]);
    const [longRun, tail] = doc.pages[0].chars;
    longRun.text = 'x '.repeat(65_536) + marker;
    longRun.precision = 'run';
    longRun.rawRange = [0, longRun.text.length];
    tail.rawRange = [longRun.text.length, longRun.text.length + 1];
    return doc;
  };
  const result = compare(make('A'), make('B'));
  expect(result.status).toBe('partial');
  expect(result.unresolved.some(issue => issue.reason === 'budget')).toBe(true);
  expect(result.stats.tokenProducts).toBe(0);
  expect(result.stats.candidates).toBe(0);
}, 120000);

it('unexamined competitors stay unresolved when scoring runs out of work', () => {
  const doc = (values: string[]) => textDoc(values.map(text => ({ text })));
  const left = doc(['The blue covered item.', 'The blue replacement item.']);
  const right = doc(['The blue covered asset.', 'The blue covered record.']);
  const result = compare(left, right, aviationProfile, { ...aviationProfile.budget, candidates: 1 });
  expect(result.stats.candidates).toBe(1);
  expect(result.differences).toHaveLength(0);
  const unfinished = result.unresolved.find(issue => issue.reason === 'budget');
  expect(unfinished?.left).toHaveLength(2);
  expect(unfinished?.right).toHaveLength(2);
});

it('keeps an isolated receipt change when the default scoring budget is exhausted', () => {
  const inspections = Array.from({ length: 142 }, (_, i) => ({
    oldText: `Safety check record ${i} pending`,
    newText: `Safety check record ${i} cleared`,
    page: Math.floor((i + 1) / 24),
  }));
  const left = textDoc([
    { text: 'Provisional cargo receipt' },
    ...inspections.map(({ oldText: text, page }) => ({ text, page })),
  ]);
  const right = textDoc([
    { text: 'Final cargo receipt' },
    ...inspections.map(({ newText: text, page }) => ({ text, page })),
  ]);
  const result = compare(left, right);
  expect(result.stats.candidates).toBe(20_000);
  expect(result.differences.map(d => [d.oldText, d.newText])).toEqual([
    ['Provisional cargo receipt', 'Final cargo receipt'],
  ]);
  const unfinished = result.unresolved.find(issue => issue.reason === 'budget');
  expect(unfinished?.left).toHaveLength(142);
  expect(unfinished?.right).toHaveLength(142);
  expect(unfinished?.left.every(loc => loc.text.startsWith('Safety check record'))).toBe(true);
  expect(unfinished?.right.every(loc => loc.text.startsWith('Safety check record'))).toBe(true);
});

it('retains a scored receipt as unresolved if a later page could also match it', () => {
  const left = textDoc([
    { text: 'Provisional cargo receipt' },
    { text: 'Safety check record pending' },
    { text: 'Temporary cargo receipt', page: 1 },
  ]);
  const right = textDoc([
    { text: 'Final cargo receipt' },
    { text: 'Safety check record cleared' },
    { text: 'Safety check record archived', page: 1 },
  ]);
  const result = compare(left, right, aviationProfile, { ...aviationProfile.budget, tokenProducts: 25 });
  expect(result.stats.candidates).toBe(2);
  expect(result.stats.tokenProducts).toBe(25);
  expect(result.differences).toHaveLength(0);
  const unfinished = result.unresolved.find(issue => issue.reason === 'budget');
  expect(unfinished?.left.map(loc => loc.text)).toEqual([
    'Provisional cargo receipt', 'Safety check record pending', 'Temporary cargo receipt',
  ]);
  expect(unfinished?.right.map(loc => loc.text)).toContain('Final cargo receipt');
});

it('groups both candidate occurrences on each side in source order', () => {
  const doc = (status: string) => textDoc([17, 17, 42, 42].map(site => ({
    text: `Receipt ${site} ${status}`,
  })));
  const result = compare(doc('pending'), doc('cleared'));
  expect(result.stats.candidates).toBe(8);
  expect(result.differences).toHaveLength(8);
  const notices = result.unresolved.filter(issue => issue.reason === 'ambiguous_match');
  expect(notices).toHaveLength(2);
  for (const [i, notice] of notices.entries()) {
    const site = i === 0 ? 17 : 42;
    expect(notice.left.map(loc => loc.text)).toEqual(Array(2).fill(`Receipt ${site} pending`));
    expect(notice.right.map(loc => loc.text)).toEqual(Array(2).fill(`Receipt ${site} cleared`));
    expect(notice.left[0].rawRange[0]).toBeLessThan(notice.left[1].rawRange[0]);
    expect(notice.right[0].rawRange[0]).toBeLessThan(notice.right[1].rawRange[0]);
  }
});

it('keeps a fully scored group with lower-scoring cross-dock candidates at the default limit', () => {
  const make = (receipt: string, status: string) => textDoc([
    ...['east', 'west'].map(dock => ({ text: `${receipt} ${dock} dock cargo receipt`, page: 0 })),
    ...Array.from({ length: 142 }, (_, i) => ({
      text: `${status} check record ${i} safety`, page: Math.floor((i + 2) / 24),
    })),
  ].map((row, i) => ({ ...row, y: 40 + (i % 24) * 24 })));
  const left = make('Provisional', 'Pending');
  const right = make('Final', 'Cleared');
  const bounded = compare(left, right);
  const full = compare(left, right, aviationProfile, { ...aviationProfile.budget, candidates: 20_168 });
  const receipts = full.differences.filter(d => d.oldText.includes('cargo receipt'));
  expect(full.differences).toHaveLength(144);
  expect(receipts.map(d => [d.oldText, d.newText, d.matchEvidence.score])).toEqual([
    ['Provisional east dock cargo receipt', 'Final east dock cargo receipt', 0.8],
    ['Provisional west dock cargo receipt', 'Final west dock cargo receipt', 0.8],
  ]);
  expect(bounded.stats.candidates).toBe(20_000);
  expect(bounded.differences).toEqual(receipts);
  const unfinished = bounded.unresolved.find(issue => issue.reason === 'budget');
  expect(unfinished?.left).toHaveLength(142);
  expect(unfinished?.right).toHaveLength(142);
  expect([...unfinished!.left, ...unfinished!.right].every(loc => loc.text.includes('check record'))).toBe(true);
});

it('does not keep even a scored pair whose group links to a later unscored competitor', () => {
  const left = textDoc([
    { text: 'Provisional east dock north cargo' },
    { text: 'Provisional west pier north cargo' },
    { text: 'Temporary west dock north manifest', page: 1 },
  ]);
  const right = textDoc([
    { text: 'Final east dock north cargo' },
    { text: 'Final west dock north cargo' },
  ]);
  const result = compare(left, right, aviationProfile, { ...aviationProfile.budget, candidates: 3 });
  expect(result.stats.candidates).toBe(3);
  expect(result.differences).toHaveLength(0);
  const unfinished = result.unresolved.find(issue => issue.reason === 'budget');
  expect(unfinished?.left).toHaveLength(3);
  expect(unfinished?.right).toHaveLength(2);
});

it('retains ties and separate source texts in a completed group when unrelated scoring stops', () => {
  const make = (status: string) => textDoc([
    { text: `Receipt 17 ${status}` },
    { text: `Receipt 17 ${status}` },
    { text: `Inspection record ${status}` },
  ]);
  const result = compare(make('pending'), make('cleared'), aviationProfile, { ...aviationProfile.budget, candidates: 4 });
  expect(result.differences.map(d => d.oldText || d.newText).sort()).toEqual([
    'Receipt 17 cleared', 'Receipt 17 cleared', 'Receipt 17 pending', 'Receipt 17 pending',
  ]);
  expect(result.unresolved.filter(u => u.reason === 'ambiguous_match')).toHaveLength(1);
  const unfinished = result.unresolved.find(u => u.reason === 'budget');
  expect(unfinished?.left.map(loc => loc.text)).toEqual(['Inspection record pending']);
  expect(unfinished?.right.map(loc => loc.text)).toEqual(['Inspection record cleared']);
});

it.each([0, 1])('retains candidate-free additions and deletions in a completed region on page %i', bodyPage => {
  const before = [
    'Scope of this instrument',
    'A spare analogue pressure gauge is required at the pump station.',
    'End of the instrument section',
    'Harbor register appendix follows',
  ];
  const after = [
    before[0],
    before[2],
    'A temporary dust monitor is required during every kiln restart.',
    before[3],
  ];
  const make = (body: string[], status: string) => textDoc([
    ...body.map(text => ({text, page: bodyPage})),
    ...[1, 2].map(row => ({text: `${status} annual inspection record ${row}`, page: 1 - bodyPage})),
  ].sort((a, b) => a.page - b.page));
  const left = make(before, 'Pending');
  const right = make(after, 'Filed');
  const bounded = compare(left, right, aviationProfile, { ...aviationProfile.budget, candidates: 3 });
  const full = compare(left, right);
  expect(bounded.differences).toEqual(full.differences.filter(d =>
    [...d.left, ...d.right].every(loc => loc.pageIndex === bodyPage),
  ));
  expect(bounded.differences.map(d => d.kind).sort()).toEqual(['Added', 'Removed']);
  const unfinished = bounded.unresolved.find(u => u.reason === 'budget');
  expect(unfinished?.left).toHaveLength(2);
  expect(unfinished?.right).toHaveLength(2);
  expect([...unfinished!.left, ...unfinished!.right].every(loc => loc.pageIndex === 1 - bodyPage)).toBe(true);
});

it.each([false, true])('reruns local pairing only across completed source intervals (cross-page competition: %s)', crosses => {
  const oldText = 'Temporary dock cargo receipt';
  const newText = 'Emergency transfer authorization';
  const start = 'Harbor logistics register';
  const end = 'Harbor register appendix follows';
  const make = (revised: boolean) => textDoc([
    {text: start},
    {text: revised ? newText : oldText},
    {text: revised ? 'Certified dock cargo receipt audit' : 'Confirmed dock cargo receipt audit'},
    {text: end},
    {text: crosses
      ? (revised ? 'Document transfer authorization' : 'Urgent transfer authorization')
      : (revised ? 'Filed annual inspection record' : 'Pending annual inspection record'), page: 1},
    {text: revised ? 'Filed inspection appendix' : 'Pending inspection appendix', page: 1},
  ]);
  const result = compare(make(false), make(true), aviationProfile, { ...aviationProfile.budget, candidates: 2 });
  const receipts = result.differences.filter(d => d.oldText === oldText || d.newText === newText);
  const unfinished = result.unresolved.find(u => u.reason === 'budget')!;
  expect(unfinished).toBeDefined();
  if (crosses) {
    expect(receipts).toEqual([]);
    expect(unfinished.left.map(l => l.text)).toContain(oldText);
    expect(unfinished.right.map(l => l.text)).toContain(newText);
  } else {
    expect(receipts.map(d => [d.kind, d.oldText, d.newText])).toEqual([['Replaced', oldText, newText]]);
    expect([...unfinished.left, ...unfinished.right].every(loc => loc.pageIndex === 1)).toBe(true);
  }
});

it.each([
  { crossing: 'none', candidates: 1 },
  { crossing: 'unscored', candidates: 1 },
  { crossing: 'already scored', candidates: 6 },
])('certifies the middle between two unfinished registers only without crossings ($crossing)', ({ crossing, candidates }) => {
  const removed = 'A spare analogue pressure gauge is required at the pump station.';
  const added = 'A temporary dust monitor is required during every kiln restart.';
  const heading = 'Scope of this instrument';
  const boundary = 'End of the instrument section';
  const closing = 'Harbor register appendix follows';
  const make = (revised: boolean) => {
    const status = revised ? 'Filed' : 'Pending';
    const body = revised ? [heading, boundary, added, closing] : [heading, removed, boundary, closing];
    const suffix = [1, 2].map(row => {
      if (crossing === 'unscored') return `${status} annual inspection record ${row}`;
      if (crossing === 'already scored' && revised) return `annual inspection record berth license authorization ${row}`;
      return `${revised ? 'Final' : 'Provisional'} berth license authorization ${row}`;
    });
    return textDoc([
      ...[1, 2].map(row => ({ text: `${status} annual inspection record ${row}`, page: 0 })),
      ...body.map(text => ({text, page: 1})),
      ...suffix.map(text => ({text, page: 2})),
    ]);
  };
  const result = compare(make(false), make(true), aviationProfile, { ...aviationProfile.budget, candidates });
  const changes = result.differences.filter(d => d.oldText === removed || d.newText === added);
  const budget = result.unresolved.find(u => u.reason === 'budget')!;
  expect(result.stats.candidates).toBe(candidates);
  expect(budget).toBeDefined();
  if (crossing === 'none') {
    expect(changes.map(d => d.kind).sort()).toEqual(['Added', 'Removed']);
    expect([...budget.left, ...budget.right].every(loc => loc.pageIndex !== 1)).toBe(true);
  } else {
    expect(changes).toEqual([]);
    expect(budget.left.some(loc => loc.text === removed)).toBe(true);
    expect(budget.right.some(loc => loc.text === added)).toBe(true);
  }
});

it('combines proven page fragments without changing the count of repeated passages', () => {
  const a = 'The operator must report every observed defect';
  const b = 'within two working days to the designated supervisor.';
  const north = {text: 'North inspection.', y: 155};
  const tail = {text: 'Retain inspection records.', y: 310, page: 1};
  const south = [
    {text: 'South inspection.', y: 450, page: 1},
    {text: `${a} ${b}`, y: 475, page: 1},
  ];
  const left = textDoc([north, {text: a, y: 700}, {text: b, page: 1, y: 60}, tail, ...south]);
  const right = textDoc([north, {text: `${a} ${b}`, page: 1, y: 60}, tail, ...south]);
  const result = compare(left, right);
  expect(result.unresolved).toEqual([]);
  expect(result.differences.every(d => !d.hasTextChange && d.repeat === null)).toBe(true);
  const passage = result.differences.find(d => d.oldText === `${a} ${b}`);
  expect(passage?.left.map(loc => [loc.text, loc.pageIndex])).toEqual([[a, 0], [b, 1]]);
  expect(passage?.right.map(loc => [loc.text, loc.pageIndex])).toEqual([[`${a} ${b}`, 1]]);
  // Final pairing evidence can be checked even with no difference cards.
  const adopted = result.alignment.find(entry => entry.passage)?.passage;
  expect(adopted?.left).toEqual(passage?.left);
  expect(adopted?.right).toEqual(passage?.right);
  expect(adopted?.left.every(loc => resolveLocation(loc, [left, right]))).toBe(true);
  expect(adopted?.right.every(loc => resolveLocation(loc, [left, right]))).toBe(true);
});

it('keeps a cross-page pair unresolved when the candidate budget does not cover its rivals', () => {
  const a = 'The operator must report every observed defect';
  const b = 'within two working days to the designated supervisor.';
  const before = {text: 'Inspection procedure.', y: 155};
  const after = {text: 'Retain inspection records.', y: 310, page: 1};
  const left = textDoc([before, {text: a, y: 700}, {text: b, page: 1, y: 60}, after]);
  const whole = `${a} ${b}`;
  const right = textDoc([before, {text: whole, page: 1, y: 60}, {text: whole, page: 1, y: 135}, after]);
  const result = compare(left, right, aviationProfile, {...aviationProfile.budget, candidates: 1});
  expect(result.stats.candidates).toBe(1);
  expect(result.status).toBe('partial');
  expect(result.differences).toEqual([]);
  expect(result.alignment.every(entry => !entry.passage)).toBe(true);
  const incomplete = result.unresolved.find(u => u.reason === 'budget');
  expect(incomplete?.left.map(loc => loc.text)).toEqual([a, b]);
  expect(incomplete?.right.map(loc => loc.text)).toEqual([whole, whole]);
});

it('leaves a labelled page-edge row with no preceding source to the ordinary matcher', () => {
  const head = {text: 'Inspection procedure.', y: 155};
  const a = 'The operator must report every observed defect';
  const b = 'within two working days to the designated supervisor.';
  const tail = {text: 'Retain inspection records.', page: 1, y: 310};
  const left = textDoc([{text: 'Reference: ID-004', x: 20, y: 25}, head,
    {text: a, y: 700}, {text: b, page: 1, y: 60}, tail]);
  const right = textDoc([{text: 'Reference: ID-005', x: 20, y: 25}, head,
    {text: `${a} ${b}`, page: 1, y: 60}, tail]);
  const result = compare(left, right);
  expect(result.alignment.some(entry => entry.passage)).toBe(true);
  const edit = result.differences.find(d => d.hasTextChange);
  expect([edit?.oldText, edit?.newText]).toEqual(['Reference: ID-004', 'Reference: ID-005']);
  expect(edit?.matchEvidence.method).toBe('literal-label-and-local-context');
});

it('retains an outdented heading of a different font size as an order witness while ignoring a side note', () => {
  const first = 'Workers must report observed faults';
  const last = 'to their supervisor.';
  const make = (headingX: number, crossed: boolean, revised: boolean) => textDoc([
    {text: 'North inspection.', x: 40, y: 180},
    ...(!revised ? [
      {text: first, x: 40, y: 680},
      ...(crossed ? [{text: 'South inspection.', x: headingX, y: 730, size: 12}] : []),
    ] : []),
    {text: revised ? `${first} ${last}` : last, x: 40, y: 105, page: 1},
    ...(revised || !crossed ? [{text: 'South inspection.', x: headingX, y: 240, size: 12, page: 1}] : []),
    {text: 'Retain inspection records.', x: 40, y: 360, page: 1},
  ]);
  const crossed = compare(make(15, true, false), make(15, true, true));
  expect(crossed.status).toBe('partial');
  expect(crossed.differences).toEqual([]);
  expect(crossed.unresolved[0]?.message).toContain('“South inspection.”');
  expect(compare(make(15, false, false), make(15, false, true)).unresolved).toEqual([]);
  expect(compare(make(430, true, false), make(430, true, true)).unresolved).toEqual([]);
});

it('includes same-page reflow chains when a duplicate passage is added nearby', () => {
  const first = 'Workers must report observed faults';
  const last = 'to their supervisor.';
  const left = textDoc([
    {text: 'North inspection.', y: 180},
    {text: first, y: 790},
    {text: last, y: 75, page: 1},
    {text: 'Retain inspection records.', y: 360, page: 1},
  ]);
  const right = textDoc([
    {text: 'North inspection.', y: 180},
    {text: first, y: 45, page: 1},
    {text: last, y: 75, page: 1},
    {text: `${first} ${last}`, y: 195, page: 1},
    {text: 'Retain inspection records.', y: 360, page: 1},
  ]);
  const forward = compare(left, right);
  expect(forward.status).toBe('partial');
  expect(forward.differences).toEqual([]);
  expect(forward.unresolved[0]?.message).toContain('Occurrences in these sources: baseline 1, revised 2.');
  expect(forward.unresolved[0]?.right.map(loc => loc.text)).toEqual([first, last, `${first} ${last}`]);
  const reverse = compare(right, left);
  expect(reverse.differences).toEqual([]);
  expect(reverse.unresolved[0]?.message).toContain('Occurrences in these sources: baseline 2, revised 1.');
});

it('identifies multiple independent running rows in the outer margin band without masking body order', () => {
  const first = 'The operator must report every observed defect';
  const last = 'within two working days to the designated supervisor.';
  const make = (revised: boolean) => textDoc([
    {text: 'Inspection procedure.', x: 108, y: 180},
    ...(!revised ? [{text: first, x: 108, y: 720}] : []),
    {text: 'Page 1', x: 108, y: 832},
    {text: 'File copy.', x: 430, y: 843, size: 8},
    {text: revised ? `${first} ${last}` : last, x: 108, y: 60, page: 1},
    {text: 'Record retention.', x: 108, y: 310, page: 1},
    {text: 'Page 2', x: 108, y: 832, page: 1},
    {text: 'File copy.', x: 430, y: 843, size: 8, page: 1},
  ]);
  const result = compare(make(false), make(true));
  expect(result.status).toBe('complete_for_scope');
  expect(result.unresolved).toEqual([]);
  expect(result.differences.every(d => !d.hasTextChange)).toBe(true);
  expect(result.alignment.some(entry => entry.passage)).toBe(true);
});

it('uses the full source range of an established reflowed heading when checking passage order', () => {
  const first = 'Workers must report observed faults';
  const last = 'to their supervisor.';
  const revised = textDoc([
    {text: 'North inspection.', y: 180},
    {text: `${first} ${last}`, y: 105, page: 1},
    {text: 'South inspection.', y: 240, page: 1},
    {text: 'Retain inspection records.', y: 410, page: 1},
  ]);
  const wrapCross = textDoc([
    {text: 'North inspection.', y: 180},
    {text: first, y: 635},
    {text: 'South', y: 710},
    {text: 'inspection.', y: 740},
    {text: last, y: 105, page: 1},
    {text: 'Retain inspection records.', y: 410, page: 1},
  ]);
  const forward = compare(wrapCross, revised);
  expect(forward.status).toBe('partial');
  expect(forward.differences.every(d => !d.hasTextChange)).toBe(true);
  expect(forward.unresolved[0]?.message).toContain('“South inspection.”');
  expect(forward.unresolved[0]?.left.map(loc => loc.text)).toEqual([first, last, 'South', 'inspection.']);
  expect(forward.unresolved[0]?.right.map(loc => loc.text)).toEqual([`${first} ${last}`, 'South inspection.']);

  const reverse = compare(revised, wrapCross);
  expect(reverse.status).toBe('partial');
  expect(reverse.unresolved[0]?.right.map(loc => loc.text)).toEqual([first, last, 'South', 'inspection.']);

  const wrapPure = textDoc([
    {text: 'North inspection.', y: 180},
    {text: first, y: 635},
    {text: last, y: 105, page: 1},
    {text: 'South', y: 220, page: 1},
    {text: 'inspection.', y: 250, page: 1},
    {text: 'Retain inspection records.', y: 410, page: 1},
  ]);
  const pure = compare(wrapPure, revised);
  expect(pure.status).toBe('complete_for_scope');
  expect(pure.unresolved).toEqual([]);
  expect(pure.differences.every(d => !d.hasTextChange)).toBe(true);
  expect(pure.alignment.some(entry => entry.passage)).toBe(true);
});

it('treats a reflowed page counter as running matter without exempting wrapped numbered headings', () => {
  const first = 'Workers must report observed faults';
  const last = 'to their supervisor.';
  const oldDoc = textDoc([
    {text: 'North inspection.', y: 180},
    {text: first, y: 635},
    {text: 'Page 1', y: 770},
    {text: 'of 2', y: 800},
    {text: last, y: 105, page: 1},
    {text: 'Retain inspection records.', y: 410, page: 1},
    {text: 'Page 2', y: 770, page: 1},
    {text: 'of 2', y: 800, page: 1},
  ]);
  const firstOnly = textDoc([
    {text: 'North inspection.', y: 180},
    {text: 'Page 1 of 2', y: 770},
    {text: `${first} ${last}`, y: 105, page: 1},
    {text: 'Retain inspection records.', y: 410, page: 1},
    {text: 'Page 2', y: 770, page: 1},
    {text: 'of 2', y: 800, page: 1},
  ]);
  for (const [left, right] of [[oldDoc, firstOnly], [firstOnly, oldDoc]] as const) {
    const res = compare(left, right);
    expect(res.status).toBe('complete_for_scope');
    expect(res.unresolved).toEqual([]);
    expect(res.differences.every(d => !d.hasTextChange)).toBe(true);
    expect(res.alignment.some(entry => entry.passage)).toBe(true);
  }

  const numberedOld = textDoc([
    {text: 'North inspection.', y: 180},
    {text: first, y: 635},
    {text: 'Section 1.', y: 770},
    {text: 'Coverage.', y: 800},
    {text: last, y: 105, page: 1},
    {text: 'Retain inspection records.', y: 410, page: 1},
    {text: 'Section 2.', y: 770, page: 1},
    {text: 'Coverage.', y: 800, page: 1},
  ]);
  const numberedNew = textDoc([
    {text: 'North inspection.', y: 180},
    {text: `${first} ${last}`, y: 635},
    {text: 'Section 1. Coverage.', y: 770},
    {text: 'Retain inspection records.', y: 410, page: 1},
    {text: 'Section 2.', y: 770, page: 1},
    {text: 'Coverage.', y: 800, page: 1},
  ]);
  const numbered = compare(numberedOld, numberedNew);
  expect(numbered.status).toBe('partial');
  expect(numbered.unresolved[0]?.message).toContain('“Section 1. Coverage.”');
});

it('retains reading-order evidence when a numbered heading ends with a schedule or clause number', () => {
  const first = 'Workers must report observed faults';
  const last = 'to their supervisor.';
  for (const heading of ['Coverage under Schedule A', 'Coverage under Schedule 7']) {
    const oldDoc = textDoc([
      {text: 'North inspection.', y: 180},
      {text: first, y: 635},
      {text: 'Section 1.', y: 770},
      {text: heading, y: 800},
      {text: last, y: 105, page: 1},
      {text: 'Retain inspection records.', y: 410, page: 1},
      {text: 'Section 2.', y: 770, page: 1},
      {text: heading, y: 800, page: 1},
    ]);
    const newSingleLine = textDoc([
      {text: 'North inspection.', y: 180},
      {text: `${first} ${last}`, y: 635},
      {text: `Section 1. ${heading}`, y: 770},
      {text: 'Retain inspection records.', y: 410, page: 1},
      {text: 'Section 2.', y: 770, page: 1},
      {text: heading, y: 800, page: 1},
    ]);
    const newStillWrapped = textDoc([
      {text: 'North inspection.', y: 180},
      {text: `${first} ${last}`, y: 635},
      {text: 'Section 1.', y: 770},
      {text: heading, y: 800},
      {text: 'Retain inspection records.', y: 410, page: 1},
      {text: 'Section 2.', y: 770, page: 1},
      {text: heading, y: 800, page: 1},
    ]);
    for (const [left, right] of [[oldDoc, newSingleLine], [newSingleLine, oldDoc]] as const) {
      const res = compare(left, right);
      expect(res.status).toBe('partial');
      expect(res.unresolved[0]?.message).toContain(`“Section 1. ${heading}”`);
    }
    const bothWrapped = compare(oldDoc, newStillWrapped);
    expect(bothWrapped.status).toBe('partial');
    expect(bothWrapped.unresolved[0]?.message).toContain('“Section 1.”');
  }
});

it('reports order inversion across a bounded passage for a single long paragraph and a 41-point outdented heading', () => {
  const h = 'North inspection.';
  const t = 'Retain inspection records.';
  const a = 'Workers must report observed faults';
  const b = 'to their supervisor.';
  const whole = `${a} ${b}`;
  const note = 'Keep all original inspection records with the signed policy and give a copy to the issuing office for review.';

  const oldSwap = textDoc([
    {text: h, x: 96, y: 240},
    {text: a, x: 96, y: 790},
    {text: b, x: 96, y: 65, page: 1},
    {text: t, x: 96, y: 400, page: 1},
    {text: note, x: 96, y: 590, page: 1},
  ]);
  const newSwap = textDoc([
    {text: note, x: 96, y: 95},
    {text: h, x: 96, y: 240},
    {text: whole, x: 96, y: 65, page: 1},
    {text: t, x: 96, y: 400, page: 1},
  ]);
  const oldPure = textDoc([
    {text: note, x: 96, y: 95},
    {text: h, x: 96, y: 240},
    {text: a, x: 96, y: 790},
    {text: b, x: 96, y: 65, page: 1},
    {text: t, x: 96, y: 400, page: 1},
  ]);
  for (const noteX of [96, 116]) {
    const oldX = textDoc([
      {text: h, x: 96, y: 240},
      {text: a, x: 96, y: 790},
      {text: b, x: 96, y: 65, page: 1},
      {text: t, x: 96, y: 400, page: 1},
      {text: note, x: noteX, y: 590, page: 1},
    ]);
    const newX = textDoc([
      {text: note, x: noteX, y: 95},
      {text: h, x: 96, y: 240},
      {text: whole, x: 96, y: 65, page: 1},
      {text: t, x: 96, y: 400, page: 1},
    ]);
    for (const [left, right] of [[oldX, newX], [newX, oldX]] as const) {
      const res = compare(left, right);
      expect(res.status).toBe('complete_for_scope');
      expect(res.differences.some(d => d.kind === 'Moved' && d.oldText === whole)).toBe(true);
    }
  }
  expect(compare(oldPure, newSwap).differences.every(d => d.kind !== 'Moved')).toBe(true);

  const oldHeading41 = textDoc([
    {text: h, x: 108, y: 180},
    {text: a, x: 108, y: 660},
    {text: 'South inspection.', x: 67, y: 730},
    {text: b, x: 108, y: 105, page: 1},
    {text: t, x: 108, y: 390, page: 1},
  ]);
  const newHeading41 = textDoc([
    {text: h, x: 108, y: 180},
    {text: whole, x: 108, y: 105, page: 1},
    {text: 'South inspection.', x: 67, y: 240, page: 1},
    {text: t, x: 108, y: 390, page: 1},
  ]);
  for (const [left, right] of [[oldHeading41, newHeading41], [newHeading41, oldHeading41]] as const) {
    const res = compare(left, right);
    expect(res.status).toBe('partial');
    expect(res.unresolved[0]?.message).toContain('“South inspection.”');
  }
});

it('recognizes capitalized multi-row running footers without exempting mid-page body clauses', () => {
  const a = 'The operator must log each inspection and report any observed defects';
  const b = 'within two working days';
  const c = 'to the designated supervisor.';
  const makeFooterDoc = (old: boolean, capitalRows: readonly number[]) => {
    const rows: Parameters<typeof textDoc>[0] = [];
    for (const [page, lines] of (old ? [[0, [a]], [1, [b, c]]] : [[0, []], [1, [a, b, c]]]) as [number, string[]][]) {
      rows.push({text: page === 0 ? 'Inspection procedure.' : 'Record retention.', x: 108, y: page === 0 ? 182 : 252, size: 11, page});
      const start = page === 0 ? 780 - 15 * Math.max(0, lines.length - 1) : 62;
      lines.forEach((line, i) => rows.push({text: line, x: 108, y: start + 15 * i, size: 11, page}));
      for (let i = 0; i < 3; i++) {
        const label = capitalRows.includes(i + 1) ? 'Archive' : 'archive';
        rows.push({text: `Page ${page + 1} ${label} marker ${i + 1}`, x: 45, y: 784 + 18 * i, size: 8, page});
      }
    }
    return textDoc(rows);
  };
  for (const caps of [[1], [1, 2, 3]] as const) {
    const oldFooter = makeFooterDoc(true, caps);
    const newFooter = makeFooterDoc(false, caps);
    for (const [left, right] of [[oldFooter, newFooter], [newFooter, oldFooter]] as const) {
      const res = compare(left, right);
      expect(res.status).toBe('complete_for_scope');
      expect(res.unresolved).toEqual([]);
      expect(res.alignment.some(entry => entry.passage)).toBe(true);
    }
  }
  const editedFooter = compare(makeFooterDoc(true, []), makeFooterDoc(false, [1]));
  expect(editedFooter.status).toBe('complete_for_scope');
  expect(editedFooter.unresolved).toEqual([]);
  expect(editedFooter.differences.filter(d => d.hasTextChange).map(d => [d.oldText, d.newText])).toEqual([
    ['Page 1 archive marker 1', 'Page 1 Archive marker 1'],
    ['Page 2 archive marker 1', 'Page 2 Archive marker 1'],
  ]);

  const first = 'Workers must report observed faults';
  const last = 'to their supervisor.';
  const lead = [
    ['Inspection schedule.', 'The insurer reviews the policy annually.', 'Inspections take place at the named sites.',
      'The operator keeps a record.', 'The supervisor signs the record.', 'North inspection.'],
    ['Retain inspection records.', 'Reports are held on site.', 'Copies may be stored electronically.',
      'Reports must remain legible.', 'The records office reviews the copies.', 'Keep the originals.', 'Archive the signed register.'],
  ];
  for (const top of [72, 50]) {
    const makeBodyDoc = (revised: boolean) => {
      const rows: Parameters<typeof textDoc>[0] = [];
      for (const page of [0, 1]) {
        if (page === 1 && !revised) rows.push({text: last, x: 108, y: 40, size: 10, page});
        lead[page].forEach((text, i) => rows.push({text, x: 108, y: i === 0 ? top : 72 + 30 * i, size: 10, page}));
        if (page === 0) rows.push({text: revised ? `${first} ${last}` : first, x: 108, y: 252, size: 10, page});
        rows.push({text: `Risk ${page + 1} covers scheduled inspections.`, x: 108, y: 282, size: 10, page});
        rows.push({text: `Risk ${page + 1} excludes unscheduled repairs.`, x: 108, y: 312, size: 10, page});
        rows.push({text: `Page ${page + 1} of 2`, x: 280, y: 830, size: 9, page});
      }
      return textDoc(rows);
    };
    const oldBody = makeBodyDoc(false);
    const newBody = makeBodyDoc(true);
    for (const [left, right] of [[oldBody, newBody], [newBody, oldBody]] as const) {
      const res = compare(left, right);
      expect(res.status).toBe('partial');
      expect(res.differences.filter(d => d.hasTextChange)).toEqual([]);
      expect(res.unresolved).toHaveLength(1);
      expect(res.unresolved[0]?.message).toContain('“Risk 1 covers scheduled inspections.”');
      expect(res.unresolved[0]?.message).toContain('“Risk 1 excludes unscheduled repairs.”');
    }
  }

  const makeEdgeBodyClauses = (revised: boolean) => textDoc([
    {text: 'North inspection.', x: 108, y: 180, size: 10, page: 0},
    {text: revised ? `${first} ${last}` : first, x: 108, y: 635, size: 10, page: 0},
    {text: 'Risk 1 covers scheduled inspections.', x: 108, y: 760, size: 10, page: 0},
    {text: 'Risk 1 excludes unscheduled repairs.', x: 108, y: 790, size: 10, page: 0},
    ...(revised ? [] : [{text: last, x: 108, y: 105, size: 10, page: 1}]),
    {text: 'Retain inspection records.', x: 108, y: 410, size: 10, page: 1},
    {text: 'Risk 2 covers scheduled inspections.', x: 108, y: 760, size: 10, page: 1},
    {text: 'Risk 2 excludes unscheduled repairs.', x: 108, y: 790, size: 10, page: 1},
  ]);
  const oldEdgeClauses = makeEdgeBodyClauses(false);
  const newEdgeClauses = makeEdgeBodyClauses(true);
  for (const [left, right] of [[oldEdgeClauses, newEdgeClauses], [newEdgeClauses, oldEdgeClauses]] as const) {
    const res = compare(left, right);
    expect(res.status).toBe('partial');
    expect(res.differences.filter(d => d.hasTextChange)).toEqual([]);
    expect(res.unresolved).toHaveLength(1);
    expect(res.unresolved[0]?.message).toContain('“Risk 1 covers scheduled inspections.”');
    expect(res.unresolved[0]?.message).toContain('“Risk 1 excludes unscheduled repairs.”');
  }

  for (const dotRows of [[1], [1, 2, 3]] as readonly (readonly number[])[]) {
    const makeDotFooter = (old: boolean) => {
      const rows: Parameters<typeof textDoc>[0] = [];
      for (const [page, lines] of (old ? [[0, [a]], [1, [b, c]]] : [[0, []], [1, [a, b, c]]]) as [number, string[]][]) {
        rows.push({text: page === 0 ? 'Inspection procedure.' : 'Record retention.', x: 108, y: page === 0 ? 182 : 252, size: 11, page});
        const start = page === 0 ? 780 - 15 * Math.max(0, lines.length - 1) : 62;
        lines.forEach((line, i) => rows.push({text: line, x: 108, y: start + 15 * i, size: 11, page}));
        for (let i = 0; i < 3; i++) {
          const dot = dotRows.includes(i + 1) ? '.' : '';
          rows.push({text: `Page ${page + 1} archive marker ${i + 1}${dot}`, x: 45, y: 784 + 18 * i, size: 8, page});
        }
      }
      return textDoc(rows);
    };
    const oldDot = makeDotFooter(true);
    const newDot = makeDotFooter(false);
    for (const [left, right] of [[oldDot, newDot], [newDot, oldDot]] as const) {
      const res = compare(left, right);
      expect(res.status).toBe('complete_for_scope');
      expect(res.unresolved).toEqual([]);
      expect(res.alignment.some(entry => entry.passage)).toBe(true);
    }
  }

  const makeShiftedStampFooter = (old: boolean, footerX: number) => {
    const rows: Parameters<typeof textDoc>[0] = [];
    for (const [page, lines] of (old ? [[0, [a]], [1, [b, c]]] : [[0, []], [1, [a, b, c]]]) as [number, string[]][]) {
      rows.push({text: page === 0 ? 'Inspection procedure.' : 'Record retention.', x: 108, y: page === 0 ? 182 : 252, size: 10, page});
      const start = page === 0 ? 740 - 15 * Math.max(0, lines.length - 1) : 62;
      lines.forEach((line, i) => rows.push({text: line, x: 108, y: start + 15 * i, size: 10, page}));
      rows.push({text: `Page ${page + 1} archive marker 1`, x: footerX, y: 786, size: 8, page});
      rows.push({text: `Page ${page + 1} archive marker 2`, x: footerX, y: 804, size: 8, page});
    }
    return textDoc(rows);
  };
  const oldShiftedStamp = makeShiftedStampFooter(true, 45);
  const newShiftedStamp = makeShiftedStampFooter(false, 46);
  for (const [left, right] of [[oldShiftedStamp, newShiftedStamp], [newShiftedStamp, oldShiftedStamp]] as const) {
    const res = compare(left, right);
    expect(res.status).toBe('complete_for_scope');
    expect(res.unresolved).toEqual([]);
    expect(res.alignment.some(entry => entry.passage)).toBe(true);
  }

  for (const footerRows of [
    [{lbl: 'archive printed copy', y: 780}, {lbl: 'archive filing copy', y: 800}],
    [{lbl: 'archive printed copy', y: 790}],
  ] as const) {
    const makeDistinctFooterStack = (revised: boolean) => textDoc([
      {text: 'North inspection.', x: 108, y: 180, size: 10, page: 0},
      {text: revised ? `${first} ${last}` : first, x: 108, y: 635, size: 10, page: 0},
      ...footerRows.map(({lbl, y}) => ({text: `Page 1 ${lbl}`, x: 45, y, size: 8, page: 0})),
      ...(revised ? [] : [{text: last, x: 108, y: 105, size: 10, page: 1}]),
      {text: 'Retain inspection records.', x: 108, y: 410, size: 10, page: 1},
      ...footerRows.map(({lbl, y}) => ({text: `Page 2 ${lbl}`, x: 45, y, size: 8, page: 1})),
    ]);
    const oldDistinct = makeDistinctFooterStack(false);
    const newDistinct = makeDistinctFooterStack(true);
    for (const [left, right] of [[oldDistinct, newDistinct], [newDistinct, oldDistinct]] as const) {
      const res = compare(left, right);
      expect(res.status).toBe('complete_for_scope');
      expect(res.unresolved).toEqual([]);
      expect(res.alignment.some(entry => entry.passage)).toBe(true);
    }
  }

  for (const folioX of [280, 108] as const) {
    const makeFolioSchedule = (revised: boolean) => textDoc([
      {text: 'North inspection.', x: 108, y: 180, size: 10, page: 0},
      {text: revised ? `${first} ${last}` : first, x: 108, y: 635, size: 10, page: 0},
      {text: 'Risk 1 covers Schedule A', x: 108, y: 760, size: 10, page: 0},
      {text: 'Risk 1 excludes Schedule B', x: 108, y: 790, size: 10, page: 0},
      {text: 'Page 1 of 2', x: folioX, y: 820, size: 9, page: 0},
      ...(revised ? [] : [{text: last, x: 108, y: 105, size: 10, page: 1}]),
      {text: 'Retain inspection records.', x: 108, y: 410, size: 10, page: 1},
      {text: 'Risk 2 covers Schedule A', x: 108, y: 760, size: 10, page: 1},
      {text: 'Risk 2 excludes Schedule B', x: 108, y: 790, size: 10, page: 1},
      {text: 'Page 2 of 2', x: folioX, y: 820, size: 9, page: 1},
    ]);
    const oldFolio = makeFolioSchedule(false);
    const newFolio = makeFolioSchedule(true);
    for (const [left, right] of [[oldFolio, newFolio], [newFolio, oldFolio]] as const) {
      const res = compare(left, right);
      expect(res.status).toBe('partial');
      expect(res.differences.filter(d => d.hasTextChange)).toEqual([]);
      expect(res.unresolved).toHaveLength(1);
      expect(res.unresolved[0]?.message).toContain('“Risk 1 covers Schedule A”');
      expect(res.unresolved[0]?.message).toContain('“Risk 1 excludes Schedule B”');
    }
  }

  for (const [clauseX, clauseSize] of [[108, 10], [108, 12], [90, 12], [68, 10], [108, 8]] as const) {
    for (const [clauseA, clauseB] of [
      [(p: number) => `Risk ${p} covers Schedule A.`, (p: number) => `Risk ${p} covers Schedule B.`],
      [(p: number) => `Risk ${p} covers Schedule 1.`, (p: number) => `Risk ${p} covers Schedule 2.`],
      [(p: number) => `See Page ${p} for Schedule A.`, (p: number) => `See Page ${p} for Schedule B.`],
      [(p: number) => `See Page ${p} for Schedule 1.`, (p: number) => `See Page ${p} for Schedule 2.`],
      [(p: number) => `Page ${p} covers Schedule 1.`, (p: number) => `Page ${p} covers Schedule 2.`],
    ] as const) {
      const makeNearTemplateClauses = (revised: boolean) => textDoc([
        {text: 'North inspection.', x: 108, y: 180, size: 10, page: 0},
        {text: revised ? `${first} ${last}` : first, x: 108, y: 635, size: 10, page: 0},
        {text: clauseA(1), x: clauseX, y: 760, size: clauseSize, page: 0},
        {text: clauseB(1), x: clauseX, y: 790, size: clauseSize, page: 0},
        ...(revised ? [] : [{text: last, x: 108, y: 105, size: 10, page: 1}]),
        {text: 'Retain inspection records.', x: 108, y: 410, size: 10, page: 1},
        {text: clauseA(2), x: clauseX, y: 760, size: clauseSize, page: 1},
        {text: clauseB(2), x: clauseX, y: 790, size: clauseSize, page: 1},
      ]);
      const oldClauses = makeNearTemplateClauses(false);
      const newClauses = makeNearTemplateClauses(true);
      for (const [left, right] of [[oldClauses, newClauses], [newClauses, oldClauses]] as const) {
        const res = compare(left, right);
        expect(res.status).toBe('partial');
        expect(res.differences.filter(d => d.hasTextChange)).toEqual([]);
        expect(res.unresolved).toHaveLength(1);
        expect(res.unresolved[0]?.message).toContain(`“${clauseA(1)}”`);
        expect(res.unresolved[0]?.message).toContain(`“${clauseB(1)}”`);
      }
    }
  }

  for (const footerX of [53, 108] as const) {
    const makeStackedHeadingFooter = (revised: boolean) => textDoc([
      {text: 'North inspection.', x: 108, y: 180, size: 10, page: 0},
      {text: revised ? `${first} ${last}` : first, x: 108, y: 635, size: 10, page: 0},
      {text: 'Schedule 1', x: 108, y: 740, size: 10, page: 0},
      {text: 'Approved archive copy', x: footerX, y: 780, size: 10, page: 0},
      ...(revised ? [] : [{text: last, x: 108, y: 105, size: 10, page: 1}]),
      {text: 'Retain inspection records.', x: 108, y: 410, size: 10, page: 1},
      {text: 'Schedule 2', x: 108, y: 740, size: 10, page: 1},
      {text: 'Approved archive copy', x: footerX, y: 780, size: 10, page: 1},
    ]);
    const oldStack = makeStackedHeadingFooter(false);
    const newStack = makeStackedHeadingFooter(true);
    for (const [left, right] of [[oldStack, newStack], [newStack, oldStack]] as const) {
      const res = compare(left, right);
      expect(res.status).toBe('partial');
      expect(res.differences.filter(d => d.hasTextChange)).toEqual([]);
      expect(res.unresolved).toHaveLength(1);
      expect(res.unresolved[0]?.message).toContain('“Schedule 1”');
    }
  }
});

it('avoids false Moved on repagination above fixed page-indexed footers while preserving repeated near-bottom body crossings', () => {
  const first = 'Workers must report observed faults';
  const last = 'to their supervisor.';
  for (const footerX of [45, 75, 108] as const) {
    const oldRelocated = textDoc([
      {text: 'North inspection.', x: 108, y: 180, size: 10, page: 0},
      {text: first, x: 108, y: 635, size: 10, page: 0},
      {text: last, x: 108, y: 105, size: 10, page: 1},
      {text: 'Retain inspection records.', x: 108, y: 410, size: 10, page: 1},
      {text: 'Page 2 archive printed copy', x: footerX, y: 800, size: 8, page: 1},
      {text: 'Page 3 archive printed copy', x: footerX, y: 800, size: 8, page: 2},
    ]);
    const newRelocated = textDoc([
      {text: 'Cover sheet.', x: 108, y: 180, size: 10, page: 0},
      {text: 'Page 2 archive printed copy', x: footerX, y: 800, size: 8, page: 1},
      {text: 'North inspection.', x: 108, y: 180, size: 10, page: 2},
      {text: `${first} ${last}`, x: 108, y: 260, size: 10, page: 2},
      {text: 'Retain inspection records.', x: 108, y: 410, size: 10, page: 2},
      {text: 'Page 3 archive printed copy', x: footerX, y: 800, size: 8, page: 2},
    ]);
    for (const [left, right] of [[oldRelocated, newRelocated], [newRelocated, oldRelocated]] as const) {
      const res = compare(left, right);
      expect(res.status).toBe('complete_for_scope');
      expect(res.unresolved).toEqual([]);
      expect(res.alignment.some(entry => entry.passage)).toBe(true);
      expect(res.differences.every(d => d.kind !== 'Moved')).toBe(true);
    }
  }

  // A fixed running header in the top margin band (whether outdented at x=45
  // or aligned with the body at x=108) is evaluated in its own local edge band
  // and must not turn a distant bottom footer into a multi-row block or disrupt
  // pure cross-page passage correspondence.
  for (const headerX of [45, 108] as const) {
    const oldWithHeader = textDoc([
      {text: 'North inspection.', x: 108, y: 180, size: 10, page: 0},
      {text: first, x: 108, y: 635, size: 10, page: 0},
      {text: 'Page 2 archive routing copy', x: headerX, y: 48, size: 8, page: 1},
      {text: last, x: 108, y: 105, size: 10, page: 1},
      {text: 'Retain inspection records.', x: 108, y: 410, size: 10, page: 1},
      {text: 'Page 2 archive printed copy', x: 108, y: 800, size: 8, page: 1},
      {text: 'Page 3 archive routing copy', x: headerX, y: 48, size: 8, page: 2},
      {text: 'Page 3 archive printed copy', x: 108, y: 800, size: 8, page: 2},
    ]);
    const newWithHeader = textDoc([
      {text: 'Page 2 archive routing copy', x: headerX, y: 48, size: 8, page: 1},
      {text: 'Page 2 archive printed copy', x: 108, y: 800, size: 8, page: 1},
      {text: 'Page 3 archive routing copy', x: headerX, y: 48, size: 8, page: 2},
      {text: 'North inspection.', x: 108, y: 180, size: 10, page: 2},
      {text: `${first} ${last}`, x: 108, y: 260, size: 10, page: 2},
      {text: 'Retain inspection records.', x: 108, y: 410, size: 10, page: 2},
      {text: 'Page 3 archive printed copy', x: 108, y: 800, size: 8, page: 2},
    ]);
    for (const [left, right] of [[oldWithHeader, newWithHeader], [newWithHeader, oldWithHeader]] as const) {
      const res = compare(left, right);
      expect(res.status).toBe('complete_for_scope');
      expect(res.unresolved).toEqual([]);
      expect(res.alignment.some(entry => entry.passage)).toBe(true);
      expect(res.differences.every(d => d.kind !== 'Moved')).toBe(true);
    }
  }

  // Outdented smaller-type stamps (x=45) are established margin captions even
  // inside a cross-page seam. When a lone smaller-type bottom line shares the
  // body column (x=108), geometry alone cannot distinguish `Page 1 archive
  // printed copy` from `Page 1 covers Schedule 1.` (replaces 2004c8f's x=108
  // zero-unresolved assertion): retain the verified passage correspondence,
  // emit no Moved card, and state both sides' before/after order explicitly.
  {
    const makeOutdentedInteriorFooter = (revised: boolean) => textDoc([
      {text: 'North inspection.', x: 108, y: 180, size: 10, page: 0},
      {text: revised ? `${first} ${last}` : first, x: 108, y: 635, size: 10, page: 0},
      {text: 'Page 1 archive printed copy', x: 45, y: 800, size: 8, page: 0},
      ...(revised ? [] : [{text: last, x: 108, y: 105, size: 10, page: 1}]),
      {text: 'Retain inspection records.', x: 108, y: 410, size: 10, page: 1},
      {text: 'Page 2 archive printed copy', x: 45, y: 800, size: 8, page: 1},
    ]);
    for (const [left, right] of [[makeOutdentedInteriorFooter(false), makeOutdentedInteriorFooter(true)],
      [makeOutdentedInteriorFooter(true), makeOutdentedInteriorFooter(false)]] as const) {
      const res = compare(left, right);
      expect(res.status).toBe('complete_for_scope');
      expect(res.unresolved).toEqual([]);
      expect(res.alignment.some(entry => entry.passage)).toBe(true);
      expect(res.differences.filter(d => d.hasTextChange)).toEqual([]);
      expect(res.differences.every(d => d.kind !== 'Moved')).toBe(true);
    }
  }
  for (const suffix of ['covers Schedule 1.', 'archive printed copy'] as const) {
    for (const lineSize of [8, 10] as const) {
      const makeLoneInColumn = (revised: boolean) => textDoc([
        {text: 'North inspection.', x: 108, y: 180, size: 10, page: 0},
        {text: revised ? `${first} ${last}` : first, x: 108, y: 635, size: 10, page: 0},
        {text: `Page 1 ${suffix}`, x: 108, y: 800, size: lineSize, page: 0},
        ...(revised ? [] : [{text: last, x: 108, y: 105, size: 10, page: 1}]),
        {text: 'Retain inspection records.', x: 108, y: 410, size: 10, page: 1},
        {text: `Page 2 ${suffix}`, x: 108, y: 800, size: lineSize, page: 1},
      ]);
      const oldLone = makeLoneInColumn(false);
      const newLone = makeLoneInColumn(true);
      const forward = compare(oldLone, newLone);
      expect(forward.status).toBe('partial');
      expect(forward.differences.every(d => d.kind !== 'Moved' && !d.hasTextChange)).toBe(true);
      expect(forward.unresolved).toHaveLength(1);
      expect(forward.unresolved[0]?.message).toContain(`Baseline places “${last}” after “Page 1 ${suffix}”`);
      expect(forward.unresolved[0]?.message).toContain(`Revised places “${last}” before “Page 1 ${suffix}”`);
      if (lineSize === 8) {
        expect(forward.alignment.some(entry => entry.passage)).toBe(true);
        expect(forward.differences[0]?.reviewReasons.some(r => r.includes(`after “Page 1 ${suffix}”`))).toBe(true);
      }
      const reverse = compare(newLone, oldLone);
      expect(reverse.status).toBe('partial');
      expect(reverse.differences.every(d => d.kind !== 'Moved' && !d.hasTextChange)).toBe(true);
      expect(reverse.unresolved).toHaveLength(1);
      expect(reverse.unresolved[0]?.message).toContain(`Baseline places “${last}” before “Page 1 ${suffix}”`);
      expect(reverse.unresolved[0]?.message).toContain(`Revised places “${last}” after “Page 1 ${suffix}”`);
    }
  }

  // Body-size (10 pt) clauses in the body column prove whole-passage Moved.
  // Stacked smaller-type (8 pt) Page-indexed lines in the body column (whether
  // Schedule clauses or adjacent archive stamps) cannot prove deterministic
  // Moved on their own (replaces 406627e's 8 pt Moved assertion): retain the
  // passage correspondence and surface the before/after order for review.
  for (const clauseSize of [10, 8] as const) {
    const oldRelocatedClauses = textDoc([
      {text: 'North inspection.', x: 108, y: 180, size: 10, page: 0},
      {text: first, x: 108, y: 635, size: 10, page: 0},
      {text: last, x: 108, y: 105, size: 10, page: 1},
      {text: 'Retain inspection records.', x: 108, y: 410, size: 10, page: 1},
      {text: 'Page 2 covers Schedule 1.', x: 108, y: 760, size: clauseSize, page: 1},
      {text: 'Page 2 covers Schedule 2.', x: 108, y: 790, size: clauseSize, page: 1},
      {text: 'Page 3 covers Schedule 1.', x: 108, y: 760, size: clauseSize, page: 2},
      {text: 'Page 3 covers Schedule 2.', x: 108, y: 790, size: clauseSize, page: 2},
    ]);
    const newRelocatedClauses = textDoc([
      {text: 'Page 2 covers Schedule 1.', x: 108, y: 760, size: clauseSize, page: 1},
      {text: 'Page 2 covers Schedule 2.', x: 108, y: 790, size: clauseSize, page: 1},
      {text: 'North inspection.', x: 108, y: 180, size: 10, page: 2},
      {text: `${first} ${last}`, x: 108, y: 260, size: 10, page: 2},
      {text: 'Retain inspection records.', x: 108, y: 410, size: 10, page: 2},
      {text: 'Page 3 covers Schedule 1.', x: 108, y: 760, size: clauseSize, page: 2},
      {text: 'Page 3 covers Schedule 2.', x: 108, y: 790, size: clauseSize, page: 2},
    ]);
    for (const [rev, [left, right]] of [
      [false, [oldRelocatedClauses, newRelocatedClauses]],
      [true, [newRelocatedClauses, oldRelocatedClauses]],
    ] as const) {
      const res = compare(left, right);
      expect(res.differences.filter(d => d.hasTextChange)).toEqual([]);
      expect(res.alignment.some(entry => entry.passage)).toBe(true);
      if (clauseSize === 10) {
        expect(res.status).toBe('complete_for_scope');
        expect(res.differences.some(d => d.kind === 'Moved' && d.oldText.includes(first))).toBe(true);
      } else {
        expect(res.status).toBe('partial');
        expect(res.differences.every(d => d.kind !== 'Moved')).toBe(true);
        expect(res.unresolved).toHaveLength(1);
        const expectedRel = rev ? ['after', 'before'] : ['before', 'after'];
        expect(res.unresolved[0]?.message).toContain(
          `Baseline places “${first} ${last}” ${expectedRel[0]} “Page 2 covers Schedule 1.”, “Page 2 covers Schedule 2.”`,
        );
        expect(res.unresolved[0]?.message).toContain(
          `Revised places “${first} ${last}” ${expectedRel[1]} “Page 2 covers Schedule 1.”, “Page 2 covers Schedule 2.”`,
        );
      }
    }
  }

  // When a word inside the passage also changes (supervisor -> manager), each
  // side's order clause must quote that side's own verbatim text rather than
  // attributing Baseline's wording to Revised (or vice versa on swap).
  const editedLast = 'to their manager.';
  const oldSectionEdit = textDoc([
    {text: 'North inspection.', x: 108, y: 180, size: 10, page: 0},
    {text: first, x: 108, y: 635, size: 10, page: 0},
    {text: last, x: 108, y: 105, size: 10, page: 1},
    {text: 'Retain inspection records.', x: 108, y: 410, size: 10, page: 1},
    {text: 'Page 2 covers Schedule 1.', x: 108, y: 760, size: 8, page: 1},
    {text: 'Page 2 covers Schedule 2.', x: 108, y: 790, size: 8, page: 1},
    {text: 'Page 3 covers Schedule 1.', x: 108, y: 760, size: 8, page: 2},
    {text: 'Page 3 covers Schedule 2.', x: 108, y: 790, size: 8, page: 2},
  ]);
  const newSectionEdit = textDoc([
    {text: 'Page 2 covers Schedule 1.', x: 108, y: 760, size: 8, page: 1},
    {text: 'Page 2 covers Schedule 2.', x: 108, y: 790, size: 8, page: 1},
    {text: 'North inspection.', x: 108, y: 180, size: 10, page: 2},
    {text: `${first} ${editedLast}`, x: 108, y: 260, size: 10, page: 2},
    {text: 'Retain inspection records.', x: 108, y: 410, size: 10, page: 2},
    {text: 'Page 3 covers Schedule 1.', x: 108, y: 760, size: 8, page: 2},
    {text: 'Page 3 covers Schedule 2.', x: 108, y: 790, size: 8, page: 2},
  ]);
  for (const [rev, [left, right]] of [
    [false, [oldSectionEdit, newSectionEdit]],
    [true, [newSectionEdit, oldSectionEdit]],
  ] as const) {
    const res = compare(left, right);
    expect(res.status).toBe('partial');
    expect(res.differences.every(d => d.kind !== 'Moved')).toBe(true);
    expect(res.differences).toHaveLength(1);
    expect(res.differences[0]?.hasTextChange).toBe(true);
    const expectedBase = rev ? `${first} ${editedLast}` : `${first} ${last}`;
    const expectedRev = rev ? `${first} ${last}` : `${first} ${editedLast}`;
    const expectedRel = rev ? ['after', 'before'] : ['before', 'after'];
    for (const msg of [res.unresolved[0]?.message ?? '', ...(res.differences[0]?.reviewReasons ?? [])].filter(m => m.startsWith('Source order differs:'))) {
      expect(msg).toContain(
        `Baseline places “${expectedBase}” ${expectedRel[0]} “Page 2 covers Schedule 1.”, “Page 2 covers Schedule 2.”`,
      );
      expect(msg).toContain(
        `Revised places “${expectedRev}” ${expectedRel[1]} “Page 2 covers Schedule 1.”, “Page 2 covers Schedule 2.”`,
      );
    }
  }

  // Inserting a blank page on both sides (4-page vs 5-page with updated or
  // unchanged printed numbers) must not drop the verifiable before/after order.
  for (const [finalPageIndex, folioShift] of [[3, 0], [4, 0], [4, 1]] as const) {
    const refPageIndex = finalPageIndex - 1;
    const printedRef = refPageIndex + 1 - folioShift;
    const printedFinal = finalPageIndex + 1 - folioShift;
    const oldBlankRelocated = textDoc([
      {text: 'North inspection.', x: 108, y: 180, size: 10, page: 0},
      {text: first, x: 108, y: 635, size: 10, page: 0},
      {text: last, x: 108, y: 105, size: 10, page: 1},
      {text: 'Retain inspection records.', x: 108, y: 410, size: 10, page: 1},
      {text: `Page ${printedRef} covers Schedule 1.`, x: 108, y: 760, size: 8, page: refPageIndex},
      {text: `Page ${printedRef} covers Schedule 2.`, x: 108, y: 790, size: 8, page: refPageIndex},
      {text: `Page ${printedFinal} covers Schedule 1.`, x: 108, y: 760, size: 8, page: finalPageIndex},
      {text: `Page ${printedFinal} covers Schedule 2.`, x: 108, y: 790, size: 8, page: finalPageIndex},
    ]);
    const newBlankRelocated = textDoc([
      {text: `Page ${printedRef} covers Schedule 1.`, x: 108, y: 760, size: 8, page: refPageIndex},
      {text: `Page ${printedRef} covers Schedule 2.`, x: 108, y: 790, size: 8, page: refPageIndex},
      {text: 'North inspection.', x: 108, y: 180, size: 10, page: finalPageIndex},
      {text: `${first} ${last}`, x: 108, y: 260, size: 10, page: finalPageIndex},
      {text: 'Retain inspection records.', x: 108, y: 410, size: 10, page: finalPageIndex},
      {text: `Page ${printedFinal} covers Schedule 1.`, x: 108, y: 760, size: 8, page: finalPageIndex},
      {text: `Page ${printedFinal} covers Schedule 2.`, x: 108, y: 790, size: 8, page: finalPageIndex},
    ]);
    for (const [rev, [left, right]] of [
      [false, [oldBlankRelocated, newBlankRelocated]],
      [true, [newBlankRelocated, oldBlankRelocated]],
    ] as const) {
      const res = compare(left, right);
      expect(res.status).toBe('partial');
      expect(res.differences.filter(d => d.hasTextChange)).toEqual([]);
      expect(res.differences.every(d => d.kind !== 'Moved')).toBe(true);
      expect(res.alignment.some(entry => entry.passage)).toBe(true);
      expect(res.unresolved).toHaveLength(1);
      const expectedRel = rev ? ['after', 'before'] : ['before', 'after'];
      expect(res.unresolved[0]?.message).toContain(
        `Baseline places “${first} ${last}” ${expectedRel[0]} “Page ${printedRef} covers Schedule 1.”, “Page ${printedRef} covers Schedule 2.”`,
      );
      expect(res.unresolved[0]?.message).toContain(
        `Revised places “${first} ${last}” ${expectedRel[1]} “Page ${printedRef} covers Schedule 1.”, “Page ${printedRef} covers Schedule 2.”`,
      );
    }
  }

  const repeatSentence = 'Original logs remain on site.';
  for (const withTrailingLineOnPage2 of [true, false] as const) {
    const makeRepeatedEdgeProse = (revised: boolean) => textDoc([
      {text: 'North inspection.', x: 108, y: 180, size: 10, page: 0},
      {text: revised ? `${first} ${last}` : first, x: 108, y: 635, size: 10, page: 0},
      ...(withTrailingLineOnPage2 ? [] : [{text: 'North clause applies.', x: 108, y: 750, size: 10, page: 0}]),
      {text: repeatSentence, x: 108, y: 780, size: 10, page: 0},
      ...(revised ? [] : [{text: last, x: 108, y: 105, size: 10, page: 1}]),
      {text: 'Retain inspection records.', x: 108, y: 250, size: 10, page: 1},
      {text: 'South inspection.', x: 108, y: 750, size: 10, page: 1},
      {text: repeatSentence, x: 108, y: 780, size: 10, page: 1},
      ...(withTrailingLineOnPage2 ? [{text: 'South supervisor signs the log.', x: 108, y: 810, size: 10, page: 1}] : []),
    ]);
    const oldRepeat = makeRepeatedEdgeProse(false);
    const newRepeat = makeRepeatedEdgeProse(true);
    for (const [left, right] of [[oldRepeat, newRepeat], [newRepeat, oldRepeat]] as const) {
      const res = compare(left, right);
      expect(res.status).toBe('partial');
      expect(res.differences.filter(d => d.hasTextChange)).toEqual([]);
      expect(res.unresolved).toHaveLength(1);
      expect(res.unresolved[0]?.message).toContain(`“${repeatSentence}”`);
    }
  }

  for (const folioX of [280, 108] as const) {
    const makeRepeatAboveFolio = (revised: boolean) => textDoc([
      {text: 'North inspection.', x: 108, y: 180, size: 10, page: 0},
      {text: revised ? `${first} ${last}` : first, x: 108, y: 750, size: 10, page: 0},
      {text: repeatSentence, x: 108, y: 780, size: 10, page: 0},
      {text: 'Page 1 of 2', x: folioX, y: 810, size: 9, page: 0},
      ...(revised ? [] : [{text: last, x: 108, y: 105, size: 10, page: 1}]),
      {text: 'Retain inspection records.', x: 108, y: 250, size: 10, page: 1},
      {text: 'South inspection.', x: 108, y: 750, size: 10, page: 1},
      {text: repeatSentence, x: 108, y: 780, size: 10, page: 1},
      {text: 'Page 2 of 2', x: folioX, y: 810, size: 9, page: 1},
    ]);
    const oldFolioRepeat = makeRepeatAboveFolio(false);
    const newFolioRepeat = makeRepeatAboveFolio(true);
    for (const [left, right] of [[oldFolioRepeat, newFolioRepeat], [newFolioRepeat, oldFolioRepeat]] as const) {
      const res = compare(left, right);
      expect(res.status).toBe('partial');
      expect(res.differences.filter(d => d.hasTextChange)).toEqual([]);
      expect(res.unresolved).toHaveLength(1);
      expect(res.unresolved[0]?.message).toContain(`“${repeatSentence}”`);
    }
  }

  const makePagePrefixedBoundClauses = (revised: boolean) => textDoc([
    {text: 'Page 1 coverage conditions.', x: 98, y: 70, size: 10, page: 0},
    {text: revised ? `${first} ${last}` : first, x: 108, y: 635, size: 10, page: 0},
    {text: 'Page 1 covers Schedule 1.', x: 60, y: 760, size: 10, page: 0},
    {text: 'Page 1 covers Schedule 2.', x: 60, y: 790, size: 10, page: 0},
    ...(revised ? [] : [{text: last, x: 108, y: 105, size: 10, page: 1}]),
    {text: 'Retain inspection records.', x: 108, y: 410, size: 10, page: 1},
    {text: 'Page 2 covers Schedule 1.', x: 60, y: 760, size: 10, page: 1},
    {text: 'Page 2 covers Schedule 2.', x: 60, y: 790, size: 10, page: 1},
  ]);
  const oldPageBound = makePagePrefixedBoundClauses(false);
  const newPageBound = makePagePrefixedBoundClauses(true);
  for (const [left, right] of [[oldPageBound, newPageBound], [newPageBound, oldPageBound]] as const) {
    const res = compare(left, right);
    expect(res.status).toBe('partial');
    expect(res.differences.filter(d => d.hasTextChange)).toEqual([]);
    expect(res.unresolved).toHaveLength(1);
    expect(res.unresolved[0]?.message).toContain('“Page 1 covers Schedule 1.”');
    expect(res.unresolved[0]?.message).toContain('“Page 1 covers Schedule 2.”');
  }

  const makeThreePageLaneClauses = (revised: boolean) => textDoc([
    {text: 'North inspection.', x: 98, y: 180, size: 10, page: 0},
    {text: revised ? `${first} ${last}` : first, x: 108, y: 635, size: 10, page: 0},
    {text: 'Page 2 covers Schedule 1.', x: 60, y: 760, size: 10, page: 1},
    {text: 'Page 2 covers Schedule 2.', x: 60, y: 790, size: 10, page: 1},
    ...(revised ? [] : [{text: last, x: 108, y: 810, size: 10, page: 1}]),
    {text: 'Retain inspection records.', x: 108, y: 840, size: 10, page: 1},
    {text: 'Archive the signed register.', x: 108, y: 410, size: 10, page: 2},
    {text: 'Page 3 covers Schedule 1.', x: 60, y: 760, size: 10, page: 2},
    {text: 'Page 3 covers Schedule 2.', x: 60, y: 790, size: 10, page: 2},
  ]);
  const oldThreePage = makeThreePageLaneClauses(false);
  const newThreePage = makeThreePageLaneClauses(true);
  for (const [left, right] of [[oldThreePage, newThreePage], [newThreePage, oldThreePage]] as const) {
    const res = compare(left, right);
    expect(res.status).toBe('partial');
    expect(res.differences.filter(d => d.hasTextChange)).toEqual([]);
    expect(res.unresolved).toHaveLength(1);
    expect(res.unresolved[0]?.message).toContain('“Page 2 covers Schedule 1.”');
    expect(res.unresolved[0]?.message).toContain('“Page 2 covers Schedule 2.”');
  }
});

it('closes a cross-page prose block at a bilaterally verified sidebar table heading while keeping duplicate-candidate protection', () => {
  const first = 'Every workshop keeps a daily inventory of its instruments and checks the condition of the';
  const tail = 'remaining instruments before signing the inventory sheet.';
  const makeSidebarTableDoc = (revised: boolean, duplicateCopy = false) => textDoc([
    {text: 'Access is recorded in the shift register.', x: 213, y: 635, size: 9, page: 0},
    ...(revised ? [] : [{text: first, x: 213, y: 703, size: 9, page: 0}]),
    {text: 'Stores sheet 1', x: 60, y: 795, size: 8, page: 0},
    {text: 'Register 1', x: 60, y: 805, size: 8, page: 0},
    {text: 'Page 1', x: 293, y: 801, size: 8, page: 0},
    {text: revised ? `${first} ${tail}` : tail, x: 213, y: 61, size: 9, page: 1},
    ...(revised && duplicateCopy ? [{text: `${first} ${tail}`, x: 213, y: 95, size: 9, page: 1}] : []),
    {text: 'STORAGE TABLE:', x: 68, y: 135, size: 9, page: 1},
    {text: 'Item', x: 81, y: 161, size: 9, page: 1},
    {text: 'Count', x: 315, y: 161, size: 9, page: 1},
    {text: 'Box A', x: 81, y: 176, size: 9, page: 1},
    {text: '19', x: 315, y: 176, size: 9, page: 1},
    {text: 'Stores sheet 2', x: 60, y: 795, size: 8, page: 1},
    {text: 'Register 2', x: 60, y: 805, size: 8, page: 1},
    {text: 'Page 2', x: 293, y: 801, size: 8, page: 1},
  ]);

  const oldDoc = makeSidebarTableDoc(false);
  const newDoc = makeSidebarTableDoc(true);
  for (const [left, right] of [[oldDoc, newDoc], [newDoc, oldDoc]] as const) {
    const res = compare(left, right);
    expect(res.status).toBe('complete_for_scope');
    expect(res.unresolved).toEqual([]);
    expect(res.differences.filter(d => d.hasTextChange || d.kind === 'Moved')).toEqual([]);
    expect(res.alignment.some(a => a.passage)).toBe(true);
    expect(res.alignment.some(a => a.leftPage === 1 && a.rightPage === 1 && a.leftY === 135 && a.rightY === 135)).toBe(true);
    expect(res.alignment.some(a => a.leftPage === 1 && a.rightPage === 1 && a.leftY === 161 && a.rightY === 161)).toBe(true);
    expect(res.alignment.some(a => a.leftPage === 1 && a.rightPage === 1 && a.leftY === 176 && a.rightY === 176)).toBe(true);
  }

  const dupDoc = makeSidebarTableDoc(true, true);
  for (const [left, right] of [[oldDoc, dupDoc], [dupDoc, oldDoc]] as const) {
    const res = compare(left, right);
    expect(res.status).toBe('partial');
    expect(res.unresolved.some(u => u.reason === 'ambiguous_match')).toBe(true);
  }

  const makeReorderedTableDoc = (
    revised: boolean,
    placement: 'stationary' | 'before-opening' | 'after-opening' | 'page2-before-body',
    headingX: number,
  ) => {
    const tableAt = (page: number, y: number) => [
      {text: 'STORAGE TABLE:', x: headingX, y, size: 9, page},
      {text: 'Item', x: 81, y: y + 26, size: 9, page},
      {text: 'Count', x: 315, y: y + 26, size: 9, page},
      {text: 'Box A', x: 81, y: y + 41, size: 9, page},
      {text: '19', x: 315, y: y + 41, size: 9, page},
    ];
    return textDoc([
      ...(revised && placement === 'before-opening' ? tableAt(0, 305) : []),
      {text: 'Access is recorded in the shift register.', x: 213, y: 635, size: 9, page: 0},
      ...(revised && placement === 'after-opening' ? tableAt(0, 690) : []),
      ...(revised ? [] : [{text: first, x: 213, y: 703, size: 9, page: 0}]),
      {text: 'Page 1', x: 293, y: 801, size: 8, page: 0},
      ...(revised && placement === 'page2-before-body' ? tableAt(1, 61) : []),
      {
        text: revised ? `${first} ${tail}` : tail,
        x: 213,
        y: revised && placement === 'page2-before-body' ? 145 : 61,
        size: 9,
        page: 1,
      },
      ...(!revised || placement === 'stationary' ? tableAt(1, revised ? 135 : 95) : []),
      {text: 'Stock cards remain on file.', x: 213, y: 290, size: 9, page: 1},
      {text: 'Page 2', x: 293, y: 801, size: 8, page: 1},
    ]);
  };

  for (const headingX of [68, 213]) {
    const baseline = makeReorderedTableDoc(false, 'stationary', headingX);
    for (const placement of ['stationary', 'before-opening', 'after-opening', 'page2-before-body'] as const) {
      const revised = makeReorderedTableDoc(true, placement, headingX);
      for (const [left, right] of [[baseline, revised], [revised, baseline]] as const) {
        const res = compare(left, right);
        expect(res.status).toBe('complete_for_scope');
        expect(res.unresolved).toEqual([]);
        expect(res.differences.filter(d => d.hasTextChange)).toEqual([]);
        expect(res.alignment.some(a => a.passage)).toBe(true);
        const moved = res.differences.filter(d => d.kind === 'Moved');
        if (placement === 'stationary') {
          expect(moved).toEqual([]);
        } else {
          expect(moved.some(d => d.oldText.includes('STORAGE TABLE:'))).toBe(true);
        }
      }
    }
  }

  const makeMovedClosingDoc = (
    revised: boolean,
    opts: {
      headingX: number;
      folioX: number;
      moveClosing: boolean;
      addedNote?: {text: string; y: number};
      duplicateCopy?: boolean;
    },
  ) => textDoc([
    {text: 'Access is recorded in the shift register.', x: 213, y: 635, size: 9, page: 0},
    ...(revised && opts.addedNote ? [{text: opts.addedNote.text, x: 213, y: opts.addedNote.y, size: 9, page: 0}] : []),
    ...(revised ? [] : [{text: first, x: 213, y: 703, size: 9, page: 0}]),
    {text: 'Page 1', x: opts.folioX, y: 801, size: 9, page: 0},
    ...(revised && opts.moveClosing ? [{text: 'Stock cards remain on file.', x: 213, y: 30, size: 9, page: 1}] : []),
    {text: revised ? `${first} ${tail}` : tail, x: 213, y: 61, size: 9, page: 1},
    ...(revised && opts.duplicateCopy ? [{text: `${first} ${tail}`, x: 213, y: 95, size: 9, page: 1}] : []),
    {text: 'STORAGE TABLE:', x: opts.headingX, y: revised ? (opts.duplicateCopy ? 209 : 135) : 95, size: 9, page: 1},
    {text: 'Item', x: 81, y: (revised ? (opts.duplicateCopy ? 209 : 135) : 95) + 26, size: 9, page: 1},
    {text: 'Count', x: 315, y: (revised ? (opts.duplicateCopy ? 209 : 135) : 95) + 26, size: 9, page: 1},
    {text: 'Box A', x: 81, y: (revised ? (opts.duplicateCopy ? 209 : 135) : 95) + 41, size: 9, page: 1},
    {text: '19', x: 315, y: (revised ? (opts.duplicateCopy ? 209 : 135) : 95) + 41, size: 9, page: 1},
    ...(!(revised && opts.moveClosing) ? [{text: 'Stock cards remain on file.', x: 213, y: 290, size: 9, page: 1}] : []),
    {text: 'Page 2', x: opts.folioX, y: 801, size: 9, page: 1},
  ]);

  for (const headingX of [213, 68]) {
    for (const folioX of [213, 293]) {
      for (const moveClosing of [false, true]) {
        const oldClosing = makeMovedClosingDoc(false, {headingX, folioX, moveClosing});
        const newClosing = makeMovedClosingDoc(true, {headingX, folioX, moveClosing});
        for (const [left, right] of [[oldClosing, newClosing], [newClosing, oldClosing]] as const) {
          const res = compare(left, right);
          expect(res.status).toBe('complete_for_scope');
          expect(res.unresolved).toEqual([]);
          expect(res.differences.filter(d => d.hasTextChange)).toEqual([]);
          expect(res.alignment.filter(a => a.passage)).toHaveLength(1);
          const moved = res.differences.filter(d => d.kind === 'Moved');
          if (moveClosing) {
            expect(moved.map(d => d.oldText)).toEqual(['Stock cards remain on file.']);
          } else {
            expect(moved).toEqual([]);
          }
        }
      }
    }
  }

  for (const addedNote of [
    {text: 'The north bay opens on Friday.', y: 690},
    {text: 'The clerk opens the register.', y: 712},
  ]) {
    for (const moveClosing of [false, true]) {
      const oldNote = makeMovedClosingDoc(false, {headingX: 213, folioX: 293, moveClosing, addedNote});
      const newNote = makeMovedClosingDoc(true, {headingX: 213, folioX: 293, moveClosing, addedNote});
      for (const [rev, [left, right]] of [[false, [oldNote, newNote]], [true, [newNote, oldNote]]] as const) {
        const res = compare(left, right);
        expect(res.status).toBe('complete_for_scope');
        expect(res.unresolved).toEqual([]);
        expect(res.alignment.filter(a => a.passage)).toHaveLength(1);
        const edits = res.differences.filter(d => d.hasTextChange);
        expect(edits).toHaveLength(1);
        expect(edits[0].kind).toBe(rev ? 'Removed' : 'Added');
        expect(rev ? edits[0].oldText : edits[0].newText).toBe(addedNote.text);
      }
    }
  }

  const oldFallbackDup = makeMovedClosingDoc(false, {headingX: 213, folioX: 213, moveClosing: true, duplicateCopy: true});
  const newFallbackDup = makeMovedClosingDoc(true, {headingX: 213, folioX: 213, moveClosing: true, duplicateCopy: true});
  for (const [left, right] of [[oldFallbackDup, newFallbackDup], [newFallbackDup, oldFallbackDup]] as const) {
    const res = compare(left, right);
    expect(res.status).toBe('partial');
    expect(res.differences.filter(d => d.hasTextChange)).toEqual([]);
    expect(res.unresolved.some(u => u.reason === 'ambiguous_match')).toBe(true);
  }
});

it('keeps North and South section occurrences in their own preserved bounds while supporting genuine cross-section moves and same-section ambiguity', () => {
  const first = 'Workers must report observed faults';
  const tail = 'to their supervisor.';
  const full = `${first} ${tail}`;
  const makeSections = (
    revised: boolean,
    opts: {
      keepNorth: boolean;
      keepSouth: boolean;
      southEdit?: string;
      oldSouthText?: string;
      punctuatedHeadings?: boolean;
    },
  ) => {
    const dot = opts.punctuatedHeadings === false ? '' : '.';
    return textDoc([
      {text: `North inspection${dot}`, x: 108, y: 180, size: 10, page: 0},
      ...(!revised ? [{text: first, x: 108, y: 635, size: 10, page: 0}] : []),
      {text: 'Page 1', x: 288, y: 818, size: 8, page: 0},
      ...(!revised
        ? [{text: tail, x: 108, y: 95, size: 10, page: 1}]
        : opts.keepNorth
          ? [{text: full, x: 108, y: 95, size: 10, page: 1}]
          : []),
      {text: `End of north inspection${dot}`, x: 108, y: 160, size: 10, page: 1},
      {text: `South inspection${dot}`, x: 108, y: 235, size: 10, page: 1},
      ...(!revised
        ? [{text: opts.oldSouthText ?? full, x: 108, y: 305, size: 10, page: 1}]
        : opts.keepSouth
          ? [{text: opts.southEdit ?? full, x: 108, y: 305, size: 10, page: 1}]
          : []),
      {text: `End of south inspection${dot}`, x: 108, y: 390, size: 10, page: 1},
      {text: 'Page 2', x: 288, y: 818, size: 8, page: 1},
    ]);
  };

  const originY = (doc: ReturnType<typeof textDoc>, loc: {pageIndex: number; charIds: string[]}) =>
    Math.round(doc.pages[loc.pageIndex].chars.find(c => c.id === loc.charIds[0])!.origin[1]);

  for (const punctuatedHeadings of [true, false]) {
    // 1. Both sections retained: North rejoins across pages, South pairs at y=305.
    const oldBoth = makeSections(false, {keepNorth: true, keepSouth: true, punctuatedHeadings});
    const newBoth = makeSections(true, {keepNorth: true, keepSouth: true, punctuatedHeadings});
    for (const [left, right] of [[oldBoth, newBoth], [newBoth, oldBoth]] as const) {
      const res = compare(left, right);
      expect(res.status).toBe('complete_for_scope');
      expect(res.unresolved).toEqual([]);
      expect(res.differences.filter(d => d.hasTextChange || d.kind === 'Moved')).toEqual([]);
      expect(res.alignment.filter(a => a.passage)).toHaveLength(1);
    }

    // 2. South removed, North retained: North rejoins across pages, South at y=305 is Removed/Added.
    const oldSouthRem = makeSections(false, {keepNorth: true, keepSouth: false, punctuatedHeadings});
    const newSouthRem = makeSections(true, {keepNorth: true, keepSouth: false, punctuatedHeadings});
    for (const [rev, [left, right]] of [[false, [oldSouthRem, newSouthRem]], [true, [newSouthRem, oldSouthRem]]] as const) {
      const res = compare(left, right);
      expect(res.status).toBe('complete_for_scope');
      expect(res.unresolved).toEqual([]);
      expect(res.alignment.filter(a => a.passage)).toHaveLength(1);
      const changes = res.differences.filter(d => d.hasTextChange);
      expect(changes).toHaveLength(1);
      expect(changes[0].kind).toBe(rev ? 'Added' : 'Removed');
      const doc = rev ? right : left;
      const locs = rev ? changes[0].right : changes[0].left;
      expect(locs.map(l => [l.pageIndex, originY(doc, l)])).toEqual([[1, 305]]);
    }

    // 3. North removed, South retained unchanged: North fragments (P1 y=635, P2 y=95) missing, South y=305 paired.
    const oldNorthRem = makeSections(false, {keepNorth: false, keepSouth: true, punctuatedHeadings});
    const newNorthRem = makeSections(true, {keepNorth: false, keepSouth: true, punctuatedHeadings});
    for (const [rev, [left, right]] of [[false, [oldNorthRem, newNorthRem]], [true, [newNorthRem, oldNorthRem]]] as const) {
      const res = compare(left, right);
      expect(res.status).toBe('complete_for_scope');
      expect(res.unresolved).toEqual([]);
      expect(res.alignment.filter(a => a.passage)).toHaveLength(0);
      expect(res.alignment.some(a => a.leftPage === 1 && a.rightPage === 1 && Math.round(a.leftY) === 305 && Math.round(a.rightY) === 305)).toBe(true);
      const changes = res.differences.filter(d => d.hasTextChange);
      expect(changes).toHaveLength(2);
      expect(changes.every(d => d.kind === (rev ? 'Added' : 'Removed'))).toBe(true);
      const doc = rev ? right : left;
      const coords = changes.flatMap(d => (rev ? d.right : d.left).map(l => [l.pageIndex, originY(doc, l)]));
      expect(coords).toEqual([[0, 635], [1, 95]]);
    }

    // 4. North removed and South edited (both 1-word and multi-word South edits): edit cites y=305 on both sides.
    for (const oldSouthText of [full, 'Workers must report observed faults to their senior shift supervisor.']) {
      const oldNorthRemEdit = makeSections(false, {
        keepNorth: false,
        keepSouth: true,
        oldSouthText,
        punctuatedHeadings,
      });
      const newNorthRemEdit = makeSections(true, {
        keepNorth: false,
        keepSouth: true,
        southEdit: full.replace('supervisor', 'manager'),
        punctuatedHeadings,
      });
      for (const [rev, [left, right]] of [[false, [oldNorthRemEdit, newNorthRemEdit]], [true, [newNorthRemEdit, oldNorthRemEdit]]] as const) {
        const res = compare(left, right);
        expect(res.status).toBe('complete_for_scope');
        expect(res.unresolved).toEqual([]);
        const replaced = res.differences.filter(d => d.kind === 'Replaced' && d.hasTextChange);
        expect(replaced).toHaveLength(1);
        for (const loc of [...replaced[0].left, ...replaced[0].textOps.flatMap(o => o.left)]) {
          expect(loc.pageIndex).toBe(1);
          expect(originY(left, loc)).toBe(305);
        }
        for (const loc of [...replaced[0].right, ...replaced[0].textOps.flatMap(o => o.right)]) {
          expect(loc.pageIndex).toBe(1);
          expect(originY(right, loc)).toBe(305);
        }
        const oneSided = res.differences.filter(d => d.kind === (rev ? 'Added' : 'Removed'));
        expect(oneSided).toHaveLength(2);
        const doc = rev ? right : left;
        const coords = oneSided.flatMap(d => (rev ? d.right : d.left).map(l => [l.pageIndex, originY(doc, l)]));
        expect(coords).toEqual([[0, 635], [1, 95]]);
      }
    }
  }

  // 5. Genuine cross-section move into a previously empty South section stays paired and reports Moved.
  const oldMove = textDoc([
    {text: 'North inspection.', x: 108, y: 180, size: 10, page: 0},
    {text: first, x: 108, y: 635, size: 10, page: 0},
    {text: 'Page 1', x: 288, y: 818, size: 8, page: 0},
    {text: tail, x: 108, y: 95, size: 10, page: 1},
    {text: 'End of north inspection.', x: 108, y: 160, size: 10, page: 1},
    {text: 'Central inspection. All gates remained locked throughout the shift.', x: 108, y: 198, size: 10, page: 1},
    {text: 'South inspection.', x: 108, y: 235, size: 10, page: 1},
    {text: 'End of south inspection.', x: 108, y: 390, size: 10, page: 1},
    {text: 'Page 2', x: 288, y: 818, size: 8, page: 1},
  ]);
  const newMove = textDoc([
    {text: 'North inspection.', x: 108, y: 180, size: 10, page: 0},
    {text: 'Page 1', x: 288, y: 818, size: 8, page: 0},
    {text: 'End of north inspection.', x: 108, y: 160, size: 10, page: 1},
    {text: 'Central inspection. All gates remained locked throughout the shift.', x: 108, y: 198, size: 10, page: 1},
    {text: 'South inspection.', x: 108, y: 235, size: 10, page: 1},
    {text: full, x: 108, y: 305, size: 10, page: 1},
    {text: 'End of south inspection.', x: 108, y: 390, size: 10, page: 1},
    {text: 'Page 2', x: 288, y: 818, size: 8, page: 1},
  ]);
  for (const [left, right] of [[oldMove, newMove], [newMove, oldMove]] as const) {
    const res = compare(left, right);
    expect(res.status).toBe('complete_for_scope');
    expect(res.unresolved).toEqual([]);
    expect(res.differences.filter(d => d.hasTextChange)).toEqual([]);
    const moved = res.differences.filter(d => d.kind === 'Moved');
    expect(moved).toHaveLength(1);
    expect(moved[0].oldText).toBe(full);
  }

  // 6. Competing cross-page + same-page copies in the same section retain ambiguous_match without guessing.
  const oldSameSecDup = textDoc([
    {text: 'North inspection.', x: 108, y: 180, size: 10, page: 0},
    {text: first, x: 108, y: 635, size: 10, page: 0},
    {text: 'Page 1', x: 288, y: 818, size: 8, page: 0},
    {text: tail, x: 108, y: 95, size: 10, page: 1},
    {text: full, x: 108, y: 175, size: 10, page: 1},
    {text: 'End of north inspection.', x: 108, y: 260, size: 10, page: 1},
    {text: 'Page 2', x: 288, y: 818, size: 8, page: 1},
  ]);
  const newSameSecSingle = textDoc([
    {text: 'North inspection.', x: 108, y: 180, size: 10, page: 0},
    {text: 'Page 1', x: 288, y: 818, size: 8, page: 0},
    {text: full, x: 108, y: 95, size: 10, page: 1},
    {text: 'End of north inspection.', x: 108, y: 260, size: 10, page: 1},
    {text: 'Page 2', x: 288, y: 818, size: 8, page: 1},
  ]);
  for (const [rev, [left, right]] of [[false, [oldSameSecDup, newSameSecSingle]], [true, [newSameSecSingle, oldSameSecDup]]] as const) {
    const res = compare(left, right);
    expect(res.status).toBe('partial');
    expect(res.differences).toEqual([]);
    expect(res.unresolved).toHaveLength(1);
    expect(res.unresolved[0].reason).toBe('ambiguous_match');
    expect(res.unresolved[0].message).toContain(
      rev ? 'Occurrences in these sources: baseline 1, revised 2.' : 'Occurrences in these sources: baseline 2, revised 1.',
    );
  }

  // 7. Multi-word local in-section LCS checks and charges budget.tokenProducts before starting quadratic scoring.
  const oldMultiSouth = makeSections(false, {
    keepNorth: false,
    keepSouth: true,
    oldSouthText: 'Workers must report observed faults to their senior shift supervisor.',
  });
  const newMultiSouth = makeSections(true, {
    keepNorth: false,
    keepSouth: true,
    southEdit: full.replace('supervisor', 'manager'),
  });
  const fullBudgetRes = compare(oldMultiSouth, newMultiSouth);
  expect(fullBudgetRes.status).toBe('complete_for_scope');
  expect(fullBudgetRes.stats.tokenProducts).toBeGreaterThanOrEqual(99);
  const tightBudgetRes = compare(oldMultiSouth, newMultiSouth, aviationProfile, {
    ...aviationProfile.budget,
    tokenProducts: 50,
  });
  expect(tightBudgetRes.status).toBe('partial');
  expect(tightBudgetRes.stats.tokenProducts).toBeLessThanOrEqual(50);
  expect(tightBudgetRes.unresolved.some(u => u.reason === 'budget')).toBe(true);

  // 8. Cross-section move across stationary section headings without a Central note still reports Moved.
  const oldOnlyNorthTitle = textDoc([
    {text: 'North inspection.', x: 108, y: 180, size: 10, page: 0},
    {text: first, x: 108, y: 635, size: 10, page: 0},
    {text: 'Page 1', x: 288, y: 818, size: 8, page: 0},
    {text: tail, x: 108, y: 95, size: 10, page: 1},
    {text: 'End of north inspection.', x: 108, y: 160, size: 10, page: 1},
    {text: 'South inspection.', x: 108, y: 235, size: 10, page: 1},
    {text: 'End of south inspection.', x: 108, y: 390, size: 10, page: 1},
    {text: 'Page 2', x: 288, y: 818, size: 8, page: 1},
  ]);
  const newOnlyNorthTitle = textDoc([
    {text: 'North inspection.', x: 108, y: 180, size: 10, page: 0},
    {text: 'Page 1', x: 288, y: 818, size: 8, page: 0},
    {text: 'End of north inspection.', x: 108, y: 160, size: 10, page: 1},
    {text: 'South inspection.', x: 108, y: 235, size: 10, page: 1},
    {text: full, x: 108, y: 305, size: 10, page: 1},
    {text: 'End of south inspection.', x: 108, y: 390, size: 10, page: 1},
    {text: 'Page 2', x: 288, y: 818, size: 8, page: 1},
  ]);
  for (const [left, right] of [[oldOnlyNorthTitle, newOnlyNorthTitle], [newOnlyNorthTitle, oldOnlyNorthTitle]] as const) {
    const res = compare(left, right);
    expect(res.status).toBe('complete_for_scope');
    expect(res.unresolved).toEqual([]);
    expect(res.alignment.filter(a => a.passage)).toHaveLength(1);
    const moved = res.differences.filter(d => d.kind === 'Moved');
    expect(moved).toHaveLength(1);
    expect(moved[0].oldText).toBe(full);
  }

  // 9. Cross-section move coexisting with an edited distinct South clause pairs both clauses at their own coordinates.
  for (const editDrivers of [false, true]) {
    const oldCoexist = textDoc([
      {text: 'North inspection.', x: 108, y: 180, size: 10, page: 0},
      {text: first, x: 108, y: 635, size: 10, page: 0},
      {text: 'Page 1', x: 288, y: 818, size: 8, page: 0},
      {text: tail, x: 108, y: 95, size: 10, page: 1},
      {text: 'End of north inspection.', x: 108, y: 160, size: 10, page: 1},
      {text: 'Central inspection. All gates remained locked throughout the shift.', x: 108, y: 198, size: 10, page: 1},
      {text: 'South inspection.', x: 108, y: 235, size: 10, page: 1},
      {text: 'Drivers must report observed faults to their supervisor.', x: 108, y: 340, size: 10, page: 1},
      {text: 'End of south inspection.', x: 108, y: 390, size: 10, page: 1},
      {text: 'Page 2', x: 288, y: 818, size: 8, page: 1},
    ]);
    const newCoexist = textDoc([
      {text: 'North inspection.', x: 108, y: 180, size: 10, page: 0},
      {text: 'Page 1', x: 288, y: 818, size: 8, page: 0},
      {text: 'End of north inspection.', x: 108, y: 160, size: 10, page: 1},
      {text: 'Central inspection. All gates remained locked throughout the shift.', x: 108, y: 198, size: 10, page: 1},
      {text: 'South inspection.', x: 108, y: 235, size: 10, page: 1},
      {text: full, x: 108, y: 305, size: 10, page: 1},
      {text: `Drivers must ${editDrivers ? 'log' : 'report'} observed faults to their supervisor.`, x: 108, y: 340, size: 10, page: 1},
      {text: 'End of south inspection.', x: 108, y: 390, size: 10, page: 1},
      {text: 'Page 2', x: 288, y: 818, size: 8, page: 1},
    ]);
    for (const [rev, [left, right]] of [[false, [oldCoexist, newCoexist]], [true, [newCoexist, oldCoexist]]] as const) {
      const res = compare(left, right);
      expect(res.status).toBe('complete_for_scope');
      expect(res.unresolved).toEqual([]);
      expect(res.alignment.filter(a => a.passage)).toHaveLength(1);
      const moved = res.differences.filter(d => d.kind === 'Moved');
      expect(moved).toHaveLength(1);
      expect(moved[0].oldText).toBe(full);
      const textChanges = res.differences.filter(d => d.hasTextChange);
      if (!editDrivers) {
        expect(textChanges).toEqual([]);
      } else {
        expect(textChanges).toHaveLength(1);
        expect(textChanges[0].kind).toBe('Replaced');
        for (const loc of [...textChanges[0].left, ...textChanges[0].textOps.flatMap(o => o.left)]) {
          expect(loc.pageIndex).toBe(1);
          expect(originY(left, loc)).toBe(340);
        }
        for (const loc of [...textChanges[0].right, ...textChanges[0].textOps.flatMap(o => o.right)]) {
          expect(loc.pageIndex).toBe(1);
          expect(originY(right, loc)).toBe(340);
        }
        const ops = textChanges[0].textOps.filter(o => o.kind !== 'equal').map(o => [o.kind, o.text]);
        expect(ops).toEqual(rev ? [['delete', 'log'], ['insert', 'report']] : [['delete', 'report'], ['insert', 'log']]);
      }
    }
  }

  // 10. Moving North into South when South already holds an identical copy (1+1 -> 0+2) retains all 4 candidates as ambiguous_match.
  const oldTwoIdentical = makeSections(false, {keepNorth: true, keepSouth: true});
  const newTwoInSouth = textDoc([
    {text: 'North inspection.', x: 108, y: 180, size: 10, page: 0},
    {text: 'Page 1', x: 288, y: 818, size: 8, page: 0},
    {text: 'End of north inspection.', x: 108, y: 160, size: 10, page: 1},
    {text: 'South inspection.', x: 108, y: 235, size: 10, page: 1},
    {text: full, x: 108, y: 305, size: 10, page: 1},
    {text: full, x: 108, y: 340, size: 10, page: 1},
    {text: 'End of south inspection.', x: 108, y: 390, size: 10, page: 1},
    {text: 'Page 2', x: 288, y: 818, size: 8, page: 1},
  ]);
  for (const [left, right] of [[oldTwoIdentical, newTwoInSouth], [newTwoInSouth, oldTwoIdentical]] as const) {
    const res = compare(left, right);
    expect(res.status).toBe('partial');
    expect(res.differences).toEqual([]);
    expect(res.unresolved).toHaveLength(1);
    expect(res.unresolved[0].reason).toBe('ambiguous_match');
  }

  // 11. Short South sentence crossing into North reports Moved on the short sentence at both y=245 (identical glyph coordinates) and y=246, while Workers stays Page break changed in North.
  const keepNote = 'Keep signed logs.';
  for (const [variant, yRevKeep, expectsNoteMove] of [
    ['note-crosses', 245, true],
    ['note-crosses-near', 246, true],
    ['note-stays', 435, false],
  ] as const) {
    const oldNoteDoc = textDoc([
      {text: 'North inspection.', x: 108, y: 180, size: 10, page: 0},
      {text: first, x: 108, y: 635, size: 10, page: 0},
      {text: 'Page 1', x: 288, y: 818, size: 8, page: 0},
      {text: tail, x: 108, y: 95, size: 10, page: 1},
      {text: 'End of north inspection.', x: 108, y: 160, size: 10, page: 1},
      {text: 'South inspection.', x: 108, y: 205, size: 10, page: 1},
      {text: keepNote, x: 108, y: 245, size: 10, page: 1},
      {text: 'End of south inspection.', x: 108, y: 550, size: 10, page: 1},
      {text: 'Page 2', x: 288, y: 818, size: 8, page: 1},
    ]);
    const newNoteDoc = textDoc([
      {text: 'North inspection.', x: 108, y: 180, size: 10, page: 0},
      {text: 'Page 1', x: 288, y: 818, size: 8, page: 0},
      ...(expectsNoteMove ? [{text: keepNote, x: 108, y: yRevKeep, size: 10, page: 1}] : []),
      {text: full, x: 108, y: 305, size: 10, page: 1},
      {text: 'End of north inspection.', x: 108, y: 350, size: 10, page: 1},
      {text: 'South inspection.', x: 108, y: 390, size: 10, page: 1},
      ...(!expectsNoteMove ? [{text: keepNote, x: 108, y: yRevKeep, size: 10, page: 1}] : []),
      {text: 'End of south inspection.', x: 108, y: 550, size: 10, page: 1},
      {text: 'Page 2', x: 288, y: 818, size: 8, page: 1},
    ]);
    for (const [left, right] of [[oldNoteDoc, newNoteDoc], [newNoteDoc, oldNoteDoc]] as const) {
      const res = compare(left, right);
      expect(res.status, variant).toBe('complete_for_scope');
      expect(res.unresolved, variant).toEqual([]);
      expect(res.alignment.filter(a => a.passage), variant).toHaveLength(1);
      const moved = res.differences.filter(d => d.kind === 'Moved');
      const replaced = res.differences.filter(d => d.kind === 'Replaced');
      expect(replaced.map(d => d.oldText), variant).toEqual([full]);
      expect(moved.map(d => d.oldText), variant).toEqual(expectsNoteMove ? [keepNote] : []);
    }
  }

  // 12. When a single longer section heading jumps across a split sentence and a stationary post-sentence line (R9-2 shape),
  // the stationary line must not gain a spurious Moved card alongside the order-conflict notice.
  const sec2Heading = 'Section 2: Southern facility inspection requirements.';
  const retainLine = 'Retain inspection records.';
  const oldR92 = textDoc([
    {text: 'North inspection.', x: 108, y: 152, size: 11, page: 0},
    {text: first, x: 108, y: 677, size: 11, page: 0},
    {text: sec2Heading, x: 108, y: 737, size: 11, page: 0},
    {text: tail, x: 108, y: 77, size: 11, page: 1},
    {text: retainLine, x: 108, y: 187, size: 11, page: 1},
  ]);
  const newR92 = textDoc([
    {text: 'North inspection.', x: 108, y: 152, size: 11, page: 0},
    {text: full, x: 108, y: 77, size: 11, page: 1},
    {text: retainLine, x: 108, y: 187, size: 11, page: 1},
    {text: sec2Heading, x: 108, y: 282, size: 11, page: 1},
  ]);
  for (const [left, right] of [[oldR92, newR92], [newR92, oldR92]] as const) {
    const res = compare(left, right);
    expect(res.status).toBe('partial');
    expect(res.differences).toEqual([]);
    expect(res.unresolved).toHaveLength(1);
    expect(res.unresolved[0].reason).toBe('ambiguous_match');
  }
});

it('scales linearly in core checkpoints, candidate pairs, and matching phase cost across 12, 22, and 42 pages', { timeout: 30_000 }, () => {
  const report = assertPassageScaling(module, aviationProfile);
  expect(report.passes).toBe(true);
});

it('pairs wide-gap PREMIUM schedule rows across page breaks at 44 pt and 20 pt gaps and joins hanging-indent numbered clauses', () => {
  for (const gap of [20, 44, 106] as const) {
    for (const labelAdded of [false, true] as const) {
      const makePremium = (revised: boolean) => textDoc([
        {page: 0, x: 245, y: 60, size: 9, text: 'The register is available for inspection.'},
        ...(!labelAdded || revised ? [{page: revised ? 1 : 0, x: 65, y: 400, size: 9, text: 'PREMIUM:'}] : []),
        {page: revised ? 1 : 0, x: 245, y: 400, size: 9, text: 'As filed in the register.'},
        {page: 1, x: 65, y: revised ? 400 + gap : 384, size: 9, text: 'NEXT REVIEW:'},
        {page: 1, x: 245, y: revised ? 400 + gap : 384, size: 9, text: 'Review year 2023'},
        {page: 1, x: 245, y: 620, size: 9, text: 'The clerk retains the register.'},
      ]);
      const forward = compare(makePremium(false), makePremium(true));
      const reverse = compare(makePremium(true), makePremium(false));
      expect(forward.unresolved).toEqual([]);
      expect(reverse.unresolved).toEqual([]);
      if (labelAdded) {
        expect(forward.differences.map(d => [d.kind, d.oldText, d.newText])).toEqual([['Added', '', 'PREMIUM:']]);
        expect(reverse.differences.map(d => [d.kind, d.oldText, d.newText])).toEqual([['Removed', 'PREMIUM:', '']]);
      } else {
        expect(forward.differences).toEqual([]);
        expect(reverse.differences).toEqual([]);
      }
    }
  }

  // Hanging-indent numbered/lettered clauses (including 3-line continuations) join cleanly,
  // while an unpunctuated heading followed by an indented value remains two distinct rows.
  for (const edit of ['unchanged', 'amount', 'currency'] as const) {
    const makeUsd = (revised: boolean) => textDoc([
      {x: 108, y: 160, size: 9, text: 'Equipment limits.'},
      {x: 108, y: 210, size: 9, text: '(a) The limit for the first batch is' + (revised ? '' : ' USD')},
      {x: 138, y: 222, size: 9, text: (revised ? (edit === 'currency' ? 'EUR ' : 'USD ') : '')
        + (revised && edit === 'amount' ? '55,000,000' : '50,000,000') + ' for any one'},
      {x: 138, y: 234, size: 9, text: 'shipment during the policy term.'},
      {x: 108, y: 280, size: 9, text: '(e) The limit for spares is USD 50,000,000 for any one shipment.'},
    ]);
    for (const [rev, [l, r]] of [[false, [makeUsd(false), makeUsd(true)]], [true, [makeUsd(true), makeUsd(false)]]] as const) {
      const res = compare(l, r);
      expect(res.unresolved).toEqual([]);
      if (edit === 'unchanged') {
        expect(res.differences).toEqual([]);
      } else {
        expect(res.differences).toHaveLength(1);
        expect(res.differences[0].kind).toBe('Replaced');
        const changedOps = res.differences[0].textOps.filter(o => o.kind !== 'equal');
        if (edit === 'amount') {
          expect(changedOps.some(o => o.text.includes('USD'))).toBe(false);
        } else {
          expect(changedOps.some(o => o.kind === (rev ? 'insert' : 'delete') && o.left.concat(o.right).some(loc => loc.pageIndex === 0))).toBe(true);
        }
      }
    }
  }

  const headingAndIndentedValue = [false, true].map(revised => textDoc([
    {x: 108, y: 200, size: 10, text: 'North office'},
    {x: 132, y: 214, size: 10, text: revised ? 'USD 200' : 'USD 100'},
  ]));
  const headingRes = compare(headingAndIndentedValue[0], headingAndIndentedValue[1]);
  expect(headingRes.differences).toHaveLength(1);
  expect(headingRes.differences[0].oldText).toBe('USD 100');
  expect(headingRes.differences[0].newText).toBe('USD 200');

  // Reconciling wide-gap separated-column tables scales nearly linearly in checkpoints across row counts.
  const measureReconcileCheckpoints = (rowCount: number) => {
    const makeWideTable = (revised: boolean) =>
      textDoc(
        Array.from({length: rowCount}, (_, idx) => {
          const page = Math.floor(idx / 12);
          const y = 80 + (idx % 12) * 32;
          return [
            {x: 65, y, size: 9, page, text: `FIELD ${idx}:`},
            {x: 245, y, size: 9, page, text: revised && idx === rowCount - 1 ? `Updated value ${idx}` : `Recorded value ${idx}`},
          ];
        }).flat(),
      );
    let checks = 0;
    const mod = new CoreSession(module, aviationProfile, aviationProfile.budget, undefined, () => { checks++; });
    try {
      mod.document(0, makeWideTable(false));
      mod.document(1, makeWideTable(true));
      const res = mod.compare();
      expect(res.differences).toHaveLength(1);
    } finally {
      mod.dispose();
    }
    return checks;
  };
  const c100 = measureReconcileCheckpoints(100);
  const c300 = measureReconcileCheckpoints(300);
  expect(c300).toBeLessThan(c100 * 4.5);

  // Distant archive pages sharing a field label, value, or both (including when the archive
  // row itself edits its value) do not veto cross-page column reconciliation on earlier pages.
  for (const [archiveLabel, oldArchiveVal, newArchiveVal] of [
    ['ARCHIVE FEE:', 'Annual charge for the sealed shed.', 'Annual charge for the sealed shed.'],
    ['PREMIUM:', 'Annual charge for the sealed shed.', 'Annual charge for the sealed shed.'],
    ['ARCHIVE FEE:', 'As filed in the register.', 'As filed in the register.'],
    ['PREMIUM:', 'As filed in the register.', 'As filed in the register.'],
    ['PREMIUM:', 'Annual charge for 2022.', 'Annual charge for 2023.'],
  ] as const) {
    for (const currentFeeEdit of [false, true] as const) {
      const makeArchiveDoc = (revised: boolean) => textDoc([
        {page: 0, x: 245, y: 60, size: 9, text: 'The register is available for inspection.'},
        {page: revised ? 1 : 0, x: 65, y: 400, size: 9, text: 'PREMIUM:'},
        {
          page: revised ? 1 : 0,
          x: 245,
          y: 400,
          size: 9,
          text: currentFeeEdit
            ? 'Annual fee USD ' + (revised ? '45,000.' : '40,000.')
            : 'As filed in the register.',
        },
        {page: 1, x: 65, y: revised ? 444 : 384, size: 9, text: 'NEXT REVIEW:'},
        {page: 1, x: 245, y: revised ? 444 : 384, size: 9, text: 'Review year 2023'},
        {page: 1, x: 245, y: 620, size: 9, text: 'The clerk retains the register.'},
        {page: 2, x: 245, y: 65, size: 9, text: 'Historical figures for the closed warehouse.'},
        {page: 2, x: 65, y: 300, size: 9, text: archiveLabel},
        {page: 2, x: 245, y: 300, size: 9, text: revised ? newArchiveVal : oldArchiveVal},
        {page: 2, x: 65, y: 328, size: 9, text: 'ARCHIVE CODE:'},
        {page: 2, x: 245, y: 328, size: 9, text: 'Closed lot seven.'},
      ]);
      for (const [rev, [l, r]] of [[false, [makeArchiveDoc(false), makeArchiveDoc(true)]], [true, [makeArchiveDoc(true), makeArchiveDoc(false)]]] as const) {
        const res = compare(l, r);
        expect(res.unresolved).toEqual([]);
        const archiveChanged = oldArchiveVal !== newArchiveVal;
        const expectedCount = Number(currentFeeEdit) + Number(archiveChanged);
        expect(res.differences).toHaveLength(expectedCount);
        expect(res.differences.every(d => d.kind === 'Replaced')).toBe(true);
        if (currentFeeEdit) {
          const feeDiff = res.differences.find(d => d.oldText.includes('Annual fee'));
          expect(feeDiff).toBeDefined();
          expect(feeDiff!.oldText).toBe('Annual fee USD ' + (rev ? '45,000.' : '40,000.'));
          expect(feeDiff!.newText).toBe('Annual fee USD ' + (rev ? '40,000.' : '45,000.'));
        }
        if (archiveChanged) {
          const archDiff = res.differences.find(d => d.oldText.includes('202'));
          expect(archDiff).toBeDefined();
          expect(archDiff!.left.every(loc => loc.pageIndex === 2)).toBe(true);
          expect(archDiff!.right.every(loc => loc.pageIndex === 2)).toBe(true);
        }
      }
    }
  }

  // Gutter-typeset standalone clause markers ((a), 1., •) collapse into their clause line
  // and join hanging continuation lines, while aligned 2-column tables headed by non-marker
  // column titles stay intact as table rows.
  for (const edit of ['unchanged', 'amount', 'currency'] as const) {
    const makeGutterUsd = (revised: boolean) => textDoc([
      {x: 108, y: 160, size: 9, text: 'Equipment limits.'},
      {x: 108, y: 210, size: 9, text: '(a)'},
      {x: 138, y: 210, size: 9, text: 'The limit for the first batch is' + (revised ? '' : ' USD')},
      {x: 138, y: 222, size: 9, text: (revised ? (edit === 'currency' ? 'EUR ' : 'USD ') : '')
        + (revised && edit === 'amount' ? '55,000,000' : '50,000,000') + ' for any one shipment.'},
      {x: 108, y: 280, size: 9, text: '(e)'},
      {x: 138, y: 280, size: 9, text: 'The limit for spares is USD 50,000,000 for any one shipment.'},
    ]);
    for (const [, [l, r]] of [[false, [makeGutterUsd(false), makeGutterUsd(true)]], [true, [makeGutterUsd(true), makeGutterUsd(false)]]] as const) {
      const res = compare(l, r);
      expect(res.unresolved).toEqual([]);
      if (edit === 'unchanged') {
        expect(res.differences).toEqual([]);
      } else {
        expect(res.differences).toHaveLength(1);
        expect(res.differences[0].kind).toBe('Replaced');
        if (edit === 'amount') {
          expect(res.differences[0].textOps.filter(o => o.kind !== 'equal').some(o => o.text.includes('USD'))).toBe(false);
        }
      }
    }
  }

  const makeNumberedTwoColTable = (revised: boolean) => textDoc([
    {x: 108, y: 200, size: 9, text: 'No.'},
    {x: 145, y: 200, size: 9, text: 'Description'},
    {x: 108, y: 214, size: 9, text: '1.'},
    {x: 145, y: 214, size: 9, text: 'First sealed crate'},
    {x: 108, y: 228, size: 9, text: '2.'},
    {x: 145, y: 228, size: 9, text: revised ? 'Second updated crate' : 'Second sealed crate'},
  ]);
  const tableRes = compare(makeNumberedTwoColTable(false), makeNumberedTwoColTable(true));
  expect(tableRes.unresolved).toEqual([]);
  expect(tableRes.differences).toHaveLength(1);
  expect(tableRes.differences[0].oldText).toBe('Second sealed crate');
  expect(tableRes.differences[0].newText).toBe('Second updated crate');

  // Removing a Page 3 archive PREMIUM row (whether EUR or sharing USD with the
  // cross-page current PREMIUM field) keeps current PREMIUM paired across pp. 1-2
  // and confines the one-sided deletion/addition to the Page 3 archive source.
  for (const currency of ['EUR', 'USD'] as const) {
    const makeArchiveRemovalDoc = (revised: boolean) => textDoc([
      {page: 0, x: 245, y: 60, size: 9, text: 'The register is available for inspection.'},
      ...(!revised ? [
        {page: 0, x: 65, y: 400, size: 9, text: 'PREMIUM:'},
        {page: 0, x: 245, y: 400, size: 9, text: 'Annual fee USD 40,000.'},
      ] : []),
      ...(revised ? [
        {page: 1, x: 65, y: 400, size: 9, text: 'PREMIUM:'},
        {page: 1, x: 245, y: 400, size: 9, text: 'Annual fee USD 40,000.'},
      ] : []),
      {page: 1, x: 65, y: revised ? 444 : 384, size: 9, text: 'NEXT REVIEW:'},
      {page: 1, x: 245, y: revised ? 444 : 384, size: 9, text: 'Review year 2023'},
      {page: 1, x: 245, y: 620, size: 9, text: 'The clerk retains the register.'},
      {page: 2, x: 245, y: 65, size: 9, text: 'Historical figures for the closed warehouse.'},
      ...(!revised ? [
        {page: 2, x: 65, y: 300, size: 9, text: 'PREMIUM:'},
        {page: 2, x: 245, y: 300, size: 9, text: `Closed charge ${currency} 900.`},
      ] : []),
      {page: 2, x: 65, y: 328, size: 9, text: 'ARCHIVE CODE:'},
      {page: 2, x: 245, y: 328, size: 9, text: 'Closed lot seven.'},
    ]);
    for (const [rev, [l, r]] of [
      [false, [makeArchiveRemovalDoc(false), makeArchiveRemovalDoc(true)]],
      [true, [makeArchiveRemovalDoc(true), makeArchiveRemovalDoc(false)]],
    ] as const) {
      const res = compare(l, r);
      expect(res.status).toBe('complete_for_scope');
      expect(res.unresolved).toEqual([]);
      expect(res.differences).toHaveLength(1);
      const only = res.differences[0];
      expect(only.kind).toBe(rev ? 'Added' : 'Removed');
      expect(rev ? only.newText : only.oldText).toBe(`PREMIUM: Closed charge ${currency} 900.`);
      expect((rev ? only.right : only.left).every(loc => loc.pageIndex === 2)).toBe(true);
      expect(res.alignment.some(a => a.leftPage === 0 && a.rightPage === 1 && a.leftY === 400 && a.rightY === 400)
        || res.alignment.some(a => a.leftPage === 1 && a.rightPage === 0 && a.leftY === 400 && a.rightY === 400)).toBe(true);
    }
  }
});
