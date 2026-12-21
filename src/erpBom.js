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

export async function loadErpData(password) {
  const res = await fetch(DATA_URL, { cache: 'no-cache' });
  if (!res.ok) throw new Error('data file missing');
  const buf = new Uint8Array(await res.arrayBuffer());
  if (String.fromCharCode(...buf.slice(0, 4)) !== 'HDB1') throw new Error('data file damaged');
  const salt = buf.slice(4, 20);
  const iv = buf.slice(20, 32);
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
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
    const names = { white: ['온라인/경량랙/선반/MAX200/W'], silver: ['온라인/아연도금랙/선반/MAX실버/N'] }[col];
    if (!names) return { items, notes: [`MAX 200 ${col}: no online item (online is white and silver)`], ok: false };
    need(find(data, names, `${W}*${D}*${H}*${n}S`), 1, 'set', `MAX 200 ${W}*${D}*${H}*${n}S`);
  } else {
    return { items, notes: ['no matching rule (no online item)'], ok: false };
  }
  if (opts.addon) notes.push('add-ons are not in the item');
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

// rows -> lines with sets and cost, plus the parts to issue
export function computeBom(rows, data) {
  const lines = [];
  const parts = new Map();
  const missing = new Set();
  let total = 0;
  rows.forEach((row, i) => {
    const m = matchRow(row, data);
    let unit = 0;
    const sets = m.items.map((it) => {
      const sc = setCost(data, it.no);
      sc.missing.forEach((x) => missing.add(x));
      unit += (sc.cost || 0) * it.per;
      (data.bom[it.no] || []).forEach(([sub, q]) => {
        const p = parts.get(sub) || { no: sub, qty: 0 };
        p.qty += q * it.per * row.qty;
        parts.set(sub, p);
      });
      return { ...it, cost: sc.cost };
    });
    total += unit * row.qty;
    lines.push({ line: i + 1, row, sets, notes: m.notes, ok: m.ok, unit, amount: unit * row.qty });
  });
  const partList = [...parts.values()]
    .map((p) => {
      const info = data.parts[p.no] || [p.no, '', 'EA', null];
      const c = unitCost(data, p.no);
      return { no: p.no, name: info[0], spec: info[1], unit: info[2], qty: Math.round(p.qty * 1000) / 1000, cost: c, amount: c === null ? null : c * p.qty };
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'ko') || a.spec.localeCompare(b.spec, 'ko', { numeric: true }));
  return { lines, parts: partList, total, missing: [...missing] };
}

// notes in Korean for the team (panel in Korean, cost workbook)
export function koNote(s) {
  return s
    .replace(/: ERP item not found/, ': ERP 품번 없음')
    .replace(/^assumed: levels with a bar use the hanger add-a-level pack$/, '가정: 봉이 걸리는 단은 행거 단추가, 나머지는 선반 단추가')
    .replace(/^export item H1H611 \(no online item\)$/, '수출 품번 H1H611 기준 (온라인 품번 없음)')
    .replace(/^open-base sets come as 2\.5 levels only$/, '하단오픈 세트는 2.5단 한 가지')
    .replace(/^add-ons are not in the item$/, '애드온은 품번에 없음')
    .replace(/^no matching rule \(no online item\)$/, '매칭 규칙 없음 (온라인 품번 없음)')
    .replace(/^1 level: no online set \(sets start at 2 levels\)$/, '1단: 온라인 세트 없음 (2단부터)')
    .replace(/^(\d)-drawer unit: no ERP item$/, '$1단 서랍장: ERP 품번 없음')
    .replace(/^frame (\w+): no (.+) item$/, '프레임 $1: $2 품번 없음')
    .replace(/^MAX 200 (\w+): no online item.*$/, 'MAX 200 $1: 온라인 품번 없음 (흰색·실버만)');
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

// 기타출고요청입력: one row per part, the ERP upload columns
export async function buildIssueWorkbook(data, result, opt) {
  const ExcelJS = await excel();
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(b64ToBuf(data.tpl.gita));
  const ws = wb.worksheets[0];
  const last = ws.rowCount;
  for (let r = last; r >= 3; r--) {
    for (let c = 1; c <= 11; c++) ws.getRow(r).getCell(c).value = null;
  }
  result.parts.forEach((p, i) => {
    const r = 3 + i;
    if (r > 3) copyStyle(ws, 3, r, 11);
    const q = Math.ceil(p.qty - 1e-9);
    ws.getRow(r).values = [p.name, p.no, p.spec, p.unit, q, opt.issueType, p.unit, q, opt.center, opt.note || '', ''];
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
  set('B15', '1');
  set('C15', 1);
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
    a.addRow([l.line, r.product, +r.width, +r.depth, +r.height, +r.levels, r.frame, l.sets.map((s) => `${s.no} x${s.per}`).join(' + '), l.unit, r.qty, l.amount, l.notes.map(koNote).join(' / ')]);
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
      (data.bom[s.no] || []).forEach(([sub, q]) => {
        const info = data.parts[sub] || [sub, '', 'EA', null];
        const c = unitCost(data, sub);
        b.addRow([l.line, l.row.product, s.no, `${s.name} ${s.spec}`, s.per, sub, info[0], info[1], q, info[2], c, l.row.qty, q * s.per * l.row.qty, c === null ? null : c * q * s.per * l.row.qty]);
        b.getRow(b.rowCount).getCell(11).numFmt = won;
        b.getRow(b.rowCount).getCell(14).numFmt = won;
        if (c === null) b.getRow(b.rowCount).getCell(11).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFF2CC' } };
      })
    )
  );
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
