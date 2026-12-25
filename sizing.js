// アクション列から、ポットに対するベット・レイズの大きさ（％）を求める。金額は整数。
// actions の各要素の pot は「そのアクション直後のポット総額」。

/** 小数第1位を四捨五入した％。誤差が出ないよう整数だけで計算する。 */
const percent = (n, d) => Math.floor((200 * n + d) / (2 * d));

/** ストリート開始時のポット額（それより前のアクションで集まった合計） */
export function potAtStreet(actions, street) {
  return actions.findLast((a) => a.street < street)?.pot ?? 0;
}

/**
 * Bet  : ベット額 ÷ ベット前のポット
 * Raise: 上乗せ額 ÷ コールした後のポット
 *        上乗せ額 = レイズ後の合計 − 相手のベット額
 *        コールした後のポット = レイズ前のポット総額 + コールに必要な額
 */
export function sizePercent(actions, i) {
  const a = actions[i];
  if (a.type !== 'bet' && a.type !== 'raise') return null;
  const pot = actions[i - 1].pot;
  if (a.type === 'bet') return percent(a.amount, pot);
  const before = actions.slice(0, i).filter((x) => x.street === a.street);
  const current = Math.max(...before.map((x) => x.amount));
  const own = Math.max(0, ...before.filter((x) => x.seat === a.seat).map((x) => x.amount));
  return percent(a.amount - current, pot + current - own);
}

/**
 * ポットの percent ％分をレイズするときの合計額（sizePercent の逆算）。
 * pot は今のポット総額（相手のベットを含む）、current は相手のベット額、toCall はコールに必要な額。
 */
export function raiseTo(percent, { pot, current, toCall }) {
  return current + Math.round(((pot + toCall) * percent) / 100);
}

const PREFLOP_BB = [2.5, 10, 24]; // 2bet（RFI）、3bet、4bet。5bet以降はオールイン
/** プリフロップで使うレイズ額（合計）。決まった額が最低額に届かなければ最低額 */
export function preflopRaise(actions, { min, max }, bb) {
  const raises = actions.filter((a) => a.street === 0 && a.type === 'raise').length;
  const size = raises < PREFLOP_BB.length ? PREFLOP_BB[raises] * bb : max;
  return Math.min(max, Math.max(min, size));
}

/** 刻み幅の入力（bb）。0.01〜5で、小数は第2位まで。使えない値なら null */
export function parseStep(text) {
  const s = String(text ?? '').normalize('NFKC').trim();
  const n = Number(s);
  return /^(\d+\.?\d{0,2}|\.\d{1,2})$/.test(s) && n >= 0.01 && n <= 5 ? n : null;
}

/**
 * これからBetするとドンクベットになるか。
 * 前のストリートで最後にBet/Raiseした相手に対し、このストリートの最初のアクションでBetする場合。
 * 前のストリートが両者チェックなら該当しない。
 */
export function isDonkSpot(actions, seat, street) {
  if (street === 0 || actions.some((a) => a.street === street)) return false;
  const last = actions.findLast((a) => a.street === street - 1 && ['bet', 'raise'].includes(a.type));
  return !!last && last.seat !== seat;
}
