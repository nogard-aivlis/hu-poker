// 1セッション分の履歴を、単独で開けるHTMLファイル1つにして保存する。
// 文字や絵柄も全部入れるので、サーバーやインターネットがなくても見られる。

const text = async (url) => {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url} を読み込めません`);
  return r.text();
};
async function dataUrl(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url} を読み込めません`);
  const blob = await r.blob();
  return new Promise((resolve, reject) => {
    const f = new FileReader();
    f.onload = () => resolve(f.result);
    f.onerror = () => reject(f.error);
    f.readAsDataURL(blob);
  });
}

/** 保存したファイルの中で動く部分。ハンドの選択と、面の絞り込みだけ */
function viewer() {
  const $ = (s) => document.querySelector(s);
  const rows = [...document.querySelectorAll('tr[data-hand]')];
  const select = (row) => {
    for (const r of rows) r.classList.toggle('sel', r === row);
    $('.hdetail').innerHTML = $(`#hand${row.dataset.hand}`).innerHTML;
  };
  document.addEventListener('click', (e) => {
    const row = e.target.closest('tr[data-hand]');
    if (row) return select(row);
    const b = e.target.closest('[data-filter]');
    if (!b) return undefined;
    for (const x of document.querySelectorAll('[data-filter]')) x.classList.toggle('go', x === b);
    for (const r of rows) r.hidden = b.dataset.filter !== 'all' && r.dataset.table !== b.dataset.filter;
    const first = rows.find((r) => !r.hidden);
    if (first) select(first);
    return undefined;
  });
}

/** title・body・details・defs は、名前などを無害化したあとのHTML。fit は窓の大きさに合わせるスクリプト */
export async function saveSession({ title, body, details, defs, fit, fileName }) {
  const [css, font, license] = await Promise.all([
    text('style.css'), dataUrl('fonts/abril-fatface-400.woff2'), text('fonts/LICENSE-AbrilFatface.txt'),
  ]);
  const html = `<!doctype html>
<html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>HU Poker ${title}</title>
<style>${css.replace("url('fonts/abril-fatface-400.woff2')", () => `url('${font}')`)}</style></head>
<body>${defs}<div id="history"><div class="hbox"><div class="hhead"><strong>HU Poker</strong><h2>${title}</h2></div>${body}</div></div>
${details.map((d, i) => `<template id="hand${i}">${d}</template>`).join('\n')}
<script>${fit}\n(${viewer})();</script>
<script type="text/plain" id="font-license">${license}</script>
</body></html>`;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
  a.download = fileName.replace(/[\\/:*?"<>|\s]+/g, '_');
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}
