// Spares taken along to a show but not set up in the booth (an extra
// add-a-level, a caster set...). Saved with the layout as booth.extras.
// Entries are either a kind with its options, turned into ERP items when
// the BOM is worked out, or an ERP item picked by number:
//   { id, kind: 'add_level', w, d, color, brackets, qty }
//   { id, kind: 'casters', size: 2|3, qty }
//   { id, type: 'set'|'part', no, name, spec, qty, group }
//   { id, kind: 'box', name, parts: [[no, name, spec, count, kg]], qty }: loose
//     parts packed in a box of their own (demo parts), not counted as spares
// Only item numbers, names and counts are stored, never costs.

export const EXTRA_WIDTHS = [300, 400, 500, 600, 700, 800, 900, 1000, 1100, 1200];
export const EXTRA_DEPTHS = [200, 300, 400, 500, 600];

// from the ERP item master (HZ000OO0000003 / ...04 House caster sets)
const WHEELS = {
  2: [['2S56C000023', '공용/부속/일반바퀴/N', '2인치'], ['2S56C000024', '공용/부속/브레이크바퀴/N', '2인치']],
  3: [['2S56C000025', '공용/부속/일반바퀴/N', '3인치'], ['2S56C000026', '공용/부속/브레이크바퀴/N', '3인치']],
};
const WHEEL_BRACKET = ['2S56S0360231', '홈던트/부속/바퀴브라켓(2,3인치바퀴용)/N', ''];
// connecting a level between two shelves: the corner connecting brackets,
// left and right hands in equal numbers
export const CONNECT_BRACKETS = {
  white: [['3S56W005663L', '홈던트/부속/코너연결브라켓(좌)/W', '58.6*58*60.8'], ['3S56W005663R', '홈던트/부속/코너연결브라켓(우)/W', '58.6*58*60.8']],
  black: [['3S56B005663L', '홈던트/부속/코너연결브라켓(좌)/B', '58.6*58*60.8'], ['3S56B005663R', '홈던트/부속/코너연결브라켓(우)/B', '58.6*58*60.8']],
};
const HH = { white: 'W120B9', black: 'B120B9' };

export const newExtraId = () => Math.random().toString(36).slice(2, 9);

export function extraLabel(e) {
  if (e.kind === 'box') return e.name;
  if (e.kind === 'add_level') return `${e.w}*${e.d} 단추가${e.color === 'black' ? ' (블랙)' : ''}`;
  if (e.kind === 'casters') return `${e.size === 3 ? 3 : 2}인치 바퀴 세트`;
  return e.group && e.group !== '기타' ? e.group : `${e.name} ${e.spec || ''}`.trim();
}

// a short parts list for one set, shown when the line is opened
export function extraParts(e) {
  if (e.kind === 'box') return e.parts.map(([, name, spec, q]) => [`${name.split('/').slice(-2).join('/')} ${spec}`.trim(), q]);
  if (e.kind === 'add_level') {
    const nb = +e.brackets || 0;
    return [
      [`합판 ${e.w}*${e.d}`, 1],
      [`받침 ${e.w}`, 2],
      [`받침 ${e.d}`, 2],
      ...(nb ? [['코너연결브라켓 L', Math.ceil(nb / 2)], ['코너연결브라켓 R', Math.floor(nb / 2)]] : []),
    ];
  }
  if (e.kind === 'casters') {
    const z = e.size === 3 ? 3 : 2;
    return [[`일반바퀴 ${z}인치`, 2], [`브레이크바퀴 ${z}인치`, 2], ['바퀴브라켓', 4]];
  }
  return e.no ? [[`${e.name} ${e.spec || ''}`.trim(), 1]] : [];
}

const part = ([no, name, spec], per, note) => ({ no, name, spec, per, role: 'part', note });

// one entry -> ERP items for one piece of it; notes for what is assumed
export function resolveExtra(e, data) {
  const n = Math.max(0, +e.qty || 0);
  if (!n) return { items: [], notes: [] };
  if (e.kind === 'add_level') {
    const color = e.color === 'black' ? 'black' : 'white';
    const name = `온라인/H하우스/선반/단추가/${HH[color]}`;
    const spec = `${e.w}*${e.d}*1S`;
    const set = data && data.cat.find((r) => r[1] === name && r[2] === spec);
    const items = [];
    const notes = [];
    if (set) items.push({ no: set[0], name, spec, per: n, role: 'set' });
    else notes.push(`add level ${e.w}*${e.d}: ERP item not found`);
    const nb = n * (+e.brackets || 0);
    if (nb > 0) {
      const [l, r] = CONNECT_BRACKETS[color];
      items.push(part(l, Math.ceil(nb / 2)), part(r, Math.floor(nb / 2)));
      notes.push('connecting brackets: corner connecting brackets, half left and half right');
    }
    return { items, notes };
  }
  if (e.kind === 'box') return { items: e.parts.map(([no, name, spec, q]) => part([no, name, spec], q * n)), notes: [] };
  if (e.kind === 'casters') {
    const [plain, brake] = WHEELS[e.size === 3 ? 3 : 2];
    return { items: [part(plain, 2 * n), part(brake, 2 * n), part(WHEEL_BRACKET, 4 * n)], notes: [] };
  }
  if (e.no) return { items: [{ no: e.no, name: e.name, spec: e.spec, per: n, role: e.type === 'part' ? 'part' : 'set' }], notes: e.note ? [e.note] : [] };
  return { items: [], notes: [] };
}

// the spares as one more line for the BOM, issue list and checklist
export function extrasRow(extras) {
  const list = (extras || []).filter((e) => +e.qty > 0 && e.kind !== 'box');
  if (!list.length) return null;
  return { productId: 'extras', product: '여분 (출고만, 부스에 설치 안 함)', extras: list, qty: 1, line: ['extras', ...list.map((e) => `${e.id}x${e.qty}`)] };
}

// boxes of loose parts: one line each, lettered T1, T2...
export function boxRows(extras) {
  return (extras || [])
    .filter((e) => e.kind === 'box' && +e.qty > 0)
    .map((e, i) => ({ productId: 'box', product: e.name, label: e.name, mark: `T${i + 1}`, parts: e.parts, qty: +e.qty, line: ['box', e.id, e.name] }));
}

// pasted text -> that BOM. One line per part: item no., name, spec, count
// and, if known, kg for one.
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
    else out.parts.push(parseFloat(c[4]) > 0 ? [c[0], c[1], c[2], q, parseFloat(c[4])] : [c[0], c[1], c[2], q]);
  });
  if (!out.parts.length) throw bad(0);
  return out;
}

// several boxes in one paste: a line "박스 | name" starts each box
export function parseBoxes(text) {
  const boxes = [];
  String(text || '').split(/\r?\n/).forEach((raw, i) => {
    const m = /^\s*(?:박스|box)\s*(?:\t|\|)\s*(.+?)\s*$/i.exec(raw);
    if (m) boxes.push({ name: m[1], from: i, lines: [] });
    else if (boxes.length) boxes[boxes.length - 1].lines.push(raw);
    else if (raw.trim() && !/^\s*```/.test(raw)) throw Object.assign(new Error('no box name'), { line: i + 1 });
  });
  if (!boxes.length) throw Object.assign(new Error('no box name'), { line: 1 });
  return boxes.map((b) => {
    try {
      return { name: b.name, parts: parseBom(b.lines.join('\n')).parts };
    } catch (e) {
      throw Object.assign(new Error(e.message), { line: b.from + 1 + (e.line || 0) });
    }
  });
}
