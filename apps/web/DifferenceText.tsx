import React, {useMemo} from 'react';
import type {DifferenceV2} from '../../packages/contracts/index';
import {changeExcerpts,type Operation} from './change-excerpts';

function Text({parts,side}: {parts:{kind:Operation['kind'];text:string}[];side:'old'|'new'}) {
  const visible=parts.filter(o => o.kind !== (side === 'old' ? 'insert' : 'delete'));
  return <>{visible.length ? visible.map((o,i) => o.kind === 'equal' ? <React.Fragment key={i}>{o.text}</React.Fragment> :
    <mark key={i} className={side === 'old' ? 'edit-delete' : 'edit-insert'}>{o.text}</mark>) : '(none)'}</>;
}

export function DifferenceText({difference:d,coarse,onLocate}: {
  difference:DifferenceV2;coarse:boolean;onLocate:(ops:Operation[])=>void;
}) {
  const label = d.left.length && d.right.length ? 'View both sources' : 'View source';
  const spacing = d.facts.includes('whitespace_only');
  const edits = d.textOps.filter(o => o.kind !== 'equal');
  const needsFullText = coarse || (spacing && edits.some(o => o.text.trim().length > 0));
  const display = useMemo(() => needsFullText ? null : changeExcerpts(d),
    [needsFullText, d.oldText, d.newText, d.textOps]);
  if (!display
      || ((d.hasTextChange || d.oldText !== d.newText) && d.left.length > 0 && d.right.length > 0 && !display.precise)) {
    return <div className="coarse-text">
      <p className="coarse-detail">{coarse ? 'Word-level detail incomplete. Both full texts are retained; highlighting is coarse. Check the complete passages.' : 'Exact edit positions are unavailable. Full text is shown below.'}</p>
      <button className="source-action" onClick={e=>{e.stopPropagation();onLocate([]);}}>{label}</button>
      <div className="old"><b>Baseline</b><p>{d.oldText || '(none)'}</p></div>
      <div className="new"><b>Revised</b><p>{d.newText || '(none)'}</p></div>
    </div>;
  }
  if (spacing) {
    const whitespace = (text: string) => Array.from(text).map(c => c === ' ' ? '␣' : c === '\t' ? '⇥' : c === '\n' ? '↵' : `U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`).join('');
    return <div className="spacing-text">
      <div className="same-text">{d.oldText.trim()}</div>
      <small>{edits.length ? edits.map(o => `${o.kind === 'insert' ? 'Added' : 'Removed'} ${whitespace(o.text)}`).join(' · ') : 'Line wrapping changed'}</small>
      <button className="source-action" onClick={e=>{e.stopPropagation();onLocate(edits);}}>{label}</button>
    </div>;
  }
  if (!d.left.length || !d.right.length) return <div className="unmatched-text">
    <small>{d.left.length ? 'Baseline' : 'Revised'} source</small>
    <div className="same-text">{d.oldText || d.newText}</div>
    <button className="source-action" onClick={e=>{e.stopPropagation();onLocate([]);}}>View source</button>
  </div>;
  if(!d.hasTextChange && d.oldText===d.newText)return <div className="same-text">{d.oldText}</div>;
  return <div className="change-text">
    {display.omitted > 0 && <p className="excerpt-note">Context excerpts · {display.excerpts.length} {display.excerpts.length===1?'edit group':'edit groups'}. Unchanged text is omitted; expand for the complete context.</p>}
    {display.excerpts.map((excerpt,i) => <div className="change-excerpt" key={i} data-edit-group={i}>
      {display.excerpts.length>1 && <small>Edit group {i+1} of {display.excerpts.length}</small>}
      <div className="old"><Text parts={excerpt.parts} side="old" /></div>
      <div className="new"><Text parts={excerpt.parts} side="new" /></div>
      <button className="source-action" onClick={e=>{e.stopPropagation();onLocate(excerpt.operations);}}>
        {d.left.length && d.right.length ? 'View both sources' : 'View source'}
      </button>
    </div>)}
    {display.omitted > 0 && <details className="complete-text" onClick={e=>e.stopPropagation()}>
      <summary>View complete text</summary>
      <div className="full-old"><b>Baseline</b><p><Text parts={d.textOps} side="old" /></p></div>
      <div className="full-new"><b>Revised</b><p><Text parts={d.textOps} side="new" /></p></div>
    </details>}
  </div>;
}
