import { resolveExtra, CONNECT_BRACKETS } from './extras.js';
// ERP BOM, standard cost and issue/shipping paperwork for the in-house team.
//
// The cost data never sits in this public code: public/data/hd.bin holds it
// encrypted (AES-256-GCM, key = PBKDF2-SHA256(team password, salt, 600000)).
// It is built in-house from the ERP BOM and the monthly standard cost file
// (tools kept off this repo) and only opens with the team password.
//
// Matching rules: the online sets are 2-level sets plus add-a-level packs
// (HOMEDANT HOUSE U channel, HOMEDANT 160), MAX 200 sets are full sets.

const ITER = 600000;
const DATA_URL = '/data/hd.bin';

// The password is typed once per computer. What stays in this browser is not
// the password but the key material made from it, stored as a non-extractable
// CryptoKey (IndexedDB): the browser can use it here, no script can read it.
const KEY_DB = 'hbs-erp';
function keyStore(mode, work) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(KEY_DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore('keys');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction('keys', mode);
      const req = work(tx.objectStore('keys'));
      tx.oncomplete = () => {
        db.close();
        resolve(req.result);
      };
      tx.onabort = tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    };
  });
}
// null when nothing is stored or the browser has no storage (private window)
const storedKey = () => Promise.resolve().then(() => keyStore('readonly', (s) => s.get('team'))).catch(() => null);
const storeKey = (key) => Promise.resolve().then(() => keyStore('readwrite', (s) => s.put(key, 'team'))).catch(() => null);
export const forgetErpKey = () => Promise.resolve().then(() => keyStore('readwrite', (s) => s.delete('team'))).catch(() => null);

// opens the data with the key kept on this computer; null when there is none
// or the password has changed since
export async function loadErpDataRemembered() {
  const base = await storedKey();
  if (!base) return null;
  try {
    return await openErpData(base);
  } catch (e) {
    if (e.code !== 'password') throw e;
    await forgetErpKey();
    return null;
  }
}

export async function loadErpData(password) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  const data = await openErpData(base);
  await storeKey(base);
  return data;
}

async function openErpData(base) {
  const res = await fetch(DATA_URL, { cache: 'no-cache' });
  if (!res.ok) throw new Error('data file missing');
  const buf = new Uint8Array(await res.arrayBuffer());
  if (String.fromCharCode(...buf.slice(0, 4)) !== 'HDB1') throw new Error('data file damaged');
  const salt = buf.slice(4, 20);
  const iv = buf.slice(20, 32);
  const key = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: ITER, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt']
  );
  let plain;
  try {
    plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, buf.slice(32));
  } catch (e) {
    const err = new Error('wrong password');
    err.code = 'password';
    throw err;
  }
  const stream = new Blob([plain]).stream().pipeThrough(new DecompressionStream('gzip'));
  const data = JSON.parse(await new Response(stream).text());
  data.byNameSpec = new Map();
  for (const [no, name, spec] of data.cat) {
    const k = `${name}|${spec}`;
    if (!data.byNameSpec.has(k)) data.byNameSpec.set(k, { no, name, spec });
  }
  data.costCache = new Map();
  return data;
}

// ---------------------------------------------------------------- matching
const hhCol = (c) => ({ white: 'W120B9', black: 'B120B9' })[c];
const spCol = (c) => ({ white: 'W160B9', black: 'B160B9' })[c];

function find(data, names, spec) {
  for (const n of names) {
    const hit = data.byNameSpec.get(`${n}|${spec}`);
    if (hit) return hit;
  }
  return null;
}

function parseOpts(s) {
  const o = {};
  String(s || '')
    .split(/\s+/)
    .filter(Boolean)
    .forEach((t) => {
      const i = t.indexOf('=');
      if (i < 0) o[t] = '1';
      else if (t.startsWith('addon=')) (o.addon = o.addon || []).push(t.slice(6));
      else o[t.slice(0, i)] = t.slice(i + 1);
    });
  return o;
}

