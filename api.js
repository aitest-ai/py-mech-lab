// 和後端溝通：登入權杖存在這台瀏覽器
const TK = 'pml.token';
export const token = { get: () => { try { return localStorage.getItem(TK); } catch (e) { return null; } }, set: t => { try { t ? localStorage.setItem(TK, t) : localStorage.removeItem(TK); } catch (e) {} } };
let skew = 0; // 伺服器時間 - 本機時間
export const serverNow = () => Date.now() + skew;
export async function api(path, body, opt = {}) {
  const h = { 'content-type': 'application/json' }, t = token.get();
  if (t) h.authorization = 'Bearer ' + t;
  let r;
  try { r = await fetch('/api/' + path, { method: body === undefined ? 'GET' : 'POST', headers: h, body: body === undefined ? undefined : JSON.stringify(body), keepalive: !!opt.keepalive }); }
  catch (e) { throw new Error('連不上伺服器，請檢查網路'); }
  const d = await r.json().catch(() => ({ error: '伺服器回應格式錯誤' }));
  if (d && typeof d.now === 'number') skew = d.now - Date.now();
  if (!r.ok) { const e = new Error(d.error || ('錯誤 ' + r.status)); e.status = r.status; throw e; }
  return d;
}
