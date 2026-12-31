import React, { useEffect, useMemo, useState } from 'react';
import {
  loadErpData,
  loadErpDataRemembered,
  forgetErpKey,
  parseBom,
  productKey,
  computeBom,
  buildIssueWorkbook,
  buildCiplWorkbook,
  buildCostWorkbook,
  buildChecklistWorkbook,
  packingItems,
  packingTotals,
  planPallet,
  placeWords,

  lineKey,
  setNeed,
  setNeedTotal,
  download,
  koNote,
  rowName,
  FRAME_KO,
} from './erpBom.js';
import ExtrasTab, { extrasRow, boxRows } from './ErpExtras.jsx';
import { extraLabel, extraParts } from './extras.js';

// in-house only: BOM, standard cost, packing checklist, pallet plan, issue
// request and CIPL for the layout. The data opens with the team password and
// stays in memory for this tab.
let cached = null;

// packing settings, ticks and measurements, kept per layout in this browser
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

// a short Korean name for an ERP item: no channel at the front, no colour
// code at the end (온라인/H하우스/선반/단추가/W120B9 -> H하우스 선반 단추가)
const shortErp = (name) => {
  const seg = String(name || '').split(/\/(?![^(]*\))/); // not at a slash inside brackets
  if (seg.length > 2) seg.shift();
  if (seg.length > 1 && /^([A-Z]\d{0,3}[A-Z]?\d*|\(.*\)|[A-Z]{1,2}\d{3}[A-Z]\d)$/.test(seg[seg.length - 1])) seg.pop();
  return seg.join(' ');
};
const won = (v) => (v === null || v === undefined ? '-' : Math.round(v).toLocaleString('ko-KR'));
const safe = (s) => (s || 'homedant_booth').replace(/[^a-zA-Z0-9가-힣_-]/g, '_');
const hue = (letter) => ((letter.charCodeAt(0) - 65) * 47) % 360;
const fillOf = (b) => `hsl(${hue(b.letter)} 55% ${b.kind === 'boards' ? 82 : 70}%)`;

const TABS = [
  ['ship', 'Shipping list'],
  ['cost', 'Cost'],
  ['extras', 'Spares to take'],
  ['check', 'Checklist'],
  ['measure', 'Packing and measuring'],
  ['plan', 'Pallet plan'],
  ['docs', 'Documents'],
];

// paste a product's ERP BOM when the data file has no item for it
function PasteBom({ tr, onSave }) {
  const [text, setText] = useState(null);
  const [err, setErr] = useState('');
  if (text === null)
    return (
      <button className="mx-3 mb-3 border rounded px-3 py-1.5 text-sm" onClick={() => setText('')}>
        {tr('Paste its ERP BOM')}
      </button>
    );
  return (
    <div className="px-3 pb-3 flex flex-col gap-2">
      <textarea
        autoFocus
        rows={6}
        className="border rounded px-2 py-1.5 text-xs font-mono"
        placeholder={tr('Item no. | name | spec | count, one part per line')}
        value={text}
        onChange={(ev) => {
          setText(ev.target.value);
          setErr('');
        }}
      />
      {err && <div className="text-sm text-red-600">{err}</div>}
      <div className="flex gap-2">
        <button
          className="bg-gray-900 text-white rounded px-3 py-1.5 text-sm disabled:opacity-50"
          disabled={!text.trim()}
          onClick={() => {
            try {
              onSave(parseBom(text));
            } catch (ex) {
              setErr(`${tr('Could not read this line')}: ${ex.line || 1}`);
            }
          }}
        >
          {tr('Add BOM')}
        </button>
        <button className="border rounded px-3 py-1.5 text-sm" onClick={() => setText(null)}>
          {tr('Cancel')}
        </button>
      </div>
    </div>
  );
}

// a count that can be typed over: blank while typing is fine, leaving it
// blank goes back to the starting count
function CountInput({ value, base, edited, title, onSet }) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  return (
    <input
      type="number"
      min="0"
      className={`w-14 border rounded px-1 py-0.5 text-right tabular-nums ${edited ? 'border-amber-500 font-semibold bg-amber-50' : ''}`}
      value={draft}
      title={title}
      onFocus={(ev) => ev.target.select()}
      onChange={(ev) => {
        setDraft(ev.target.value);
        if (ev.target.value !== '') onSet(+ev.target.value);
      }}
      onBlur={() => {
        if (draft === '') {
          setDraft(String(base));
          onSet('');
        } else setDraft(String(value));
      }}
    />
  );
}

