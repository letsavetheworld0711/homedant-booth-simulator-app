import React, { useMemo, useState } from 'react';
import { loadErpData, computeBom, buildIssueWorkbook, buildCiplWorkbook, buildCostWorkbook, download, koNote } from './erpBom.js';

// in-house only: BOM, standard cost, issue request and CIPL for the layout.
// The data opens with the team password and stays in memory for this tab.
let cached = null;

const won = (v) => (v === null || v === undefined ? '-' : Math.round(v).toLocaleString('ko-KR'));
const safe = (s) => (s || 'homedant_booth').replace(/[^a-zA-Z0-9가-힣_-]/g, '_');


export default function ErpPanel({ rows, layoutName, tr, lang, onClose }) {
  const [data, setData] = useState(cached);
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [issue, setIssue] = useState({ issueType: 'A/S', center: '해외영업3파트', note: '' });
  const units = rows.reduce((s, r) => s + r.qty, 0);
  const [cipl, setCipl] = useState(null);
  const note = (s) => (lang === 'ko' ? koNote(s) : s);

  const result = useMemo(() => (data ? computeBom(rows, data) : null), [data, rows]);
  const opt = cipl || (data ? { ...data.cipl, fx: 1450, boxes: units, catalogue: 0, catalogueUsd: 0 } : null);
  const setOpt = (k, v) => setCipl({ ...opt, [k]: v });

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
      if (kind === 'cipl') download(await buildCiplWorkbook(data, result, opt), `${base}_CIPL.xlsx`);
      if (kind === 'cost') download(await buildCostWorkbook(data, result, { ...opt, layout: layoutName || 'HOMEDANT booth' }), `${base}_BOM_원가.xlsx`);
    } catch (ex) {
      setErr(ex.message);
    }
    setBusy('');
  };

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
                <div className="text-[11px] text-gray-500">{tr('Value = standard cost ÷ exchange rate. Weights and box sizes are left blank to fill in.')}</div>
                <div className="grid grid-cols-3 gap-2">
                  {field(tr('KRW per US$'), opt.fx, (v) => setOpt('fx', v), { type: 'number', min: 1 })}
                  {field(tr('Boxes'), opt.boxes, (v) => setOpt('boxes', v), { type: 'number', min: 1 })}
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
