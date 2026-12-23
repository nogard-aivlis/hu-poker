// カードのSVG（自作）。viewBox は 100x140
const RANK_LABEL = { 11: 'J', 12: 'Q', 13: 'K', 14: 'A' };

// スート形状（100x100の枠内）0=♠ 1=♥ 2=♦ 3=♣
const SUIT_SHAPES = [
  '<path d="M50 6C86 38 94 60 78 74C66 84 54 78 50 68C52 80 56 88 64 94H36C44 88 48 80 50 68C46 78 34 84 22 74C6 60 14 38 50 6Z"/>',
  '<path d="M50 92C8 58 4 34 20 20C33 9 46 16 50 28C54 16 67 9 80 20C96 34 92 58 50 92Z"/>',
  '<path d="M50 4L88 50L50 96L12 50Z"/>',
  '<circle cx="50" cy="28" r="22"/><circle cx="27" cy="62" r="22"/><circle cx="73" cy="62" r="22"/><path d="M50 38L32 64H68Z"/><path d="M50 50L38 94H62Z"/>',
];
// 4色デッキ: ♠黒 ♥赤 ♦青 ♣緑
const SUIT_COLOR = ['#1a1a1a', '#d4262c', '#1f5fd0', '#1e8a3c'];
// スートの塗り（上が明るく下が濃い）と縁の色
const SUIT_GRAD = [['#5c5c5c', '#0b0b0b'], ['#ff7b80', '#bf1019'], ['#6ea6ff', '#1445b5'], ['#63d482', '#10702d']];
const SUIT_EDGE = ['#000000', '#6a0910', '#0a2868', '#073d18'];

const SERIF = "'Abril Fatface', Georgia, 'Times New Roman', serif";

// グラデーションやクリップは1か所に置いて、全てのカードから参照する
export const DEFS_SVG = `<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs>
${SUIT_GRAD.map(([a, b], i) => `<linearGradient id="sg${i}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient>`).join('')}
${SUIT_SHAPES.map((d, i) => `<clipPath id="sc${i}">${d}</clipPath>`).join('')}
<filter id="grayflat" color-interpolation-filters="sRGB" x="0" y="0" width="100%" height="100%"><feColorMatrix type="matrix" values=".3 .59 .11 0 0  .3 .59 .11 0 0  .3 .59 .11 0 0  0 0 0 1 0"/><feComponentTransfer><feFuncR type="discrete" tableValues=".86 .86 .86 .86 .86 .86 .86 .86 .13 .13"/><feFuncG type="discrete" tableValues=".86 .86 .86 .86 .86 .86 .86 .86 .13 .13"/><feFuncB type="discrete" tableValues=".86 .86 .86 .86 .86 .86 .86 .86 .13 .13"/></feComponentTransfer></filter>
<clipPath id="bkclip"><rect x="1.5" y="1.5" width="97" height="137" rx="10"/></clipPath>
<linearGradient id="cardface" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#f0ebdd"/></linearGradient>
</defs></svg>`;

export function rankLabel(r) {
  return RANK_LABEL[r] || String(r);
}

// hl=true: 役を作っているカード（黄色く強調）
export function cardSVG(card, extraClass = '', hl = false) {
  const s = card.s;
  const color = SUIT_COLOR[s];
  return `<svg class="card ${extraClass}${hl ? ' hl' : ''}" viewBox="0 0 100 140" aria-label="${rankLabel(card.r)}">
<rect x="1.5" y="1.5" width="97" height="137" rx="10" fill="${hl ? '#ffe541' : 'url(#cardface)'}" stroke="${hl ? '#d17a00' : '#555'}" stroke-width="${hl ? 4 : 3}"/>
${hl ? '' : `<rect x="8" y="8" width="84" height="124" rx="6" fill="none" stroke="${color}" stroke-opacity=".18" stroke-width="1.5"/>`}
<text x="50" y="${card.r === 10 ? 58 : 63}" text-anchor="middle" font-family="${SERIF}" font-weight="400" style="font-variant-numeric:lining-nums" font-size="${card.r === 10 ? 58 : 66}" fill="${color}">${rankLabel(card.r)}</text>
<g transform="translate(26 76) scale(.48)">
  <g fill="${SUIT_EDGE[s]}" stroke="${SUIT_EDGE[s]}" stroke-width="5" stroke-linejoin="round">${SUIT_SHAPES[s]}</g>
  <g clip-path="url(#sc${s})"><rect x="0" y="0" width="100" height="100" fill="url(#sg${s})"/><ellipse cx="36" cy="24" rx="24" ry="12" transform="rotate(-28 36 24)" fill="#fff" opacity=".3"/></g>
</g>
</svg>`;
}

export function backSVG(extraClass = '') {
  return `<svg class="card ${extraClass}" viewBox="0 0 100 140" aria-label="裏">
<g clip-path="url(#bkclip)"><image href="img/cardback.webp" x="1.5" y="1.5" width="97" height="137" preserveAspectRatio="xMidYMid slice"/></g>
<rect x="1.5" y="1.5" width="97" height="137" rx="10" fill="none" stroke="#f3e7d6" stroke-opacity=".8" stroke-width="${extraClass === 'cover' ? 3 : 2.4}"/>
</svg>`;
}

export function emptyCardSVG(extraClass = '') {
  return `<svg class="card ${extraClass}" viewBox="0 0 100 140" aria-hidden="true">
<rect x="3" y="3" width="94" height="134" rx="10" fill="none" stroke="currentColor" stroke-width="3" stroke-dasharray="7 6" opacity=".35"/>
</svg>`;
}

// 名前の横の王冠（現状一番強い人）。画像は img/crown.webp
export const CROWN_SVG = '<img class="crown" style="position:absolute" src="img/crown.webp" alt="現在トップ" draggable="false">';
