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
