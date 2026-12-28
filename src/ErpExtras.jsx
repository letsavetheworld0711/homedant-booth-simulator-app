import React, { useMemo, useState } from 'react';

// Spares taken along to a show (an extra add-a-level, a set of casters...).
// Saved with the layout as booth.extras: [{ id, group, type: 'set'|'part',
// no, name, spec, qty, note }]. Only ERP item numbers, names and counts are
// stored; costs stay in the encrypted data.

// the spares as one more line for the BOM, issue list and checklist
export function extrasRow(extras) {
  const list = (extras || []).filter((e) => e.no && +e.qty > 0);
  if (!list.length) return null;
  return { productId: 'extras', product: '여분 (출고만, 부스에 설치 안 함)', extras: list, qty: 1, line: ['extras', ...list.map((e) => `${e.no}x${e.qty}`)] };
}

const uid = () => Math.random().toString(36).slice(2, 9);
const HH = { white: 'W120B9', black: 'B120B9' };
const WIDTHS = [300, 400, 500, 600, 700, 800, 900, 1000, 1100, 1200];
const DEPTHS = [200, 300, 400, 500, 600];

// a part by its ERP name (and spec)
function partByName(data, name, spec) {
  for (const [no, v] of Object.entries(data.parts)) if (v[0] === name && (spec === undefined || v[1] === spec)) return { no, name: v[0], spec: v[1] };
  return null;
}

