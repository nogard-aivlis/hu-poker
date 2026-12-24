import { cardSVG, backSVG, emptyCardSVG, DEFS_SVG } from './cards.js';
import { coinsFor, coinsHtml } from './chips.js';
import { play, soundsFor, checkAlert, CARD_STEP, PAY_DELAY } from './sound.js';
import { isDonkSpot, potAtStreet, raiseTo, sizePercent } from './sizing.js';
import { initShortcuts, markActive, keyLabel } from './shortcuts.js';
import { saveSession } from './export.js';
import { SERVER, SCOPE, REMOTE, BUILD, OWNER_KEY } from './remote.js';

document.body.insertAdjacentHTML('afterbegin', DEFS_SVG); // カード素材の色の定義

const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const STREET = ['PREFLOP', 'FLOP', 'TURN', 'RIVER'];
// \uFE0E = 絵文字ではなく文字として表示させる指定
const SUIT = { s: '♠\uFE0E', h: '♥\uFE0E', d: '♦\uFE0E', c: '♣\uFE0E' };

// ---- 金額表示（bbのみ） ----
let BB = 100;
const trim = (n) => n.toFixed(2).replace(/\.?0+$/, '');
const bb = (n) => `${trim(n / BB)}bb`;
const signed = (n) => {
  const s = n > 0 ? '+' : n < 0 ? '−' : '±';
  const a = Math.abs(n);
  return `<span class="${n > 0 ? 'plus' : n < 0 ? 'minus' : ''}">${s}${bb(a)}</span>`;
};
const mmss = (ms) => {
  const s = Math.ceil(ms / 1000);
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};

// 'Ts' → 素材の番号（r: 2〜14、s: 0=スペード 1=ハート 2=ダイヤ 3=クラブ）
const card = (c, hl = false) => (c
  ? cardSVG({ r: '23456789TJQKA'.indexOf(c[0]) + 2, s: 'shdc'.indexOf(c[1]) }, '', hl)
  : backSVG());
// 履歴用の小さな札
const mini = (cs) => cs.map((c) => `<span class="mini ${c[1]}">${c[0] === 'T' ? '10' : c[0]}<i>${SUIT[c[1]]}</i></span>`).join('');

// ---- 小さい窓への対応 ----
const MIN_W = 1200; // これより小さい窓では、配置を変えずに全体を縮小する
const MIN_H = 680;
let scale = 1;
function fit() {
  scale = Math.min(1, innerWidth / MIN_W, innerHeight / MIN_H);
  const [w, h] = [innerWidth / scale, innerHeight / scale];
  const css = document.documentElement.style;
  css.setProperty('--win-w', `${w}px`);
  css.setProperty('--win-h', `${h}px`);
  css.setProperty('--vh', `${Math.min(h, w * 0.6) / 100}px`); // 縦長の窓で、カードや文字が横幅に対して大きくなりすぎないようにする
  document.body.style.transform = scale < 1 ? `scale(${scale})` : '';
}
addEventListener('resize', fit);
fit();

// ---- 通信 ----
// 本人確認用のトークン。開発モードでは ?u=2 のように付けると、同じPCで別人として入れる
const params = new URLSearchParams(location.search);
const alt = params.get('u') ? `:${params.get('u')}` : '';
const key = (k) => `hupoker:${k}${alt}`;
function token() {
  // 固定URLの画面では、代表のアプリが変わる（起動し直す）たびに作り直す
  if (REMOTE && localStorage.getItem(key('server')) !== SCOPE) {
    localStorage.removeItem(key('token'));
    localStorage.removeItem(key('owner'));
    localStorage.setItem(key('server'), SCOPE);
    sessionStorage.removeItem(key('watching'));
  }
  let t = localStorage.getItem(key('token'));
  if (!t) {
    t = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
    localStorage.setItem(key('token'), t);
  }
  return t;
}

/** オーナーの鍵。一度受け取れば、同じブラウザでは鍵のないURLから開いてもオーナーになる */
function ownerKey() {
  if (OWNER_KEY) localStorage.setItem(key('owner'), OWNER_KEY);
  return localStorage.getItem(key('owner')) ?? undefined;
}

let ws;
let S = null; // サーバーから届いた最新の状態
let receivedAt = 0;
const send = (m) => {
  if (ws?.readyState === 1) ws.send(JSON.stringify(m));
  else toast('サーバーに接続していません');
};

const SILENT_MS = 15_000; // サーバーは5秒ごとに合図を送る。これだけ途絶えたら、切れたとみなしてつなぎ直す
let heardAt = 0; // 最後に合図などが届いた時刻。合図を受けるまでは0
function connect() {
  heardAt = 0;
  ws = new WebSocket(SERVER.replace(/^http/, 'ws'));
  ws.onopen = () => {
    send({ t: 'hello', token: token(), owner: ownerKey() }); // token() が先（つなぐ相手が変わると古い鍵を消す）
    for (const box of document.querySelectorAll('.donk')) send(box.pending); // 再接続後も確認を続ける
    const watching = sessionStorage.getItem(key('watching'));
    if (watching) send({ t: 'spectate', name: watching });
  };
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (heardAt || m.t === 'beat') heardAt = performance.now();
    if (m.t === 'state') onState(m);
    else if (m.t === 'build') showBuild(m.build);
    else if (m.t === 'error') {
      sent.clear(); // 受け付けられなかった操作はやり直せるようにする
      toast(m.message);
    }
    else if (m.t === 'sessions') showSessions(m.list);
    else if (m.t === 'session') {
      if (downloading && (!m.session || m.session.id === downloading)) downloadSession(m.session);
      else showSession(m.session);
    }
  };
  ws.onclose = lost;
}
let lostAt = 0; // つながらなくなった時刻
function lost() {
  lostAt ||= performance.now();
  document.body.classList.add('offline');
  document.body.classList.toggle('long', performance.now() - lostAt > 20_000); // 長引いたら、新しいURLの案内を出す
  setTimeout(connect, 1000);
}
setInterval(() => {
  if (!heardAt || performance.now() - heardAt < SILENT_MS) return;
  heardAt = 0;
  ws.onclose = ws.onmessage = null; // 回線が切れていると、閉じ終わるまで待たされるため
  ws.close();
  lost();
}, 1000);

/** 固定URLの画面が代表のアプリと違う版なら、代表のPCにある画面を直接開く方法を案内する */
function showBuild(build) {
  $('#oldbuild')?.remove();
  if (!REMOTE || build === BUILD) return;
  document.body.insertAdjacentHTML('beforeend', `<div id="oldbuild">代表のアプリと画面の版が違います。うまく動かないときは <a href="${SERVER}">こちらから開く</a>（設定は引き継がれません）</div>`);
}

let toastTimer;
function toast(text) {
  const el = $('#toast');
  el.textContent = text;
  el.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('on'), 3500);
}

