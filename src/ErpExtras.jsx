import React, { useMemo, useState } from 'react';
import ExtrasEditor from './ExtrasEditor.jsx';
import { newExtraId, resolveExtra, extraLabel } from './extras.js';
import { koNote } from './erpBom.js';

export { extrasRow } from './extras.js';

// ERP panel tab: the spares saved with the layout, what ERP items they
// become, and a search to add any other ERP set or part.
export default function ExtrasTab({ data, extras = [], setExtras, tr }) {
  const [q, setQ] = useState('');
  const save = (list) => setExtras && setExtras(list);
  const hits = useMemo(() => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    const ok = (s) => words.every((w) => s.toLowerCase().includes(w));
    const out = [];
    for (const [no, v] of Object.entries(data.parts)) if (ok(`${no} ${v[0]} ${v[1]}`)) out.push({ type: 'part', no, name: v[0], spec: v[1] });
    for (const [no, name, spec] of data.cat) if (ok(`${no} ${name} ${spec}`)) out.push({ type: 'set', no, name, spec });
    return out.slice(0, 40);
  }, [q, data]);
  return (
    <div className="flex flex-col gap-4 text-xs">
      <div className="text-gray-600">
        {tr('Spares go with the shipment but are not set up in the booth. They are saved with the layout and listed as spare on the issue request and checklist.')}
      </div>
      <div className="max-w-xl">
        <ExtrasEditor extras={extras} setExtras={setExtras} tr={tr} />
      </div>
      {extras.length > 0 && (
        <table className="w-full">
          <thead className="text-gray-500 text-left border-b">
            <tr>
              <th className="py-1 pr-2">{tr('Spare item')}</th>
              <th className="pr-2">{tr('ERP item')}</th>
              <th className="pr-2">{tr('Part')}</th>
              <th className="pr-2 text-right">{tr('Qty')}</th>
            </tr>
          </thead>
          <tbody>
            {extras.map((e) => {
              const r = resolveExtra(e, data);
              return r.items.map((it, k) => (
                <tr key={e.id + k} className={k ? '' : 'border-t'}>
                  <td className="py-1 pr-2 align-top">{k ? '' : extraLabel(e)}</td>
                  <td className="pr-2 font-mono text-[11px]">{it.no}</td>
                  <td className="pr-2">{it.name} {it.spec}</td>
                  <td className="pr-2 text-right">{it.per}</td>
                </tr>
              )).concat(r.notes.map((n) => (
                <tr key={e.id + n}><td /><td colSpan={3} className="text-amber-700">{koNote(n)}</td></tr>
              )));
            })}
          </tbody>
        </table>
      )}
      <div>
        <input className="border rounded px-2 py-1 w-80" placeholder={tr('Search ERP items (name, spec, item no.)')} value={q} onChange={(e) => setQ(e.target.value)} />
        {hits.length > 0 && (
          <table className="w-full mt-2">
            <tbody>
              {hits.map((h) => (
                <tr key={h.type + h.no} className="border-t">
                  <td className="py-1 pr-2 font-mono text-[11px]">{h.no}</td>
                  <td className="pr-2">{h.name}</td>
                  <td className="pr-2">{h.spec}</td>
                  <td className="pr-2 text-gray-500">{h.type === 'set' ? tr('Set') : tr('Single part')}</td>
                  <td className="text-right">
                    <button className="border rounded px-2 py-0.5" onClick={() => save([...extras, { id: newExtraId(), qty: 1, ...h }])}>+</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
