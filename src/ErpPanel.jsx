import React, { useMemo, useState } from 'react';
import {
  loadErpData,
  computeBom,
  buildIssueWorkbook,
  buildCiplWorkbook,
  buildCostWorkbook,
  buildChecklistWorkbook,
  packingBoxes,
  packingTotals,
  defaultBoxesPerUnit,
  boxLetter,
  lineKey,
  download,
  koNote,
} from './erpBom.js';

// in-house only: BOM, standard cost, issue request and CIPL for the layout.
// The data opens with the team password and stays in memory for this tab.
let cached = null;

// packing settings and measurements, kept per layout in this browser
const packKey = (name) => `hbs-pack:${name || 'layout'}`;
function loadPack(name) {
  try {
    return JSON.parse(window.localStorage.getItem(packKey(name))) || {};
  } catch (e) {
    return {};
  }
}
function savePack(name, v) {
  try {
    window.localStorage.setItem(packKey(name), JSON.stringify(v));
  } catch (e) {
    /* storage full or blocked: the values stay for this session */
  }
}

const won = (v) => (v === null || v === undefined ? '-' : Math.round(v).toLocaleString('ko-KR'));
const safe = (s) => (s || 'homedant_booth').replace(/[^a-zA-Z0-9가-힣_-]/g, '_');