// ---- 全体の描画 ----
/** 内容が変わった要素だけ書き換える（入力中の欄やボタンを巻き込まないため） */
function paint(el, html) {
  if (el.painted === html) return false;
  el.painted = html;
  el.innerHTML = html;
  return true;
}

function onState(m) {
  const prev = S;
  S = m;
  BB = m.bb;
  receivedAt = performance.now();
  lostAt = 0;
  document.body.classList.remove('offline', 'never', 'long');
  // 観戦中と許可待ちの人は、つなぎ直したときに自動で入り直す
  if (m.you.role === 'spectator' || m.you.waiting) sessionStorage.setItem(key('watching'), m.you.name);
  else sessionStorage.removeItem(key('watching'));

  for (const [name, delay] of soundsFor(prev, m)) play(name, delay);

  renderBar();
  renderWatchers();
  renderRequests();
  const main = $('#main');
  const onTable = m.tables && m.you.role;
  const mode = onTable ? 'tables' : m.you.role ? 'room' : 'entry';
  if (main.dataset.mode !== mode) {
    main.dataset.mode = mode;
    main.painted = null;
    main.innerHTML = '';
    if (mode === 'entry') buildEntry(main);
    if (mode === 'tables') buildTables(main);
  }
  if (mode === 'entry') renderEntry();
  if (mode === 'room') paint(main, `<section class="panel">${roomHtml()}</section>`);
  if (mode === 'tables') renderTables();

  const canSee = m.you.role === 'spectator' || !['running', 'paused'].includes(m.phase);
  if (!canSee) closeHistory();
  else if (hist.open && hist.id === m.sessionId && handSum(prev) !== handSum(m)) send({ t: 'session', id: hist.id });
}
// 終わったハンド数の目安。変わったら閲覧中の履歴を取り直す
const handSum = (s) => s?.tables?.reduce((n, t) => n + t.handNo * 2 + (t.result ? 1 : 0), 0);

/** 再開のカウントダウン中か */
const counting = () => typeof S.resumeIn === 'number';
const inPlay = () => S.phase === 'running' || S.phase === 'paused';

function renderBar() {
  const { you, phase, dev } = S;
  const b = (act, label, cls = '') => `<button data-act="${act}" class="${cls}">${label}</button>`;
  const parts = ['<strong class="brand">HU Poker</strong>',
    `<button id="eye" title="観戦者を見る" aria-label="観戦者 ${S.spectators.length}人" aria-expanded="${watchersOpen}">${EYE}${S.spectators.length}</button>`,
    `<span class="dim">${trim(S.sb / 100)} / ${trim(S.bb / 100)}</span>`];
  if (S.clock && inPlay()) {
    parts.push(`${S.practice ? '<span class="tag practice-tag">練習</span>' : ''}<span id="clock"></span>${S.clock.last ? '<span class="tag warn">LAST HAND</span>' : ''}`);
    const k = you.role === 'player' ? kbd(keyLabel('pause')) : '';
    const gone = S.seats.some((s) => s && !s.online);
    if (phase === 'paused' && (gone || S.ending)) parts.push('<button disabled>▶ 再開</button>');
    else parts.push(phase === 'paused' && !counting() ? b('resume', `▶ 再開${k}`, 'go') : b('pause', `❚❚ 一時停止${k}`));
  }
  if (S.totals && you.role === 'spectator' && S.names) {
    parts.push(`<span class="totals">${S.names.map((n, i) => `${esc(n)} ${signed(S.totals[i])}`).join('　')}</span>`);
  }
  parts.push('<span class="grow"></span>');
  if (dev && you.role) {
    parts.push('<span class="tag dev">DEV</span>');
    if (inPlay()) parts.push(b('endSoon', '残り5秒にする'));
    else {
      if (S.seats.includes(null)) parts.push(b('addBot', '+ Bot'));
      if (S.seats.some((s) => s?.bot)) parts.push(b('removeBots', 'Botを外す'));
    }
  }
  if (you.role === 'spectator' || !inPlay()) parts.push(b('history', '履歴'));
  if (you.role) parts.push(`<span class="dim">${esc(you.name)}${you.role === 'spectator' ? '（観戦）' : ''}</span>`);
  if (you.role && !(you.role === 'player' && inPlay())) parts.push(b('leave', '退出'));
  paint($('#bar'), parts.join(''));
}

// ---- 観戦者の一覧と、観戦の許可 ----
const EYE = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
let watchersOpen = false;
function renderWatchers() {
  const el = $('#watchers');
  el.hidden = !watchersOpen;
  paint(el, `<h2>観戦者（${S.spectators.length}人）</h2>${S.spectators.length
    ? `<ul>${S.spectators.map((n) => `<li>${esc(n)}${S.you.role === 'spectator' && n === S.you.name ? '<span class="dim">（自分）</span>' : ''}</li>`).join('')}</ul>`
    : '<p class="dim">まだいません</p>'}`);
}
function openWatchers(open) {
  if (!S || watchersOpen === open) return;
  watchersOpen = open;
  renderBar();
  renderWatchers();
}
const MAX_REQUESTS = 3; // 一度に並べる数
let requestsAt = 0; // 一覧が変わった時刻
/** 許可できる人にだけ届く。誰に見せるかはサーバーが決める */
function renderRequests() {
  const list = S.requests ?? [];
  $('#requests').hidden = !list.length;
  const changed = paint($('#requests'), `<h2>観戦の許可</h2>${list.slice(0, MAX_REQUESTS).map((r) => `<div><b>${esc(r.name)}</b>
    <span><button data-admit="${r.id}" class="go">許可</button><button data-refuse="${r.id}">断る</button></span></div>`).join('')}
    ${list.length > MAX_REQUESTS ? `<p class="dim">ほか ${list.length - MAX_REQUESTS} 人</p>` : ''}`);
  if (changed) requestsAt = performance.now();
}
const waitingHtml = () => `<div class="waiting"><b>観戦の許可を待っています…</b><p class="dim">${S.you.answerable
  ? 'オーナーか観戦者が許可すると入れます' : '許可できる人（オーナーか観戦者）が、まだつながっていません'}</p></div>`;

function buildEntry(main) {
  main.innerHTML = `<section class="panel">
    <h1>ヘッズアップ 2面対戦</h1>
    <label>名前（全角5文字、半角10文字まで）<input id="name" maxlength="20" autocomplete="off" placeholder="名前を入力"></label>
    <div id="entry"></div></section>`;
  $('#name').value = localStorage.getItem(key('name')) || '';
  $('#name').focus();
}

const seatsHtml = () => `<div class="seats">${S.seats.map((s, i) => `<div class="${s ? 'filled' : ''}">
  <small>SEAT ${i + 1}</small>${s ? esc(s.name) : '空席'}${s && !s.online ? '<em>切断中</em>' : ''}</div>`).join('')}</div>`;

