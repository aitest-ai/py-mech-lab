// 兩版程式比較：逐行差異 + 成績變化（學生端與教師端共用）
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export function lineDiff(a, b) {
  const A = String(a || '').replace(/\s+$/, '').split('\n'), Bl = String(b || '').replace(/\s+$/, '').split('\n');
  const n = A.length, m = Bl.length;
  if (n * m > 250000) return Bl.map(t => ({ t, k: '=' }));
  const L = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = A[i] === Bl[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out = []; let i = 0, j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && A[i] === Bl[j]) { out.push({ t: A[i], k: '=' }); i++; j++; }
    else if (j < m && (i >= n || L[i][j + 1] >= L[i + 1][j])) { out.push({ t: Bl[j], k: '+' }); j++; }
    else { out.push({ t: A[i], k: '-' }); i++; }
  }
  return out;
}
const RV = { S: 4, A: 3, B: 2, C: 1 };
// prev / cur: { src, passed, total, steps, nodes, rank }
export function progress(prev, cur) {
  const notes = [], rows = [];
  const row = (name, p, c, better, fmt = x => x) => {
    if (p == null && c == null) return;
    let cls = '', arrow = '';
    if (p != null && c != null && p !== c) { const good = better(p, c); cls = good ? 'up' : 'down'; arrow = good ? '▲' : '▼'; }
    rows.push(`<tr><td>${name}</td><td>${p == null ? '–' : fmt(p)}</td><td class="${cls}">${c == null ? '–' : fmt(c)} ${arrow}</td></tr>`);
  };
  row('通過測資', prev.passed, cur.passed, (p, c) => c > p, x => `${x}/${cur.total || prev.total || '?'}`);
  row('執行步數', prev.steps, cur.steps, (p, c) => c < p);
  row('程式大小', prev.nodes, cur.nodes, (p, c) => c < p);
  row('評等', prev.rank, cur.rank, (p, c) => (RV[c] || 0) > (RV[p] || 0));
  if (cur.passed != null && prev.passed != null && cur.passed !== prev.passed) notes.push(cur.passed > prev.passed ? `多通過 ${cur.passed - prev.passed} 筆測資` : `少通過 ${prev.passed - cur.passed} 筆測資`);
  if (cur.steps != null && prev.steps != null && cur.steps !== prev.steps) notes.push(cur.steps < prev.steps ? `步數少了 ${prev.steps - cur.steps} 步` : `步數多了 ${cur.steps - prev.steps} 步`);
  if (cur.nodes != null && prev.nodes != null && cur.nodes !== prev.nodes) notes.push(cur.nodes < prev.nodes ? `程式精簡了 ${prev.nodes - cur.nodes}` : `程式變長了 ${cur.nodes - prev.nodes}`);
  if (cur.rank && prev.rank && cur.rank !== prev.rank) notes.push(`評等從 ${prev.rank} ${RV[cur.rank] > RV[prev.rank] ? '升到' : '降到'} ${cur.rank}`);
  else if (cur.rank && !prev.rank) notes.push(`第一次全部通過，拿到 ${cur.rank}`);
  const d = lineDiff(prev.src, cur.src), add = d.filter(x => x.k === '+').length, del = d.filter(x => x.k === '-').length;
  const code = d.map(x => `<div class="dl ${x.k === '+' ? 'add' : x.k === '-' ? 'del' : ''}"><span>${x.k === '=' ? ' ' : x.k}</span>${esc(x.t) || ' '}</div>`).join('');
  const summary = (notes.length ? notes.join('，') : (add || del ? '成績沒有變化' : '程式和上一版一樣')) + (add || del ? `（改了：新增 ${add} 行、刪除 ${del} 行）` : '');
  return { summary, html: `<table class="cmpT"><tr><th></th><th>上一版</th><th>這一版</th></tr>${rows.join('')}</table><div class="dcode">${code}</div>`, add, del };
}
export const DIFF_CSS = `.cmpT{border-collapse:collapse;font-size:13px;margin:6px 0}.cmpT td,.cmpT th{padding:3px 10px;border-bottom:1px solid #2a3646;text-align:left}.cmpT th{color:#8a9bb0;font-weight:500}.cmpT .up{color:#4dff9a}.cmpT .down{color:#ff8fa3}
.dcode{font:12.5px/1.5 "JetBrains Mono",ui-monospace,Consolas,monospace;background:#05070b;border:1px solid #2a3646;max-height:260px;overflow:auto;padding:6px 0;white-space:pre}
.dl{padding:0 10px}.dl span{display:inline-block;width:16px;color:#8a9bb0}.dl.add{background:#1d5c3a55;color:#c9ffe0}.dl.add span{color:#4dff9a}.dl.del{background:#6b1d2d55;color:#ffd0d8;text-decoration:line-through;text-decoration-color:#ff8fa388}.dl.del span{color:#ff8fa3}`;
