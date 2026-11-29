import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {compare} from '../packages/compare-core/index';
import {resolveLocation, type DocInput, type SourceLocation} from '../packages/contracts/index';

// The headings swap places. The name below each heading wraps on the revised
// side. The authored name baselines are 140/167 and 370/397 PDF points.
export async function checkRepeatedReflow(extractPdf: (bytes: Uint8Array) => Promise<DocInput>) {
  const docs = await Promise.all(['baseline', 'revised'].map(async side =>
    extractPdf(await readFile(new URL(`./fixtures/reflow-scope/${side}.pdf`, import.meta.url)))));
  const rows = [[140, 167], [370, 397]];
  for (const [left, right] of [[docs[0], docs[1]], [docs[1], docs[0]]]) {
    const result = compare(left, right);
    const ids = [left, right].map(doc => rows.map(ys => {
      const chars = doc.pages[0].chars.filter(c => ys.some(y => Math.abs(c.origin[1] - y) < 1));
      assert.equal(chars.map(c => c.text).join('').replace(/\s/g, ''), 'HarborExampleInsuranceLtd');
      return new Set(chars.map(c => c.id));
    }));
    const verified = [new Set<string>(), new Set<string>()];
    const keep = (sources: SourceLocation[], side: number) => {
      for (const loc of sources) {
        assert.ok(resolveLocation(loc, [left, right]));
        loc.charIds.forEach(id => verified[side].add(id));
      }
    };
    for (const d of result.differences.filter(d => d.correspondence === 'established')) {
      for (const [side, locations] of [d.left, d.right].entries()) {
        for (const [slot, names] of ids[side].entries()) {
          if (!locations.some(loc => loc.charIds.some(id => names.has(id)))) continue;
          const opposite = side === 0 ? d.right : d.left;
          assert.ok(opposite.length && opposite.every(loc => loc.charIds.every(id => ids[1-side][1-slot].has(id))),
            'a name was bound to the other placement');
          keep(locations, side);
        }
      }
    }
    for (const u of result.unresolved.filter(u => u.reason === 'ambiguous_match')) {
      assert.ok(u.left.length && u.right.length);
      keep(u.left, 0);
      keep(u.right, 1);
    }
    for (const [side, occurrences] of ids.entries()) {
      for (const names of occurrences) assert.ok([...names].every(id => verified[side].has(id)),
        'a source occurrence has neither a supported correspondence nor a review group');
    }
    const slotOf = (y: number) => rows.findIndex(ys => ys.some(value => Math.abs(value-y) < 1));
    for (const anchor of result.alignment) {
      const a = slotOf(anchor.leftY), b = slotOf(anchor.rightY);
      if (a >= 0 || b >= 0) assert.ok(a >= 0 && b === 1-a, 'wrong placement used for scrolling');
    }
  }
}
