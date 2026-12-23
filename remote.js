// どのサーバーにつなぐかを決める。
// 固定URLの画面（GitHub Pages）では、URLの # の後ろに代表のPCの接続先（Quick Tunnel の名前）が入る。
// それ以外では、この画面を配ったサーバーにそのままつなぐ。
const meta = (name) => document.querySelector(`meta[name="${name}"]`)?.content;
/** 固定URLの画面かどうか */
export const REMOTE = meta('hu-remote') !== undefined;
/** 画面の版。代表のアプリと違うときに知らせるために使う */
export const BUILD = meta('hu-build');

function target() {
  if (!REMOTE) return location.origin;
  const name = location.hash.slice(1);
  if (/^[a-z0-9]+([.-][a-z0-9]+)*$/.test(name)) // 「名前.z1」の形もある
    return `https://${name}.trycloudflare.com`;
  if (location.hostname === 'localhost' && /^localhost:\d+$/.test(name)) return `http://${name}`; // 公開前の試験用
  return null;
}
/** 接続先（https://…）。固定URLを接続先なしで開いたときは null */
export const SERVER = target();
if (REMOTE) addEventListener('hashchange', () => location.reload()); // 同じタブに新しいURLを貼ったとき
