// Spares taken along to a show but not set up in the booth (an extra
// add-a-level, a caster set...). Saved with the layout as booth.extras.
// Entries are either a kind with its options, turned into ERP items when
// the BOM is worked out, or an ERP item picked by number:
//   { id, kind: 'add_level', w, d, color, brackets, qty }
//   { id, kind: 'casters', size: 2|3, qty }
//   { id, type: 'set'|'part', no, name, spec, qty, group }
// Only item numbers, names and counts are stored, never costs.

export const EXTRA_WIDTHS = [300, 400, 500, 600, 700, 800, 900, 1000, 1100, 1200];
export const EXTRA_DEPTHS = [200, 300, 400, 500, 600];

// from the ERP item master (HZ000OO0000003 / ...04 House caster sets)
const WHEELS = {
  2: [['2S56C000023', '공용/부속/일반바퀴/N', '2인치'], ['2S56C000024', '공용/부속/브레이크바퀴/N', '2인치']],
  3: [['2S56C000025', '공용/부속/일반바퀴/N', '3인치'], ['2S56C000026', '공용/부속/브레이크바퀴/N', '3인치']],
};
const WHEEL_BRACKET = ['2S56S0360231', '홈던트/부속/바퀴브라켓(2,3인치바퀴용)/N', ''];
const POST_BRACKET = { white: ['5U6C1100003', '홈던트/부속/기둥연결브라켓/W', '백색'], black: ['5U6B1100003', '홈던트/부속/기둥연결브라켓/B', '검정'] };
const HH = { white: 'W120B9', black: 'B120B9' };

export const newExtraId = () => Math.random().toString(36).slice(2, 9);

export function extraLabel(e) {
  if (e.kind === 'add_level') {
    const b = +e.brackets > 0 ? `, 연결브라켓 ${e.brackets}` : '';
    return `단추가 ${e.w}×${e.d} ${e.color === 'black' ? '블랙' : '화이트'} (받침 4${b})`;
  }
  if (e.kind === 'casters') return `바퀴 ${e.size === 3 ? 3 : 2}인치 세트 (바퀴 4 + 브라켓 4)`;
  return e.group && e.group !== '기타' ? e.group : `${e.name} ${e.spec || ''}`.trim();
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
    if (+e.brackets > 0) {
      items.push(part(POST_BRACKET[color], n * +e.brackets));
      notes.push('connecting brackets: assumed post connecting bracket');
    }
    return { items, notes };
  }
  if (e.kind === 'casters') {
    const [plain, brake] = WHEELS[e.size === 3 ? 3 : 2];
    return { items: [part(plain, 2 * n), part(brake, 2 * n), part(WHEEL_BRACKET, 4 * n)], notes: [] };
  }
  if (e.no) return { items: [{ no: e.no, name: e.name, spec: e.spec, per: n, role: e.type === 'part' ? 'part' : 'set' }], notes: e.note ? [e.note] : [] };
  return { items: [], notes: [] };
}

// the spares as one more line for the BOM, issue list and checklist
export function extrasRow(extras) {
  const list = (extras || []).filter((e) => +e.qty > 0);
  if (!list.length) return null;
  return { productId: 'extras', product: '여분 (출고만, 부스에 설치 안 함)', extras: list, qty: 1, line: ['extras', ...list.map((e) => `${e.id}x${e.qty}`)] };
}