// one product line -> ERP sets. Row fields as in the ERP product list (CSV).
export function matchRow(row, data) {
  const pid = row.productId;
  // spares taken along (saved with the layout): ERP sets and single parts
  if (pid === 'extras') {
    const all = (row.extras || []).map((e) => resolveExtra(e, data));
    const items = all.flatMap((r) => r.items);
    const notes = [...new Set(all.flatMap((r) => r.notes))];
    return { items, notes, ok: items.length > 0 };
  }
  const W = +row.width, D = +row.depth, H = +row.height, n = +row.levels;
  const col = row.frame;
  const opts = parseOpts(row.options);
  const items = [];
  const notes = [];
  const need = (item, k, role, what) => {
    if (item) {
      items.push({ ...item, per: k, role });
      return true;
    }
    notes.push(`${what}: ERP item not found`);
    return false;
  };
  const hh = ['hh_shelf', 'hh_pegboard', 'hh_slim', 'hh_corner', 'hh_garment', 'hh_drawer'].includes(pid);
  let c;
  if (hh) {
    c = hhCol(col);
    if (!c) return { items, notes: [`frame ${col}: no HOMEDANT HOUSE item`], ok: false };
    if (n < 2 && pid !== 'hh_drawer') return { items, notes: ['1 level: no online set (sets start at 2 levels)'], ok: false };
  }
  const addLevels = (names, spec, k, role, what) => k > 0 && need(find(data, names, spec), k, role, what);
  if (pid === 'hh_shelf') {
    if (need(find(data, [`온라인/H하우스/선반/${c}`, `온라인/H하우스/선반/분리기둥/${c}`], `${W}*${D}*${H}*2S`), 1, 'set', `shelf ${W}*${D}*${H}*2S`))
      addLevels([`온라인/H하우스/선반/단추가/${c}`], `${W}*${D}*1S`, n - 2, 'add level', `add level ${W}*${D}`);
  } else if (pid === 'hh_pegboard') {
    if (need(find(data, [`온라인/H하우스/선반/타공판/${c}`, `온라인/H하우스/선반/타공판/분리기둥/${c}`], `${W}*${D}*${H}*2S`), 1, 'set', `pegboard ${W}*${D}*${H}*2S`))
      addLevels([`온라인/H하우스/선반/타공판단추가/${c}`], `${W}*${D}*1S`, n - 2, 'add level', `pegboard add level ${W}*${D}`);
  } else if (pid === 'hh_slim') {
    // the ERP slim sets name the long side first
    if (need(find(data, [`온라인/H하우스/선반/틈새/${c}`, `온라인/H하우스/선반/틈새/분리기둥/${c}`], `${D}*${W}*${H}*2S`), 1, 'set', `slim ${D}*${W}*${H}*2S`))
      addLevels([`온라인/H하우스/선반/틈새단추가/${c}`], `${D}*${W}*1S`, n - 2, 'add level', `slim add level ${D}*${W}`);
  } else if (pid === 'hh_garment') {
    const bars = +(opts.hangers || 1);
    if (need(find(data, [`온라인/H하우스/행거/${c}`, `온라인/H하우스/행거/분리기둥/${c}`], `${W}*${D}*${H}*2S(H1)`), 1, 'set', `garment ${W}*${D}*${H}*2S(H1)`) && n > 2) {
      const hb = Math.min(bars - 1, n - 2);
      addLevels([`온라인/H하우스/행거/단추가/${c}`], `${W}*${D}*1S(H1)`, hb, 'add level (bar)', `hanger add level ${W}*${D}`);
      addLevels([`온라인/H하우스/선반/단추가/${c}`], `${W}*${D}*1S`, n - 2 - hb, 'add level', `add level ${W}*${D}`);
      notes.push('assumed: levels with a bar use the hanger add-a-level pack');
    }
  } else if (pid === 'hh_drawer') {
    need(find(data, [`온라인/H하우스/행거/철제서랍장전용/분리기둥/${c}`], `${W}*${D}*${H}*2S(H1)`), 1, 'set', `drawer rack ${W}*${D}*${H}`);
    const dr = +(opts.drawers || 3);
    if (dr === 3) need(find(data, [`온라인/H하우스/부품/3단 철제서랍장/${col === 'white' ? 'W' : 'B'}120B6`], '735*505*580'), 1, 'drawers', '3-drawer unit');
    else notes.push(`${dr}-drawer unit: no ERP item`);
  } else if (pid === 'hh_corner') {
    if (need(find(data, [`온라인/H하우스/행거/코너형/분리기둥/${c}`], `${W}*${W}*${H}*2S(H2)`), 1, 'set', `corner ${W}*${W}*${H}`))
      addLevels([`온라인/H하우스/행거/단추가/코너형/${c}`], `${W}*${W}*1S(H2)`, n - 2, 'add level', `corner add level ${W}*${W}`);
  } else if (pid === 'hh_bridge') {
    // one level between two shelves: the add-a-level pack of that size
    c = hhCol(col);
    need(c && find(data, [`온라인/H하우스/선반/단추가/${c}`], `${W}*${D}*1S`), 1, 'add level', `add level ${W}*${D}`);
    // hung on 4 corner connecting brackets, 2 left and 2 right
    const cb = CONNECT_BRACKETS[col === 'black' ? 'black' : 'white'];
    cb.forEach(([no, name, spec]) => items.push({ no, name, spec, per: 2, role: 'part' }));
    notes.push('connecting brackets: corner connecting brackets, half left and half right');
  } else if (pid === 'hh_trolley') {
    c = hhCol(col);
    need(c && find(data, [`온라인/H하우스/선반/트롤리/${c}`], `${W}*${D}*${H}*${n}S`), 1, 'set', `trolley ${W}*${D}*${H}*${n}S`);
  } else if (pid === 'hh_open') {
    c = hhCol(col);
    need(c && find(data, [`온라인/H하우스/선반/하단오픈형/${c}`, `온라인/H하우스/선반/하단오픈형/분리기둥/${c}`], `${W}*${D}*${H}*2.5S`), 1, 'set', `open base ${W}*${D}*${H}*2.5S`);
    if (n !== 3) notes.push('open-base sets come as 2.5 levels only');
  } else if (pid === 'hh_cabinet') {
    const cc = { white: 'W120B6', black: 'B120B6' }[col];
    need(cc && find(data, [`수출(인덱스리빙몰/태국)/H하우스/3단 1행거/도어형추가/${cc}`], `${W}*${D}*${H}*3S`), 1, 'set', `cabinet ${W}*${D}*${H}*3S`);
    notes.push('export item H1H611 (no online item)');
  } else if (pid === 'sp_shelf' || pid === 'sp_garment' || pid === 'sp_open') {
    c = spCol(col);
    if (!c) return { items, notes: [`frame ${col}: no HOMEDANT online item`], ok: false };
    if (pid === 'sp_shelf') {
      if (need(find(data, [`온라인/스피드랙/선반/${c}`, `온라인/스피드랙/선반/분리기둥/${c}`], `${W}*${D}*${H}*2S`), 1, 'set', `HOMEDANT shelf ${W}*${D}*${H}*2S`))
        addLevels([`온라인/스피드랙/선반/단추가/${c}`], `${W}*${D}*1S`, n - 2, 'add level', `HOMEDANT add level ${W}*${D}`);
    } else if (pid === 'sp_garment') {
      const bars = +(opts.hangers || 1);
      const full = find(data, [`온라인/스피드랙/행거/${c}`, `온라인/스피드랙/행거/분리기둥/${c}`], `${W}*${D}*${H}*${n}S(H${bars})`);
      if (full) items.push({ ...full, per: 1, role: 'set' });
      else if (need(find(data, [`온라인/스피드랙/행거/${c}`, `온라인/스피드랙/행거/분리기둥/${c}`], `${W}*${D}*${H}*2S(H1)`), 1, 'set', `HOMEDANT garment ${W}*${D}*${H}`) && n > 2) {
        const hb = Math.min(bars - 1, n - 2);
        addLevels([`온라인/스피드랙/행거/단추가/${c}`], `${W}*${D}*1S(H1)`, hb, 'add level (bar)', 'HOMEDANT hanger add level');
        addLevels([`온라인/스피드랙/선반/단추가/${c}`], `${W}*${D}*1S`, n - 2 - hb, 'add level', 'HOMEDANT add level');
        notes.push('assumed: levels with a bar use the hanger add-a-level pack');
      }
    } else {
      need(find(data, [`온라인/스피드랙/선반/하단오픈형/${c}`, `온라인/스피드랙/선반/하단오픈형/분리기둥/${c}`], `${W}*${D}*${H}*2.5S`), 1, 'set', `HOMEDANT open base ${W}*${D}*${H}`);
      if (n !== 3) notes.push('open-base sets come as 2.5 levels only');
    }
  } else if (pid === 'lr_shelf') {
    // black has a US export item only; found here once the data file holds it
    const names = { white: ['온라인/경량랙/선반/MAX200/W'], silver: ['온라인/아연도금랙/선반/MAX실버/N'], black: ['수출(온라인/미국)/경량랙/선반/분리기둥/MAX200/B'] }[col];
    if (!names) return { items, notes: [`MAX 200 ${col}: no online item (online is white and silver)`], ok: false };
    const hit = find(data, names, `${W}*${D}*${H}*${n}S`);
    if (!hit && col === 'black') return { items, notes: ['MAX 200 black: not in the app data, paste its ERP BOM'], ok: false };
    need(hit, 1, 'set', `MAX 200 ${W}*${D}*${H}*${n}S`);
  } else {
    return { items, notes: ['no matching rule (no online item)'], ok: false };
  }
  if (opts.addon) notes.push('add-ons are not in the item');
  // a mesh board on the side: the board and its clear brackets (ERP item
  // master: 공용/부속/메쉬보드/W|B, 홈던트/부속/메쉬보드브라켓/N)
  if (opts.meshBoard) {
    const [size, color, , , pcs] = opts.meshBoard.split(':');
    const [mw, mh] = size.split('x').map(Number);
    const k = parseInt(pcs, 10) || 1;
    const c2 = color === 'black' ? 'B' : 'W';
    const spec = `${Math.max(mw, mh)}*${Math.min(mw, mh)}`;
    const no = { '800*400': `3S56${c2}800400`, '600*500': `3S56${c2}500600`, '400*300': `3S56${c2}300400` }[spec];
    if (no) {
      items.push({ no, name: `공용/부속/메쉬보드/${c2}`, spec: no.endsWith('500600') ? '500*600' : no.endsWith('300400') ? '300*400' : '800*400', per: k, role: 'part' });
      items.push({ no: '3S56T110021', name: '홈던트/부속/메쉬보드브라켓/N', spec: '투명', per: 4 * k, role: 'part' });
      notes.push('mesh board: 4 brackets per board (assumed)');
    } else notes.push(`mesh board ${size}: ERP item not found`);
  }
  const ok = items.length > 0 && !notes.some((s) => s.endsWith('not found') || s.includes('no ERP item'));
  return { items, notes, ok };
}

// ---------------------------------------------------------------- cost
// a part's standard cost; a semi-product without one adds up its own BOM
export function unitCost(data, no, depth = 0) {
  if (data.costCache.has(no)) return data.costCache.get(no);
  const part = data.parts[no];
  let c = part ? part[3] : null;
  if ((c === null || c === undefined) && depth < 3 && data.bom[no]) {
    let sum = 0, any = false;
    for (const [sub, q] of data.bom[no]) {
      const sc = unitCost(data, sub, depth + 1);
      if (sc !== null && sc !== undefined) any = true;
      sum += (sc || 0) * q;
    }
    c = any ? Math.round(sum * 10) / 10 : null;
  }
  data.costCache.set(no, c ?? null);
  return c ?? null;
}

export function setCost(data, no) {
  const kids = data.bom[no];
  if (!kids) return { cost: null, missing: [no] };
  let sum = 0;
  const missing = [];
  for (const [sub, q] of kids) {
    const c = unitCost(data, sub);
    if (c === null) missing.push(sub);
    sum += (c || 0) * q;
  }
  return { cost: Math.round(sum), missing };
}

