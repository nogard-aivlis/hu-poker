// 効果音。音量はこのブラウザ（localStorage）にだけ保存する。
import { SERVER } from './remote.js';

const NAMES = ['Deal', 'Start', 'Alert', 'Check', 'Bet', 'Fold', 'Win'];
const KEY = 'hupoker:volume';
const ALERT_MS = 15_000;
export const CARD_STEP = 180; // ボードのカードを1枚ずつ開く間隔
export const PAY_DELAY = 350; // 結果表示からコインが動き出すまで

const saved = localStorage.getItem(KEY);
let volume = saved !== null && saved >= 0 && saved <= 100 ? Number(saved) : 50;
let beforeMute = volume || Number(localStorage.getItem(`${KEY}-before`)) || 50; // ミュート解除で戻す音量

const ctx = new AudioContext();
const master = ctx.createGain();
master.gain.value = volume / 100;
master.connect(ctx.destination);
const buffers = {};
for (const n of SERVER ? NAMES : []) {
  fetch(`${SERVER}/se/${n}.mp3`).then((r) => r.arrayBuffer()).then((b) => ctx.decodeAudioData(b)).then((b) => { buffers[n] = b; })
    .catch((e) => console.warn(`効果音 ${n} を読み込めません`, e));
}
// ブラウザの決まりで、最初のクリックやキー入力までは音を出せない
for (const ev of ['pointerdown', 'keydown']) {
  document.addEventListener(ev, () => { if (ctx.state === 'suspended') ctx.resume(); }, true);
}

const lastAt = {};
export function play(name, delayMs = 0) {
  if (!volume || ctx.state !== 'running' || !buffers[name]) return;
  const at = ctx.currentTime + delayMs / 1000;
  if (Math.abs(at - (lastAt[name] ?? -1)) < 0.06) return; // 2面同時の同じ音は1回にまとめる
  lastAt[name] = at;
  const src = ctx.createBufferSource();
  src.buffer = buffers[name];
  src.connect(master);
  src.start(at);
}

const ACTION_SE = { check: 'Check', bet: 'Bet', raise: 'Bet', call: 'Bet', fold: 'Fold' };

/** 前回と今回の状態を比べて、鳴らす音を [名前, 遅らせるミリ秒] で返す。 */
export function soundsFor(prev, next) {
  const out = [];
  if (!next.tables || !prev) return out;
  const me = next.you.role === 'player' ? next.you.seat : null;
  const same = !!prev.tables && prev.sessionId === next.sessionId;
  // 途中入場や再読み込みでは、過去の分を鳴らさない
  if (!same && !next.tables.every((t) => t.handNo === 1 && t.seq === 2)) return out;
  next.tables.forEach((t, i) => {
    const p = same ? prev.tables[i] : null;
    const newHand = !p || p.handNo !== t.handNo;
    const opened = newHand ? 0 : t.board.length - p.board.length + (t.board2 && p.board2 ? t.board2.length - p.board2.length : 0);
    if (newHand) out.push(['Deal', 0]);
    for (let n = 0; n < opened; n++) out.push(['Fold', n * CARD_STEP]); // ボードは1枚ごとに鳴らす
    for (const a of t.actions.slice(newHand ? 0 : p.actions.length)) {
      if (ACTION_SE[a.type]) out.push([ACTION_SE[a.type], 0]);
    }
    if (t.legal && (newHand || !p.legal || p.seq !== t.seq)) {
      out.push(['Start', newHand ? 200 : opened > 0 ? opened * CARD_STEP + 100 : 0]);
    }
    if (t.result && (newHand || !p.result) && me !== null && t.result.won[me] > 0) {
      out.push(['Win', PAY_DELAY]);
    }
  });
  return out;
}

const alerted = {};
/** 自分の番で、思考時間・エクストラタイムがそれぞれ15秒を切ったら一度だけ鳴らす。 */
export function checkAlert(t, sessionId, base, extra) {
  if (!t.legal) return;
  const inExtra = base <= 0;
  const left = inExtra ? extra : base;
  const id = `${sessionId}:${t.handNo}:${t.seq}:${inExtra}`;
  if (left > 0 && left < ALERT_MS && alerted[t.id] !== id) {
    alerted[t.id] = id;
    play('Alert');
  }
}

// ---- 設定メニューの音量 ----
const box = document.querySelector('#sound');
box.innerHTML = `<button id="volmute"></button>
  <input id="vol" type="range" min="0" max="100" step="1" aria-label="音量"><output></output>`;
const [mute, slider, label] = ['#volmute', '#vol', 'output'].map((s) => box.querySelector(s));

function setVolume(v) {
  volume = v;
  if (v) {
    beforeMute = v;
    localStorage.setItem(`${KEY}-before`, v);
  }
  localStorage.setItem(KEY, v);
  master.gain.value = v / 100;
  showVolume();
}
function showVolume() {
  mute.textContent = volume ? 'ミュート' : 'ミュート解除';
  slider.value = volume;
  label.textContent = volume ? `${volume}%` : 'ミュート';
}
mute.addEventListener('click', () => setVolume(volume ? 0 : beforeMute));
slider.addEventListener('input', () => setVolume(Number(slider.value)));
slider.addEventListener('change', () => play('Check')); // 離したときに試し聞き
showVolume();
