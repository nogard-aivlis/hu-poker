// キーボードショートカット。設定はこのブラウザ（localStorage）にだけ保存する。
const KEY = 'hupoker:shortcuts';
const SIZES = 8; // 額のボタンは最大8個（25%〜150%とMax）

const k = (code, label) => ({ code, label });
const SECTIONS = [
  { id: 'actions', title: 'ACTIONS', items: [
    ['fold', 'Fold', k('KeyF', 'F')],
    ['call', 'Check / Call', k('Space', 'Space')],
    ['raise', 'Bet / Raise / All-in', k('Enter', 'Enter')],
    ['pause', '一時停止 / 再開', k('KeyQ', 'Q')],
  ] },
  { id: 'tables', title: 'TABLE SWITCHING', items: [
    ['toggle', 'テーブル切り替え', k('Tab', 'Tab')],
    ['left', '左テーブルを指定', k('ArrowLeft', '←')],
    ['right', '右テーブルを指定', k('ArrowRight', '→')],
  ] },
  { id: 'sizes', title: 'BET SIZING', items: Array.from({ length: SIZES }, (_, i) => [
    `size${i + 1}`, `左から${i + 1}番目`, k(`Digit${i + 1}`, String(i + 1)),
  ]) },
];
const ITEMS = SECTIONS.flatMap((s) => s.items);
const defaults = () => Object.fromEntries(ITEMS.map(([id, , d]) => [id, d]));

/** 保存内容を読む。壊れた値や知らない項目は無視し、足りない項目は初期値で補う。 */
function load() {
  const keys = defaults();
  try {
    const saved = JSON.parse(localStorage.getItem(KEY)) || {};
    for (const [id] of ITEMS) {
      const v = saved[id];
      if (v === null) keys[id] = null; // 未設定
      else if (typeof v?.code === 'string' && typeof v.label === 'string') keys[id] = k(v.code, v.label.slice(0, 12));
    }
  } catch { /* 初期値のまま */ }
  return keys;
}
let keys = load();
let env;
const save = () => {
  localStorage.setItem(KEY, JSON.stringify(keys));
  env?.changed();
};
/** ボタンに出すキーの表示。未設定なら空 */
export const keyLabel = (id) => keys[id]?.label ?? '';
const findByCode = (code) => ITEMS.find(([id]) => keys[id]?.code === code)?.[0];

// ---- 操作対象のテーブル ----
// 原則はマウスが乗っている面。キーで切り替えた場合だけ、マウスが別の面や外へ動くまでそちらを優先する。
let mouse = null; // {x, y}。ウィンドウの外なら null
let picked = null; // {table, over}

function hovered() {
  if (!mouse) return null;
  for (const el of document.querySelectorAll('.table')) {
    const r = el.getBoundingClientRect();
    if (mouse.x >= r.left && mouse.x < r.right && mouse.y >= r.top && mouse.y < r.bottom) return Number(el.dataset.t);
  }
  return null;
}
function activeTable() {
  const over = hovered();
  if (picked && picked.over !== over) picked = null;
  return picked ? picked.table : over;
}
export function markActive() {
  const on = env.playing() ? activeTable() : null;
  for (const el of document.querySelectorAll('.table')) el.classList.toggle('active', Number(el.dataset.t) === on);
}

function run(id) {
  if (id === 'pause') return env.togglePause();
  if (id === 'left' || id === 'right' || id === 'toggle') {
    const now = activeTable();
    picked = { table: id === 'left' ? 0 : id === 'right' ? 1 : now === 0 ? 1 : 0, over: hovered() };
    return markActive();
  }
  const t = activeTable();
  const controls = t !== null && !env.paused() && document.querySelector(`.table[data-t="${t}"] .controls`);
  if (!controls) return undefined;
  // ドンクベットの確認中は、Betのキーで確定、Escで取り消し。他のアクションは受け付けない
  const donk = controls.querySelector('.donk');
  if (donk) return id === 'raise' ? donk.querySelector('[data-donk=yes]').click() : undefined;
  // 画面のボタンを押すのと同じ扱い。押せない場面（相手の番など）や、画面に出ていないボタンでは何も起きない
  const target = id.startsWith('size')
    ? controls.querySelectorAll('[data-size]')[Number(id.slice(4)) - 1]
    : controls.querySelector({ fold: '.fold', call: '.callb', raise: controls.classList.contains('open') ? '.confirm' : '.raiseb' }[id]);
  return target?.getClientRects().length ? target.click() : undefined;
}

/** 額の入力欄では、数字や矢印など文字入力に使うキーを優先する。 */
const isTyping = (e) => e.target.matches?.('.amt')
  && (/^[0-9０-９.．]$/.test(e.key) || ['Backspace', 'Delete', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key));
const modalOpen = () => !box.hidden || !document.querySelector('#history').hidden || !document.querySelector('#menupop').hidden;

