// どのサーバーにつなぐかを決める。
// 固定URLの画面（GitHub Pages）では、URLの # の後ろに代表のPCの接続先（Quick Tunnel の名前）が入る。
// 続けて「_回の番号」が付く。対戦の途中で接続先が変わっても、同じ回なら同じ席に戻れる。
// それ以外では、この画面を配ったサーバーにそのままつなぐ。
const meta = (name) => document.querySelector(`meta[name="${name}"]`)?.content;
/** 固定URLの画面かどうか */
export const REMOTE = meta('hu-remote') !== undefined;
/** 画面の版。代表のアプリと違うときに知らせるために使う */
export const BUILD = meta('hu-build');

// オーナー用のURLには、# の最後に「!鍵」が付く。アドレス欄から写して送られないよう、読んだらすぐに消す
const [place, ownerKey] = location.hash.slice(1).split('!');
const [name, run] = place.split('_');
/** このURLで渡されたオーナーの鍵。なければ undefined */
export const OWNER_KEY = ownerKey || undefined;
if (ownerKey !== undefined) history.replaceState(null, '', location.pathname + location.search + (place && `#${place}`));

function target() {
  if (!REMOTE) return location.origin;
  if (/^[a-z0-9]+([.-][a-z0-9]+)*$/.test(name)) // 「名前.z1」の形もある
    return `https://${name}.trycloudflare.com`;
  if (location.hostname === 'localhost' && /^localhost:\d+$/.test(name)) return `http://${name}`; // 公開前の試験用
  return null;
}
/** 接続先（https://…）。固定URLを接続先なしで開いたときは null */
export const SERVER = target();
/** 本人確認用の値を使い回してよい範囲。代表がアプリを起動するたびに変わり、接続先だけが変わったときは変わらない */
export const SCOPE = run ? `run:${run}` : SERVER;
if (REMOTE) addEventListener('hashchange', () => location.reload()); // 同じタブに新しいURLを貼ったとき