export default function ExtrasTab({ data, extras = [], setExtras, tr }) {
  const [lv, setLv] = useState({ w: 900, d: 400, color: 'white', brackets: 4 });
  const [wheel, setWheel] = useState({ sets: 1 });
  const [q, setQ] = useState('');
  const [msg, setMsg] = useState('');
  const save = (list) => setExtras && setExtras(list);
  const add = (items) => save([...extras, ...items.map((it) => ({ id: uid(), qty: 1, ...it }))]);

  const addLevel = () => {
    const name = `온라인/H하우스/선반/단추가/${HH[lv.color]}`;
    const spec = `${lv.w}*${lv.d}*1S`;
    const set = data.cat.find((r) => r[1] === name && r[2] === spec);
    const group = `단추가 ${lv.w}×${lv.d} ${lv.color === 'white' ? '화이트' : '블랙'}`;
    if (!set) return setMsg(`${group}: ERP 품번 없음`);
    const items = [{ group, type: 'set', no: set[0], name, spec, qty: 1 }];
    if (+lv.brackets > 0) {
      const b = partByName(data, `홈던트/부속/기둥연결브라켓/${lv.color === 'white' ? 'W' : 'B'}`);
      if (b) items.push({ group, type: 'part', ...b, qty: +lv.brackets, note: '연결브라켓: 기둥연결브라켓으로 가정 (확인 필요)' });
      else setMsg('기둥연결브라켓 ERP 품번 없음');
    }
    add(items);
  };
  // the House trolley's BOM: 2 plain + 2 braked casters, 4 brackets
  const addWheels = () => {
    const n = Math.max(1, +wheel.sets || 1);
    const plain = partByName(data, '공용/부속/일반바퀴/N', '3인치');
    const brake = partByName(data, '공용/부속/브레이크바퀴/N', '3인치');
    const br = partByName(data, '홈던트/부속/바퀴브라켓(2,3인치바퀴용)/N');
    const group = `바퀴 ${n}세트 (바퀴 4 + 브라켓 4)`;
    const note = '바퀴: ERP 트롤리 BOM 기준 3인치 (2인치 품번 없음)';
    add([plain && { group, type: 'part', ...plain, qty: 2 * n, note }, brake && { group, type: 'part', ...brake, qty: 2 * n, note }, br && { group, type: 'part', ...br, qty: 4 * n }].filter(Boolean));
  };

  // search ERP sets and parts: every word has to match
  const hits = useMemo(() => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    const ok = (s) => words.every((w) => s.toLowerCase().includes(w));
    const out = [];
    for (const [no, v] of Object.entries(data.parts)) if (ok(`${no} ${v[0]} ${v[1]}`)) out.push({ type: 'part', no, name: v[0], spec: v[1] });
    for (const [no, name, spec] of data.cat) if (ok(`${no} ${name} ${spec}`)) out.push({ type: 'set', no, name, spec });
    return out.slice(0, 40);
  }, [q, data]);

  const groups = [...new Set(extras.map((e) => e.group || '기타'))];
  const sel = 'border rounded px-1 py-0.5 text-xs bg-white';
  return (
    <div className="flex flex-col gap-4 text-xs">
      <div className="text-gray-600">
        {tr('Spares go with the shipment but are not set up in the booth. They are saved with the layout and listed as spare on the issue request and checklist.')}
      </div>

      <div className="flex flex-wrap gap-3">
        <div className="border rounded p-3 flex flex-wrap items-end gap-2">
          <div className="w-full font-semibold">{tr('Add-a-level set')}</div>
          <select className={sel} value={lv.w} onChange={(e) => setLv({ ...lv, w: +e.target.value })}>{WIDTHS.map((v) => <option key={v}>{v}</option>)}</select>×
          <select className={sel} value={lv.d} onChange={(e) => setLv({ ...lv, d: +e.target.value })}>{DEPTHS.map((v) => <option key={v}>{v}</option>)}</select>
          <select className={sel} value={lv.color} onChange={(e) => setLv({ ...lv, color: e.target.value })}>
            <option value="white">{tr('White')}</option>
            <option value="black">{tr('Black')}</option>
          </select>
          <label className="flex items-center gap-1">{tr('Connecting brackets')}
            <input type="number" min="0" className="border rounded px-1 py-0.5 w-12 text-right" value={lv.brackets} onChange={(e) => setLv({ ...lv, brackets: e.target.value })} />
          </label>
          <button className="bg-gray-900 text-white rounded px-2.5 py-1" onClick={addLevel}>{tr('Add')}</button>
        </div>
        <div className="border rounded p-3 flex flex-wrap items-end gap-2">
          <div className="w-full font-semibold">{tr('Caster set (4 casters + 4 brackets)')}</div>
          <label className="flex items-center gap-1">{tr('Sets')}
            <input type="number" min="1" className="border rounded px-1 py-0.5 w-12 text-right" value={wheel.sets} onChange={(e) => setWheel({ sets: e.target.value })} />
          </label>
          <button className="bg-gray-900 text-white rounded px-2.5 py-1" onClick={addWheels}>{tr('Add')}</button>
        </div>
      </div>
      {msg && <div className="text-amber-700">{msg}</div>}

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
                    <button className="border rounded px-2 py-0.5" onClick={() => add([{ group: '기타', ...h }])}>+</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div>
        <div className="font-semibold mb-1">{tr('Spares saved with this layout')}</div>
        {!extras.length && <div className="text-gray-500">{tr('None yet.')}</div>}
        {groups.map((g) => (
          <div key={g} className="border rounded mb-2">
            <div className="px-3 py-1.5 bg-gray-50 border-b flex justify-between">
              <b>{g}</b>
              <button className="text-gray-500 hover:text-red-600" onClick={() => save(extras.filter((e) => (e.group || '기타') !== g))}>{tr('Remove')}</button>
            </div>
            <table className="w-full">
              <tbody>
                {extras.filter((e) => (e.group || '기타') === g).map((e) => (
                  <tr key={e.id} className="border-t">
                    <td className="px-3 py-1 font-mono text-[11px]">{e.no}</td>
                    <td className="pr-2">{e.name}</td>
                    <td className="pr-2">{e.spec}</td>
                    <td className="pr-2 text-amber-700">{e.note || ''}</td>
                    <td className="pr-2 text-right">
                      <input type="number" min="0" className="border rounded px-1 py-0.5 w-14 text-right" value={e.qty}
                        onChange={(ev) => save(extras.map((x) => (x.id === e.id ? { ...x, qty: ev.target.value === '' ? '' : +ev.target.value } : x)))} />
                    </td>
                    <td className="pr-3 text-right">
                      <button className="text-gray-400 hover:text-red-600" onClick={() => save(extras.filter((x) => x.id !== e.id))}>✕</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      </div>
    </div>
  );
}