export default function ErpPanel({ rows, layoutName, tr, lang, onClose }) {
  const [data, setData] = useState(cached);
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [issue, setIssue] = useState({ issueType: 'A/S', center: '해외영업3파트', note: '' });
  const [cipl, setCipl] = useState(null);
  const [pack, setPackState] = useState(() => ({ spares: 2, excludeConsumables: true, boxesPer: {}, meas: {}, pallet: { count: 1 }, ...loadPack(layoutName) }));
  const setPack = (v) => {
    setPackState(v);
    savePack(layoutName, v);
  };
  const note = (s) => (lang === 'ko' ? koNote(s) : s);

  const result = useMemo(() => (data ? computeBom(rows, data, pack) : null), [data, rows, pack.spares, pack.excludeConsumables]);
  const boxes = useMemo(() => (result ? packingBoxes(result, pack.boxesPer) : []), [result, pack.boxesPer]);
  const totals = packingTotals(boxes, pack.meas, pack.pallet);
  const opt = cipl || (data ? { ...data.cipl, fx: 1350, catalogue: 0, catalogueUsd: 0 } : null);
  const setOpt = (k, v) => setCipl({ ...opt, [k]: v });
  const setMeas = (id, k, v) => setPack({ ...pack, meas: { ...pack.meas, [id]: { ...(pack.meas[id] || {}), [k]: v } } });
  const setPallet = (k, v) => setPack({ ...pack, pallet: { ...pack.pallet, [k]: v } });
  const title = `${layoutName || 'HOMEDANT booth'}${opt && opt.exhibition ? ` · ${opt.exhibition}` : ''}`;

  const unlock = async (e) => {
    e.preventDefault();
    setBusy('unlock');
    setErr('');
    try {
      cached = await loadErpData(pw.trim());
      setData(cached);
    } catch (ex) {
      setErr(ex.code === 'password' ? tr('Wrong password') : `${tr('Could not open the cost data')}: ${ex.message}`);
    }
    setBusy('');
  };

  const make = async (kind) => {
    setBusy(kind);
    setErr('');
    try {
      const base = safe(layoutName);
      if (kind === 'issue') download(await buildIssueWorkbook(data, result, issue), `${base}_기타출고요청.xlsx`);
      if (kind === 'cipl') download(await buildCiplWorkbook(data, result, { ...opt, boxes: boxes.length, pallet: pack.pallet, totals }), `${base}_CIPL.xlsx`);
      if (kind === 'cost') download(await buildCostWorkbook(data, result, { ...opt, ...pack, layout: layoutName || 'HOMEDANT booth' }), `${base}_BOM_원가.xlsx`);
      if (kind === 'check')
        download(
          await buildChecklistWorkbook(data, result, boxes, { title, date: new Date().toISOString().slice(0, 10), meas: pack.meas, pallet: pack.pallet }),
          `${base}_포장체크리스트.xlsx`
        );
    } catch (ex) {
      setErr(ex.message);
    }
    setBusy('');
  };

  const num = (value, onChange, w = 'w-14') => (
    <input
      type="number"
      min="0"
      step="0.1"
      className={`border rounded px-1 py-0.5 text-xs text-right ${w}`}
      value={value ?? ''}
      onChange={(e) => onChange(e.target.value === '' ? '' : +e.target.value)}
    />
  );
  const field = (label, value, onChange, props = {}) => (
    <label className="flex flex-col gap-0.5 text-[11px] text-gray-500">
      {label}
      <input
        className="border rounded px-1.5 py-1 text-xs text-gray-900"
        value={value}
        onChange={(e) => onChange(props.type === 'number' ? +e.target.value : e.target.value)}
        {...props}
      />
    </label>
  );

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" onMouseDown={onClose}>
      <div className="bg-white rounded-lg shadow-xl w-full max-w-5xl max-h-[90vh] flex flex-col" onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-4 py-3 border-b">
          <div>
            <div className="text-sm font-semibold">{tr('BOM and cost (team only)')}</div>
            {data && (
              <div className="text-[11px] text-gray-500">
                {tr('Standard cost')} {data.costMonth} · ERP BOM {data.built}
              </div>
            )}
          </div>
          <button className="text-gray-500 hover:text-gray-900 text-sm px-2" onClick={onClose}>
            ✕
          </button>
        </div>

        {!data && (
          <form className="p-6 flex flex-col gap-3 max-w-sm" onSubmit={unlock}>
            <div className="text-xs text-gray-600">{tr('Costs are company confidential. Enter the team password to open them.')}</div>
            <input
              type="password"
              autoFocus
              className="border rounded px-2 py-1.5 text-sm"
              placeholder={tr('Team password')}
              value={pw}
              onChange={(e) => setPw(e.target.value)}
            />
            <button className="bg-gray-900 text-white text-xs font-medium rounded px-3 py-2 disabled:opacity-50" disabled={!pw || busy}>
              {busy ? tr('Opening...') : tr('Open')}
            </button>
            {err && <div className="text-xs text-red-600">{err}</div>}
          </form>
        )}

        {data && result && (
          <div className="overflow-auto p-4 flex flex-col gap-4">
            {rows.length === 0 && <div className="text-xs text-gray-500">{tr('No shelving in this layout.')}</div>}
            {rows.length > 0 && (
              <table className="w-full text-xs">
                <thead className="text-gray-500 text-left border-b">
                  <tr>
                    <th className="py-1 pr-2">{tr('Product')}</th>
                    <th className="pr-2">{tr('Size')}</th>
                    <th className="pr-2">{tr('Frame')}</th>
                    <th className="pr-2">{tr('ERP item')}</th>
                    <th className="pr-2 text-right">{tr('Unit cost')}</th>
                    <th className="pr-2 text-right">{tr('Qty')}</th>
                    <th className="text-right">{tr('Amount')}</th>
                  </tr>
                </thead>
                <tbody>
                  {result.lines.map((l) => (
                    <tr key={l.line} className="border-b align-top">
                      <td className="py-1.5 pr-2">{l.row.product}</td>
                      <td className="pr-2 whitespace-nowrap">
                        {l.row.width}×{l.row.depth}×{l.row.height} · {l.row.levels}
                        {tr('L')}
                      </td>
                      <td className="pr-2">{l.row.frame}</td>
                      <td className="pr-2">
                        {l.sets.map((s) => (
                          <div key={s.no + s.role} className="font-mono text-[11px]">
                            {s.no} ×{s.per}
                          </div>
                        ))}
                        {l.notes.map((n) => (
                          <div key={n} className={`text-[11px] ${l.ok ? 'text-gray-500' : 'text-amber-700'}`}>
                            {note(n)}
                          </div>
                        ))}
                      </td>
                      <td className="pr-2 text-right">{l.sets.length ? won(l.unit) : '-'}</td>
                      <td className="pr-2 text-right">{l.row.qty}</td>
                      <td className="text-right">{l.sets.length ? won(l.amount) : '-'}</td>
                    </tr>
                  ))}
                  <tr className="font-semibold">
                    <td className="py-2" colSpan={6}>
                      {tr('Total (standard cost, KRW)')}
                    </td>
                    <td className="text-right">{won(result.total)}</td>
                  </tr>
                </tbody>
              </table>
            )}
            {result.missing.length > 0 && (
              <div className="text-[11px] text-amber-700">
                {tr('No standard cost (counted as 0)')}: {result.missing.join(', ')}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-4 text-xs">
              <label className="flex items-center gap-1.5">
                {tr('Spare parts per line')}
                {num(pack.spares, (v) => setPack({ ...pack, spares: v === '' ? 0 : v }), 'w-12')}
              </label>
              <label className="flex items-center gap-1.5">
                <input type="checkbox" checked={pack.excludeConsumables} onChange={(e) => setPack({ ...pack, excludeConsumables: e.target.checked })} />
                {tr('Leave out packing consumables (foam, pads, tags)')}
              </label>
            </div>

            <div className="border rounded p-3 flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <div className="text-xs font-semibold">{tr('Packing and measuring')}</div>
                <button className="bg-gray-900 text-white text-xs rounded px-3 py-1.5 disabled:opacity-50" disabled={!!busy || !boxes.length} onClick={() => make('check')}>
                  {busy === 'check' ? tr('Making...') : tr('Warehouse checklist (xlsx)')}
                </button>
              </div>
              <div className="text-[11px] text-gray-500">
                {tr('Print the checklist, tick the parts while packing, write each box size and weight, then enter them here for the CIPL.')}
              </div>
              <table className="text-xs">
                <thead className="text-gray-500 text-left">
                  <tr>
                    <th className="pr-2">{tr('Box')}</th>
                    <th className="pr-2">{tr('Product')}</th>
                    <th className="pr-2 text-right">{tr('Est. kg')}</th>
                    <th className="pr-1">{tr('L cm')}</th>
                    <th className="pr-1">{tr('W cm')}</th>
                    <th className="pr-1">{tr('H cm')}</th>
                    <th>{tr('kg')}</th>
                  </tr>
                </thead>
                <tbody>
                  {result.lines.map((l, i) => {
                    if (!l.parts.length) return null;
                    const own = boxes.filter((b) => b.line === l);
                    const key = lineKey(l.row);
                    return (
                      <React.Fragment key={key}>
                        <tr className="border-t bg-gray-50">
                          <td className="py-1 pr-2 font-semibold">{boxLetter(i)}</td>
                          <td className="pr-2" colSpan={2}>
                            {l.row.product} {l.row.width}×{l.row.depth}×{l.row.height} × {l.row.qty}
                          </td>
                          <td colSpan={4} className="text-[11px] text-gray-500">
                            {tr('Boxes per unit')}{' '}
                            {num(pack.boxesPer[key] || defaultBoxesPerUnit(l), (v) => setPack({ ...pack, boxesPer: { ...pack.boxesPer, [key]: Math.max(1, Math.round(+v || 1)) } }), 'w-10')}
                          </td>
                        </tr>
                        {own.map((b) => {
                          const m = pack.meas[b.id] || {};
                          return (
                            <tr key={b.id}>
                              <td className="pr-2 pl-3">{b.id}</td>
                              <td className="pr-2 text-gray-500">{l.row.frame}</td>
                              <td className="pr-2 text-right text-gray-500">{b.est}</td>
                              <td className="pr-1">{num(m.l, (v) => setMeas(b.id, 'l', v))}</td>
                              <td className="pr-1">{num(m.w, (v) => setMeas(b.id, 'w', v))}</td>
                              <td className="pr-1">{num(m.h, (v) => setMeas(b.id, 'h', v))}</td>
                              <td>{num(m.kg, (v) => setMeas(b.id, 'kg', v))}</td>
                            </tr>
                          );
                        })}
                      </React.Fragment>
                    );
                  })}
                  <tr className="border-t">
                    <td className="py-1 pr-2 font-semibold">{tr('Pallet')}</td>
                    <td className="pr-2 text-[11px] text-gray-500" colSpan={2}>
                      {tr('Count')} {num(pack.pallet.count, (v) => setPallet('count', v), 'w-10')} · {tr('kg is the empty pallet')}
                    </td>
                    <td className="pr-1">{num(pack.pallet.l, (v) => setPallet('l', v))}</td>
                    <td className="pr-1">{num(pack.pallet.w, (v) => setPallet('w', v))}</td>
                    <td className="pr-1">{num(pack.pallet.h, (v) => setPallet('h', v))}</td>
                    <td>{num(pack.pallet.kg, (v) => setPallet('kg', v))}</td>
                  </tr>
                </tbody>
              </table>
              <div className="text-xs">
                {tr('Boxes')} {boxes.length} · {tr('measured')} {totals.measured} · {tr('Net')} {totals.net} kg · {tr('Gross')} {totals.gross} kg
                <span className="text-gray-500"> ({tr('estimate')} {Math.round(boxes.reduce((s, b) => s + b.est, 0))} kg)</span>
              </div>
            </div>

            <div className="grid md:grid-cols-2 gap-4">
              <div className="border rounded p-3 flex flex-col gap-2">
                <div className="text-xs font-semibold">{tr('Issue request (ERP upload)')}</div>
                <div className="text-[11px] text-gray-500">
                  {result.parts.length} {tr('parts, one row each, in the ERP issue request columns')}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {field(tr('Issue type'), issue.issueType, (v) => setIssue({ ...issue, issueType: v }))}
                  {field(tr('Activity center'), issue.center, (v) => setIssue({ ...issue, center: v }))}
                </div>
                {field(tr('Note'), issue.note, (v) => setIssue({ ...issue, note: v }))}
                <button className="bg-gray-900 text-white text-xs rounded px-3 py-1.5 disabled:opacity-50" disabled={!!busy || !result.parts.length} onClick={() => make('issue')}>
                  {busy === 'issue' ? tr('Making...') : tr('Issue request (xlsx)')}
                </button>
              </div>

              <div className="border rounded p-3 flex flex-col gap-2">
                <div className="text-xs font-semibold">{tr('CIPL (exhibition shipping)')}</div>
                <div className="text-[11px] text-gray-500">{tr('Value = standard cost ÷ exchange rate. Boxes, pallet size and weights come from Packing and measuring.')}</div>
                <div className="grid grid-cols-3 gap-2">
                  {field(tr('KRW per US$'), opt.fx, (v) => setOpt('fx', v), { type: 'number', min: 1 })}
                  {field(tr('Boxes'), boxes.length, () => {}, { readOnly: true })}
                  {field('US$', Math.round((result.total / (opt.fx || 1)) * 100) / 100, () => {}, { readOnly: true })}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {field(tr('Exhibition'), opt.exhibition, (v) => setOpt('exhibition', v))}
                  {field(tr('Booth No.'), opt.booth, (v) => setOpt('booth', v))}
                  {field(tr('Hall'), opt.hall, (v) => setOpt('hall', v))}
                  {field(tr('Contact'), opt.contact, (v) => setOpt('contact', v))}
                  {field(tr('Port of loading'), opt.pol, (v) => setOpt('pol', v))}
                  {field(tr('Port of destination'), opt.pod, (v) => setOpt('pod', v))}
                  {field('H.S. CODE', opt.hs, (v) => setOpt('hs', v))}
                  {field(tr('Description'), opt.desc, (v) => setOpt('desc', v))}
                  {field(tr('Catalogues (EA)'), opt.catalogue, (v) => setOpt('catalogue', v), { type: 'number', min: 0 })}
                  {field(tr('Catalogue US$ each'), opt.catalogueUsd, (v) => setOpt('catalogueUsd', v), { type: 'number', min: 0, step: 0.01 })}
                </div>
                <button className="bg-gray-900 text-white text-xs rounded px-3 py-1.5 disabled:opacity-50" disabled={!!busy || !rows.length} onClick={() => make('cipl')}>
                  {busy === 'cipl' ? tr('Making...') : tr('CIPL (xlsx)')}
                </button>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <button className="border text-xs rounded px-3 py-1.5 disabled:opacity-50" disabled={!!busy || !rows.length} onClick={() => make('cost')}>
                {busy === 'cost' ? tr('Making...') : tr('Cost and BOM detail (xlsx)')}
              </button>
              {err && <div className="text-xs text-red-600">{err}</div>}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
