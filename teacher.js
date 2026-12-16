import { api, token, serverNow } from './api.js';
import { progress, DIFF_CSS } from './diff.js';
import { startPython } from './pyboot.js';
{ const st = document.createElement('style'); st.textContent = DIFF_CSS; document.head.appendChild(st); }

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const SLOTS = ['sensor', 'weapon', 'armor', 'core', 'energy', 'thrust'];
const SN = { sensor: '頭部', weapon: '武器', armor: '胸甲', core: '核心', energy: '能源', thrust: '推進', tactic: '戰術', paint: '外觀' };
const RP = { S: 100, A: 85, B: 70, C: 55 };
const fmt = t => { if (!t) return '–'; const d = new Date(t); return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const mins = ms => Math.round((ms || 0) / 60000);
let ME = null, DATA = null, PY = null;

/* ---------- 登入與分頁 ---------- */
const TABS = [['students', '學生總覽'], ['detail', '個別歷程'], ['events', '正式淘汰賽'], ['grades', '期末成績'], ['admin', '帳號與名單']];
function tab(k) { document.querySelectorAll('.tab').forEach(t => t.classList.toggle('on', t.id === 't-' + k)); document.querySelectorAll('#nav button').forEach(b => b.classList.toggle('on', b.dataset.t === k)); if (k === 'grades') calcGrades(); if (k === 'events') loadEvents(); if (k === 'admin') loadAdmin(); }
async function init() {
  try { ME = (await api('me')).user; } catch (e) { ME = null; }
  if (!ME || (ME.role !== 'teacher' && ME.role !== 'admin')) { $('login').hidden = false; $('nav').innerHTML = ''; return; }
  if (ME.must_change) { location.href = '/'; return; }
  $('login').hidden = true; $('who').textContent = `${ME.name}（${ME.role === 'admin' ? '系統管理員' : '教師'}）`;
  $('nav').innerHTML = TABS.map(([k, n]) => `<button data-t="${k}">${n}</button>`).join('');
  $('nav').onclick = e => { const b = e.target.closest('button'); if (b) tab(b.dataset.t); };
  await loadStudents(); tab('students');
  resumeHost();
}
$('lgo').onclick = async () => { try { const d = await api('login', { login: $('lid').value.trim(), pw: $('lpw').value }); token.set(d.token); init(); } catch (e) { $('lmsg').textContent = e.message; } };
$('lpw').onkeydown = e => { if (e.key === 'Enter') $('lgo').click(); };
$('out').onclick = async () => { await api('logout', {}).catch(() => {}); token.set(null); location.reload(); };

/* ---------- 學生總覽 ---------- */
function agg() {
  const by = id => ({ mods: {}, tel: {}, ver: {}, lo: null, sv: null });
  const M = {}; DATA.users.forEach(u => M[u.id] = Object.assign(by(), { u }));
  DATA.mods.forEach(m => M[m.user_id] && (M[m.user_id].mods[m.slot] = m));
  DATA.tel.forEach(t => M[t.user_id] && (M[t.user_id].tel = t));
  DATA.ver.forEach(v => M[v.user_id] && (M[v.user_id].ver = v));
  DATA.lo.forEach(l => M[l.user_id] && (M[l.user_id].lo = l));
  DATA.sv.forEach(s => M[s.user_id] && (M[s.user_id].sv = s));
  Object.values(M).forEach(x => {
    const typed = x.tel.typed || 0, pasted = x.tel.pasted || 0, nmod = Object.keys(x.mods).length;
    x.ratio = typed + pasted ? typed / (typed + pasted) : null;
    x.flags = [];
    if (pasted > 200 && pasted > typed) x.flags.push(['大量貼上', '']);
    if (nmod >= 2 && typed < 80) x.flags.push(['打字很少', 'warn']);
  });
  return M;
}
let AG = {}, sortK = 'login', sortD = 1;
async function loadStudents() { DATA = await api('t/students'); AG = agg(); renderStudents(); }
$('reload').onclick = loadStudents; $('q').oninput = renderStudents; $('grp').onchange = renderStudents;
function renderStudents() {
  const q = $('q').value.trim(), g = $('grp').value;
  let rows = Object.values(AG).filter(x => (!q || x.u.name.includes(q) || x.u.login.includes(q)) && (!g || (x.u.grp || '').includes(g)));
  const key = { login: x => x.u.login, name: x => x.u.name, mods: x => Object.values(x.mods).reduce((a, m) => a + (RP[m.v_rank || m.rank] || 0), 0), rating: x => x.lo ? x.lo.rating : 0, time: x => x.tel.ms || 0, ratio: x => x.ratio ?? -1, tests: x => x.tel.tests || 0, seen: x => x.u.last_seen || 0 }[sortK] || (x => x.u.login);
  rows.sort((a, b) => (key(a) > key(b) ? 1 : key(a) < key(b) ? -1 : 0) * sortD);
  const all = Object.values(AG);
  $('kpi').innerHTML = [['學生', all.length], ['已啟用帳號', all.filter(x => !x.u.must_change).length], ['機甲完成（可上場）', all.filter(x => x.lo && x.lo.ready).length], ['今天上線', all.filter(x => x.u.last_seen > Date.now() - 864e5).length], ['需要留意', all.filter(x => x.flags.length).length]].map(([n, v]) => `<div><span class="mute">${n}</span><b>${v}</b></div>`).join('');
  const th = (k, n, c = '') => `<th data-k="${k}" class="${c}">${n}${sortK === k ? (sortD > 0 ? ' ▲' : ' ▼') : ''}</th>`;
  $('stbl').innerHTML = `<tr>${th('login', '學號')}${th('name', '姓名')}<th>組別</th>${th('mods', '模組評等')}<th>章節</th>${th('rating', 'PVP', 'num')}${th('time', '投入（分）', 'num')}${th('ratio', '自行打字', 'num')}${th('tests', '測試次數', 'num')}${th('seen', '最近上線')}<th>留意</th><th></th></tr>` +
    rows.map(x => `<tr><td class="mono">${esc(x.u.login)}</td><td>${esc(x.u.name)}${x.u.must_change ? ' <span class="mute">（未啟用）</span>' : ''}</td><td class="mute">${esc(x.u.grp || '')}</td>
      <td>${SLOTS.map(s => { const m = x.mods[s]; const r = m ? (m.v_rank || m.rank) : '–'; return `<span class="rk ${m ? r : ''} ${m && m.v_rank ? 'v' : ''}" title="${SN[s]}">${r}</span>`; }).join('')}</td>
      <td class="mute">${x.sv ? (x.sv.cleared || []).length : 0}/3${x.sv && x.sv.tactic ? '・戰術' : ''}${x.sv && x.sv.paint ? '・外觀' : ''}</td>
      <td class="num">${x.lo && x.lo.ready ? `${Math.round(x.lo.rating)}<br><span class="mute">${x.lo.wins}/${x.lo.games}</span>` : '–'}</td>
      <td class="num">${mins(x.tel.ms)}</td><td class="num">${x.ratio == null ? '–' : Math.round(x.ratio * 100) + '%'}</td><td class="num">${x.tel.tests || 0}</td>
      <td class="mute">${fmt(x.u.last_seen)}</td><td>${x.flags.map(([f, c]) => `<span class="flag ${c}">${f}</span>`).join('')}</td>
      <td style="white-space:nowrap"><button class="btn sm" data-d="${x.u.id}">歷程</button> <button class="btn sm ghost" data-r="${x.u.id}">重設密碼</button></td></tr>`).join('');
}
$('stbl').onclick = async e => {
  const h = e.target.closest('th[data-k]'); if (h) { if (sortK === h.dataset.k) sortD = -sortD; else { sortK = h.dataset.k; sortD = 1; } return renderStudents(); }
  const d = e.target.closest('[data-d]'); if (d) return openDetail(+d.dataset.d);
  const r = e.target.closest('[data-r]');
  if (r) { const x = AG[+r.dataset.r]; if (!confirm(`把 ${x.u.name} 的密碼重設成學號？學生下次登入要重新設定密碼。`)) return; try { await api('t/resetpw', { id: x.u.id }); alert('已重設，密碼是學號 ' + x.u.login); loadStudents(); } catch (er) { alert(er.message); } }
};

/* ---------- 驗算評等：用學生的原始碼在這台電腦重新跑測試 ---------- */
async function py() { if (!PY) { $('vmsg').textContent = '正在啟動 Python…'; PY = await startPython(); } return PY; }
const pyCall = (fn, ...a) => JSON.parse(PY.globals.get(fn)(...a));
function gradeAll(rows) { // rows: {user_id, slot, src}
  return rows.map(m => { let g; try { g = pyCall('grade', m.slot, m.src); } catch (e) { g = { ok: false }; } return { user_id: m.user_id, slot: m.slot, rank: g.ok && g.rank ? g.rank : 'X', src: m.src }; });
}
$('verifyAll').onclick = async () => {
  try {
    await py(); const ids = Object.keys(AG).map(Number);
    $('vmsg').textContent = '取得原始碼…'; const sp = await api('t/specs', { ids });
    $('vmsg').textContent = `驗算 ${sp.mods.length} 個模組…`; await new Promise(r => setTimeout(r, 30));
    const res = gradeAll(sp.mods);
    for (let i = 0; i < res.length; i += 100) await api('t/verify', { rows: res.slice(i, i + 100) });
    const diff = res.filter(r => { const m = AG[r.user_id].mods[r.slot]; return m && m.rank !== r.rank; });
    $('vmsg').className = 'msg ok'; $('vmsg').textContent = `驗算完成。${diff.length ? `有 ${diff.length} 個模組的評等和學生端記錄不同，已改用驗算結果（紅色 X 代表重新測試沒有通過）。` : '全部和學生端記錄一致。'}`;
    loadStudents();
  } catch (e) { $('vmsg').className = 'msg bad'; $('vmsg').textContent = e.message; }
};

/* ---------- 個別歷程 ---------- */
async function openDetail(id) {
  tab('detail'); $('detail').innerHTML = '<div class="card">載入中…</div>';
  const d = await api('t/student?id=' + id), u = d.user, x = AG[id];
  const tel = d.telemetry, sum = k => tel.reduce((a, t) => a + (t[k] || 0), 0);
  const bySlot = {}; d.versions.forEach(v => (bySlot[v.slot] = bySlot[v.slot] || []).push(v));
  const telBy = {}; tel.forEach(t => { const o = telBy[t.slot] = telBy[t.slot] || { ms: 0, typed: 0, pasted: 0, pe: 0, tests: 0 }; o.ms += t.active_ms; o.typed += t.typed; o.pasted += t.pasted; o.pe += t.paste_events; o.tests += t.tests; });
  const verHtml = slot => {
    const vs = bySlot[slot] || []; if (!vs.length) return '<p class="mute">沒有紀錄</p>';
    return vs.map((v, i) => {
      const prev = vs[i - 1], cur = { src: v.src, passed: v.passed, total: v.total, steps: v.steps, nodes: v.nodes, rank: v.rank };
      const p = prev ? progress({ src: prev.src, passed: prev.passed, total: prev.total, steps: prev.steps, nodes: prev.nodes, rank: prev.rank }, cur) : null;
      const gap = prev ? Math.round((v.created_at - prev.created_at) / 1000) : null;
      const status = v.kind === 'install' ? '<b style="color:var(--ok)">安裝</b>' : v.err ? '<span style="color:var(--red)">出錯</span>' : v.total ? `${v.passed}/${v.total}` : '試跑';
      return `<details class="ver"><summary><span class="mono mute">#${i + 1}</span><span>${fmt(v.created_at)}</span>${gap != null ? `<span class="mute">（距上一版 ${gap < 120 ? gap + ' 秒' : Math.round(gap / 60) + ' 分'}）</span>` : ''}<span>${status}</span>${v.rank ? `<span class="rk ${v.rank}">${v.rank}</span>` : ''}${v.steps != null ? `<span class="mute">步數 ${v.steps}・大小 ${v.nodes ?? '–'}</span>` : ''}<span class="mute">${p ? esc(p.summary) : '第一版'}</span></summary><div>${v.err ? `<div style="color:var(--red)">${esc(v.err)}</div>` : ''}${p ? p.html : `<pre>${esc(v.src)}</pre>`}</div></details>`;
    }).join('');
  };
  const slots = SLOTS.concat(['tactic', 'paint']).filter(s => bySlot[s] || telBy[s]);
  $('detail').innerHTML = `<div class="card"><div class="row"><h2 style="margin:0">${esc(u.name)} <span class="mute mono">${esc(u.login)}</span></h2><span class="mute">${esc(u.grp || '')}・最近上線 ${fmt(u.last_seen)}</span><span class="sp"></span>${(x ? x.flags : []).map(([f, c]) => `<span class="flag ${c}">${f}</span>`).join('')}</div>
    <div class="kpi" style="margin-top:10px"><div><span class="mute">專注寫程式</span><b>${mins(sum('active_ms'))} 分</b></div><div><span class="mute">自己打的字</span><b>${sum('typed')}</b></div><div><span class="mute">貼上的字</span><b>${sum('pasted')}</b><span class="mute">${sum('paste_events')} 次</span></div><div><span class="mute">執行測試</span><b>${sum('tests')} 次</b></div><div><span class="mute">程式版本</span><b>${d.versions.length}</b></div><div><span class="mute">PVP</span><b>${d.pvp.length} 場</b></div></div></div>
    ${slots.map(s => { const t = telBy[s] || {}, m = d.mods.find(q => q.slot === s); return `<div class="card"><div class="row"><h2 style="margin:0">${SN[s]}</h2>${m ? `<span class="rk ${m.v_rank || m.rank} ${m.v_rank ? 'v' : ''}">${m.v_rank || m.rank}</span><span class="mute">安裝於 ${fmt(m.updated_at)}</span>` : ''}<span class="sp"></span><span class="mute">專注 ${mins(t.ms)} 分・打字 ${t.typed || 0}・貼上 ${t.pasted || 0}（${t.pe || 0} 次）・測試 ${t.tests || 0} 次</span></div>${verHtml(s)}</div>`; }).join('')}
    <div class="card"><h2>PVP 紀錄</h2><table><tr><th>時間</th><th>對手</th><th>結果</th><th class="num">積分變化</th></tr>${d.pvp.map(p => { const a = p.a === id, won = a ? p.winner === 0 : p.winner === 1; return `<tr><td>${fmt(p.done_at)}</td><td>${esc(a ? (p.npc ? '電腦 ' + p.npc : p.bn) : p.an)}</td><td>${won ? '勝' : '敗'}</td><td class="num">${a ? p.delta : -p.delta}</td></tr>`; }).join('') || '<tr><td colspan="4" class="mute">沒有</td></tr>'}</table></div>`;
}

/* ================= 正式淘汰賽：雙敗賽程 ================= */
function buildBracket(players) { // players：依種子排好的 user id
  const N = players.length; let P = 1; while (P < N) P *= 2; if (P < 2) P = 2;
  const R = Math.log2(P), M = {}, rounds = [];
  const order = (n => { let o = [1]; while (o.length < n) { const m = o.length * 2 + 1; o = o.flatMap(x => [x, m - x]); } return o; })(P);
  const add = (k, label, A, B) => { M[k] = { k, label, A, B }; return k; };
  for (let r = 1; r <= R; r++) {
    const key = 'W' + r, cnt = P / 2 ** r, label = r === R ? '勝部決賽' : r === R - 1 ? '勝部準決賽' : `勝部第 ${r} 輪`;
    rounds.push({ key, label });
    for (let j = 1; j <= cnt; j++) add(`${key}-${j}`, cnt > 1 ? `${label} ${j}` : label, r === 1 ? { seed: order[2 * j - 2] } : { w: `W${r - 1}-${2 * j - 1}` }, r === 1 ? { seed: order[2 * j - 1] } : { w: `W${r - 1}-${2 * j}` });
  }
  const LR = 2 * (R - 1);
  for (let r = 1; r <= LR; r++) {
    const key = 'L' + r, label = r === LR ? '敗部決賽' : `敗部第 ${r} 輪`; rounds.push({ key, label });
    if (r === 1) { const cnt = P / 4; for (let j = 1; j <= cnt; j++) add(`L1-${j}`, cnt > 1 ? `${label} ${j}` : label, { l: `W1-${2 * j - 1}` }, { l: `W1-${2 * j}` }); continue; }
    const k = Math.floor(r / 2), cnt = P / 2 ** (k + 1);
    for (let j = 1; j <= cnt; j++) {
      if (r % 2 === 0) add(`L${r}-${j}`, cnt > 1 ? `${label} ${j}` : label, { w: `L${r - 1}-${j}` }, { l: `W${k + 1}-${cnt + 1 - j}` });
      else add(`L${r}-${j}`, cnt > 1 ? `${label} ${j}` : label, { w: `L${r - 1}-${2 * j - 1}` }, { w: `L${r - 1}-${2 * j}` });
    }
  }
  rounds.push({ key: 'G1', label: '總決賽' }, { key: 'G2', label: '總決賽加賽' });
  add('G1-1', '總決賽', { w: `W${R}-1` }, LR ? { w: `L${LR}-1` } : { l: `W${R}-1` });
  add('G2-1', '總決賽加賽', { w: 'G1-1', side: 0 }, { w: 'G1-1', side: 1 });
  return { size: P, rounds, M };
}
const BYE = -1;
function resolve(st, src) { // 回傳 user id、BYE，或 null（還沒決定）
  if (src.seed) return st.players[src.seed - 1] ?? BYE;
  const r = st.res[src.w || src.l]; if (!r) return null;
  if (src.side !== undefined) return src.side === 0 ? r.a : r.b; // 加賽沿用原本的兩邊
  return src.w ? r.win : r.lose;
}
function settle(st) { // 處理輪空、決定哪些對戰可以開打；回傳可以開打的場次
  const ready = [];
  for (let changed = true; changed;) {
    changed = false;
    for (const m of Object.values(st.B.M)) {
      if (st.res[m.k]) continue;
      if (m.k === 'G2-1') { const g = st.res['G1-1']; if (!g) continue; if (g.win === g.a) { st.res[m.k] = { void: 1, a: g.a, b: g.b, win: g.win, lose: g.lose }; changed = true; continue; } }
      const a = resolve(st, m.A), b = resolve(st, m.B);
      if (a === null || b === null) continue;
      if (a === BYE || b === BYE) { st.res[m.k] = { a, b, win: a === BYE ? b : a, lose: BYE, bye: 1 }; changed = true; continue; }
      ready.push({ ...m, a, b });
    }
  }
  return ready;
}
function placements(st) { // 名次：冠軍 1、亞軍 2，其餘依在敗部被淘汰的輪次
  const out = {}, P = st.players;
  const g = st.res['G2-1'] && !st.res['G2-1'].void ? st.res['G2-1'] : st.res['G1-1'];
  if (!g) return null;
  out[g.win] = 1; out[g.lose] = 2;
  const Lk = Object.keys(st.B.M).filter(k => k[0] === 'L').map(k => +k.slice(1).split('-')[0]); const LR = Lk.length ? Math.max(...Lk) : 0;
  let place = 3;
  for (let r = LR; r >= 1; r--) {
    const losers = Object.keys(st.res).filter(k => k.startsWith(`L${r}-`)).map(k => st.res[k].lose).filter(x => x !== BYE && x != null && !out[x]);
    losers.forEach(x => out[x] = place); place += losers.length;
  }
  P.forEach(x => { if (!out[x]) out[x] = place; });
  return out;
}

/* ---------- 時間估算：模擬剩下還要打幾輪（取最壞情況） ---------- */
function estimateWaves(st, sims = 40) {
  let worst = 0;
  for (let k = 0; k < sims; k++) {
    const c = { players: st.players, B: st.B, res: JSON.parse(JSON.stringify(st.res)) }; let w = 0;
    for (;;) { const ready = settle(c); if (!ready.length) break; ready.forEach(m => { const aw = k === 0 ? (m.k === 'G1-1' ? false : true) : Math.random() < 0.5; c.res[m.k] = { a: m.a, b: m.b, win: aw ? m.a : m.b, lose: aw ? m.b : m.a }; }); w++; }
    worst = Math.max(worst, w);
  }
  return worst;
}
const MATCH_MS = 100000; // 一場（含開打倒數）大約 1 分 40 秒，開賽後改用實際平均
function planPrep(st) { // 依剩餘時間分配每輪整備時間（分鐘）
  if (!st.budget) return st.prep;
  const rem = estimateWaves(st); if (!rem) return 0;
  const avg = st.playedMs && st.wave ? st.playedMs / st.wave : MATCH_MS;
  const left = st.budget.end_at - serverNow() - rem * avg;
  return Math.max(0.5, Math.min(20, left / rem / 60000));
}
const hhmm = t => { const d = new Date(t); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
/* ---------- 賽事列表與主控台 ---------- */
let HOST = null; // { id, name, st }
async function loadEvents() {
  const l = await api('t/events');
  $('evList').innerHTML = l.rows.length ? `<table><tr><th>名稱</th><th>狀態</th><th>建立</th><th></th></tr>${l.rows.map(r => `<tr><td>${esc(r.name)}</td><td>${{ draft: '準備中', running: '進行中', done: '已結束' }[r.status] || r.status}</td><td>${fmt(r.created_at)}</td><td><button class="btn sm" data-open="${r.id}">${r.status === 'done' ? '查看' : '主控台'}</button> ${r.status !== 'running' ? `<button class="btn sm danger" data-del="${r.id}">刪除</button>` : ''}</td></tr>`).join('')}</table>` : '<p class="mute">還沒有賽事。</p>';
  const gs = $('gEv'); const cur = gs.value; gs.innerHTML = '<option value="">（不計入淘汰賽）</option>' + l.rows.filter(r => r.status === 'done').map(r => `<option value="${r.id}">${esc(r.name)}</option>`).join(''); if (cur) gs.value = cur; else if (l.rows.find(r => r.status === 'done')) gs.value = l.rows.find(r => r.status === 'done').id;
}
$('evList').onclick = async e => {
  const o = e.target.closest('[data-open]'), d = e.target.closest('[data-del]');
  if (o) openHost(+o.dataset.open);
  if (d && confirm('確定刪除這個賽事？')) { await api('t/event/delete', { id: +d.dataset.del }); loadEvents(); }
};
$('evNew').onclick = async () => {
  const r = await api('t/ready');
  if (r.rows.length < 2) return alert('至少要有 2 位同學的機甲完成才能開賽（目前 ' + r.rows.length + ' 位）。');
  $('evHost').innerHTML = `<div class="card"><h2>建立新賽事</h2><div class="row"><label>名稱 <input id="enm" value="期末機甲淘汰賽" style="width:220px"></label><label>開賽倒數 <input id="efirst" type="number" min="0" max="30" value="2" style="width:70px"> 分鐘</label></div>
    <div class="row" style="margin-top:8px"><label><input type="radio" name="emode" value="budget" checked> 依課程長度自動分配：整場賽事 <input id="etotal" type="number" min="10" max="600" value="100" style="width:80px"> 分鐘</label><label><input type="radio" name="emode" value="fixed"> 每輪固定整備 <input id="eprep" type="number" min="0" max="30" value="3" style="width:70px"> 分鐘</label></div>
    <div id="eplan" class="mute" style="margin-top:6px"></div>
    <h3>參賽名單（${r.rows.length} 位機甲已完成，依 PVP 積分排種子）</h3><div class="row"><button class="btn sm ghost" id="eall">全選</button><button class="btn sm ghost" id="enone">全不選</button></div>
    <div style="columns:3 220px;margin:8px 0">${r.rows.map((x, i) => `<label style="display:block"><input type="checkbox" class="ep" value="${x.id}" data-n="${esc(x.name)}" checked> ${i + 1}. ${esc(x.name)} <span class="mute">${Math.round(x.rating)}</span></label>`).join('')}</div>
    <button class="btn hot" id="ecreate">建立並開始倒數</button></div>`;
  const plan = () => {
    const ids = [...document.querySelectorAll('.ep:checked')].map(c => +c.value); if (ids.length < 2) { $('eplan').textContent = '至少選 2 位'; return; }
    const st = { players: ids, B: buildBracket(ids), res: {} }, w = estimateWaves(st), first = +$('efirst').value || 0;
    const budget = document.querySelector('[name=emode]:checked').value === 'budget';
    if (budget) { const tot = +$('etotal').value || 100, prep = (tot - first - w * MATCH_MS / 60000) / w;
      $('eplan').innerHTML = `預計最多 ${w} 輪（每輪的比賽同時進行，一場約 1.7 分鐘）。${prep < 0.5 ? `<b style="color:var(--red)">時間不夠：至少需要約 ${Math.ceil(first + w * (MATCH_MS / 60000 + 0.5))} 分鐘。</b>` : `每輪整備約 <b>${prep.toFixed(1)} 分鐘</b>，預計 <b>${hhmm(serverNow() + (+$('etotal').value || 100) * 60000)}</b> 結束。`}每打完一輪會依實際剩餘時間重新分配。`; }
    else { const prep = +$('eprep').value || 0; $('eplan').innerHTML = `預計最多 ${w} 輪，大約 <b>${Math.ceil(first + w * (MATCH_MS / 60000 + prep))} 分鐘</b>，約 ${hhmm(serverNow() + (first + w * (MATCH_MS / 60000 + prep)) * 60000)} 結束。`; }
  };
  $('evHost').oninput = plan; $('evHost').onchange = plan; plan();
  $('eall').onclick = () => document.querySelectorAll('.ep').forEach(c => c.checked = true);
  $('enone').onclick = () => document.querySelectorAll('.ep').forEach(c => c.checked = false);
  $('ecreate').onclick = async () => {
    const pick = [...document.querySelectorAll('.ep:checked')]; if (pick.length < 2) return alert('至少選 2 位');
    const players = pick.map(c => +c.value), names = Object.fromEntries(pick.map(c => [c.value, c.dataset.n]));
    const B = buildBracket(players), prep = Math.max(0, +$('eprep').value || 0), first = Math.max(0, +$('efirst').value || 0);
    const budget = document.querySelector('[name=emode]:checked').value === 'budget' ? { end_at: serverNow() + Math.max(10, +$('etotal').value || 100) * 60000 } : null;
    const st = { players, names, B, res: {}, wave: 0, prep, budget, playedMs: 0, rounds: B.rounds, next_at: serverNow() + first * 60000, next_label: '第 1 輪', out: [] };
    const { id } = await api('t/event', { name: $('enm').value || '淘汰賽', data: pub(st) });
    HOST = { id, name: $('enm').value || '淘汰賽', st, status: 'running' };
    await saveHost(); await pushMatches(Object.values(B.M).map(m => ({ mkey: m.k, label: m.label }))); settleAndPush();
    loadEvents(); hostLoop();
  };
};
const pub = st => ({ players: st.players, names: st.names, rounds: st.rounds, next_at: st.next_at, next_label: st.next_label, out: st.out, champion: st.champion || null, phase_text: st.phase_text || '', placements: st.placements || null, host: st });
async function saveHost() { await api('t/event', { id: HOST.id, name: HOST.name, status: HOST.status, data: pub(HOST.st) }); }
async function pushMatches(rows) { for (let i = 0; i < rows.length; i += 4) await api('t/matches', { event: HOST.id, rows: rows.slice(i, i + 4) }); }
async function settleAndPush() { // 輪空直接晉級，並把已決定的對手寫上賽程
  const st = HOST.st; settle(st);
  const rows = Object.values(st.B.M).map(m => { const r = st.res[m.k]; const a = r ? r.a : resolve(st, m.A), b = r ? r.b : resolve(st, m.B); return { mkey: m.k, label: m.label, a: a > 0 ? a : null, b: b > 0 ? b : null, winner: r && (r.bye || r.void) ? (r.win === r.a ? 0 : 1) : undefined }; })
    .filter(x => x.a || x.b);
  await pushMatches(rows);
}
async function openHost(id) {
  const d = await api('event?id=' + id);
  if (!d.event.data.host) return alert('這個賽事資料不完整');
  HOST = { id, name: d.event.name, st: d.event.data.host, status: d.event.status, matches: d.matches };
  renderHost(); if (HOST.status === 'running') hostLoop();
}
async function resumeHost() { try { const l = await api('t/events'); const r = l.rows.find(x => x.status === 'running'); if (r) { await openHost(r.id); } } catch (e) {} }

let looping = false;
async function hostLoop() {
  if (looping) return; looping = true;
  while (HOST && HOST.status === 'running') {
    try {
      const st = HOST.st, t = serverNow();
      if (st.busyUntil && t < st.busyUntil) { /* 這一輪還在直播 */ }
      else if (st.busyUntil) { st.busyUntil = 0; const ready = settle(st); if (!ready.length) await finishEvent(); else { st.cur_prep = planPrep(st); st.next_at = serverNow() + st.cur_prep * 60000; st.next_label = `第 ${st.wave + 1} 輪`; st.phase_text = ''; await saveHost(); } }
      else if (st.next_at && t >= st.next_at) await playWave();
    } catch (e) { console.error(e); $('hmsg') && ($('hmsg').textContent = '錯誤：' + e.message + '（會自動重試）'); }
    renderHost();
    await new Promise(r => setTimeout(r, 1000));
  }
  looping = false; renderHost();
}
async function playWave() {
  const st = HOST.st, ready = settle(st);
  if (!ready.length) return finishEvent();
  await py();
  st.phase_text = `第 ${st.wave + 1} 輪：鎖定程式、計算對戰中…`; st.next_at = null; await saveHost(); renderHost();
  const ids = [...new Set(ready.flatMap(m => [m.a, m.b]))];
  const sp = await api('t/specs', { ids });
  const graded = gradeAll(sp.mods);
  const spec = {}, meta = {};
  ids.forEach(id => {
    const mods = {}, ranks = {};
    graded.filter(g => g.user_id === id && g.rank !== 'X').forEach(g => { mods[g.slot] = g.src; ranks[g.slot] = g.rank; });
    const s = sp.saves.find(x => x.user_id === id) || {};
    const full = SLOTS.every(k => ranks[k]);
    spec[id] = { mods, ranks, tactic: full ? s.tactic : null };
    meta[id] = { name: st.names[id], palette: s.paint || 'hero', ranks };
  });
  const start = serverNow() + 10000; let end = start; const rows = [];
  for (const m of ready) {
    const seed = 1 + Math.floor(Math.random() * 99999);
    let res = pyCall('battle', JSON.stringify(spec[m.a]), JSON.stringify(spec[m.b]), seed);
    if (!res.ok) { // 戰術晶片有錯：改用預設戰術再算一次
      const sa = { ...spec[m.a], tactic: null }, sb = { ...spec[m.b], tactic: null };
      res = pyCall('battle', JSON.stringify(sa), JSON.stringify(sb), seed);
    }
    const dur = res.rounds.reduce((a, r) => a + (r.turns.length + 2) * 1000, 0) + 1500;
    const win = res.winner === 0 ? m.a : m.b, lose = res.winner === 0 ? m.b : m.a;
    st.res[m.k] = { a: m.a, b: m.b, win, lose, wins: res.wins };
    rows.push({ mkey: m.k, label: m.label, a: m.a, b: m.b, winner: res.winner, wave: st.wave + 1, start_at: start, dur, result: { res, a: meta[m.a], b: meta[m.b].palette === 'hero' ? { ...meta[m.b], palette: 'crimson' } : meta[m.b] } });
    end = Math.max(end, start + dur);
    // 兩敗出局
    const losses = Object.values(st.res).filter(r => !r.bye && !r.void && r.lose === lose).length;
    if (losses >= 2 && !st.out.includes(lose)) st.out.push(lose);
  }
  await pushMatches(rows);
  st.playedMs = (st.playedMs || 0) + (end - serverNow() + 1000);
  st.wave++; st.busyUntil = end; st.phase_text = `第 ${st.wave} 輪直播中（${ready.length} 場）`; st.next_label = '';
  await saveHost(); await settleAndPush();
}
async function finishEvent() {
  const st = HOST.st; st.placements = placements(st);
  const g = st.res['G2-1'] && !st.res['G2-1'].void ? st.res['G2-1'] : st.res['G1-1'];
  st.champion = g ? g.win : null; st.phase_text = '賽事結束'; st.next_at = null; HOST.status = 'done';
  await saveHost(); loadEvents();
}
function renderHost() {
  if (!HOST) return; const st = HOST.st, t = serverNow();
  const live = Object.entries(st.res).filter(([k, r]) => !r.bye && !r.void);
  const mt = HOST.matchesStart || {};
  const lane = pre => st.rounds.filter(r => r.key[0] === pre).map(r => {
    const ms = Object.values(st.B.M).filter(m => m.k.split('-')[0] === r.key);
    if (!ms.length) return '';
    return `<div class="rcol"><small>${esc(r.label)}</small>${ms.map(m => { const x = st.res[m.k], a = x ? x.a : resolve(st, m.A), b = x ? x.b : resolve(st, m.B); const nm = v => v == null ? '待定' : v === BYE ? '輪空' : esc(st.names[v]); return `<div class="match ${x ? 'done' : ''}"><div class="${x && x.win === a ? 'w' : ''}">${nm(a)}</div><div class="${x && x.win === b ? 'w' : ''}">${nm(b)}</div><div class="mute" style="font-size:11px">${esc(m.label)}${x && x.void ? '（不需要）' : x && x.bye ? '（輪空）' : ''}${x && !x.bye && !x.void ? ` <a href="/?watch=${HOST.id}:${m.k}" target="_blank" style="color:var(--cy)">觀看</a>` : ''}</div></div>`; }).join('')}</div>`;
  }).join('');
  const cd = st.next_at ? Math.max(0, Math.ceil((st.next_at - t) / 1000)) : null;
  const live2 = st.busyUntil && t < st.busyUntil;
  const remW = HOST.status === 'running' ? estimateWaves(st, 12) : 0;
  $('evHost').oninput = null; $('evHost').onchange = null;
  $('evHost').innerHTML = `<div class="card"><div class="row"><h2 style="margin:0">${esc(HOST.name)}</h2><span class="mute">${HOST.st.players.length} 位參賽・已完成 ${st.wave} 輪${remW ? `・最多還有 ${remW} 輪` : ''}${st.budget ? `・預計 ${hhmm(st.budget.end_at)} 結束` : ''}${st.cur_prep ? `・本輪整備 ${st.cur_prep.toFixed(1)} 分鐘` : ''}</span><span class="sp"></span>
    ${HOST.status === 'running' ? `<button class="btn ghost" id="hminus">整備 −1 分鐘</button><button class="btn" id="hplus">整備 +1 分鐘</button>${st.budget ? '<button class="btn ghost" id="hend">調整結束時間</button>' : ''}<button class="btn hot" id="hgo" ${st.next_at ? '' : 'disabled'}>立即開打</button><button class="btn danger" id="hstop">中止賽事</button>` : ''}</div>
    <p style="font-size:18px;margin:10px 0">${HOST.status === 'done' ? `賽事結束，冠軍：<b style="color:var(--or)">${esc(st.names[st.champion] || '')}</b>` : live2 ? `<b style="color:var(--red)">● ${esc(st.phase_text)}</b>，${Math.ceil((st.busyUntil - t) / 1000)} 秒後結束` : cd != null ? `${esc(st.next_label)}：<b style="color:var(--or)">${Math.floor(cd / 60)}:${String(cd % 60).padStart(2, '0')}</b> 後鎖定程式並開打（學生現在可以修改機甲）` : esc(st.phase_text || '')}</p>
    <div class="msg" id="hmsg"></div>
    ${HOST.status === 'done' && st.placements ? `<p><a class="btn hot" href="/?award=${HOST.id}" target="_blank" style="text-decoration:none;display:inline-block">頒獎典禮（新分頁播放，可以投影）</a></p>` : ''}
    ${HOST.status === 'done' && st.placements ? `<h3>名次</h3><ol>${Object.entries(st.placements).sort((a, b) => a[1] - b[1]).slice(0, 8).map(([id, p]) => `<li value="${p}">${esc(st.names[id])}</li>`).join('')}</ol>` : ''}
    <h3>勝部</h3><div class="lanes">${lane('W')}</div><h3>敗部</h3><div class="lanes">${lane('L')}</div><h3>決賽</h3><div class="lanes">${lane('G')}</div>
    <p class="mute">「觀看」會在新分頁打開 3D 直播房間（同一時間的每一場都可以分別開）。</p></div>`;
  if ($('hplus')) $('hplus').onclick = async () => { if (st.next_at) { st.next_at += 60000; await saveHost(); renderHost(); } };
  if ($('hminus')) $('hminus').onclick = async () => { if (st.next_at) { st.next_at = Math.max(serverNow(), st.next_at - 60000); await saveHost(); renderHost(); } };
  if ($('hend')) $('hend').onclick = async () => { const v = prompt('賽事要在幾點幾分結束？（例如 15:40）', hhmm(st.budget.end_at)); const m = v && v.match(/^(\d{1,2})[:：](\d{2})$/); if (!m) return; const d = new Date(serverNow()); d.setHours(+m[1], +m[2], 0, 0); st.budget.end_at = d.getTime(); if (st.next_at) { st.cur_prep = planPrep(st); st.next_at = serverNow() + st.cur_prep * 60000; } await saveHost(); renderHost(); };
  if ($('hgo')) $('hgo').onclick = async () => { st.next_at = serverNow(); await saveHost(); };
  if ($('hstop')) $('hstop').onclick = async () => { if (!confirm('中止後無法繼續，確定？')) return; HOST.status = 'done'; st.phase_text = '賽事已中止'; st.next_at = null; await saveHost(); loadEvents(); };
}

/* ================= 期末成績 ================= */
const W0 = { mod: 35, proc: 25, pvp: 15, cup: 15, cre: 10 }, WN = { mod: '模組', proc: '歷程', pvp: 'PVP', cup: '淘汰賽', cre: '創意' };
let SET = null, GRADES = [];
async function calcGrades() {
  if (!DATA) await loadStudents();
  if (!SET) SET = await api('t/settings');
  await loadEvents();
  const W = Object.assign({}, W0, SET.g_weights || {}), ADJ = SET.g_adjust || {};
  $('wts').innerHTML = Object.keys(W0).map(k => `<label>${WN[k]} <input type="number" min="0" max="100" value="${W[k]}" data-w="${k}" style="width:64px">%</label>`).join('') + `<span class="mute" id="wsum"></span><button class="btn sm" id="wsave">儲存配比</button>`;
  const sumW = () => Object.keys(W0).reduce((a, k) => a + (+document.querySelector(`[data-w="${k}"]`).value || 0), 0);
  $('wsum').textContent = `合計 ${sumW()}%`; $('wts').oninput = () => $('wsum').textContent = `合計 ${sumW()}%`;
  $('wsave').onclick = async () => { const w = Object.fromEntries(Object.keys(W0).map(k => [k, +document.querySelector(`[data-w="${k}"]`).value || 0])); await api('t/settings', { key: 'g_weights', value: w }); SET.g_weights = w; calcGrades(); };
  let place = null, nPl = 0;
  if ($('gEv').value) { const d = await api('event?id=' + $('gEv').value); place = d.event.data.placements; nPl = d.event.data.players ? d.event.data.players.length : 0; }
  const ready = Object.values(AG).filter(x => x.lo && x.lo.ready).map(x => x.lo.rating).sort((a, b) => a - b);
  GRADES = Object.values(AG).sort((a, b) => a.u.login.localeCompare(b.u.login)).map(x => {
    const modS = SLOTS.reduce((a, s) => { const m = x.mods[s]; const r = m ? (m.v_rank && m.v_rank !== 'X' ? m.v_rank : m.v_rank === 'X' ? null : m.rank) : null; return a + (RP[r] || 0); }, 0) / 6;
    const typed = x.tel.typed || 0, pasted = x.tel.pasted || 0, ratio = typed + pasted ? typed / (typed + pasted) : 0;
    const proc = 50 * Math.min(1, ratio / 0.7) + 25 * Math.min(1, mins(x.tel.ms) / 120) + 25 * Math.min(1, (x.tel.tests || 0) / 40);
    let pvp = 0; if (x.lo && x.lo.ready) { const pct = ready.length > 1 ? ready.filter(r => r < x.lo.rating).length / (ready.length - 1) : 1; pvp = 50 * Math.min(1, x.lo.games / 20) + 50 * pct; }
    let cup = 0, pl = null; if (place && place[x.u.id]) { pl = place[x.u.id]; cup = nPl > 1 ? 100 - 40 * (pl - 1) / (nPl - 1) : 100; }
    const cre = (x.sv && x.sv.tactic ? 60 : 0) + (x.sv && x.sv.paint ? 40 : 0);
    const parts = { mod: modS, proc, pvp, cup, cre };
    const adj = ADJ[x.u.id] ? +ADJ[x.u.id].v || 0 : 0;
    const total = Object.keys(W0).reduce((a, k) => a + parts[k] * W[k] / 100, 0) + adj;
    return { x, parts, pl, adj, note: ADJ[x.u.id] ? ADJ[x.u.id].note || '' : '', total: Math.max(0, Math.min(100, total)) };
  });
  $('gtbl').innerHTML = `<tr><th>學號</th><th>姓名</th><th>組別</th>${Object.keys(W0).map(k => `<th class="num">${WN[k]}</th>`).join('')}<th class="num">淘汰賽名次</th><th>教師調整</th><th class="num">總分</th><th>留意</th></tr>` +
    GRADES.map(g => `<tr><td class="mono">${esc(g.x.u.login)}</td><td>${esc(g.x.u.name)}</td><td class="mute">${esc(g.x.u.grp || '')}</td>${Object.keys(W0).map(k => `<td class="num">${Math.round(g.parts[k])}</td>`).join('')}<td class="num">${g.pl || '–'}</td>
      <td><input type="number" step="1" value="${g.adj || ''}" data-adj="${g.x.u.id}" style="width:60px" placeholder="±"> <input value="${esc(g.note)}" data-note="${g.x.u.id}" style="width:140px" placeholder="原因"></td><td class="num"><b>${g.total.toFixed(1)}</b></td><td>${g.x.flags.map(([f, c]) => `<span class="flag ${c}">${f}</span>`).join('')}</td></tr>`).join('');
}
$('gCalc').onclick = calcGrades; $('gEv').onchange = calcGrades;
$('gtbl').onchange = async e => {
  const id = e.target.dataset.adj || e.target.dataset.note; if (!id) return;
  const adj = Object.assign({}, SET.g_adjust || {});
  adj[id] = { v: +document.querySelector(`[data-adj="${id}"]`).value || 0, note: document.querySelector(`[data-note="${id}"]`).value };
  try { await api('t/settings', { key: 'g_adjust', value: adj }); SET.g_adjust = adj; $('gmsg').className = 'msg ok'; $('gmsg').textContent = '已儲存調整'; calcGrades(); } catch (er) { $('gmsg').className = 'msg bad'; $('gmsg').textContent = er.message; }
};
$('gCsv').onclick = () => {
  const head = ['學號', '姓名', '組別', '系所', ...Object.keys(W0).map(k => WN[k] + '（' + ((SET.g_weights || W0)[k] ?? W0[k]) + '%）'), '淘汰賽名次', '教師調整', '調整原因', '總分', '模組評等', '專注分鐘', '自行打字比例', '測試次數', 'PVP 積分', 'PVP 場數', '留意'];
  const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [head.map(q).join(',')].concat(GRADES.map(g => [g.x.u.login, g.x.u.name, g.x.u.grp, g.x.u.dept, ...Object.keys(W0).map(k => Math.round(g.parts[k])), g.pl || '', g.adj || '', g.note, g.total.toFixed(1),
    SLOTS.map(s => { const m = g.x.mods[s]; return m ? (m.v_rank || m.rank) : '-'; }).join(''), mins(g.x.tel.ms), g.x.ratio == null ? '' : Math.round(g.x.ratio * 100) + '%', g.x.tel.tests || 0, g.x.lo && g.x.lo.ready ? Math.round(g.x.lo.rating) : '', g.x.lo ? g.x.lo.games : 0, g.x.flags.map(f => f[0]).join('、')].map(q).join(',')));
  const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `Python機甲研究所_期末成績_${new Date().toISOString().slice(0, 10)}.csv`; a.click();
};

/* ================= 帳號與名單 ================= */
async function loadAdmin() {
  if (ME.role !== 'admin') { $('ttbl').innerHTML = '<tr><td class="mute">只有系統管理員可以管理教師帳號。</td></tr>'; $('nadd').disabled = true; return; }
  const r = await api('a/teachers');
  $('ttbl').innerHTML = `<tr><th>帳號</th><th>姓名</th><th>身分</th><th>最近上線</th><th></th></tr>` + r.rows.map(u => `<tr><td class="mono">${esc(u.login)}</td><td>${esc(u.name)}</td><td>${u.role === 'admin' ? '管理員' : '教師'}</td><td>${fmt(u.last_seen)}</td><td>${u.role === 'teacher' ? `<button class="btn sm ghost" data-act="${u.id}" data-v="${u.active ? 0 : 1}">${u.active ? '停用' : '啟用'}</button>` : ''}</td></tr>`).join('');
}
$('ttbl').onclick = async e => { const b = e.target.closest('[data-act]'); if (!b) return; await api('a/teacher/active', { id: +b.dataset.act, active: +b.dataset.v }); loadAdmin(); };
$('nadd').onclick = async () => {
  try { const r = await api('a/teacher', { login: $('nlogin').value.trim(), name: $('nname').value.trim() }); $('nmsg').className = 'msg ok'; $('nmsg').innerHTML = `已建立。初始密碼：<b class="mono">${esc(r.pw)}</b>（請抄下來交給老師）`; loadAdmin(); }
  catch (e) { $('nmsg').className = 'msg bad'; $('nmsg').textContent = e.message; }
};
$('ximp').onclick = async () => {
  const f = $('xfile').files[0]; if (!f) return;
  try {
    if (!window.XLSX) await new Promise((ok, no) => { const s = document.createElement('script'); s.src = 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js'; s.onload = ok; s.onerror = no; document.head.appendChild(s); });
    const wb = window.XLSX.read(await f.arrayBuffer()), rows = window.XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]]);
    const pick = (r, ...ks) => { for (const k of Object.keys(r)) if (ks.some(x => k.includes(x))) return String(r[k]).trim(); return ''; };
    const out = rows.map(r => ({ login: pick(r, '學號'), name: pick(r, '姓名'), dept: pick(r, '系所'), grp: $('xgrp').value.trim() || pick(r, '分組') })).filter(r => r.login);
    const d = await api('t/import', { rows: out }); $('xmsg').className = 'msg ok'; $('xmsg').textContent = `匯入 ${d.n} 位`; loadStudents();
  } catch (e) { $('xmsg').className = 'msg bad'; $('xmsg').textContent = e.message || '匯入失敗'; }
};
init();