function renderEntry() {
  const full = !S.seats.includes(null);
  $('#name').disabled = S.you.waiting;
  if (S.you.waiting) return paint($('#entry'), `${seatsHtml()}${waitingHtml()}<button data-act="leave">取り消す</button>`);
  return paint($('#entry'), `${seatsHtml()}
    <div class="row"><button data-act="seat" class="go big" ${full || inPlay() ? 'disabled' : ''}>プレイヤーとして着席</button>
    <button data-act="spectate" class="big">観戦する</button></div>
    ${inPlay() ? '<p class="dim">対戦中です。観戦のみ可能です。</p>' : ''}
    <p class="dim">${inPlay() && S.openToAll ? '練習中は、自由に観戦できます' : '観戦するには、オーナーか観戦者の許可が必要です'}</p>`);
}

/** 練習モード（5分）。着席者全員が了承すると始まる */
function practiceHtml() {
  if (!S.seats.every((s) => s?.online)) return '';
  const names = S.seats.map((s) => `<span class="${s.ready ? 'plus' : 'dim'}">${esc(s.name)}: ${s.ready ? '了承' : '未了承'}</span>`).join('　');
  const mine = S.you.role === 'player' && S.seats[S.you.seat];
  return `<div class="practice"><b>練習モード（5分）</b><div>${names}</div>
    ${mine ? (mine.ready ? '<button data-act="unready">了承を取り消す</button>' : '<button data-act="ready" class="go">練習モードを了承する</button>') : ''}
    <p class="dim">全員が了承すると始まります。履歴は本番とは別に、直近の1回分だけ残ります。</p></div>`;
}

function startHtml() {
  const ready = S.seats.every((s) => s?.online);
  const can = S.you.role === 'spectator' || S.dev;
  if (S.you.waiting) return waitingHtml(); // 練習を自由に観戦していた人
  if (!ready) return '<p>対戦相手の着席を待っています…</p>';
  return can
    ? `<button data-act="start" class="go big">対戦を開始（30分）</button>${S.you.role === 'player' ? '<p class="dim">開発モードのためプレイヤーも開始できます</p>' : ''}`
    : '<p>観戦者が開始ボタンを押すと対戦が始まります</p>';
}
const roomHtml = () => `<h1>待機中</h1>${seatsHtml()}${startHtml()}${practiceHtml()}`;

// ---- テーブル ----
const sent = new Map(); // 面ごとの送信済みの場面。連打で二重に送らない
const draft = {}; // 面ごとの入力中のベット額 {key, amount, open: 額の入力欄を開いているか, at: 開閉した時刻}
/** ボタンの隅に出すショートカットキー */
const kbd = (label) => (label ? `<kbd>${esc(label)}</kbd>` : '');

function buildTables(main) {
  main.innerHTML = `<div class="tables">${S.tables.map((t) => `<section class="table" data-t="${t.id}">
    <div class="felt"><div class="oval"></div><div class="no"></div>
      <div class="seat top"><div class="nm"></div><div class="hole"></div><div class="plate"></div><span class="dealer btn" hidden>D</span></div>
      <div class="spot top"></div>
      <div class="center"><div class="pot"></div>
        <div class="board"></div><div class="rls"></div></div>
      <div class="spot bottom"></div>
      <div class="seat bottom"><div class="nm"></div><div class="hole"></div><div class="plate"></div><span class="dealer btn" hidden>D</span></div></div>
    ${S.you.role === 'player' ? '<div class="controls"></div>' : ''}
    <div class="log"></div></section>`).join('')}</div><div id="overlay"></div>`;
}

function renderTables() {
  for (const t of S.tables) {
    const el = $(`.table[data-t="${t.id}"]`);
    el.classList.toggle('mine', !!t.legal && S.phase === 'running');
    renderFelt(t, $('.felt', el));
    paint($('.log', el), logHtml(t.actions, t, S.names, t.result, bottomSeat()));
    const log = $('.log', el);
    log.scrollTop = log.scrollHeight;
    if (S.you.role === 'player') renderControls(t, $('.controls', el));
  }
  let o = '';
  $('#overlay').classList.toggle('counting', counting());
  if (counting()) o = '<div class="count" role="status"><b></b><span>まもなく再開します</span></div>';
  else if (S.phase === 'paused') o = S.ending ? endingHtml(S.ending) : pausedHtml();
  else if (S.phase === 'finished') {
    o = `<div class="panel"><h1>${S.practice ? '練習終了' : 'セッション終了'}</h1>${S.early ? `<p class="dim">残り ${mmss(S.clock.left)} で終了しました。途中のハンドは無効です</p>` : ''}
      <div class="final">${S.names.map((n, i) => `<div>${esc(n)}<b>${signed(S.totals[i])}</b></div>`).join('')}</div>
      ${S.played ? '<button data-act="thisSession" class="big">このセッションを振り返る</button>' : ''}${seatsHtml()}${startHtml()}${practiceHtml()}</div>`;
  }
  paint($('#overlay'), o);
  markActive();
  tickTimers();
}

function pausedHtml() {
  const why = {
    offline: '接続が切れたため、自動で停止しました',
    stall: '代表のPCが止まっていたため、自動で停止しました',
  }[S.pauseCause] ?? `${esc(S.pausedBy)} さんが停止しました`;
  const gone = S.seats.filter((s) => s && !s.online).map((s) => `${esc(s.name)} さん`);
  return `<div class="panel"><h1>一時停止中</h1><p>${why}</p>${gone.length
    ? `<p class="gone">${gone.join('と ')}が戻るのを待っています…</p><button class="big" disabled>▶ 再開</button>`
    : `${S.pauseCause ? '<p class="plus">2人ともつながっています</p>' : ''}<button data-act="resume" class="go big">▶ 再開</button>`}
    <div><button data-act="propose" class="endb">ここで終了する…</button></div></div>`;
}

let endingId = null;
let endingAt = 0; // 確認の窓が出た時刻
/** 「ここで終了する」の確認。2人以上の同意で終わる */
function endingHtml(e) {
  if (endingId !== e.id) [endingId, endingAt] = [e.id, performance.now()];
  const lead = e.alone ? '残っているのは自分だけです' : e.agreed ? 'ほかの人の同意を待っています' : `${esc(e.by)} さんが終了を提案しました`;
  return `<div class="panel"><h1>ここで終了しますか？</h1><p>${lead}</p>
    <div class="ag">${e.people.map((p) => `<div><span>${esc(p.name)}${p.spectator ? '（観戦）' : ''}${p.me ? '（自分）' : ''}</span>${p.agreed ? '<b class="plus">✓ 同意</b>' : '<span class="dim">未回答</span>'}</div>`).join('')}</div>
    <div class="agb">${e.canAgree ? `<button data-agree="${e.id}" class="big stopb">${e.alone ? '終了する' : '終了に同意'}</button>` : ''}
      <button data-decline="${e.id}" class="big">${e.agreed ? '提案を取り消す' : '続ける'}</button></div>
    <p class="dim">${e.alone ? '' : 'あと1人が同意すると終了します（2人以上の同意）<br>'}途中のハンドは無効になり、収支に入りません</p></div>`;
}

const bottomSeat = () => (S.you.role === 'player' ? S.you.seat : 0);

