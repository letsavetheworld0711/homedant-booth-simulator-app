import React, { useState } from 'react';
import { EXTRA_WIDTHS, EXTRA_DEPTHS, extraLabel, extraParts, newExtraId, parseBoxes } from './extras.js';

// List of spares saved with the layout, with a small form to add an
// add-a-level set or a caster set. Works without the ERP data.
export default function ExtrasEditor({ extras = [], setExtras, tr, compact = false }) {
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState({}); // lines opened to their parts
  const [kind, setKind] = useState('add_level');
  const [lv, setLv] = useState({ w: 900, d: 400, color: 'white', brackets: 4 });
  const [size, setSize] = useState(2);
  const [text, setText] = useState('');
  const [err, setErr] = useState('');
  const save = (list) => setExtras && setExtras(list);
  const add = () => {
    if (kind === 'box') {
      try {
        save([...extras, ...parseBoxes(text).map((b) => ({ id: newExtraId(), qty: 1, kind, ...b }))]);
        setText('');
        setErr('');
        setOpen(false);
      } catch (ex) {
        setErr(`${tr('Could not read this line')}: ${ex.line || 1}`);
      }
      return;
    }
    const e = kind === 'add_level' ? { kind, ...lv, brackets: +lv.brackets || 0 } : { kind, size };
    save([...extras, { id: newExtraId(), qty: 1, ...e }]);
    setOpen(false);
  };
  const sel = 'border border-gray-300 rounded px-1 py-0.5 text-xs bg-white';
  return (
    <div className={compact ? 'text-xs' : 'text-sm'}>
      {extras.map((e) => (
        <div key={e.id} className="mb-1 rounded bg-white border border-dashed border-gray-300">
          <div className="flex items-center gap-2 px-2.5 py-1.5">
            <button className="flex-1 flex items-center gap-1.5 text-left text-gray-800" onClick={() => setShown({ ...shown, [e.id]: !shown[e.id] })}>
              <span className="text-gray-400 w-3">{shown[e.id] ? '▾' : '▸'}</span>
              {extraLabel(e)}
            </button>
            <input
              type="number"
              min="0"
              className="w-12 border border-gray-300 rounded px-1 py-0.5 text-right"
              value={e.qty}
              title={tr('Sets')}
              onChange={(ev) => save(extras.map((x) => (x.id === e.id ? { ...x, qty: ev.target.value === '' ? '' : +ev.target.value } : x)))}
            />
            <button className="text-gray-400 hover:text-red-600" title={tr('Remove')} onClick={() => save(extras.filter((x) => x.id !== e.id))}>
              ✕
            </button>
          </div>
          {shown[e.id] && (
            <div className="px-2.5 pb-1.5 pl-7 text-[11px] text-gray-500">
              {extraParts(e).map(([name, n]) => (
                <div key={name} className="flex justify-between">
                  <span>{name}</span>
                  <span className="tabular-nums">{n * (+e.qty || 0)}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      ))}
      {!open && (
        <button className="w-full text-left px-2.5 py-1.5 rounded border border-gray-200 text-gray-600 hover:border-gray-400" onClick={() => setOpen(true)}>
          + {tr('Add spare')}
        </button>
      )}
      {open && (
        <div className={`rounded border border-gray-300 bg-white p-2 flex flex-col gap-2 ${compact ? '' : 'max-w-md'}`}>
          <div className="flex gap-1">
            {[['add_level', 'Add-a-level set'], ['casters', 'Caster set'], ['box', 'Demo box']].map(([k, label]) => (
              <button key={k} onClick={() => setKind(k)} className={`flex-1 py-1 rounded border ${kind === k ? 'bg-gray-900 text-white border-gray-900' : 'border-gray-300'}`}>
                {tr(label)}
              </button>
            ))}
          </div>
          {kind === 'box' && (
            <>
              <textarea rows={6} className="border border-gray-300 rounded px-1.5 py-1 text-xs font-mono" placeholder={tr('Box | name, then its parts: item no. | name | spec | count')} value={text} onChange={(e) => { setText(e.target.value); setErr(''); }} />
              {err && <div className="text-red-600">{err}</div>}
            </>
          )}
          {kind === 'box' ? null : kind === 'add_level' ? (
            <div className="flex flex-wrap items-center gap-1.5">
              <select className={sel} value={lv.w} onChange={(e) => setLv({ ...lv, w: +e.target.value })}>
                {EXTRA_WIDTHS.map((v) => <option key={v}>{v}</option>)}
              </select>
              ×
              <select className={sel} value={lv.d} onChange={(e) => setLv({ ...lv, d: +e.target.value })}>
                {EXTRA_DEPTHS.map((v) => <option key={v}>{v}</option>)}
              </select>
              <select className={sel} value={lv.color} onChange={(e) => setLv({ ...lv, color: e.target.value })}>
                <option value="white">{tr('White')}</option>
                <option value="black">{tr('Black')}</option>
              </select>
              <label className="flex items-center gap-1">
                {tr('Connecting brackets')}
                <input type="number" min="0" className="w-12 border border-gray-300 rounded px-1 py-0.5 text-right" value={lv.brackets} onChange={(e) => setLv({ ...lv, brackets: e.target.value })} />
              </label>
            </div>
          ) : (
            <div className="flex items-center gap-1.5">
              <select className={sel} value={size} onChange={(e) => setSize(+e.target.value)}>
                <option value={2}>2&quot;</option>
                <option value={3}>3&quot;</option>
              </select>
              <span className="text-gray-500">{tr('4 casters (2 with brake) + 4 brackets')}</span>
            </div>
          )}
          <div className="flex justify-end gap-1.5">
            <button className="px-2.5 py-1 rounded border border-gray-300" onClick={() => setOpen(false)}>{tr('Cancel')}</button>
            <button className="px-2.5 py-1 rounded bg-gray-900 text-white" onClick={add}>{tr('Add')}</button>
          </div>
        </div>
      )}
    </div>
  );
}