function PalletView({ plan, tr }) {
  const W = 300;
  const s = W / plan.PL;
  const sideH = Math.max(plan.height, plan.maxH) * s;
  return (
    <div className="flex flex-col gap-3">
      <div>
        <div className="text-xs text-gray-500 mb-1">
          {tr('Side view (front)')} · {plan.height} cm
        </div>
        <svg width={W + 40} height={sideH + 24} className="bg-white border rounded">
          <g transform={`translate(30 ${sideH + 8}) scale(1 -1)`}>
            <line x1={-6} x2={W + 6} y1={plan.maxH * s} y2={plan.maxH * s} stroke="#d97706" strokeDasharray="4 3" />
            <rect x={0} y={0} width={W} height={plan.base * s} fill="#c8a877" stroke="#8b6a3e" />
            {plan.layers.map((ly, li) =>
              ly.items.map((p) => (
                <rect
                  key={p.id}
                  x={p.x * s}
                  y={ly.z * s}
                  width={p.dx * s}
                  height={p.h * s}
                  fill={fillOf(p)}
                  stroke={p.fragile ? '#dc2626' : '#555'}
                  strokeWidth={p.fragile ? 1.5 : 0.6}
                  opacity={0.9}
                >
                  <title>{`${li + 1} · ${p.id} ${p.title} ${p.kg}kg`}</title>
                </rect>
              ))
            )}
          </g>
          <text x={4} y={12} fontSize="9" fill="#d97706">
            {tr('max')} {plan.maxH}
          </text>
        </svg>
      </div>
      <div className="flex flex-wrap gap-3">
        {plan.layers.map((ly, li) => (
          <div key={li}>
            <div className="text-xs text-gray-500 mb-1">
              {li + 1}
              {tr('F')} · {Math.round(ly.kg)} kg · {Math.round(ly.h)} cm{ly.fragile ? ` · ${ly.items.some((p) => p.spare) ? tr('top: spares and drawers') : tr('drawers on top')}` : ''}
            </div>
            <svg width={plan.PL * s * 0.75 + 2} height={plan.PW * s * 0.75 + 14} className="bg-white border rounded">
              <g transform="translate(1 1) scale(0.75)">
                <rect x={0} y={0} width={plan.PL * s} height={plan.PW * s} fill="#f3efe7" stroke="#8b6a3e" />
                {ly.items.map((p) => (
                  <g key={p.id}>
                    <rect
                      x={p.x * s}
                      y={p.y * s}
                      width={p.dx * s}
                      height={p.dy * s}
                      fill={fillOf(p)}
                      stroke={p.fragile ? '#dc2626' : p.spare ? '#b45309' : '#555'}
                      strokeWidth={p.spare ? 2.5 : 1}
                      strokeDasharray={p.fragile ? '5 3' : undefined}
                    />
                    <text x={(p.x + p.dx / 2) * s} y={(p.y + p.dy / 2) * s + 5} fontSize="17" fontWeight="600" textAnchor="middle" fill="#111">
                      {p.id}
                    </text>
                  </g>
                ))}
              </g>
              <text x={3} y={plan.PW * s * 0.75 + 12} fontSize="10" fill="#888">
                {tr('front')}
              </text>
            </svg>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function ErpPanel({ rows: productRows, extras = [], setExtras, spareEdits = {}, setSpareEdits, needEdits = {}, setNeedEdits, customBoms = {}, setCustomBoms, layoutName, initialTab, tr, lang, onClose }) {
  // the layout's shelving plus the spares saved with it, as one more line
  const rows = useMemo(() => {
    const x = extrasRow(extras);
    return [...productRows, ...boxRows(extras), ...(x ? [x] : [])];
  }, [productRows, extras]);
  const [data, setData] = useState(cached);
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(cached ? '' : 'unlock');
  const [err, setErr] = useState('');
  // opened on this computer before: no password asked
  useEffect(() => {
    if (cached) return undefined;
    let live = true;
    loadErpDataRemembered()
      .then((d) => {
        if (d) cached = d;
        if (live && d) setData(d);
      })
      .catch((ex) => live && setErr(`${tr('Could not open the cost data')}: ${ex.message}`))
      .finally(() => live && setBusy(''));
    return () => {
      live = false;
    };
  }, []);
  const lockHere = async () => {
    await forgetErpKey();
    cached = null;
    onClose();
  };
  const [tab, setTab] = useState(initialTab || 'ship');
  const [shipView, setShipView] = useState('products'); // shipping list: product by product, or all parts
  // a part's booth-wide spare count over the rule; back to the rule drops it
  const saveSpare = (no, v, rule) => {
    const next = { ...spareEdits };
    if (v === '' || +v === rule) delete next[no];
    else next[no] = Math.max(0, Math.round(+v));
    if (setSpareEdits) setSpareEdits(next);
  };
  const saveNeed = (next) => setNeedEdits && setNeedEdits(next);
  const [issue, setIssue] = useState({ issueType: 'A/S', center: '해외영업3파트', note: '' });
  const [cipl, setCipl] = useState(null);
  const [pack, setPackState] = useState(() => ({
    spares: 2,
    excludeConsumables: true,
    meas: {},
    ticks: {},
    pallet: { count: 1 },
    plan: { l: '', w: 100, maxH: 150 },
    ...loadPack(layoutName),
  }));
  const setPack = (v) => {
    setPackState(v);
    savePack(layoutName, v);
  };
  const note = (s) => (lang === 'ko' ? koNote(s) : s);

  const result = useMemo(() => (data ? computeBom(rows, data, { ...pack, spareEdits, needEdits, customBoms }) : null), [customBoms, data, rows, pack.spares, pack.spareMode, pack.excludeConsumables, spareEdits, needEdits]);
  const items = useMemo(() => (result ? packingItems(result, pack.meas) : []), [result, pack.meas]);
  const plan = useMemo(() => planPallet(items, pack.plan || {}), [items, pack.plan]);
  const totals = packingTotals(items, pack.pallet);
  const opt = cipl || (data ? { ...data.cipl, fx: 1350, catalogue: 0, catalogueUsd: 0 } : null);
  const setOpt = (k, v) => setCipl({ ...opt, [k]: v });
  const setMeas = (id, k, v) => setPack({ ...pack, meas: { ...pack.meas, [id]: { ...(pack.meas[id] || {}), [k]: v } } });
  const setPallet = (k, v) => setPack({ ...pack, pallet: { ...pack.pallet, [k]: v } });
  const setPlan = (k, v) => setPack({ ...pack, plan: { ...(pack.plan || {}), [k]: v } });
  const tick = (k) => setPack({ ...pack, ticks: { ...(pack.ticks || {}), [k]: !(pack.ticks || {})[k] } });
  const ticks = pack.ticks || {};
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
      if (kind === 'cipl') download(await buildCiplWorkbook(data, result, { ...opt, boxes: items.length, pallet: pack.pallet, totals }), `${base}_CIPL.xlsx`);
      if (kind === 'cost') download(await buildCostWorkbook(data, result, { ...opt, ...pack, layout: layoutName || 'HOMEDANT booth' }), `${base}_BOM_원가.xlsx`);
      if (kind === 'check')
        download(
          await buildChecklistWorkbook(data, result, items, { title, date: new Date().toISOString().slice(0, 10), meas: pack.meas, pallet: pack.pallet, plan }),
          `${base}_물류포장리스트.xlsx`
        );
    } catch (ex) {
      setErr(ex.message);
    }
    setBusy('');
  };

  const num = (value, onChange, w = 'w-14', placeholder) => (
    <input
      type="number"
      min="0"
      step="0.1"
      placeholder={placeholder}
      className={`border rounded px-1 py-0.5 text-sm text-right ${w}`}
      value={value ?? ''}
      onChange={(e) => onChange(e.target.value === '' ? '' : +e.target.value)}
    />
  );
  const field = (label, value, onChange, props = {}) => (
    <label className="flex flex-col gap-0.5 text-xs text-gray-500">
      {label}
      <input
        className="border rounded px-1.5 py-1 text-sm text-gray-900"
        value={value}
        onChange={(e) => onChange(props.type === 'number' ? +e.target.value : e.target.value)}
        {...props}
      />
    </label>
  );
  const btn = (kind, label, disabled, dark = true) => (
    <button
      className={`${dark ? 'bg-gray-900 text-white' : 'border'} text-sm rounded px-3 py-1.5 disabled:opacity-50`}
      disabled={!!busy || disabled}
      onClick={() => make(kind)}
    >
      {busy === kind ? tr('Making...') : tr(label)}
    </button>
  );
  const options = (
    <div className="flex flex-wrap items-center gap-4 text-sm">
      <label className="flex items-center gap-1.5">
        {tr('Spares')}
        <select className="border rounded px-1 py-0.5 text-sm bg-white" value={pack.spareMode === 'line' ? 'line' : 'rule'} onChange={(e) => setPack({ ...pack, spareMode: e.target.value })}>
          <option value="rule">{tr('Booth-wide by rule, in SPARE boxes')}</option>
          <option value="line">{tr('Per product line')}</option>
        </select>
      </label>
      {pack.spareMode === 'line' && (
        <label className="flex items-center gap-1.5">
          {tr('Spare parts per line')}
          {num(pack.spares, (v) => setPack({ ...pack, spares: v === '' ? 0 : v }), 'w-12')}
        </label>
      )}
      <label className="flex items-center gap-1.5">
        <input type="checkbox" checked={pack.excludeConsumables} onChange={(e) => setPack({ ...pack, excludeConsumables: e.target.checked })} />
        {tr('Leave out packing consumables (foam, pads, tags)')}
      </label>
    </div>
  );

  // checklist progress
  const tickRows = result ? result.lines.flatMap((l) => l.parts.map((p) => `${l.letter}|${p.no}`)) : [];
  const packed = tickRows.filter((k) => ticks[`${k}|p`]).length;
  const checked = tickRows.filter((k) => ticks[`${k}|c`]).length;

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" onMouseDown={onClose}>
      <div className="bg-white rounded-lg shadow-xl w-full max-w-6xl h-[90vh] flex flex-col" onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-4 py-3 border-b">
          <div>
            <div className="text-base font-semibold">{tr('BOM and cost (team only)')}</div>
            {data && (
              <div className="text-xs text-gray-500">
                {tr('Standard cost')} {data.costMonth} · ERP BOM {data.built}
              </div>
            )}
          </div>
          <div className="flex items-center gap-2">
            {data && (
              <button className="text-xs text-gray-400 hover:text-gray-900" title={tr('Ask for the password again on this computer')} onClick={lockHere}>
                {tr('Lock on this computer')}
              </button>
            )}
            <button className="text-gray-500 hover:text-gray-900 text-sm px-2" onClick={onClose}>
              ✕
            </button>
          </div>
        </div>

        {!data && busy === 'unlock' && !pw && <div className="p-6 text-sm text-gray-500">{tr('Opening...')}</div>}
        {!data && !(busy === 'unlock' && !pw) && (
          <form className="p-6 flex flex-col gap-3 max-w-sm" onSubmit={unlock}>
            <div className="text-sm text-gray-600">{tr('Costs are company confidential. Enter the team password to open them.')} {tr('This computer remembers it, so you type it only once.')}</div>
            <input
              type="password"
              autoFocus
              className="border rounded px-2 py-1.5 text-sm"
              placeholder={tr('Team password')}
              value={pw}
              onChange={(e) => setPw(e.target.value)}
            />
            <button className="bg-gray-900 text-white text-sm font-medium rounded px-3 py-2 disabled:opacity-50" disabled={!pw || busy}>
              {busy ? tr('Opening...') : tr('Open')}
            </button>
            {err && <div className="text-sm text-red-600">{err}</div>}
          </form>
        )}

        {data && result && (
          <>
            <div className="flex gap-1 px-4 pt-2 border-b">
              {TABS.map(([k, label]) => (
                <button
                  key={k}
                  onClick={() => setTab(k)}
                  className={`text-sm px-4 py-2.5 border-b-2 -mb-px ${tab === k ? 'border-gray-900 font-semibold text-gray-900' : 'border-transparent text-gray-500 hover:text-gray-900'}`}
                >
                  {tr(label)}
                </button>
              ))}
            </div>
            <div className="overflow-auto p-4 flex flex-col gap-4 flex-1">
              {rows.length === 0 && <div className="text-sm text-gray-500">{tr('No shelving in this layout.')}</div>}

              {tab === 'ship' && rows.length > 0 && (
                <>
                  <div>
                    <div className="text-base font-semibold mb-2">{tr('Products to ship')}</div>
                    <table className="w-full text-sm">
                      <thead className="text-gray-500 text-left border-b">
                        <tr>
                          <th className="py-2 pr-3">{tr('Product')}</th>
                          <th className="pr-3">{tr('Size')}</th>
                          <th className="pr-3 whitespace-nowrap">{tr('Frame')}</th>
                          <th className="pr-3 text-right whitespace-nowrap">{tr('Qty')}</th>
                          <th className="pr-3">{tr('Note')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {result.lines
                          .filter((l) => l.row.productId !== 'extras' && l.row.productId !== 'box')
                          .map((l) => {
                            const mesh = (/meshBoard=(\d+)x(\d+)/.exec(l.row.options || '') || []).slice(1);
                            return (
                              <tr key={l.line} className="border-b">
                                <td className="py-2 pr-3">
                                  <span className="inline-flex items-center justify-center min-w-6 h-6 px-1 mr-2 rounded bg-gray-900 text-white text-xs font-semibold">{l.letter}</span>
                                  <span className="font-medium">{rowName(l.row)}</span>
                                </td>
                                <td className="pr-3 whitespace-nowrap">
                                  {l.row.width}×{l.row.depth}×{l.row.height} · {l.row.levels}
                                  {tr('L')}
                                </td>
                                <td className="pr-3">{FRAME_KO[l.row.frame] || l.row.frame}</td>
                                <td className="pr-3 text-right">{l.row.qty}</td>
                                <td className="pr-3 text-gray-600">
                                  {mesh.length ? `${tr('Mesh board')} ${mesh[0]}×${mesh[1]}` : ''}
                                  {!l.ok && <span className="text-amber-700">{l.notes.map(note).join(' · ')}</span>}
                                </td>
                              </tr>
                            );
                          })}
                      </tbody>
                    </table>
                  </div>
                  {extras.length > 0 && (
                    <div>
                      <div className="text-base font-semibold mb-2">{tr('Also taking')}</div>
                      <div className="flex flex-wrap gap-3">
                        {extras.filter((e) => +e.qty > 0).map((e, _, on) => (
                          <div key={e.id} className="border border-dashed border-amber-400 bg-amber-50/50 rounded px-3 py-2 text-sm min-w-60">
                            <div className="font-medium">
                              <span className={`inline-flex items-center justify-center min-w-6 h-6 px-1 mr-2 rounded text-white text-xs font-semibold ${e.kind === 'box' ? 'bg-gray-900' : 'bg-amber-600'}`}>
                                {e.kind === 'box' ? `T${on.filter((x) => x.kind === 'box').indexOf(e) + 1}` : 'S'}
                              </span>
                              {extraLabel(e)} × {e.qty}
                            </div>
                            <div className="mt-1 text-xs text-gray-600 pl-8">{extraParts(e).map(([n, q]) => `${n} ${q * e.qty}`).join(' · ')}</div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                  <div>
                    <div className="flex items-end justify-between mb-1">
                      <div className="inline-flex rounded border border-gray-300 overflow-hidden text-sm">
                        {[['products', 'By product'], ['parts', 'All parts']].map(([k, label]) => (
                          <button key={k} onClick={() => setShipView(k)} className={`px-3 py-1.5 ${shipView === k ? 'bg-gray-900 text-white font-semibold' : 'bg-white text-gray-600 hover:text-gray-900'}`}>
                            {tr(label)}
                            {k === 'parts' ? ` ${result.parts.length}` : ''}
                          </button>
                        ))}
                      </div>
                      <div className="flex gap-2">
                        {Object.keys(needEdits).length > 0 && (
                          <button className="border text-sm rounded px-3 py-1.5" onClick={() => window.confirm(tr('Put every product count back to the ERP count?')) && saveNeed({})}>
                            {tr('Product counts back to ERP')}
                          </button>
                        )}
                        {btn('issue', 'Issue request (xlsx)', !result.parts.length)}
                        {btn('check', 'Warehouse checklist (xlsx)', !items.length, false)}
                      </div>
                    </div>
                    <div className="text-xs text-gray-500 mb-2">
                      {shipView === 'parts'
                        ? tr('Change any count here. A product count is for the whole booth: the first products (A, B, C...) keep theirs, the rest go to 0. Changes are saved with the design.')
                        : tr('What each product is made of. Change a count and the lists, boxes and files follow. Changes are saved with the design.')}
                    </div>
                    {shipView === 'products' && (
                      <div className="grid lg:grid-cols-2 gap-3 items-start">
                        {result.lines.map((l) => {
                          const spare = l.row.productId === 'extras';
                          const key = lineKey(l.row);
                          const list = spare ? l.parts : l.view;
                          const changed = list.filter((p) => !spare && p.need !== p.base).length;
                          return (
                            <div key={key} data-line={l.letter} className={`border rounded ${spare ? 'border-amber-400' : ''}`}>
                              <div className={`px-3 py-2 border-b text-sm flex items-center gap-2 ${spare ? 'bg-amber-50' : 'bg-gray-50'}`}>
                                <span className={`inline-flex items-center justify-center min-w-6 h-6 px-1 rounded text-white text-xs font-semibold ${spare ? 'bg-amber-600' : 'bg-gray-900'}`}>{l.letter}</span>
                                <span className="font-semibold">{spare ? tr('Spares') : rowName(l.row)}</span>
                                {!spare && l.row.productId !== 'box' && (
                                  <span className="text-gray-500">
                                    {l.row.width}×{l.row.depth}×{l.row.height} · {l.row.levels}
                                    {tr('L')}
                                    {l.row.qty > 1 ? ` × ${l.row.qty}` : ''}
                                  </span>
                                )}
                                <span className="ml-auto text-gray-500 whitespace-nowrap">
                                  {tr('Total')} <b className="text-gray-900 tabular-nums">{list.reduce((s, p) => s + (spare ? p.spare : p.need), 0)}</b>
                                </span>
                                {changed > 0 && (
                                  <button
                                    className="border rounded px-2 py-0.5 text-xs bg-white whitespace-nowrap"
                                    onClick={() => {
                                      const next = { ...needEdits };
                                      delete next[key];
                                      saveNeed(next);
                                    }}
                                  >
                                    {tr('Back to ERP')}
                                  </button>
                                )}
                              </div>
                              {!list.length && <div className="px-3 py-2 text-sm text-amber-700">{l.notes.map(note).join(' · ')}</div>}
                              {!list.length && !spare && setCustomBoms && <PasteBom tr={tr} onSave={(b) => setCustomBoms({ ...customBoms, [productKey(l.row)]: b })} />}
                              {l.custom && (
                                <div className="px-3 pt-2 text-xs text-gray-500 flex items-center gap-2">
                                  <span>{l.notes.map(note).join(' · ')}</span>
                                  <button
                                    className="underline"
                                    onClick={() => {
                                      const next = { ...customBoms };
                                      delete next[productKey(l.row)];
                                      setCustomBoms(next);
                                    }}
                                  >
                                    {tr('Remove')}
                                  </button>
                                </div>
                              )}
                              {spare && <div className="px-3 pt-2 text-xs text-gray-500">{l.notes.filter((n) => /^spares: /.test(n)).map(note).join(' ')} {tr('Parts with no spare yet are in All parts.')}{boxRows(extras).length > 0 && ` ${tr('Demo boxes are counted apart, in T1, T2.')}`}</div>}
                              {list.length > 0 && (
                                <table className="w-full text-sm">
                                  <tbody>
                                    {list.map((p) => {
                                      const t = spare && pack.spareMode !== 'line' ? result.spareTable.find((x) => x.no === p.no) : null;
                                      return (
                                      <tr key={p.no} className={`border-t first:border-t-0 ${!spare && !p.need ? 'text-gray-400' : ''}`}>
                                        <td className="px-3 py-1.5">
                                          {p.name}
                                          {spare && p.for && p.for.length > 0 && <span className="text-gray-500"> · {p.for.join(', ')}{tr(' use')}</span>}
                                        </td>
                                        <td className="pr-3 text-gray-600">{p.spec}</td>
                                        <td className="pr-3 text-right whitespace-nowrap">
                                          {spare ? (
                                            <>
                                              {p.fromExtras > 0 && <span className="mr-2 text-xs text-amber-700">+{p.fromExtras} S</span>}
                                              {t ? (
                                                <CountInput value={t.qty} base={t.rule} edited={t.edited} title={`${tr('Rule')} ${t.rule}`} onSet={(v) => saveSpare(p.no, v, t.rule)} />
                                              ) : (
                                                !p.fromExtras && <span className="tabular-nums">{p.spare}</span>
                                              )}
                                            </>
                                          ) : (
                                            <>
                                              {p.need !== p.base && <span className="mr-2 text-xs text-gray-400 line-through">{p.base}</span>}
                                              <CountInput
                                                value={p.need}
                                                base={p.base}
                                                edited={p.need !== p.base}
                                                title={`ERP ${p.base}`}
                                                onSet={(v) => saveNeed(setNeed(needEdits, key, p.no, v, p.base))}
                                              />
                                            </>
                                          )}
                                        </td>
                                      </tr>
                                      );
                                    })}
                                  </tbody>
                                </table>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                    {shipView === 'parts' && (
                    <table className="w-full text-sm">
                      <thead className="text-gray-500 text-left border-b sticky top-0 bg-white">
                        <tr>
                          <th className="py-2 pr-3">{tr('Item no.')}</th>
                          <th className="pr-3">{tr('Part')}</th>
                          <th className="pr-3">{tr('Spec')}</th>
                          <th className="pr-3 text-right whitespace-nowrap">{tr('For products')}</th>
                          <th className="pr-3 text-right whitespace-nowrap">{tr('Spare item')}</th>
                          <th className="pr-1 text-right whitespace-nowrap">{tr('Total')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {result.allParts.map((p) => {
                          const t = (result.spareTable || []).find((x) => x.no === p.no);
                          const fromExtras = p.spare - (t ? t.qty : 0);
                          return (
                            <tr key={p.no} className={`border-b ${(t && t.edited) || p.need !== p.base ? 'bg-amber-50' : ''} ${p.qty ? '' : 'text-gray-400'}`}>
                              <td className="py-1.5 pr-3 font-mono text-xs text-gray-700">{p.no}</td>
                              <td className="pr-3">{p.name}</td>
                              <td className="pr-3 text-gray-600">{p.spec}</td>
                              <td className="pr-3 text-right whitespace-nowrap">
                                {p.base > 0 ? (
                                  <>
                                    {p.need !== p.base && <span className="mr-2 text-xs text-gray-400 line-through">{p.base}</span>}
                                    <CountInput
                                      value={p.need}
                                      base={p.base}
                                      edited={p.need !== p.base}
                                      title={`ERP ${p.base}`}
                                      onSet={(v) => saveNeed(setNeedTotal(needEdits, result, p.no, v))}
                                    />
                                  </>
                                ) : (
                                  <span className="tabular-nums">{p.need}</span>
                                )}
                              </td>
                              <td className="pr-3 text-right whitespace-nowrap">
                                {t && pack.spareMode !== 'line' ? (
                                  <CountInput
                                    value={t.qty}
                                    base={t.rule}
                                    edited={t.edited}
                                    title={`${tr('Rule')} ${t.rule}`}
                                    onSet={(v) => saveSpare(p.no, v, t.rule)}
                                  />
                                ) : (
                                  <span className="tabular-nums">{p.spare - fromExtras || ''}</span>
                                )}
                                {fromExtras > 0 && <span className="ml-1 text-xs text-amber-700">+{fromExtras} S</span>}
                              </td>
                              <td className="pr-1 text-right font-semibold tabular-nums">{p.qty}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                    )}
                  </div>
                </>
              )}

              {tab === 'cost' && rows.length > 0 && (
                <>
                  <table className="w-full text-sm">
                    <thead className="text-gray-500 text-left border-b">
                      <tr>
                        <th className="py-2 pr-3">{tr('Product')}</th>
                        <th className="pr-2">{tr('Size')}</th>
                        <th className="pr-3 whitespace-nowrap">{tr('Frame')}</th>
                        <th className="pr-2">{tr('ERP item')}</th>
                        <th className="pr-3 whitespace-nowrap text-right">{tr('Unit cost')}</th>
                        <th className="pr-3 whitespace-nowrap text-right">{tr('Qty')}</th>
                        <th className="text-right">{tr('Amount')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {result.lines.map((l) => (
                        <tr key={l.line} className="border-b align-top hover:bg-gray-50">
                          <td className="py-2.5 pr-3">
                            <span className="inline-flex items-center justify-center w-6 h-6 mr-2 rounded bg-gray-900 text-white text-xs font-semibold">{l.letter}</span>
                            <span className="font-medium">{rowName(l.row)}</span>
                          </td>
                          <td className="py-2.5 pr-3 whitespace-nowrap">
                            {l.row.productId === 'extras' || l.row.productId === 'box' ? '' : (
                              <>
                                {l.row.width}×{l.row.depth}×{l.row.height} · {l.row.levels}
                                {tr('L')}
                              </>
                            )}
                          </td>
                          <td className="py-2.5 pr-3 whitespace-nowrap">{FRAME_KO[l.row.frame] || l.row.frame || ''}</td>
                          <td className="py-2.5 pr-3">
                            {l.sets.map((s) => (
                              <div key={s.no + s.role} className="leading-snug">
                                <span className="font-mono text-xs text-gray-700">{s.no}</span>
                                <span className="text-gray-500"> {shortErp(s.name)} {s.spec}</span>
                                <span className="text-gray-900"> ×{s.per}</span>
                              </div>
                            ))}
                            {l.notes.map((n) => (
                              <div key={n} className={`text-xs ${l.ok ? 'text-gray-500' : 'text-amber-700'}`}>
                                {note(n)}
                              </div>
                            ))}
                          </td>
                          <td className="py-2.5 pr-3 text-right tabular-nums">{l.sets.length ? won(l.unit) : '-'}</td>
                          <td className="py-2.5 pr-3 text-right whitespace-nowrap">{l.row.qty}</td>
                          <td className="py-2.5 text-right tabular-nums font-medium">{l.sets.length ? won(l.amount) : '-'}</td>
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
                  {result.missing.length > 0 && (
                    <div className="text-xs text-amber-700">
                      {tr('No standard cost (counted as 0)')}: {result.missing.map((no) => `${shortErp((data.parts[no] || [])[0]) || ''} ${(data.parts[no] || [])[1] || ''} (${no})`.trim()).join(', ')}
                    </div>
                  )}
                  {options}
                </>
              )}

              {tab === 'extras' && (
                <ExtrasTab data={data} extras={extras} setExtras={setExtras} tr={tr} table={pack.spareMode === 'line' ? null : result.spareTable} spareEdits={spareEdits} setSpareEdits={setSpareEdits} />
              )}

              {tab === 'check' && rows.length > 0 && (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="text-sm">
                      {tr('Packed')} <b>{packed}</b> / {tickRows.length} · {tr('Checked')} <b>{checked}</b> / {tickRows.length}
                      <div className="w-64 h-1.5 bg-gray-200 rounded mt-1 overflow-hidden">
                        <div className="h-full bg-green-600" style={{ width: `${tickRows.length ? (checked / tickRows.length) * 100 : 0}%` }} />
                      </div>
                    </div>
                    <div className="flex gap-2">
                      <button className="border text-sm rounded px-3 py-1.5" onClick={() => window.confirm(tr('Clear all ticks?')) && setPack({ ...pack, ticks: {} })}>
                        {tr('Clear ticks')}
                      </button>
                      {btn('check', 'Warehouse checklist (xlsx)', !items.length)}
                    </div>
                  </div>
                  {options}
                  {result.lines.map((l, i) => {
                    if (!l.parts.length) return null;
                    const L = l.letter;
                    const own = items.filter((b) => b.letter === L);
                    return (
                      <div key={lineKey(l.row)} className="border rounded">
                        <div className="px-3 py-2.5 bg-gray-50 text-sm font-semibold border-b flex flex-wrap items-center gap-y-1">
                          <span className="inline-flex items-center justify-center w-6 h-6 mr-2 rounded bg-gray-900 text-white text-xs">{L}</span>
                          {l.row.productId === 'extras' || l.row.productId === 'box' ? l.row.product : <>{rowName(l.row)} {l.row.width}×{l.row.depth}×{l.row.height} · {l.row.levels}{tr('L')} · {FRAME_KO[l.row.frame] || l.row.frame} × {l.row.qty}</>}
                          <span className="ml-2 font-normal text-gray-500">→ {own.map((b) => `${b.id} ${b.title}`).join(' · ')}</span>
                        </div>
                        <table className="w-full text-sm">
                          <thead className="text-gray-500 text-left">
                            <tr>
                              <th className="px-3 py-1">{tr('Box')}</th>
                              <th className="pr-2">{tr('Item no.')}</th>
                              <th className="pr-2">{tr('Part')}</th>
                              <th className="pr-2">{tr('Spec')}</th>
                              <th className="pr-2 text-right">{tr('Need')}</th>
                              <th className="pr-2 text-right">{tr('Spare')}</th>
                              <th className="pr-2 text-right">{tr('Issue')}</th>
                              <th className="pr-2 text-center">{tr('Packed')}</th>
                              <th className="pr-3 text-center">{tr('Checked')}</th>
                            </tr>
                          </thead>
                          <tbody>
                            {l.parts.map((p) => {
                              const k = `${L}|${p.no}`;
                              const done = ticks[`${k}|c`];
                              const inBox = own.filter((b) => b.contents.includes(p.no)).map((b) => b.id);
                              return (
                                <tr key={p.no} className={`border-t ${done ? 'bg-green-50 text-gray-500' : ''}`}>
                                  <td className="px-3 py-1.5 whitespace-nowrap">{inBox.join(', ')}</td>
                                  <td className="pr-2 font-mono text-xs">{p.no}</td>
                                  <td className="pr-2">
                                    {p.name}
                                    {p.for && <span className="text-gray-500"> · {p.for.join(', ')}{tr(' use')}</span>}
                                  </td>
                                  <td className="pr-2">{p.spec}</td>
                                  <td className="pr-2 text-right">{p.need}</td>
                                  <td className="pr-2 text-right">{p.spare || ''}</td>
                                  <td className="pr-2 text-right font-semibold">{p.qty}</td>
                                  <td className="pr-2 text-center">
                                    <input type="checkbox" checked={!!ticks[`${k}|p`]} onChange={() => tick(`${k}|p`)} />
                                  </td>
                                  <td className="pr-3 text-center">
                                    <input type="checkbox" checked={!!done} onChange={() => tick(`${k}|c`)} />
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    );
                  })}
                </>
              )}

              {tab === 'measure' && rows.length > 0 && (
                <>
                  <div className="flex items-start justify-between gap-3">
                    <div className="text-xs text-gray-500">
                      {tr('Estimates come from the ERP part weights and the High Point weighings. Enter what you measure: it replaces the estimate in the pallet plan and the CIPL.')}
                    </div>
                    {btn('check', 'Warehouse checklist (xlsx)', !items.length)}
                  </div>
                  <table className="text-sm">
                    <thead className="text-gray-500 text-left">
                      <tr>
                        <th className="pr-2">{tr('Box')}</th>
                        <th className="pr-2">{tr('Contents')}</th>
                        <th className="pr-3 text-right">{tr('Estimate')}</th>
                        <th className="pr-1">{tr('L cm')}</th>
                        <th className="pr-1">{tr('W cm')}</th>
                        <th className="pr-1">{tr('H cm')}</th>
                        <th>{tr('kg')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {items.map((b, i) => {
                        const m = pack.meas[b.id] || {};
                        const first = i === 0 || items[i - 1].letter !== b.letter;
                        return (
                          <React.Fragment key={b.id}>
                            {first && (
                              <tr className="border-t bg-gray-50">
                                <td className="py-1 pr-2 font-semibold">{b.letter}</td>
                                <td colSpan={6}>
                                  {b.label} × {b.line.row.qty}
                                </td>
                              </tr>
                            )}
                            <tr>
                              <td className="pr-2 pl-3">{b.id}</td>
                              <td className={`pr-2 ${b.fragile ? 'text-red-700' : 'text-gray-600'}`}>{b.title}</td>
                              <td className="pr-3 text-right text-gray-500 whitespace-nowrap">
                                {b.est.l}×{b.est.w}×{b.est.h} · {b.est.kg}kg
                              </td>
                              <td className="pr-1">{num(m.l, (v) => setMeas(b.id, 'l', v))}</td>
                              <td className="pr-1">{num(m.w, (v) => setMeas(b.id, 'w', v))}</td>
                              <td className="pr-1">{num(m.h, (v) => setMeas(b.id, 'h', v))}</td>
                              <td>{num(m.kg, (v) => setMeas(b.id, 'kg', v))}</td>
                            </tr>
                          </React.Fragment>
                        );
                      })}
                      <tr className="border-t">
                        <td className="py-1 pr-2 font-semibold">{tr('Pallet')}</td>
                        <td className="pr-2 text-xs text-gray-500" colSpan={2}>
                          {tr('Count')} {num(pack.pallet.count, (v) => setPallet('count', v), 'w-10')} · {tr('loaded size for the CIPL, kg is the empty pallet')}
                        </td>
                        <td className="pr-1">{num(pack.pallet.l, (v) => setPallet('l', v))}</td>
                        <td className="pr-1">{num(pack.pallet.w, (v) => setPallet('w', v))}</td>
                        <td className="pr-1">{num(pack.pallet.h, (v) => setPallet('h', v))}</td>
                        <td>{num(pack.pallet.kg, (v) => setPallet('kg', v))}</td>
                      </tr>
                    </tbody>
                  </table>
                  <div className="text-sm">
                    {tr('Boxes')} {items.length} · {tr('measured')} {totals.measured} · {tr('Net')} {totals.net} kg · {tr('Gross')} {totals.gross} kg
                  </div>
                </>
              )}

              {tab === 'plan' && rows.length > 0 && (
                <>
                  <div className="flex flex-wrap items-end gap-3 text-sm">
                    <label className="flex flex-col text-xs text-gray-500">
                      {tr('Pallet L cm')}
                      {num(pack.plan && pack.plan.l, (v) => setPlan('l', v), 'w-24', `${tr('auto')} ${plan.PL}`)}
                    </label>
                    <label className="flex flex-col text-xs text-gray-500">
                      {tr('Pallet W cm')}
                      {num(pack.plan && pack.plan.w, (v) => setPlan('w', v), 'w-24')}
                    </label>
                    <label className="flex flex-col text-xs text-gray-500">
                      {tr('Max height cm')}
                      {num(pack.plan && pack.plan.maxH, (v) => setPlan('maxH', v), 'w-24')}
                    </label>
                    <div className="text-sm ml-2">
                      {plan.layers.length}
                      {tr('F')} · {tr('height')} {plan.height} cm · {plan.kg} kg · {tr('centre of mass')} {plan.cog.x >= 0 ? '+' : ''}
                      {plan.cog.x} / {plan.cog.y >= 0 ? '+' : ''}
                      {plan.cog.y} cm
                    </div>
                  </div>
                  <div className="text-xs text-gray-500">
                    {tr('Heaviest and flattest at the bottom, drawer boxes last on top with nothing on them, each layer turned so the weight stays in the middle. Sizes are estimates until measured.')}
                  </div>
                  {plan.warnings.map((w) => (
                    <div key={w} className="text-sm text-amber-700">
                      ⚠ {w}
                    </div>
                  ))}
                  <div className="flex flex-wrap gap-6 items-start">
                    <PalletView plan={plan} tr={tr} />
                    <table className="text-sm">
                      <thead className="text-gray-500 text-left">
                        <tr>
                          <th className="pr-2">#</th>
                          <th className="pr-2">{tr('Layer')}</th>
                          <th className="pr-2">{tr('Box')}</th>
                          <th className="pr-2">{tr('Contents')}</th>
                          <th className="pr-2">{tr('Where')}</th>
                          <th className="text-right">kg</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(() => {
                          let k = 0;
                          return plan.layers.flatMap((ly, li) =>
                            ly.items.map((p) => (
                              <tr key={p.id} className="border-t">
                                <td className="pr-2">{++k}</td>
                                <td className="pr-2">{li + 1}</td>
                                <td className="pr-2 font-semibold">{p.id}</td>
                                <td className={`pr-2 ${p.fragile ? 'text-red-700' : ''}`}>{p.title}</td>
                                <td className="pr-2">{placeWords(p, plan.PL, plan.PW)}</td>
                                <td className="text-right">
                                  {p.kg}
                                  {p.measured ? '' : '*'}
                                </td>
                              </tr>
                            ))
                          );
                        })()}
                      </tbody>
                    </table>
                  </div>
                  <div className="text-xs text-gray-500">* {tr('estimate')}</div>
                </>
              )}

              {tab === 'docs' && rows.length > 0 && (
                <div className="grid md:grid-cols-2 gap-4">
                  <div className="border rounded p-3 flex flex-col gap-2">
                    <div className="text-sm font-semibold">{tr('Issue request (ERP upload)')}</div>
                    <div className="text-xs text-gray-500">
                      {result.parts.length} {tr('parts, one row each, in the ERP issue request columns')}
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      {field(tr('Issue type'), issue.issueType, (v) => setIssue({ ...issue, issueType: v }))}
                      {field(tr('Activity center'), issue.center, (v) => setIssue({ ...issue, center: v }))}
                    </div>
                    {field(tr('Note'), issue.note, (v) => setIssue({ ...issue, note: v }))}
                    {btn('issue', 'Issue request (xlsx)', !result.parts.length)}
                    <div className="border-t pt-2 mt-1">{btn('cost', 'Cost and BOM detail (xlsx)', false, false)}</div>
                  </div>
                  <div className="border rounded p-3 flex flex-col gap-2">
                    <div className="text-sm font-semibold">{tr('CIPL (exhibition shipping)')}</div>
                    <div className="text-xs text-gray-500">{tr('Value = standard cost ÷ exchange rate. Boxes, pallet size and weights come from Packing and measuring.')}</div>
                    <div className="grid grid-cols-3 gap-2">
                      {field(tr('KRW per US$'), opt.fx, (v) => setOpt('fx', v), { type: 'number', min: 1 })}
                      {field(tr('Boxes'), items.length, () => {}, { readOnly: true })}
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
                    {btn('cipl', 'CIPL (xlsx)', !rows.length)}
                  </div>
                </div>
              )}
              {err && <div className="text-sm text-red-600">{err}</div>}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