// ---- 結果の見せ方（Twiceではボードごとに勝敗がある） ----
const runsOf = (r) => (r?.runs ?? (r?.made ? [r] : []));
/** 勝った側（引き分けは両方）が使った5枚 */
const madeIn = (run) => new Set(run ? [0, 1].filter((s) => run.winner === null || run.winner === s).flatMap((s) => run.made[s] || []) : []);
/** 各段の右に出す勝者と役。結果が出るまでは空 */
const runLabels = (runs, names) => [0, 1].map((i) => {
  const run = runs[i];
  const who = run && (run.winner === null ? 'チョップ' : esc(names[run.winner]));
  return `<div>${run ? `<b>${who}</b><span>${run.handNames[run.winner ?? 0].replace('トフ', 'ト<wbr>フ')}</span>` : ''}</div>`;
}).join('');
/** Twiceで共通になる札の枚数（オールインになった時点で開いていた分） */
const sharedCount = (actions) => [0, 3, 4][actions.at(-1).street];

/** ボードの札。Twiceでは共通の札を元の大きさのまま置き、続きを上下2段（上が1回目）にする */
function boardCards({ board, board2, actions }, made) {
  const one = (c, m) => (c ? card(c, m) : emptyCardSVG());
  const row = (cards, m, from) => [0, 1, 2, 3, 4].slice(from).map((i) => one(cards[i], m?.has(cards[i]))).join('');
  if (!board2) return row(board, made[0], 0);
  const from = sharedCount(actions);
  return `${board.slice(0, from).map((c) => one(c, made.some((m) => m.has(c)))).join('')}
    <div class="rows" style="--n:${5 - from}"><div>${row(board, made[0], from)}</div><div>${row(board2, made[1], from)}</div></div>`;
}

/** ボードを描き、新しく開いた札だけめくる */
function paintBoard(el, t, made) {
  const now = [t.board.length, t.board2?.length ?? 0];
  // 入場直後は演出しない
  const old = el.hand === t.handNo ? el.count : el.hand ? [0, now[1]] : now;
  if (t.board2 && !old[1]) old[1] = sharedCount(t.actions); // 共通の札はめくり直さない
  Object.assign(el, { hand: t.handNo, count: now });
  paint(el, boardCards(t, made));
  const cards = el.querySelectorAll('.card'); // 1回目の5枚、続いて2回目の続き
  const flip = (c, n) => c.animate(
    [{ transform: 'scaleX(0)' }, { transform: 'none' }],
    { duration: 160, delay: n * CARD_STEP, easing: 'ease-out', fill: 'backwards' },
  );
  for (let i = old[0]; i < now[0]; i++) flip(cards[i], i - old[0]);
  for (let i = old[1]; i < now[1]; i++) flip(cards[5 + i - sharedCount(t.actions)], i - old[1]);
}

/** テーブル1面の描画。部分ごとに分けて、変わっていないカードなどを描き直さない。 */
function renderFelt(t, el) {
  const r = t.result;
  const runs = runsOf(r);
  const madeBy = [0, 1].map((i) => madeIn(runs[i])); // ボードごとに強調する札
  const made = new Set([...madeBy[0], ...madeBy[1]]);
  paint($('.no', el), `TABLE ${t.id + 1}　#${t.handNo}${t.done ? '　終了' : ''}`);
  $('.center', el).classList.toggle('twice', !!t.board2);
  paintBoard($('.board', el), t, madeBy);
  paint($('.rls', el), t.board2 ? runLabels(runs, S.names) : '');
  // 今のストリートのベットは含めない（コールされて次へ進むとポットに入る）
  const collected = r ? r.pot : t.pot - t.bets[0] - t.bets[1];
  paint($('.pot', el), `<span class="potcoins">${coinsHtml(coinsFor(collected, BB))}</span>
    <div class="potbox"><span class="pl">Pot</span><b>${trim(collected / BB)}<small>bb</small></b></div>`);
  for (const pos of ['top', 'bottom']) {
    const s = pos === 'bottom' ? bottomSeat() : 1 - bottomSeat();
    const seat = $(`.seat.${pos}`, el);
    seat.classList.toggle('act', t.toAct === s);
    const foldedNow = t.actions.at(-1).type === 'fold' && t.actions.at(-1).seat === s;
    const muck = r?.mucked === s;
    // 捨てる演出。伏せて負けた手（Muck）が飛ぶのは対戦相手の画面だけで、本人と観戦者には残す
    seat.classList.toggle('toss', foldedNow || (muck && !t.holes[s]));
    seat.classList.toggle('folded', !!r && foldedNow);
    seat.classList.toggle('won', r?.winner === s);
    const hole = $('.hole', seat);
    const opened = !!t.holes[s] && hole.faceDown === t.handNo;
    hole.faceDown = t.holes[s] ? null : t.handNo;
    paint(hole, (t.holes[s] || [null, null]).map((c) => card(c, made.has(c))).join(''));
    if (opened) for (const c of hole.children) c.animate([{ transform: 'scaleX(0)' }, { transform: 'none' }], { duration: 280, easing: 'ease-out' });
    $('.dealer', seat).hidden = t.button !== s;
    const info = S.seats[s];
    paint($('.nm', seat), `<span>${esc(S.names[s])}${info && !info.online ? ' <em>切断中</em>' : ''}</span>`);
    paint($('.plate', seat), `<span class="tag">${t.button === s ? 'SB' : 'BB'}</span><div class="stk">${bb(t.stacks[s])}</div>
      <div class="timer" data-seat="${s}">${t.toAct === s ? '<i></i><span></span>' : ''}</div>`);
    paint($(`.spot.${pos}`, el), spotHtml(t, s));
  }
  // 結果が出た瞬間に一度だけ、中央のコインを勝者へ渡す
  if (r && el.paidHand !== t.handNo) payCoins(el, r);
  el.paidHand = r ? t.handNo : null;
}

/** 中央のコインを1枚ずつ時間差で勝者の前へ動かす。分けるときは取り分の割合で配る。 */
function payCoins(el, r) {
  const target = [0, 1].map((s) => {
    const pos = s === bottomSeat() ? 'bottom' : 'top';
    const box = $(`.spot.${pos} .mid`, el).getBoundingClientRect();
    return { x: box.left - 26 * scale, y: box.top + box.height / 2 };
  });
  const coins = [...el.querySelectorAll('.potcoins .coin')].reverse(); // 山の上から
  const step = Math.min(45, 500 / coins.length);
  const rate = r.won[1] / (r.won[0] + r.won[1]);
  coins.forEach((c, i) => {
    const to = target[Math.floor((i + 1) * rate) > Math.floor(i * rate) ? 1 : 0];
    const from = c.getBoundingClientRect();
    const spread = (n) => (((i * 7919) % 17) / 16 - 0.5) * n; // 少し散らばらせる
    const x = (to.x - from.left - from.width / 2) / scale + spread(26); // 画面上の距離を縮小前に直す
    const y = (to.y - from.top - from.height / 2) / scale + ((i % 4) - 1.5) * 4;
    c.animate(
      [{ translate: '0 0' }, { translate: `${x}px ${y}px` }],
      { duration: 480, delay: PAY_DELAY + i * step, easing: 'cubic-bezier(.3,.1,.2,1)', fill: 'forwards' },
    );
  });
}

