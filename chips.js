// 金額 → コイン。12.5bb=緑、2.5bb=赤、0.5bb=白。0.5bb未満の端数も白1枚で表す。
const PILE = 20;

export function coinsFor(amount, bb) {
  const [g, r, w] = [12.5 * bb, 2.5 * bb, 0.5 * bb];
  const green = Math.floor(amount / g);
  const red = Math.floor((amount % g) / r);
  const white = Math.ceil((amount % r) / w);
  return [...Array(green).fill('g'), ...Array(red).fill('r'), ...Array(white).fill('w')];
}

/** 4枚までは横並び、5枚以上は色ごとの山（一山20枚まで）。 */
export function coinsHtml(coins) {
  if (!coins.length) return '';
  const coin = (c, i) => `<i class="coin ${c}" style="--i:${i}"></i>`;
  if (coins.length <= 4) return `<span class="coins row4">${coins.map(coin).join('')}</span>`;
  const piles = [];
  for (const color of 'grw') {
    const same = coins.filter((c) => c === color);
    for (let i = 0; i < same.length; i += PILE) piles.push(same.slice(i, i + PILE));
  }
  return `<span class="coins">${piles.map((p) => `<span class="pile" style="--n:${p.length}">${p.map(coin).join('')}</span>`).join('')}</span>`;
}