// packing consumables of the online sets (foam sheets, pads, tags, box
// stickers): the exhibition kits are packed by the warehouse, not in them
export const isConsumable = (name) => /^\[소모품\]/.test(name || '');
// spare parts go with every part line, but not with the tool
const noSpare = (name) => /망치/.test(name || '');
// what one item is made of: a set's BOM, or a single part itself
export const bomOf = (data, it) => (it.bom ? it.bom.map(([no, , , q]) => [no, q]) : it.role === 'part' ? [[it.no, 1]] : data.bom[it.no]);
// how a line is named on lists and boxes
export const FRAME_KO = { white: '화이트', black: '블랙', silver: '실버' };
export const rowName = (r) => r.label || r.product;
export const rowLabel = (r) => (r.productId === 'extras' ? r.product : `${rowName(r)} ${r.width}×${r.depth}×${r.height} ${r.levels}단 ${FRAME_KO[r.frame] || r.frame}`);
const partInfo = (data, no) => data.parts[no] || [no, '', 'EA', null, 0];
const byName = (a, b) => a.name.localeCompare(b.name, 'ko') || a.spec.localeCompare(b.spec, 'ko', { numeric: true });

// Spares for the whole booth, one pool per part (not per product), packed
// apart in the SPARE boxes. Rule agreed with Dennis for NHS 2027
// (2026-12-30), by why a spare is needed:
//   breaks easily: 9T boards 2 per size; 6T boards, covers, door panels 1;
//     two drawers' parts for the drawer unit
//   a product can't stand without it: posts, beams, hanger rods, rails and
//     casters 1 per kind
//   gets lost: small parts 10% of what the booth uses, 2 to 10 per kind
//   none: tools, mesh boards, handle bars, MAX 200
const SPARE_RULE_NOTE = 'spares: 9T boards 2, thin boards 1, two drawers, posts, beams, rods, rails and casters 1, small parts 10% (2 to 10), none for tools, mesh boards and MAX 200';
const SPARE_DRAWERS = 2;
const smallSpare = (need) => Math.min(10, Math.max(2, Math.ceil(need * 0.1 - 1e-9)));
const SMALL = /안전좌|브라켓|볼트|너트|후크|핀|캡|클립|와셔|나사|스크류|손잡이|가드|고무/;
function ruleSpare(info, need) {
  const [name, , , , kg] = info;
  if (noSpare(name) || /바퀴브라켓/.test(name)) return 0; // brackets come with the spare caster set
  if (/바퀴/.test(name)) return 1;
  if (/^공용\/9T\/합판/.test(name) && !/도어|커버/.test(name)) return 2;
  if (/합판/.test(name)) return 1;
  if (/타공/.test(name)) return 1;
  if (/브라켓|클립|안전좌|볼트|너트|후크|핀\b|캡|와셔|나사|손잡이|가드/.test(name) && !/서랍장\(/.test(name)) return smallSpare(need);
  if (/기둥|받침/.test(name)) return 1;
  if (/메쉬보드\/|핸들바|서랍장\(/.test(name)) return 0;
  if (/봉|레일/.test(name)) return 1;
  return SMALL.test(name) || (kg || 0) < 0.1 ? smallSpare(need) : 0;
}

// A product the data file has no item for can carry its own ERP BOM, pasted
// in by the team. It is saved with the layout (booth.customBoms), never in
// this public code. One piece of the product:
//   { no, name, spec, kg, parts: [[no, name, spec, count], ...] }
export const productKey = (row) => [row.productId, row.width, row.depth, row.height, row.levels, row.frame].join('|');

// pasted text -> that BOM. One line per part: item no., name, spec, count.
// An optional first line gives the set: 세트, item no., name, spec, kg.
// Columns are split by tabs or |. Throws with the line number on a bad line.
export function parseBom(text) {
  const out = { no: '', name: '', spec: '', kg: 0, parts: [] };
  const bad = (i) => {
    const e = new Error(`line ${i + 1}`);
    e.line = i + 1;
    return e;
  };
  String(text || '').split(/\r?\n/).forEach((raw, i) => {
    if (!raw.trim() || /^\s*```/.test(raw)) return;
    const c = raw.split(/\t|\|/).map((s) => s.trim());
    if (/^(세트|set)$/i.test(c[0])) {
      Object.assign(out, { no: c[1] || '', name: c[2] || '', spec: c[3] || '', kg: Math.max(0, parseFloat(c[4]) || 0) });
      return;
    }
    if (/^(품번|item)/i.test(c[0])) return; // a heading row
    const q = Number(c[3]);
    if (c.length < 4 || !/^[0-9A-Z][0-9A-Z-]{5,}$/i.test(c[0]) || !c[1] || !(q > 0)) throw bad(i);
    const same = out.parts.find((p) => p[0] === c[0]);
    if (same) same[3] += q;
    else out.parts.push([c[0], c[1], c[2], q]);
  });
  if (!out.parts.length) throw bad(0);
  return out;
}
function customMatch(b) {
  return { items: [{ no: b.no, name: b.name, spec: b.spec, per: 1, role: 'set', bom: b.parts }], notes: [`pasted ERP BOM ${b.no}`.trim()], ok: true, kg: b.kg };
}

// rows -> lines with sets, cost, weight and parts, plus the parts to issue.
// opt.excludeConsumables leaves packing consumables out of parts and cost.
// opt.spareMode 'rule' (default): booth-wide spares by the rule above, in a
// separate SPARE line; 'line': opt.spares extra pieces on every part line.
// opt.needEdits { lineKey: { itemNo: count } }: product counts set by hand
// (two hammers for the whole booth...). Each line keeps `view`, every part
// of the product with its ERP count (base); `parts` is what really ships.
export function computeBom(rows, data, opt = {}) {
  const excl = opt.excludeConsumables !== false;
  const byRule = opt.spareMode !== 'line';
  const spares = byRule ? 0 : Math.max(0, Math.round(opt.spares || 0));
  const needEdits = opt.needEdits || {};
  const lines = [];
  const parts = new Map();
  const missing = new Set();
  let total = 0;
  // a single part picked as a spare may be outside the app's part list:
  // use the name and spec saved with it
  const info0 = (no) => data.parts[no] || named.get(no) || partInfo(data, no);
  const named = new Map();
  rows.forEach((row, i) => {
    let m = matchRow(row, data);
    const own1 = m.ok || row.productId === 'extras' ? null : (opt.customBoms || {})[productKey(row)];
    if (own1) {
      m = customMatch(own1);
      own1.parts.forEach(([no, name, spec]) => !data.parts[no] && named.set(no, [name, spec || '', 'EA', null, 0]));
    }
    m.items.forEach((it) => it.role === 'part' && !data.parts[it.no] && it.name && named.set(it.no, [it.name, it.spec || '', 'EA', null, 0]));
    let unit = 0;
    let weight = 0;
    const own = new Map(); // this line's parts for one unit
    const fragile = new Set(); // parts of a drawer unit (packed apart, on top)
    const sets = m.items.map((it) => {
      let cost = 0;
      (bomOf(data, it) || []).forEach(([sub, q]) => {
        const info = info0(sub);
        if (excl && isConsumable(info[0]) && it.role !== 'part') return;
        const c = unitCost(data, sub);
        if (c === null) missing.add(sub);
        cost += (c || 0) * q;
        weight += (info[4] || 0) * q * it.per;
        own.set(sub, (own.get(sub) || 0) + q * it.per);
        if (it.role === 'drawers') fragile.add(sub);
      });
      unit += cost * it.per;
      return { ...it, cost: bomOf(data, it) ? Math.round(cost) : null };
    });
    unit = Math.round(unit);
    if (m.kg) weight = m.kg;
    total += unit * row.qty;
    const lineParts = [...own.entries()]
      .map(([no, q]) => {
        const info = info0(no);
        const n = Math.ceil(q * row.qty - 1e-9);
        // the spares line is all spare; other lines get the per-line spares
        const base = row.productId === 'extras' ? 0 : n;
        const need = row.productId === 'extras' ? 0 : editedCount((needEdits[lineKey(row)] || {})[no], n);
        const spare = row.productId === 'extras' ? n : need > 0 && !noSpare(info[0]) ? spares : 0;
        return { no, name: info[0], spec: info[1], unit: info[2], base, need, spare, qty: need + spare, weight: info[4] || 0, fragile: fragile.has(no) };
      })
      .sort(byName);
    lines.push({ line: i + 1, row, sets, notes: m.notes, ok: m.ok, setKg: m.kg || 0, custom: !!own1, unit, amount: unit * row.qty, weight, view: row.productId === 'extras' ? [] : lineParts, parts: lineParts.filter((p) => p.qty > 0) });
  });
  // box letters: products A, B, C...; the spares S
  let k = 0;
  lines.forEach((l) => (l.letter = l.row.productId === 'extras' ? 'S' : l.row.mark || boxLetter(k++)));
  const spareTable = [];
  if (byRule) {
    // what the booth uses, part by part, and which products use it
    const use = new Map();
    lines.forEach((l) => {
      if (l.row.productId === 'extras' || /^lr_/.test(l.row.productId)) return;
      const drawers = +(parseOpts(l.row.options).drawers || 3);
      l.view.forEach((p) => {
        const u = use.get(p.no) || { need: 0, letters: [], drawer: 0 };
        u.need += p.need;
        // a drawer unit's part: what one drawer takes
        if (p.fragile) u.drawer = Math.max(u.drawer, Math.ceil(p.base / Math.max(1, l.row.qty) / drawers - 1e-9));
        if (p.need > 0 && !u.letters.includes(l.letter)) u.letters.push(l.letter);
        use.set(p.no, u);
      });
    });
    let spareLine = lines.find((l) => l.row.productId === 'extras');
    if (!spareLine) {
      spareLine = { line: lines.length + 1, letter: 'S', row: { productId: 'extras', product: '여분 (출고만, 부스에 설치 안 함)', qty: 1, line: ['spares'] }, sets: [], notes: [], ok: true, unit: 0, amount: 0, weight: 0, view: [], parts: [] };
      lines.push(spareLine);
    }
    // opt.spareEdits: counts set by hand for this layout, over the rule
    const edits = opt.spareEdits || {};
    use.forEach((u, no) => {
      const info = info0(no);
      // a part taken off every product needs no spare unless one is typed in
      const rule = !u.need ? 0 : u.drawer ? u.drawer * SPARE_DRAWERS : ruleSpare(info, u.need);
      const n = editedCount(edits[no], rule);
      spareTable.push({ no, name: info[0], spec: info[1], for: u.letters, rule, qty: n, edited: n !== rule });
      if (!n) return;
      let p = spareLine.parts.find((x) => x.no === no);
      if (p && p.fromExtras === undefined) p.fromExtras = p.spare;
      if (!p) {
        p = { no, name: info[0], spec: info[1], unit: info[2], need: 0, spare: 0, qty: 0, weight: info[4] || 0, fragile: false };
        spareLine.parts.push(p);
      }
      p.fromExtras = p.fromExtras || 0;
      p.spare += n;
      p.qty += n;
      p.rule = n;
      p.for = u.letters;
      spareLine.weight += (info[4] || 0) * n;
    });
    spareLine.parts.forEach((p) => p.fromExtras === undefined && (p.fromExtras = p.rule ? 0 : p.spare));
    spareLine.parts.sort(byName);
    if (!spareLine.parts.length) lines.splice(lines.indexOf(spareLine), 1);
    else spareLine.notes = [...spareLine.notes, SPARE_RULE_NOTE];
  }
  lines.forEach((l) =>
    l.parts.forEach((p) => {
      const t = parts.get(p.no) || { no: p.no, name: p.name, spec: p.spec, unit: p.unit, need: 0, spare: 0, qty: 0 };
      t.need += p.need;
      t.spare += p.spare;
      t.qty += p.qty;
      parts.set(p.no, t);
    })
  );
  const partList = [...parts.values()]
    .map((p) => {
      const c = unitCost(data, p.no);
      return { ...p, cost: c, amount: c === null ? null : c * p.qty };
    })
    .sort(byName);
  spareTable.sort(byName);
  // for the panel: every part the products use, also the ones set to 0,
  // with the ERP count next to the count that ships
  const all = new Map(partList.map((p) => [p.no, { ...p, base: 0 }]));
  lines.forEach((l) =>
    l.view.forEach((p) => {
      const t = all.get(p.no) || { no: p.no, name: p.name, spec: p.spec, unit: p.unit, need: 0, spare: 0, qty: 0, base: 0 };
      t.base += p.base;
      all.set(p.no, t);
    })
  );
  const allParts = [...all.values()].sort(byName);
  return { lines, parts: partList, allParts, total, missing: [...missing], spareTable };
}

// a count typed in by hand, or the given one when there is none
function editedCount(v, base) {
  return v !== '' && v !== null && v !== undefined && Number.isFinite(+v) ? Math.max(0, Math.round(+v)) : base;
}

// one product line's count of a part; back to the ERP count drops the edit
export function setNeed(needEdits, key, no, value, base) {
  const line = { ...(needEdits[key] || {}) };
  if (value === '' || +value === base) delete line[no];
  else line[no] = Math.max(0, Math.round(+value));
  const next = { ...needEdits, [key]: line };
  if (!Object.keys(line).length) delete next[key];
  return next;
}

// a part's count for the whole booth: the first products in drawing order
// keep theirs until the count is used up, the rest go to 0
export function setNeedTotal(needEdits, result, no, value) {
  const users = result.lines.map((l) => ({ key: lineKey(l.row), p: l.view.find((x) => x.no === no) })).filter((u) => u.p);
  let left = value === '' ? Infinity : Math.max(0, Math.round(+value));
  let next = needEdits;
  const over = left - users.reduce((s, u) => s + u.p.base, 0);
  users.forEach((u, i) => {
    const n = Math.min(u.p.base, left) + (i === 0 && over > 0 && over < Infinity ? over : 0);
    left -= Math.min(u.p.base, left);
    next = setNeed(next, u.key, no, n, u.p.base);
  });
  return next;
}

// ---------------------------------------------------------------- packing
// How an exhibition kit is packed (High Point 2026-10): each product's steel
// in one box, its boards as a bundle, the drawer unit apart. Box sizes and
// weights below are estimates until they are measured; the board weight per
// m2 comes from the High Point weighings (1200x450 9T: about 2.9 kg).
export const boxLetter = (i) => (i < 26 ? String.fromCharCode(65 + i) : `${String.fromCharCode(64 + Math.floor(i / 26))}${String.fromCharCode(65 + (i % 26))}`);
export const lineKey = (row) => row.line.join('|');
const BOARD_KG_M2 = { 9: 5.3, 6: 3.6, 12: 7.1 };
const STEEL_BOX_KG = 30;
const BOARD_BUNDLE_KG = 25;
const isBoard = (p) => /합판/.test(p.name) && /^\d+\*\d+\*\d+T/i.test(p.spec);
const boardDims = (p) => {
  const m = /^(\d+)\*(\d+)\*(\d+)T/i.exec(p.spec);
  return { l: +m[1], w: +m[2], t: +m[3] };
};
const LONG = /기둥|받침|보강대|행거봉|핸들바/;
const partLen = (p) => (LONG.test(p.name) ? parseInt(p.spec, 10) || 0 : 0);
// ERP weights miss some small parts: a rough figure so the box is not too light
function partKg(p) {
  if (p.weight > 0) return p.weight * 1.08;
  if (/행거봉/.test(p.name)) return (parseInt(p.spec, 10) || 800) * 0.00075;
  if (/안전좌|클립|후크|볼트|너트|리벳/.test(p.name)) return 0.02;
  return 0.05;
}
const r1 = (v) => Math.round(v * 10) / 10;

// the boxes and bundles of the shipment, with estimates; meas overrides them
export function packingItems(result, meas = {}) {
  const items = [];
  result.lines.forEach((l, i) => {
    if (!l.parts.length) return;
    const L = l.letter || boxLetter(i);
    const r = l.row;
    const label = rowLabel(r);
    const add = (kind, est, title, contents) => {
      const id = `${L}-${items.filter((x) => x.letter === L).length + 1}`;
      const m = meas[id] || {};
      const pick = (k) => (+m[k] > 0 ? +m[k] : est[k]);
      const spare = r.productId === 'extras';
      items.push({ id, letter: L, line: l, kind, title: spare ? `SPARE ${title}` : title, label, contents, est, l: pick('l'), w: pick('w'), h: pick('h'), kg: pick('kg'), measured: +m.kg > 0, fragile: kind === 'drawer', spare });
    };
    const steel = l.parts.filter((p) => !p.fragile && !isBoard(p));
    const boards = l.parts.filter((p) => !p.fragile && isBoard(p));
    const drawer = l.parts.filter((p) => p.fragile);
    // steel and small parts
    // a pasted BOM has the set's weight, not each part's
    const sKg = l.setKg ? l.setKg * r.qty : steel.reduce((s, p) => s + partKg(p) * p.qty, 0);
    if (steel.length) {
      const n = Math.max(1, Math.ceil(sKg / STEEL_BOX_KG));
      const len = Math.max(60, ...steel.map(partLen)) / 10 + 5;
      for (let k = 0; k < n; k++) {
        const kg = sKg / n;
        add('steel', { l: Math.round(len), w: 25, h: Math.round(Math.min(30, Math.max(8, 6 + kg * 0.6))), kg: r1(kg) }, '프레임·부품', steel.map((p) => p.no));
      }
    }
    // spare boards: all sizes together, largest at the bottom, in bundles
    // of up to 25 kg (a handful of each size, not a bundle per size)
    if (r.productId === 'extras' && boards.length) {
      const pieces = boards
        .flatMap((p) => Array.from({ length: p.qty }, () => ({ p, d: boardDims(p) })))
        .sort((a, b) => b.d.l * b.d.w - a.d.l * a.d.w);
      let cur = [];
      const flush = () => {
        if (!cur.length) return;
        const kg = cur.reduce((t, x) => t + (x.d.l / 1000) * (x.d.w / 1000) * (BOARD_KG_M2[x.d.t] || 5.3), 0);
        const l = Math.max(...cur.map((x) => Math.max(x.d.l, x.d.w))), w = Math.max(...cur.map((x) => Math.min(x.d.l, x.d.w)));
        const h = cur.reduce((t, x) => t + x.d.t, 0);
        add('boards', { l: Math.round(l / 10 + 3), w: Math.round(w / 10 + 3), h: Math.round(h / 10 + 3), kg: r1(kg) }, `합판 여분 ${cur.length}장`, [...new Set(cur.map((x) => x.p.no))]);
        cur = [];
      };
      let kg = 0;
      pieces.forEach((x) => {
        const e = (x.d.l / 1000) * (x.d.w / 1000) * (BOARD_KG_M2[x.d.t] || 5.3);
        if (cur.length && kg + e > BOARD_BUNDLE_KG) {
          flush();
          kg = 0;
        }
        cur.push(x);
        kg += e;
      });
      flush();
    } else boards.forEach((p) => {
      const d = boardDims(p);
      const each = (d.l / 1000) * (d.w / 1000) * (BOARD_KG_M2[d.t] || 5.3);
      const per = Math.max(1, Math.floor(BOARD_BUNDLE_KG / each));
      for (let left = p.qty; left > 0; left -= per) {
        const n = Math.min(per, left);
        add('boards', { l: Math.round(d.l / 10 + 3), w: Math.round(d.w / 10 + 3), h: Math.round((n * d.t) / 10 + 3), kg: r1(n * each) }, `합판 ${d.l}×${d.w}×${d.t}T ×${n}`, [p.no]);
      }
    });
    // the drawer units: their own box, light and easily dented
    if (drawer.length) {
      const units = Math.max(1, r.qty);
      const dKg = drawer.reduce((s, p) => s + (isBoard(p) ? (() => { const d = boardDims(p); return (d.l / 1000) * (d.w / 1000) * (BOARD_KG_M2[d.t] || 3.6); })() : partKg(p)) * p.qty, 0);
      for (let k = 0; k < units; k++) add('drawer', { l: 80, w: 55, h: 25, kg: r1(dKg / units) }, '서랍 (파손 주의)', drawer.map((p) => p.no));
    }
  });
  return items;
}

export function packingTotals(items, pallet = {}) {
  const net = items.reduce((s, b) => s + (b.kg || 0), 0);
  const gross = net + (+pallet.kg || 0) * (+pallet.count || 1);
  return { net: Math.round(net * 100) / 100, gross: Math.round(gross * 100) / 100, measured: items.filter((b) => b.measured).length, boxes: items.length };
}

// Pallet plan: heavy and flat at the bottom, drawer boxes last on top, each
// layer laid out in rows and mirrored so the centre of mass stays central.
export function planPallet(items, opt = {}) {
  // on top, nothing over them: the drawer boxes (fragile) and the SPARE
  // boxes (opened only when something is missing or broken, so never
  // buried). In the top layer the spares go to the front.
  const top = (b) => !!(b.fragile || b.spare);
  const rest = items
    .map((b) => ({ ...b, L: Math.max(b.l, b.w), W: Math.min(b.l, b.w), top: top(b) }))
    .sort((a, b) => a.top - b.top || (a.top && b.top ? !!b.spare - !!a.spare : 0) || b.kg - a.kg || b.L * b.W - a.L * a.W);
  // pallet size: as set, or (blank) long enough for the longest box
  const longest = Math.max(0, ...rest.map((b) => b.L));
  const PL = +opt.l || Math.max(150, Math.ceil(longest / 10) * 10);
  const PW = +opt.w || 100;
  const maxH = +opt.maxH || 150;
  const base = 15;
  const layers = [];
  const warnings = [];
  let pool = rest;
  while (pool.length) {
    const fragileOnly = pool.every((b) => b.top);
    const cand = pool.filter((b) => b.top === fragileOnly);
    const placed = [];
    let x = 0, y = 0, rowD = 0;
    for (const b of cand) {
      let L = b.L, W = b.W;
      if (L > PL && L <= PW) [L, W] = [W, L];
      if (x > 0 && x + L > PL) {
        y += rowD;
        x = 0;
        rowD = 0;
      }
      if (y + W > PW + 1e-6 && placed.length) continue;
      placed.push({ ...b, x, y, dx: L, dy: W });
      x += L;
      rowD = Math.max(rowD, W);
    }
    if (!placed.length) break;
    const ids = new Set(placed.map((p) => p.id));
    pool = pool.filter((b) => !ids.has(b.id));
    // centre the layer on the pallet
    const bx = Math.max(...placed.map((p) => p.x + p.dx));
    const by = Math.max(...placed.map((p) => p.y + p.dy));
    const ox = (PL - bx) / 2, oy = (PW - by) / 2;
    placed.forEach((p) => {
      p.x += ox;
      p.y += oy;
    });
    layers.push({ items: placed, h: Math.max(...placed.map((p) => p.h)), kg: placed.reduce((s, p) => s + p.kg, 0), fragile: fragileOnly });
  }
  // mirror each layer to keep the running centre of mass on the middle
  let mx = 0, my = 0, mkg = 0;
  layers.forEach((ly) => {
    let best = null;
    // a top layer is filled spares first from the back: turn it so the
    // spares face the front
    // a drawer layer over spares sits at the back, off the spares' front
    const li = layers.indexOf(ly);
    const overSpares = ly.fragile && !ly.items.some((p) => p.spare) && li > 0 && layers[li - 1].items.some((p) => p.spare);
    if (overSpares) ly.items.forEach((p) => (p.y -= Math.min(...ly.items.map((q) => q.y))));
    const turns = ly.fragile && ly.items.some((p) => p.spare) ? [[0, 1], [1, 1]] : overSpares ? [[0, 0], [1, 0]] : [[0, 0], [1, 0], [0, 1], [1, 1]];
    for (const [fx, fy] of turns) {
      let sx = mx, sy = my;
      ly.items.forEach((p) => {
        const cx = fx ? PL - (p.x + p.dx / 2) : p.x + p.dx / 2;
        const cy = fy ? PW - (p.y + p.dy / 2) : p.y + p.dy / 2;
        sx += cx * p.kg;
        sy += cy * p.kg;
      });
      const k = mkg + ly.kg;
      const off = Math.hypot(sx / k - PL / 2, sy / k - PW / 2);
      if (!best || off < best.off - 1e-9) best = { fx, fy, off, sx, sy };
    }
    ly.items.forEach((p) => {
      if (best.fx) p.x = PL - p.x - p.dx;
      if (best.fy) p.y = PW - p.y - p.dy;
    });
    mx = best.sx;
    my = best.sy;
    mkg += ly.kg;
  });
  let z = base;
  layers.forEach((ly) => {
    ly.z = z;
    z += ly.h;
  });
  const kg = mkg;
  const cog = kg ? { x: Math.round((mx / kg - PL / 2) * 10) / 10, y: Math.round((my / kg - PW / 2) * 10) / 10 } : { x: 0, y: 0 };
  const height = Math.round(z);
  if (height > maxH) warnings.push(`높이 ${height}cm: 최대 ${maxH}cm 를 넘어요. 팔레트를 하나 더 쓰거나 박스를 줄여야 해요.`);
  layers.forEach((ly, i) => {
    ly.items.forEach((p) => {
      if (p.x < -0.5 || p.y < -0.5 || p.x + p.dx > PL + 0.5 || p.y + p.dy > PW + 0.5) {
        const out = Math.round(Math.max(p.dx - PL, p.dy - PW, 0));
        warnings.push(`${p.id}: 팔레트 밖으로 ${out ? `${out}cm` : '살짝'} 나와요.`);
      }
    });
    if (i > 0 && !ly.fragile && ly.kg > layers[i - 1].kg * 1.25 && ly.kg - layers[i - 1].kg > 8) warnings.push(`${i + 1}층이 아래층보다 무거워요 (${Math.round(ly.kg)}kg > ${Math.round(layers[i - 1].kg)}kg).`);
  });
  if (Math.abs(cog.x) > PL * 0.05 || Math.abs(cog.y) > PW * 0.05) warnings.push(`무게중심이 가운데서 ${cog.x}cm, ${cog.y}cm 벗어나요.`);
  layers.forEach((ly, i) => {
    if (i > 0 && ly.fragile && !ly.items.some((p) => p.spare) && layers[i - 1].items.some((p) => p.spare))
      warnings.push(`${ly.items.map((p) => p.id).join(', ')} (서랍)이 SPARE 박스 위 뒤쪽에 올라가요. 여분을 꺼낼 땐 이 박스만 내리면 돼요.`);
  });
  return { PL, PW, maxH, base, layers, kg: Math.round(kg * 10) / 10, height, cog, warnings, missing: pool.map((b) => b.id) };
}

// where a box sits, in words for the warehouse
export function placeWords(p, PL, PW) {
  const cx = p.x + p.dx / 2, cy = p.y + p.dy / 2;
  // the drawings put the front (the side you load from) at the bottom
  const fb = cy > (2 * PW) / 3 ? '앞' : cy < PW / 3 ? '뒤' : '가운데';
  const lr = cx < PL / 3 ? '왼쪽' : cx > (2 * PL) / 3 ? '오른쪽' : '가운데';
  return fb === '가운데' && lr === '가운데' ? '가운데' : `${fb} ${lr}`.replace('가운데 ', '').replace(' 가운데', '');
}

// notes in Korean for the team (panel in Korean, cost workbook)
export function koNote(s) {
  return s
    .replace(/: ERP item not found/, ': ERP 품번 없음')
    .replace(/^assumed: levels with a bar use the hanger add-a-level pack$/, '가정: 봉이 걸리는 단은 행거 단추가, 나머지는 선반 단추가')
    .replace(/^connecting brackets: ERP item not checked$/, '연결브라켓: ERP 품목 확인 안 됨')
    .replace(/^connecting brackets: corner connecting brackets, half left and half right$/, '연결브라켓: 코너연결브라켓 좌·우 반씩')
    .replace(/^spares: .*$/, '여분 규칙: 9T 합판 2, 얇은 판·커버·도어 1, 서랍 2칸분, 기둥·받침·봉·레일·바퀴 1, 작은 부품은 쓰는 수의 10% (2~10개), 공구·메쉬보드·MAX 200 제외')
    .replace(/^mesh board: 4 brackets per board \(assumed\)$/, '메쉬보드: 판 1장에 브라켓 4개 (가정)')
    .replace(/^mesh board (\S+): ERP item not found$/, '메쉬보드 $1: ERP 품번 없음')
    .replace(/^export item H1H611 \(no online item\)$/, '수출 품번 H1H611 기준 (온라인 품번 없음)')
    .replace(/^open-base sets come as 2\.5 levels only$/, '하단오픈 세트는 2.5단 한 가지')
    .replace(/^add-ons are not in the item$/, '애드온은 품번에 없음')
    .replace(/^no matching rule \(no online item\)$/, '매칭 규칙 없음 (온라인 품번 없음)')
    .replace(/^1 level: no online set \(sets start at 2 levels\)$/, '1단: 온라인 세트 없음 (2단부터)')
    .replace(/^(\d)-drawer unit: no ERP item$/, '$1단 서랍장: ERP 품번 없음')
    .replace(/^frame (\w+): no (.+) item$/, '프레임 $1: $2 품번 없음')
    .replace(/^MAX 200 black: not in the app data.*$/, '경량랙 블랙은 앱 자료에 없어요. ERP BOM을 붙여넣으면 들어가요')
    .replace(/^pasted ERP BOM ?(.*)$/, '붙여넣은 ERP BOM $1')
    .replace(/^MAX 200 (\w+): no online item.*$/, (m, c) => `MAX 200 ${FRAME_KO[c] || c}: 온라인 품번 없음 (화이트·실버만)`);
}

// ---------------------------------------------------------------- workbooks
const b64ToBuf = (b64) => Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0)).buffer;

async function excel() {
  const mod = await import('exceljs');
  return mod.default || mod;
}

function copyStyle(ws, fromRow, toRow, cols) {
  for (let c = 1; c <= cols; c++) {
    const s = ws.getRow(fromRow).getCell(c);
    const d = ws.getRow(toRow).getCell(c);
    d.style = JSON.parse(JSON.stringify(s.style || {}));
  }
  ws.getRow(toRow).height = ws.getRow(fromRow).height;
}

// 기타출고요청입력: one row per part (same part once), the ERP upload
// columns A to K as they are, 요청수량 = product + spare. To the right of
// the upload columns: the product and spare counts apart (L, M).
export async function buildIssueWorkbook(data, result, opt) {
  const ExcelJS = await excel();
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(b64ToBuf(data.tpl.gita));
  const ws = wb.worksheets[0];
  const last = ws.rowCount;
  for (let r = last; r >= 3; r--) {
    for (let c = 1; c <= 13; c++) ws.getRow(r).getCell(c).value = null;
  }
  const head = ws.getRow(2);
  head.getCell(12).value = '제품용';
  head.getCell(13).value = '여분';
  [12, 13].forEach((c) => {
    head.getCell(c).style = JSON.parse(JSON.stringify(head.getCell(10).style || {}));
    ws.getColumn(c).width = 9;
  });
  result.parts.forEach((p, i) => {
    const r = 3 + i;
    if (r > 3) copyStyle(ws, 3, r, 11);
    const q = Math.ceil(p.qty - 1e-9);
    const note = [opt.note, p.spare ? `제품용 ${p.need} + 여분 ${p.spare}` : ''].filter(Boolean).join(' / ');
    ws.getRow(r).values = [p.name, p.no, p.spec, p.unit, q, opt.issueType, p.unit, q, opt.center, note, '', p.need, p.spare];
  });
  return wb.xlsx.writeBuffer();
}

// CIPL: the exhibition sheet, shelving on one line by box count, value in US$
export async function buildCiplWorkbook(data, result, opt) {
  const ExcelJS = await excel();
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(b64ToBuf(data.tpl.cipl));
  const ws = wb.getWorksheet('CIPL') || wb.worksheets[0];
  const set = (addr, v) => (ws.getCell(addr).value = v);
  set('O4', opt.exhibition);
  set('D8', opt.contact);
  set('D9', opt.pol);
  set('D10', opt.pod);
  set('K10', opt.hall);
  set('K11', opt.booth);
  for (let r = 15; r <= 21; r++) {
    ['B', 'C', 'D', 'E', 'F', 'H', 'I', 'J', 'K', 'N', 'O', 'P', 'Q', 'R', 'S'].forEach((c) => (ws.getCell(`${c}${r}`).value = null));
    ws.getCell(`G${r}`).value = { formula: `F${r}*E${r}*D${r}/1000000` };
  }
  const boxes = Math.max(1, Math.round(opt.boxes || 1));
  const usd = result.total / (opt.fx || 1);
  const pal = opt.pallet || {};
  const cases = Math.max(1, Math.round(+pal.count || 1));
  set('B15', cases > 1 ? `1-${cases}` : '1');
  set('C15', cases);
  if (+pal.l) set('D15', +pal.l);
  if (+pal.w) set('E15', +pal.w);
  if (+pal.h) set('F15', +pal.h);
  if (cases > 1) set('G15', { formula: 'C15*F15*E15*D15/1000000' });
  if (opt.totals && opt.totals.net > 0) {
    set('H15', opt.totals.net);
    set('I15', opt.totals.gross);
  }
  set('J15', opt.hs);
  set('K15', `${opt.desc} (${boxes} Box)`);
  set('N15', boxes);
  set('O15', Math.round((usd / boxes) * 100) / 100);
  set('P15', { formula: 'N15*O15' });
  set('S15', 'O');
  if (opt.catalogue > 0) {
    set('J16', '4911.10-0000');
    set('K16', `Catalogue (${opt.catalogue}EA)`);
    set('N16', opt.catalogue);
    set('O16', opt.catalogueUsd || 0);
    set('P16', { formula: 'N16*O16' });
    set('S16', 'O');
  }
  set('C22', { formula: 'SUM(C15:C21)' });
  set('G22', { formula: 'SUM(G15:G21)' });
  set('H22', { formula: 'SUM(H15:H21)' });
  set('I22', { formula: 'SUM(I15:I21)' });
  set('N22', { formula: 'SUM(N15:N21)' });
  set('P22', { formula: 'SUM(P15:P21)' });
  const sm = wb.getWorksheet('쉬핑마크');
  if (sm) {
    sm.getCell('B5').value = opt.exhibition;
    sm.getCell('L6').value = opt.booth;
  }
  return wb.xlsx.writeBuffer();
}

// cost and BOM detail for the team
export async function buildCostWorkbook(data, result, opt) {
  const ExcelJS = await excel();
  const wb = new ExcelJS.Workbook();
  const head = (ws, cols) => {
    ws.addRow(cols.map((c) => c[0]));
    ws.getRow(ws.rowCount).font = { bold: true };
    cols.forEach((c, i) => (ws.getColumn(i + 1).width = c[1]));
  };
  const won = '#,##0';
  const a = wb.addWorksheet('견적 계산');
  a.addRow([`${opt.layout} · 표준원가 ${data.costMonth} · ERP BOM ${data.built}`]);
  a.addRow([]);
  head(a, [['줄', 5], ['제품', 26], ['가로', 7], ['깊이', 7], ['높이', 7], ['단', 5], ['프레임', 8], ['ERP 세트', 46], ['1대 원가', 12], ['대수', 6], ['금액', 14], ['확인', 50]]);
  result.lines.forEach((l) => {
    const r = l.row;
    a.addRow([l.line, rowName(r), ...(r.productId === 'extras' ? ['', '', '', '', ''] : [+r.width, +r.depth, +r.height, +r.levels, FRAME_KO[r.frame] || r.frame]), l.sets.map((s) => `${s.no} x${s.per}`).join(' + '), l.unit, r.qty, l.amount, l.notes.map(koNote).join(' / ')]);
    a.getRow(a.rowCount).getCell(9).numFmt = won;
    a.getRow(a.rowCount).getCell(11).numFmt = won;
    if (!l.ok) a.getRow(a.rowCount).getCell(8).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFF2CC' } };
  });
  a.addRow([]);
  a.addRow(['', '합계', '', '', '', '', '', '', '', '', result.total]);
  a.getRow(a.rowCount).font = { bold: true };
  a.getRow(a.rowCount).getCell(11).numFmt = won;
  if (opt.fx) a.addRow(['', `US$ (환율 ${opt.fx})`, '', '', '', '', '', '', '', '', Math.round((result.total / opt.fx) * 100) / 100]);
  if (result.missing.length) a.addRow(['', `표준원가 없는 부품 (0원 처리): ${result.missing.join(', ')}`]);
  const b = wb.addWorksheet('BOM');
  head(b, [['줄', 5], ['제품', 24], ['세트 품번', 26], ['세트 품명·규격', 44], ['세트 수(1대)', 9], ['부품 품번', 16], ['부품 품명', 34], ['규격', 22], ['소요량', 8], ['단위', 6], ['단가', 10], ['대수', 6], ['총 소요량', 10], ['금액', 12]]);
  result.lines.forEach((l) =>
    l.sets.forEach((s) =>
      (bomOf(data, s) || []).forEach(([sub, q]) => {
        const own1 = (s.bom || []).find((p) => p[0] === sub);
        const info = data.parts[sub] || [own1 ? own1[1] : sub, own1 ? own1[2] : '', 'EA', null];
        if (opt.excludeConsumables !== false && isConsumable(info[0])) return;
        const c = unitCost(data, sub);
        b.addRow([l.line, rowName(l.row), s.no, `${s.name} ${s.spec}`, s.per, sub, info[0], info[1], q, info[2], c, l.row.qty, q * s.per * l.row.qty, c === null ? null : c * q * s.per * l.row.qty]);
        b.getRow(b.rowCount).getCell(11).numFmt = won;
        b.getRow(b.rowCount).getCell(14).numFmt = won;
        if (c === null) b.getRow(b.rowCount).getCell(11).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFF2CC' } };
      })
    )
  );
  return wb.xlsx.writeBuffer();
}

// the warehouse checklist: what goes in each product's boxes (tick it off
// while packing) and a sheet to write each box's size and weight
export async function buildChecklistWorkbook(data, result, boxes, opt) {
  const ExcelJS = await excel();
  const wb = new ExcelJS.Workbook();
  const thin = { style: 'thin', color: { argb: 'FF999999' } };
  const border = { top: thin, left: thin, bottom: thin, right: thin };
  const grey = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEFEFEF' } };
  const page = (ws, landscape) => {
    ws.pageSetup = { paperSize: 9, orientation: landscape ? 'landscape' : 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 } };
    ws.headerFooter.oddFooter = '&L&8' + (opt.title || '') + '&R&8&P / &N';
  };
  const cells = (ws, r, from, to, style) => {
    for (let c = from; c <= to; c++) Object.assign(ws.getRow(r).getCell(c), style);
  };

  const a = wb.addWorksheet('물류 포장 리스트');
  page(a, false);
  [['박스', 8], ['품번', 16], ['품명', 34], ['규격', 18], ['수량', 7], ['어느 제품용', 18], ['담음', 7], ['확인', 7]].forEach(([, w], i) => (a.getColumn(i + 1).width = w));
  a.addRow([`물류 포장 리스트 · ${opt.title || ''}`]).font = { bold: true, size: 14 };
  a.addRow([`${opt.date || ''}  ·  제품 ${result.lines.filter((l) => l.parts.length).length}종 ${result.lines.reduce((s, l) => s + (l.parts.length ? l.row.qty : 0), 0)}대  ·  박스 ${boxes.length}개  ·  예상 무게 ${Math.round(boxes.reduce((s, b) => s + b.est.kg, 0))} kg`]);
  a.addRow(['제품(A, B, C…)과 여분(S)은 따로 포장해요. 기호는 앱과 배치도면의 기호와 같아요. 담음: 창고(포장하는 사람) · 확인: 영업 담당']).font = { size: 9, color: { argb: 'FF666666' } };
  const spareLast = [...result.lines.filter((l) => l.row.productId !== 'extras'), ...result.lines.filter((l) => l.row.productId === 'extras')];
  spareLast.forEach((l) => {
    const spare = l.row.productId === 'extras';
    // a product with no ERP item (e.g. MAX 200 black): listed, prepared apart
    if (!l.parts.length) {
      if (spare) return;
      a.addRow([]);
      const t = a.addRow([`${l.letter}  ${rowLabel(l.row)}  × ${l.row.qty}   →  ERP 품번 없음: 기타출고에 안 들어가요. 따로 준비 (${l.notes.map(koNote).join(' · ')})`]);
      t.font = { bold: true, color: { argb: 'FFB45309' } };
      a.mergeCells(t.number, 1, t.number, 8);
      t.getCell(1).fill = grey;
      return;
    }
    const own = boxes.filter((b) => b.line === l);
    const r = l.row;
    a.addRow([]);
    const t = a.addRow([`${l.letter}  ${spare ? '여분 (따로 포장, 부스에 설치 안 함)' : `${rowLabel(r)}  × ${r.qty}`}   →  ${own.map((b) => `${b.id} ${b.title}`).join(' · ')}`]);
    t.font = { bold: true, color: spare ? { argb: 'FFB45309' } : undefined };
    a.mergeCells(t.number, 1, t.number, 8);
    t.getCell(1).fill = spare ? { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFF3DC' } } : grey;
    const h = a.addRow(['박스', '품번', '품명', '규격', spare ? '여분' : '수량', spare ? '어느 제품용' : '', '담음', '확인']);
    h.font = { bold: true, size: 9 };
    cells(a, h.number, 1, 8, { border });
    l.parts.forEach((p) => {
      const inBox = own.filter((b) => b.contents.includes(p.no)).map((b) => b.id.split('-')[1]);
      const forText = spare ? [p.for && p.rule ? `${p.for.join(',')}용 ${p.rule}` : '', p.fromExtras ? `여분 제품 ${p.fromExtras}` : ''].filter(Boolean).join(' · ') : '';
      const row = a.addRow([`${l.letter}-${inBox.join(',')}`, p.no, p.name, p.spec, p.qty, forText, '☐', '☐']);
      cells(a, row.number, 1, 8, { border });
      row.getCell(5).font = { bold: true };
      [5, 7, 8].forEach((c) => (row.getCell(c).alignment = { horizontal: 'center' }));
      row.getCell(6).font = { size: 9 };
    });
  });

  // part totals: the same numbers as the issue request
  const t2 = wb.addWorksheet('부품 합계');
  page(t2, false);
  [['품번', 16], ['품명', 36], ['규격', 18], ['제품용', 9], ['여분', 9], ['합계', 9]].forEach(([, w], i) => (t2.getColumn(i + 1).width = w));
  t2.addRow([`부품 합계 · ${opt.title || ''}`]).font = { bold: true, size: 14 };
  t2.addRow(['기타출고 요청서의 요청수량과 같아야 해요.']).font = { size: 9, color: { argb: 'FF666666' } };
  const ht = t2.addRow(['품번', '품명', '규격', '제품용', '여분', '합계']);
  ht.font = { bold: true };
  cells(t2, ht.number, 1, 6, { border, fill: grey });
  result.parts.forEach((p) => {
    const row = t2.addRow([p.no, p.name, p.spec, p.need, p.spare, p.qty]);
    cells(t2, row.number, 1, 6, { border });
    row.getCell(6).font = { bold: true };
  });

  const b = wb.addWorksheet('무게·사이즈 측정');
  page(b, false);
  [['박스', 9], ['내용', 46], ['예상 kg', 9], ['가로 cm', 9], ['세로 cm', 9], ['높이 cm', 9], ['무게 kg', 9], ['확인', 7]].forEach(([, w], i) => (b.getColumn(i + 1).width = w));
  b.addRow([`무게·사이즈 측정 · ${opt.title || ''}`]).font = { bold: true, size: 14 };
  b.addRow(['재서 적은 뒤 앱(BOM·원가 > 포장·측정)에 그대로 넣으면 CIPL 무게가 채워져요.']).font = { size: 9, color: { argb: 'FF666666' } };
  b.addRow([]);
  const hb = b.addRow(['박스', '내용', '예상 kg', '가로 cm', '세로 cm', '높이 cm', '무게 kg', '확인']);
  hb.font = { bold: true };
  cells(b, hb.number, 1, 8, { border, fill: grey });
  const first = hb.number + 1;
  boxes.forEach((x) => {
    const m = (opt.meas || {})[x.id] || {};
    const row = b.addRow([x.id, `${x.title} · ${x.label}`, x.est.kg, +m.l || null, +m.w || null, +m.h || null, +m.kg || null, '☐']);
    row.height = 22;
    cells(b, row.number, 1, 8, { border });
    row.getCell(8).alignment = { horizontal: 'center' };
  });
  const last = b.rowCount;
  const tot = b.addRow(['합계', `박스 ${boxes.length}개`, { formula: `SUM(C${first}:C${last})` }, '', '', '', { formula: `SUM(G${first}:G${last})` }, '']);
  tot.font = { bold: true };
  cells(b, tot.number, 1, 8, { border });
  b.addRow([]);
  const pal = opt.pallet || {};
  const hp = b.addRow(['팔레트', '', '', '가로 cm', '세로 cm', '높이 cm', '무게 kg', '개수']);
  hp.font = { bold: true };
  cells(b, hp.number, 1, 8, { border, fill: grey });
  const pr = b.addRow(['', '팔레트(목재) 자체 무게는 무게 칸에', '', +pal.l || null, +pal.w || null, +pal.h || null, +pal.kg || null, +pal.count || 1]);
  pr.height = 22;
  cells(b, pr.number, 1, 8, { border });
  b.addRow(['', '총중량 (박스 + 팔레트)', '', '', '', '', { formula: `G${tot.number}+G${pr.number}*H${pr.number}` }]).font = { bold: true };

  // loading order from the pallet plan
  const plan = opt.plan;
  if (plan && plan.layers.length) {
    const c = wb.addWorksheet('적재 순서');
    page(c, false);
    [['순서', 6], ['층', 6], ['박스', 8], ['내용', 40], ['놓는 곳', 14], ['kg', 8], ['확인', 7]].forEach(([, w], i) => (c.getColumn(i + 1).width = w));
    c.addRow([`적재 순서 · 팔레트 ${plan.PL}×${plan.PW}cm · 높이 약 ${plan.height}cm · ${plan.kg}kg`]).font = { bold: true, size: 14 };
    c.addRow(['무거운 것부터 아래에, 서랍 박스는 맨 위. 같은 층은 가운데 맞춰서.']).font = { size: 9, color: { argb: 'FF666666' } };
    plan.warnings.forEach((w) => (c.addRow([`주의: ${w}`]).font = { size: 9, color: { argb: 'FFB45309' } }));
    const hc = c.addRow(['순서', '층', '박스', '내용', '놓는 곳', 'kg', '확인']);
    hc.font = { bold: true };
    cells(c, hc.number, 1, 7, { border, fill: grey });
    let k = 0;
    plan.layers.forEach((ly, li) =>
      ly.items.forEach((p) => {
        const row = c.addRow([++k, li + 1, p.id, p.title, placeWords(p, plan.PL, plan.PW), p.kg, '☐']);
        cells(c, row.number, 1, 7, { border });
      })
    );
  }
  return wb.xlsx.writeBuffer();
}

export function download(buf, name) {
  const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