/** 席の前（テーブル上）に置くもの: コインとベット額（黄色の丸枠）、チェック（白の丸枠）、オールイン。フォールドは札が飛ぶ演出だけ */
function spotHtml(t, s) {
  const r = t.result;
  if (r) {
    return `<span class="mid"><span class="net">${signed(r.net[s])}${r.handNames ? ` <small>${r.mucked === s ? 'Muck ' : ''}${r.handNames[s] || ''}</small>` : ''}</span></span><span class="acell"></span>`;
  }
  const bet = t.bets[s];
  const last = t.actions.findLast((a) => a.seat === s);
  if (t.shown.includes(true)) {
    // 手札を開いてから結果が出るまで（オールイン後にボードを開いている間も）
    return `<span class="mid">${t.shown[s] ? '<span class="bubble">Show</span>' : ''}</span><span class="acell"></span>`;
  }
  const now = last?.street === t.street && t.toAct !== s; // このストリートで済ませたアクション
  return `<span class="mid">${bet ? `${coinsHtml(coinsFor(bet, BB))}<b class="amount">${trim(bet / BB)}<small>bb</small></b>`
    : now && last.type === 'check' ? '<b class="checked">check</b>' : ''}</span>
    <span class="acell">${now && last.allin ? '<span class="bubble allin">All-in</span>' : ''}</span>`;
}

/** アクションの文言（「bet 6.6 (33%)」など）。単位のbbはPotにだけ付ける。％はフロップ以降だけ */
function actionHtml(actions, a, showPct = true) {
  const blind = ['sb', 'bb'].includes(a.type);
  const size = blind || ['bet', 'raise', 'call'].includes(a.type) ? ` ${trim(a.amount / BB)}` : '';
  const pct = a.street === 0 || !showPct ? null : sizePercent(actions, actions.indexOf(a));
  return `<b class="${a.type}">${blind ? a.type.toUpperCase() : a.type}</b>${size}${pct === null ? '' : ` <span class="pct">(${pct}%)</span>`}${a.allin ? ' <b class="raise">all-in</b>' : ''}`;
}
const cardsAt = (board, st) => (st === 0 ? [] : st === 1 ? board.slice(0, 3) : board.slice(st + 1, st + 2));
/** 表示する内容があるストリートだけを返す。cards2 は2回目のボードで開いた札（共通の札は除く） */
const streetsOf = (actions, { board, board2 }) => STREET.map((name, st) => ({
  name, st,
  acts: actions.filter((a) => a.street === st),
  cards: cardsAt(board, st),
  cards2: st > actions.at(-1).street ? cardsAt(board2 ?? [], st) : [],
})).filter((x) => x.acts.length || x.cards.length);
const boardHtml = (actions, { cards, cards2, st }) => (cards.length
  ? `<span class="bd">${mini(cards)}</span>${cards2.length ? `<span class="bd two">${mini(cards2)}</span>` : ''}<span class="sp">Pot ${bb(potAtStreet(actions, st))}</span>` : '');

/** 対戦画面の下の履歴。％は観戦者にだけ出す。「FLOP Aさん bet 12.5bb, Bさん call」のように1ストリート1行 */
function logHtml(actions, boards, names, result, me) {
  const who = (seat, html) => `<span class="a ${seat === me ? 'me' : ''}"><u>${esc(names[seat])}</u> ${html}</span>`;
  const showPct = S.you.role === 'spectator';
  const rows = streetsOf(actions, boards).map((x) => `<div class="line"><span class="st">${x.name}</span>${boardHtml(actions, x)}
    <span class="acts">${x.acts.map((a) => who(a.seat, actionHtml(actions, a, showPct))).join('')}</span></div>`);
  if (result) rows.push(`<div class="line"><span class="st">RESULT</span><span class="acts">${[0, 1].map((s) => who(s, signed(result.net[s]))).join('')}</span></div>`);
  return rows.join('');
}

/** 履歴画面の詳細。1アクション1行で、右端に思考時間を出す */
function detailLogHtml(actions, boards, names, me) {
  return streetsOf(actions, boards).map((x) => `<section class="dsec"><div class="dst"><span class="st">${x.name}</span>${boardHtml(actions, x)}</div>
    <div class="drows">${x.acts.map((a) => `<div class="drow ${a.seat === me ? 'me' : ''}"><u>${esc(names[a.seat])}</u><span>${actionHtml(actions, a)}</span>
      <time>${a.ms === undefined ? '' : `${Math.round(a.ms / 1000)}秒`}</time></div>`).join('')}</div></section>`).join('');
}

function presets(t) {
  const { legal: l, street, pot } = t;
  const opened = l.current > (street === 0 ? BB : 0);
  let list;
  if (opened) list = [2, 2.5, 3, 4].map((x) => [`${x}x`, Math.round(l.current * x)]);
  else if (street === 0) list = [2, 2.5, 3, 4, 5].map((x) => [`${x}bb`, x * BB]);
  else list = [25, 33, 50, 67, 75, 100, 150].map((p) => [`${p}%`, Math.round((pot * p) / 100)]);
  const potRaise = street === 0 ? [['Pot', 100]] : [['50%', 50], ['100%', 100]]; // ポットに対する％
  if (opened) list.push(...potRaise.map(([n, p]) => [n, raiseTo(p, { pot, current: l.current, toCall: l.toCall })]));
  return [...list.filter(([, v]) => v >= l.min && v < l.max), ['Max', l.max]];
}

// ＋−ボタンの刻み幅（bb）。両面共通で、このブラウザに保存する
const STEPS = [0.01, 0.1, 1];
let step = STEPS.includes(Number(localStorage.getItem(key('step')))) ? Number(localStorage.getItem(key('step'))) : 0.1;

/** 刻み幅ぶん増減した額。最低額と最大額で止める */
function nudged({ amount }, l, dir) {
  const from = Number.isInteger(amount) ? amount : l.min; // 入力欄が空や不正なら最低額から
  return Math.max(l.min, Math.min(l.max, from + dir * Math.round(step * BB)));
}

/** 手番が来たときの初期額。Maxは初期値にしない（誤ってオールインしないため）。 */
function defaultSize(t) {
  const { legal: l, street } = t;
  if (!l.canRaise) return l.min;
  const list = presets(t).slice(0, -1);
  const pick = (name) => list.find(([n]) => n === name)?.[1];
  if (street === 0 && l.current <= BB) return pick('2.5bb') ?? l.min;
  if (l.current === 0) return pick('33%') ?? list[0]?.[1] ?? l.min; // 33%が無理なら選べる最小の％
  return pick('2.5x') ?? list[0]?.[1] ?? l.min;
}