function onKey(e) {
  if (capture) return onCapture(e);
  if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || e.isComposing) return;
  if (!env.playing() || modalOpen() || isTyping(e)) return;
  if (e.code === 'Escape' && e.type === 'keydown') {
    const t = activeTable();
    const el = t !== null && document.querySelector(`.table[data-t="${t}"] .controls`);
    if (el) (el.querySelector('[data-donk=no]') ?? (el.classList.contains('open') ? el.querySelector('[data-bet=close]') : null))?.click();
  }
  const id = findByCode(e.code);
  if (!id) return;
  // 直前にクリックしたボタンが Space や Enter で押されてしまうのも、ここで防ぐ
  e.preventDefault();
  e.stopPropagation();
  if (e.type === 'keydown' && !e.repeat) run(id);
}

// ---- 設定画面 ----
const box = document.querySelector('#keys');
let capture = null; // 入力待ちの項目
let note = '';

const LABELS = { Space: 'Space', ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', Escape: 'Esc' };
const MODIFIER = /^(Shift|Control|Alt|Meta|CapsLock|Convert|NonConvert|KanaMode|Lang|ContextMenu)/;
function labelOf(e) {
  if (LABELS[e.code]) return LABELS[e.code];
  if (/^Key[A-Z]$/.test(e.code)) return e.code.slice(3);
  if (/^Digit\d$/.test(e.code)) return e.code.slice(5);
  if (e.code.startsWith('Numpad')) return `Num ${e.code.slice(6)}`;
  return e.key.length === 1 ? e.key.toUpperCase() : e.code;
}

function onCapture(e) {
  e.preventDefault();
  e.stopPropagation();
  if (e.type !== 'keydown' || e.repeat) return;
  const id = capture;
  if (e.code === 'Escape') note = '';
  else if (!e.code || MODIFIER.test(e.code)) return;
  else if (/^F\d+$/.test(e.code)) note = 'F1〜F12はブラウザが使うため設定できません';
  else {
    const other = findByCode(e.code);
    const label = labelOf(e);
    note = '';
    if (other && other !== id) {
      keys[other] = null;
      note = `「${label}」は「${ITEMS.find(([x]) => x === other)[1]}」から移しました`;
    }
    keys[id] = k(e.code, label);
    save();
  }
  capture = null;
  render(id);
}

const text = (s) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
function render(focusId) {
  const row = ([id, name]) => `<div class="krow"><span>${name}</span>
    <button class="kcap ${capture === id ? 'wait' : ''}" data-key="${id}" aria-label="${name}のキーを変更">${capture === id ? 'キーを押す' : keys[id] ? text(keys[id].label) : '未設定'}</button>
    <button class="kdel" data-clear="${id}" aria-label="${name}のキーを外す" ${keys[id] ? '' : 'disabled'}>×</button></div>`;
  box.innerHTML = `<div class="kbox" role="dialog" aria-label="キーコンフィグ">
    <div class="hhead"><h2>キーコンフィグ</h2><span class="grow"></span><button data-close>閉じる</button></div>
    <p class="dim">キーの欄をクリックして、割り当てたいキーを押してください（Escで取り消し）。<br>アクションは、マウスカーソルが乗っているテーブルにだけ効きます。</p>
    <div class="ksecs">${SECTIONS.map((s) => `<fieldset class="k-${s.id}"><legend>${s.title}</legend><div class="krows">${s.items.map(row).join('')}</div>
      <button class="kreset" data-reset="${s.id}">↺ デフォルトに戻す</button></fieldset>`).join('')}</div>
    <p class="knote" role="status">${text(note)}</p></div>`;
  if (focusId) box.querySelector(`[data-key="${focusId}"]`)?.focus();
}
function toggleBox(open) {
  capture = null;
  note = '';
  box.hidden = !open;
  if (open) render();
}

box.addEventListener('click', (e) => {
  const d = e.target.closest('button')?.dataset;
  if (e.target === box || (d && 'close' in d)) return toggleBox(false);
  if (!d) return undefined;
  note = '';
  if (d.key) capture = capture === d.key ? null : d.key;
  else if (d.clear) {
    capture = null;
    keys[d.clear] = null;
    save();
  } else if (d.reset) {
    capture = null;
    const items = SECTIONS.find((s) => s.id === d.reset).items;
    for (const [id, , def] of items) {
      // 他の欄で同じキーを使っていたら、そちらを外す
      const other = findByCode(def.code);
      if (other && !items.some(([x]) => x === other)) {
        keys[other] = null;
        note = `「${def.label}」は「${ITEMS.find(([x]) => x === other)[1]}」から外しました`;
      }
      keys[id] = def;
    }
    save();
  }
  return render(d.key || d.clear);
});

/** env: playing() 自分がプレイヤーで対戦中か / paused() / togglePause() / changed() キーの設定が変わった */
export function initShortcuts(e) {
  env = e;
  document.addEventListener('keydown', onKey, true);
  document.addEventListener('keyup', onKey, true);
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && !box.hidden) toggleBox(false); });
  document.querySelector('#keybtn').addEventListener('click', () => toggleBox(true));
  const move = (ev) => { mouse = { x: ev.clientX, y: ev.clientY }; markActive(); };
  document.addEventListener('pointermove', move, true);
  document.addEventListener('pointerdown', move, true);
  document.documentElement.addEventListener('pointerleave', () => { mouse = null; markActive(); });
}