function renderControls(t, el) {
  const l = t.legal;
  const k = `${t.handNo}:${t.seq}`;
  if (!l) {
    delete draft[t.id];
    el.classList.remove('open');
    return paint(el, '<div class="idle"></div>');
  }
  if (draft[t.id]?.key !== k) {
    draft[t.id] = { key: k, amount: defaultSize(t), open: false, at: 0 };
  }
  const verb = l.current === 0 ? 'BET' : 'RAISE';
  const main = (cls, attr, label, on, key) => `<button class="${cls}" ${attr} ${on ? '' : 'disabled'}>${label}${on ? kbd(keyLabel(key)) : ''}</button>`;
  paint(el, `<!--${k}--><div class="turn">YOUR TURN</div><div class="main4">
    ${main(l.canCheck ? '' : 'callb', 'data-do="call"', l.canCheck ? 'CALL' : `CALL ${bb(l.toCall)}`, !l.canCheck, 'call')}
    ${main('raiseb', 'data-bet="open"', verb, l.canRaise, 'raise')}
    ${main(l.canCheck ? 'callb' : '', 'data-do="check"', 'CHECK', l.canCheck, 'call')}
    ${main('fold', 'data-do="fold"', 'FOLD', !l.canCheck, 'fold')}</div>
    ${l.canRaise ? `<div class="betbox">
      <div class="sizes"><label class="amtbox"><input class="amt" inputmode="decimal" aria-label="ベット額（bb）"><span>bb</span></label>
        ${presets(t).map(([n, v], i) => `<button data-size="${v}">${n}${kbd(keyLabel(`size${i + 1}`))}</button>`).join('')}</div>
      <div class="adjust"><button data-nudge="-1" aria-label="ベット額を減らす">−</button>
        <input class="slide" type="range" min="${l.min}" max="${l.max}" step="1" aria-label="ベット額">
        <button data-nudge="1" aria-label="ベット額を増やす">＋</button></div>
      <button class="back" data-bet="close">BACK${kbd('Esc')}</button>
      <button class="confirm" data-do="raise" data-verb="${verb}"></button></div>` : ''}`);
  el.classList.toggle('open', draft[t.id].open);
  showDraft(t.id, true);
}

const GUARD_MS = 250; // 開閉の直後は、ダブルクリックで下から現れたボタンが押されないようにする
/** ベット額の入力欄を開く・閉じる */
function openBet(id, open) {
  if (!draft[id] || draft[id].open === open) return;
  Object.assign(draft[id], { open, at: performance.now() });
  document.activeElement?.blur();
  const el = $(`.table[data-t="${id}"] .controls`);
  el.classList.toggle('open', open);
  el.classList.add('guard');
  setTimeout(() => el.classList.remove('guard'), GUARD_MS);
}

/** 入力中の額をスライダー・入力欄・ボタンに反映。額が範囲外ならボタンを押せなくする。 */
function showDraft(id, writeInput) {
  const l = S.tables[id].legal;
  const el = $(`.table[data-t="${id}"] .controls`);
  const btn = $('.confirm', el);
  if (!l?.canRaise) return;
  const { amount } = draft[id];
  const ok = Number.isInteger(amount) && amount >= l.min && amount <= l.max;
  if (writeInput) $('.amt', el).value = trim(amount / BB);
  if (ok) $('.slide', el).value = amount;
  $('.amt', el).classList.toggle('bad', !ok);
  // 今の額と同じプリセットを選択中として示す
  for (const b of el.querySelectorAll('[data-size]')) b.classList.toggle('on', Number(b.dataset.size) === amount);
  $('[data-nudge="-1"]', el).disabled = amount <= l.min;
  $('[data-nudge="1"]', el).disabled = amount >= l.max;
  btn.disabled = !ok;
  btn.innerHTML = ok
    ? `${amount === l.max ? 'ALL-IN' : btn.dataset.verb}<span>${bb(amount)}</span>${kbd(keyLabel('raise'))}`
    : `${btn.dataset.verb}<span class="range">${bb(l.min)}〜${bb(l.max)}</span>`;
}

const setDraft = (el, amount, write) => {
  const id = Number(el.closest('.table').dataset.t);
  if (!draft[id]) return;
  draft[id].amount = amount;
  showDraft(id, write);
};

document.addEventListener('input', (e) => {
  if (e.target.matches('.slide')) setDraft(e.target, Number(e.target.value), true);
  if (e.target.matches('.amt')) {
    const s = e.target.value.normalize('NFKC').trim();
    setDraft(e.target, /^\d+(\.\d{0,2})?$/.test(s) ? Math.round(Number(s) * BB) : NaN, false);
  }
});

// 残り時間は、受信時の値から手元の時計で滑らかに減らして表示する
function tickTimers() {
  if (!S?.clock || lostAt) return; // 切断中は、残り時間が分からないので止めておく
  const gone = S.clock.running ? performance.now() - receivedAt : 0;
  const c = $('#clock');
  if (c) c.textContent = mmss(Math.max(0, S.clock.left - gone));
  if ($('#main').dataset.mode !== 'tables') return;
  const count = $('#overlay .count b');
  if (count) count.textContent = Math.max(1, Math.ceil((S.resumeIn - (performance.now() - receivedAt)) / 1000));
  S.tables.forEach((t, i) => {
    const tm = S.timers[i];
    if (!tm) return;
    const el = $(`.table[data-t="${t.id}"] .timer[data-seat="${t.toAct}"]`);
    if (!el?.firstChild) return;
    const base = Math.max(0, tm.base - gone);
    const extra = Math.max(0, tm.extra - Math.max(0, gone - tm.base));
    if (S.clock.running) checkAlert(t, S.sessionId, base, extra);
    const inExtra = base <= 0;
    el.classList.toggle('extra', inExtra);
    $('i', el).style.width = `${inExtra ? (extra / 45_000) * 100 : (base / 60_000) * 100}%`;
    $('span', el).innerHTML = inExtra ? `EXTRA ${Math.ceil(extra / 1000)}` : `${Math.ceil(base / 1000)} <u>+${Math.ceil(extra / 1000)}</u>`;
  });
}
setInterval(tickTimers, 100);

// ---- 履歴 ----
const hist = { open: false, id: null, data: null, filter: 'all', hand: null };
const when = (ms) => new Date(ms).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const STATUS = { playing: '進行中／中断', finished: '終了' };

function closeHistory() {
  Object.assign(hist, { open: false, id: null, data: null, hand: null });
  $('#history').hidden = true;
}
function histShell(title, body, back, tools = '') {
  const el = $('#history');
  hist.open = true;
  el.hidden = false;
  const top = $('.hlist', el)?.scrollTop;
  const old = { id: $('.dlog', el)?.dataset.id, top: $('.dlog', el)?.scrollTop }; // 作り直す前に控える
  el.innerHTML = `<div class="hbox"><div class="hhead">${back ? '<button data-act="history">← 一覧</button>' : ''}<h2>${title}</h2><span class="grow"></span>${tools}<button data-act="closeHistory">閉じる</button></div>${body}</div>`;
  if (top && $('.hlist', el)) $('.hlist', el).scrollTop = top;
  // 観戦中に一覧が更新されても、同じハンドを読んでいる位置は保つ
  const now = $('.dlog', el);
  if (now && now.dataset.id === old.id) now.scrollTop = old.top;
}
let downloading = null; // ダウンロードのために取り寄せ中のセッション
/** 対戦が終わるまでは中身が増えるので、保存は終わってから */
const downloadButton = (id) => {
  const live = inPlay() && id === S.sessionId;
  return `<button data-download="${esc(id)}" ${live ? 'disabled title="対戦が終わると保存できます"' : ''}>ダウンロード</button>`;
};
async function downloadSession(s) {
  downloading = null;
  if (!s) return toast('この履歴はまだないか、削除されています');
  const d = new Date(s.startedAt);
  const two = (n) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}_${two(d.getHours())}${two(d.getMinutes())}`;
  try {
    return await saveSession({
      title: `${d.getFullYear()}/${sessionTitle(s)}`,
      body: sessionHtml(s, 'all', null),
      details: s.hands.map((h) => detailHtml(s, h)),
      defs: DEFS_SVG,
      fit: `const MIN_W = ${MIN_W}, MIN_H = ${MIN_H}; let scale = 1;\n${fit}\naddEventListener('resize', fit); fit();`,
      fileName: `HU-Poker_${stamp}_${s.names.join('-vs-')}${s.practice ? '_練習' : ''}.html`,
    });
  } catch (e) {
    console.error(e);
    return toast('ダウンロードできませんでした。接続を確かめて、もう一度押してください');
  }
}
function showSessions(list) {
  hist.id = null;
  histShell('プレイ履歴（対戦は過去5回分・練習は直近1回分）', list.length ? `<table class="grid"><thead><tr><th>日時</th><th>対戦</th><th>ハンド数</th><th>結果</th><th>レーキ</th><th>状態</th><th></th></tr></thead><tbody>
    ${list.map((s) => `<tr><td>${when(s.startedAt)}</td><td>${esc(s.names[0])} vs ${esc(s.names[1])}</td><td>${s.handCount}</td>
      <td>${s.names.map((n, i) => `${esc(n)} ${signed(s.totals[i])}`).join('<br>')}</td><td>${bb(s.rake)}</td><td>${s.practice ? '練習・' : ''}${s.early ? '途中で終了' : STATUS[s.status]}</td>
      <td><button data-session="${esc(s.id)}">開く</button> ${downloadButton(s.id)}</td></tr>`).join('')}</tbody></table>` : '<p class="dim pad">まだ履歴がありません</p>');
}
function showSession(s) {
  if (!s) return toast('この履歴はまだないか、削除されています');
  hist.data = s;
  if (hist.id !== s.id) Object.assign(hist, { id: s.id, hand: null, filter: 'all' });
  renderSession();
}
const sessionTitle = (s) => `${when(s.startedAt)}　${esc(s.names[0])} vs ${esc(s.names[1])}`;
function renderSession() {
  const s = hist.data;
  histShell(sessionTitle(s), sessionHtml(s, hist.filter, hist.hand), true, downloadButton(s.id));
}
/** セッションの中身。filter は 'all' か面の番号、hand は選んだハンドの番号（null なら最新） */
function sessionHtml(s, filter, hand) {
  const hands = s.hands.map((h, i) => ({ ...h, i })).filter((h) => filter === 'all' || h.table === Number(filter)).reverse();
  const cur = s.hands[hand] ?? hands[0];
  const sel = cur && (hand ?? cur.i);
  let run = 0;
  const cum = s.hands.map((h) => (run += h.result.net[0]));
  const summary = s.names.map((n, i) => {
    const by = [0, 1].map((t) => s.hands.filter((h) => h.table === t).reduce((x, h) => x + h.result.net[i], 0));
    return `<div><b>${esc(n)}</b> ${signed(s.totals[i])}<br><small class="dim">T1 ${signed(by[0])}　T2 ${signed(by[1])}</small></div>`;
  }).join('');
  return `
    <div class="sum">${summary}<div>${s.hands.length} ハンド<br><small class="dim">レーキ ${bb(s.rake)}</small></div><span class="grow"></span>
      ${[['all', '両面'], ['0', 'TABLE 1'], ['1', 'TABLE 2']].map(([v, n]) => `<button data-filter="${v}" class="${filter === v ? 'go' : ''}">${n}</button>`).join('')}</div>
    <div class="hcols"><div class="hlist"><table class="grid"><thead><tr><th>#</th><th>${esc(s.names[0])}</th><th>${esc(s.names[1])}</th><th>ボード</th><th>Pot</th><th>${esc(s.names[0])}<br>損益</th><th>両面累計</th></tr></thead><tbody>
      ${hands.map((h) => `<tr data-hand="${h.i}" data-table="${h.table}" class="${h.i === sel ? 'sel' : ''}"><td>T${h.table + 1}-${h.no}</td><td>${mini(h.holes[0])}</td><td>${mini(h.holes[1])}</td><td>${mini(h.board)}${h.board2 ? `<div class="b2" style="--from:${sharedCount(h.actions)}">${mini(h.board2.slice(sharedCount(h.actions)))}</div>` : ''}</td><td>${bb(h.result.pot)}</td><td>${signed(h.result.net[0])}</td><td>${signed(cum[h.i])}</td></tr>`).join('')}
    </tbody></table></div><div class="hdetail">${cur ? detailHtml(s, cur) : '<p class="dim">ハンドがありません</p>'}</div></div>`;
}
// 履歴で強調する側。対戦者本人が見ているときは自分、それ以外は1人目
const mySeatIn = (s) => Math.max(0, S.you.role === 'player' ? s.names.indexOf(S.you.name) : 0);
function detailHtml(s, h) {
  const r = h.result;
  const runs = runsOf(r);
  const madeBy = runs.map(madeIn);
  const made = new Set(madeBy.flatMap((m) => [...m]));
  const player = (i) => `<div class="dh"><div class="dn"><b>${esc(s.names[i])}</b> <span class="tag">${h.button === i ? 'SB / D' : 'BB'}</span></div>
    <div class="dc">${h.holes[i].map((c) => card(c, made.has(c))).join('')}<div>${signed(r.net[i])}${r.handNames ? `<br><small>${r.handNames[i]}</small>` : ''}${r.mucked === i ? '<br><small>（Muck）</small>' : ''}</div></div></div>`;
  return `<div class="dtop"><h3>TABLE ${h.table + 1}　#${h.no}<small>Pot ${bb(r.pot)}　Rake ${bb(r.rake)}</small></h3>
    <div class="dhs">${player(0)}${player(1)}</div>
    ${h.board2 ? `<div class="twice"><div class="board">${boardCards(h, madeBy)}</div><div class="rls">${runLabels(runs, s.names)}</div></div>`
    : `<div class="board">${h.board.map((c) => card(c, madeBy[0]?.has(c))).join('') || '<span class="dim">ボードなし</span>'}</div>`}</div>
    <div class="dlog" tabindex="0" aria-label="アクション履歴" data-id="${s.id}:${h.table}:${h.no}">${detailLogHtml(h.actions, h, s.names, mySeatIn(s))}</div>`;
}

// ---- アクションの送信 ----
function act(id, type, amount) {
  const t = S.tables[id];
  const scene = `${S.sessionId}:${id}:${t.handNo}:${t.seq}`;
  if (sent.get(id) === scene) return;
  sent.set(id, scene);
  send({ t: 'action', table: id, handNo: t.handNo, seq: t.seq, type, ...(type === 'raise' && { amount }) });
}

/** ドンクベットの確認。その面の操作欄だけを覆う。手番が終われば操作欄ごと描き直されて消える。 */
function askDonk(id, amount) {
  const el = $(`.table[data-t="${id}"] .controls`);
  if ($('.donk', el)) return;
  document.activeElement?.blur(); // 額の入力欄に打ち込み続けられないようにする
  const box = document.createElement('div');
  box.className = 'donk';
  box.setAttribute('role', 'alertdialog');
  box.innerHTML = `<p>ドンクベットですが、よろしいですか？</p>
    <div><button class="raiseb" data-donk="yes">bet ${bb(amount)}</button><button data-donk="no">キャンセル</button></div>`;
  box.amount = amount;
  box.openedAt = performance.now();
  // 確認中に時間切れになったら、サーバーがこの額でベットする
  const t = S.tables[id];
  box.pending = { t: 'pending', table: id, handNo: t.handNo, seq: t.seq, amount };
  send(box.pending);
  el.append(box);
}

// ---- クリック ----
document.addEventListener('click', (e) => {
  const el = e.target.closest('button, tr[data-hand]');
  if (!el) return;
  const d = el.dataset;
  if (d.bet) openBet(Number(el.closest('.table').dataset.t), d.bet === 'open');
  else if (d.size) {
    setDraft(el, Number(d.size), true);
    el.animate([{ background: '#fff', color: '#0b1220', boxShadow: '0 0 16px #fff' }, {}], { duration: 450, easing: 'ease-out' });
  }
  else if (d.nudge) {
    const id = Number(el.closest('.table').dataset.t);
    if (draft[id]) setDraft(el, nudged(draft[id], S.tables[id].legal, Number(d.nudge)), true);
  } else if (d.do) {
    const id = Number(el.closest('.table').dataset.t);
    const t = S.tables[id];
    if (d.do === 'raise' && performance.now() - draft[id]?.at < GUARD_MS) return; // Enterの連打
    if (d.do === 'raise' && isDonkSpot(t.actions, S.you.seat, t.street)) askDonk(id, draft[id].amount);
    else act(id, d.do, draft[id]?.amount);
  } else if (d.donk) {
    const box = el.closest('.donk');
    // 連打やダブルクリックで、読む前に確定してしまうのを防ぐ
    if (d.donk === 'yes' && performance.now() - box.openedAt < 300) return;
    const id = Number(el.closest('.table').dataset.t);
    box.remove();
    if (d.donk === 'yes') act(id, 'raise', box.amount);
    else send({ ...box.pending, amount: null });
  } else if (d.agree || d.decline) {
    // 窓が出た直後の、別のボタンのつもりのクリックで答えてしまうのを防ぐ
    if (performance.now() - endingAt > 400) send({ t: d.agree ? 'agree' : 'decline', id: Number(d.agree ?? d.decline) });
  } else if (d.admit || d.refuse) {
    // 一覧が詰まった直後の連打で、次の人にまで答えてしまうのを防ぐ
    if (performance.now() - requestsAt > 400) send({ t: 'admit', id: Number(d.admit ?? d.refuse), ok: !!d.admit });
  }
  else if (el.id === 'eye') openWatchers(!watchersOpen);
  else if (d.session) send({ t: 'session', id: d.session });
  else if (d.download) {
    downloading = d.download;
    send({ t: 'session', id: d.download });
  }
  else if (d.filter) { hist.filter = d.filter; hist.hand = null; renderSession(); }
  else if (d.hand) { hist.hand = Number(d.hand); renderSession(); }
  else if (d.act === 'history') { hist.id = null; send({ t: 'sessions' }); }
  else if (d.act === 'thisSession') send({ t: 'session', id: S.sessionId });
  else if (d.act === 'closeHistory') closeHistory();
  else if (d.act === 'seat' || d.act === 'spectate') {
    const name = $('#name').value.trim();
    if (!name) { toast('名前を入力してください'); return $('#name').focus(); }
    localStorage.setItem(key('name'), name);
    send({ t: d.act, name });
  } else if (d.act === 'ready' || d.act === 'unready') send({ t: 'ready', on: d.act === 'ready' });
  else if (d.act) {
    if (d.act === 'leave') sessionStorage.removeItem(key('watching'));
    send({ t: d.act });
  }
});

// ---- 設定メニュー ----
function showSteps() {
  $('#steps').innerHTML = STEPS.map((s) => `<button data-step="${s}" aria-pressed="${s === step}">${s}</button>`).join('');
}
$('#steps').addEventListener('click', (e) => {
  const v = e.target.closest('button')?.dataset.step;
  if (!v) return;
  step = Number(v);
  localStorage.setItem(key('step'), v);
  showSteps();
  $(`#steps [data-step="${v}"]`).focus();
});
showSteps();
function openMenu(open) {
  $('#menupop').hidden = !open;
  $('#menubtn').setAttribute('aria-expanded', open);
}
$('#menubtn').addEventListener('click', () => openMenu($('#menupop').hidden));
$('#keybtn').addEventListener('click', () => openMenu(false)); // キーコンフィグの画面は shortcuts.js が開く
document.addEventListener('pointerdown', (e) => { if (!$('#menu').contains(e.target)) openMenu(false); });
document.addEventListener('pointerdown', (e) => { if (!e.target.closest('#watchers, #eye')) openWatchers(false); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { openMenu(false); openWatchers(false); } });

initShortcuts({
  playing: () => !!S && S.you.role === 'player' && inPlay(),
  paused: () => S.phase === 'paused',
  togglePause: () => S.ending || send({ t: S.phase === 'paused' && !counting() ? 'resume' : 'pause' }),
  changed: () => {
    if (!S) return;
    renderBar();
    if ($('#main').dataset.mode === 'tables') renderTables();
  },
});
if (SERVER) {
  document.body.classList.add('never'); // 一度つながるまでは、案内の文を変える
  connect();
} else {
  $('#main').innerHTML = '<section class="panel"><h1>HU Poker</h1><p>代表の人から送られてきたURLを開いてください。</p><p class="dim">URLの # より後ろも必要です。設定は右上のメニューから変えられます。</p></section>';
}
