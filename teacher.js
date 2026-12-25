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
let ME = null, DATA = null, PY = null, CLASSES = [], CUR = 0, IS_ADMIN = false;
const cq = (p, k = '?') => CUR ? `${p}${k}class=${CUR}` : p;
const isDemo = u => !!(u && u.test) || /^demo-/i.test((u && u.login) || ''); // 測試帳號：可以練習和對戰，但不計積分、不參加淘汰賽
const noDemo = d => d && { ...d, rows: d.rows.filter(x => !isDemo(x)) };
const clsLabel = c => c ? ((c.term ? c.term + ' ' : '') + c.name) : '全部學生';
const curCls = () => CLASSES.find(c => c.id === CUR);
const curName = () => clsLabel(curCls());

/* ---------- 登入與分頁 ---------- */
const TABS = [['students', '① 班級儀表板'], ['events', '② 淘汰賽'], ['grades', '③ 期末成績']];
function tab(k) { document.querySelectorAll('.tab').forEach(t => t.classList.toggle('on', t.id === 't-' + k)); document.querySelectorAll('#nav button').forEach(b => b.classList.toggle('on', b.dataset.t === k)); if (k === 'grades') calcGrades(); if (k === 'events') showEvents(); if (k === 'admin') loadAdmin(); }
async function init() {
  try { ME = (await api('me')).user; } catch (e) { ME = null; }
  if (!ME || (ME.role !== 'teacher' && ME.role !== 'admin')) { $('login').hidden = false; $('nav').innerHTML = ''; return; }
  if (ME.must_change) { location.href = '/'; return; }
  $('login').hidden = true; $('who').textContent = `${ME.name}（${ME.role === 'admin' ? '系統管理員' : '教師'}）`;
  IS_ADMIN = ME.role === 'admin'; document.body.classList.toggle('admin', IS_ADMIN);
  await loadClasses();
  $('nav').innerHTML = TABS.concat(IS_ADMIN ? [['admin', '管理']] : []).map(([k, n]) => `<button data-t="${k}">${n}</button>`).join('');
  $('nav').onclick = e => { const b = e.target.closest('button'); if (b) tab(b.dataset.t); };
  await loadStudents(); tab('students');
  resumeHost();
}
async function loadClasses() {
  CLASSES = (await api('t/classes')).rows;
  let saved = 0; try { saved = +localStorage.getItem('pml.cls') || 0; } catch (e) { }
  CUR = CLASSES.some(c => c.id === saved) ? saved : (IS_ADMIN && saved === -1 ? 0 : (CLASSES[0] ? CLASSES[0].id : 0));
  const opts = CLASSES.map(c => `<option value="${c.id}" ${c.id === CUR ? 'selected' : ''}>${esc(clsLabel(c))}${IS_ADMIN && c.teacher ? '（' + esc(c.teacher) + '）' : ''}</option>`).join('') + (IS_ADMIN ? `<option value="0" ${CUR ? '' : 'selected'}>全部學生</option>` : '');
  $('clsBox').innerHTML = CLASSES.length > 1 || IS_ADMIN ? `班級 <select id="cls">${opts}</select>` : CLASSES.length ? `班級 <b>${esc(clsLabel(CLASSES[0]))}</b>` : '';
  if ($('cls')) $('cls').onchange = async e => { CUR = +e.target.value; try { localStorage.setItem('pml.cls', CUR || -1); } catch (er) { } VERIFIED = false; if (!(HOST && HOST.status === 'running')) HOST = null; await loadStudents(); const on = document.querySelector('#nav button.on'); tab(on ? on.dataset.t : 'students'); };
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
  (DATA.aud || []).forEach(l => M[l.user_id] && (M[l.user_id].aud = l));
  (DATA.ver || []).forEach(l => M[l.user_id] && (M[l.user_id].ver = l));
  DATA.sv.forEach(s => M[s.user_id] && (M[s.user_id].sv = s));
  Object.values(M).forEach(x => {
    const typed = x.tel.typed || 0, pasted = x.tel.pasted || 0, nmod = Object.keys(x.mods).length;
    x.ratio = typed + pasted ? typed / (typed + pasted) : null;
    x.flags = [];
    if (x.aud) x.flags.push([x.aud.lv >= 3 ? '疑似作弊' : '數據異常', 'warn']);
    if (x.ver && x.ver.len > typed + pasted + 400 && x.ver.len > 2 * (typed + pasted)) x.flags.push(['程式來源不明', 'warn']);
    if (x.ver && (typed > 3000 && typed > 25 * (x.ver.len || 1) || x.tel.ms > 45 * 60000 && x.ver.n < 4)) x.flags.push(['紀錄互相矛盾', 'warn']);
    if (pasted > 200 && pasted > typed) x.flags.push(['大量貼上', '']);
    if (nmod >= 2 && typed < 80) x.flags.push(['打字很少', 'warn']);
  });
  return M;
}
let AG = {}, sortK = 'login', sortD = 1;
async function loadStudents() { DATA = await api(cq('t/students')); AG = agg(); renderStudents(); renderDash(); }
$('reload').onclick = loadStudents; $('q').oninput = renderStudents; $('grp').onchange = renderStudents;
function renderStudents() {
  const q = $('q').value.trim(), g = $('grp').value;
  let rows = Object.values(AG).filter(x => (!q || x.u.name.includes(q) || x.u.login.includes(q)) && (!g || (x.u.grp || '').includes(g)));
  const key = { login: x => x.u.login, name: x => x.u.name, mods: x => Object.values(x.mods).reduce((a, m) => a + (RP[m.v_rank || m.rank] || 0), 0), rating: x => x.lo ? x.lo.rating : 0, time: x => x.tel.ms || 0, ratio: x => x.ratio ?? -1, tests: x => x.tel.tests || 0, seen: x => x.u.last_seen || 0 }[sortK] || (x => x.u.login);
  rows.sort((a, b) => (key(a) > key(b) ? 1 : key(a) < key(b) ? -1 : 0) * sortD);
  const all = Object.values(AG);
  const th = (k, n, c = '') => `<th data-k="${k}" class="${c}">${n}${sortK === k ? (sortD > 0 ? ' ▲' : ' ▼') : ''}</th>`;
  $('stbl').innerHTML = `<tr>${th('login', '學號')}${th('name', '姓名')}${th('mods', '機甲進度')}${th('rating', 'PVP 積分', 'num')}${th('time', '寫程式（分鐘）', 'num')}${th('seen', '最近上線')}<th>提醒</th><th></th></tr>` +
    rows.map(x => { const n = SLOTS.filter(s => x.mods[s]).length; return `<tr data-d="${x.u.id}" style="cursor:pointer"><td class="mono">${esc(x.u.login)}</td><td>${esc(x.u.name)}${isDemo(x.u) ? ' <span class="ok-chip" style="background:#52f6ff22;color:var(--cy)">測試帳號・不計積分、不參加淘汰賽</span>' : ''}${x.u.must_change ? ' <span class="mute">（還沒登入過）</span>' : ''}</td>
      <td><div class="prog"><div class="bar"><i style="width:${n / 6 * 100}%"></i></div><span>${n}/6</span>${x.lo && x.lo.ready && !isDemo(x.u) ? '<span class="ok-chip">可以比賽</span>' : ''}</div></td>
      <td class="num">${x.lo && x.lo.ready && !isDemo(x.u) ? Math.round(x.lo.rating) : '–'}</td><td class="num">${mins(x.tel.ms)}</td>
      <td class="mute">${fmt(x.u.last_seen)}</td><td>${x.flags.length ? '<span class="flag">建議看看過程</span>' : ''}</td>
      <td><button class="btn sm">查看</button></td></tr>`; }).join('') || `<tr><td colspan="8" class="mute">${all.length ? '找不到符合的學生。' : IS_ADMIN ? '這個班級還沒有學生，可以到「管理」匯入名單。' : '您的班級還沒有學生，請聯絡系統管理員。'}</td></tr>`;
}

/* ---------- 班級儀表板 ---------- */
const RC = { S: '#ffd23f', A: '#52f6ff', B: '#9fd3a8', C: '#8d9cb0' };
function renderDash() {
  const all = Object.values(AG).filter(x => !isDemo(x.u)), /* 示範帳號不列入統計 */ n = all.length, D = 864e5, t = Date.now();
  const nmod = x => SLOTS.filter(s => x.mods[s]).length, ready = all.filter(x => x.lo && x.lo.ready);
  const pct = v => n ? Math.round(v / n * 100) + '%' : '–';
  const act7 = all.filter(x => x.u.last_seen > t - 7 * D).length, started = all.filter(x => !x.u.must_change).length;
  const avgMin = n ? Math.round(all.reduce((a, x) => a + mins(x.tel.ms), 0) / n) : 0;
  $('kpi').innerHTML = [['學生', n, ''], ['已經登入開始', started, pct(started)], ['機甲完成可以比賽', ready.length, pct(ready.length)], ['最近 7 天有上線', act7, pct(act7)], ['平均寫程式', avgMin + ' 分', '每人'], ['建議看看過程', all.filter(x => x.flags.length).length, '']]
    .map(([k, v, sub]) => `<div><span class="mute">${k}</span><b>${v}</b><span class="mute" style="font-size:12.5px">${sub}</span></div>`).join('');
  if (!n) { $('dash').innerHTML = ''; return; }
  // 進度分布
  const hist = [0, 1, 2, 3, 4, 5, 6].map(k => all.filter(x => nmod(x) === k).length), hmax = Math.max(1, ...hist);
  const prog = `<div class="card"><h2>機甲進度分布</h2><p class="mute" style="margin:-4px 0 8px;font-size:13px">已安裝幾個模組（共 6 個）</p>${[6, 5, 4, 3, 2, 1, 0].map(k => `<div class="hb"><span>${k === 6 ? '6 個（完成）' : k + ' 個'}</span><div class="t"><i style="width:${hist[k] / hmax * 100}%;background:${k === 6 ? 'var(--ok)' : k >= 3 ? 'var(--cy)' : 'var(--or)'}"></i></div><span>${hist[k]}</span></div>`).join('')}</div>`;
  // 各模組完成情況
  const mod = `<div class="card"><h2>各模組完成情況</h2><p class="mute" style="margin:-4px 0 8px;font-size:13px">每個模組有多少人裝好、評等如何</p>${SLOTS.map(sl => { const c = { S: 0, A: 0, B: 0, C: 0 }; all.forEach(x => { const m = x.mods[sl]; if (m) { const r = m.v_rank && m.v_rank !== 'X' ? m.v_rank : m.rank; if (c[r] != null) c[r]++; } }); const done = c.S + c.A + c.B + c.C;
      return `<div class="hb"><span>${SN[sl]}</span><div class="t">${['S', 'A', 'B', 'C'].map(r => `<i title="${r}：${c[r]} 人" style="width:${c[r] / n * 100}%;background:${RC[r]}"></i>`).join('')}</div><span>${done}</span></div>`; }).join('')}
    <div class="leg">${['S', 'A', 'B', 'C'].map(r => `<span><i style="background:${RC[r]}"></i>${r}</span>`).join('')}<span><i style="background:#1b2330"></i>還沒裝</span></div></div>`;
  // 近 14 天
  const today = DATA.today, days = Array.from({ length: 14 }, (_, i) => today - 13 + i);
  const by = {}; (DATA.day || []).forEach(r => { const o = by[r.d] = by[r.d] || { ms: 0, ppl: new Set() }; o.ms += r.ms || 0; if (r.ms > 0) o.ppl.add(r.user_id); });
  const pv = {}; (DATA.pvpDay || []).forEach(r => pv[r.d] = (pv[r.d] || 0) + 1);
  const dm = days.map(d => by[d] ? Math.round(by[d].ms / 60000) : 0), mmax = Math.max(1, ...dm);
  const lbl = d => { const x = new Date(d * D); return `${x.getUTCMonth() + 1}/${x.getUTCDate()}`; };
  const trend = `<div class="card" style="grid-column:1/-1"><h2>近 14 天學習情況</h2><p class="mute" style="margin:-4px 0 0;font-size:13px">柱子高度＝全班寫程式的總分鐘數；上面的數字＝當天有寫程式的人數</p>
    <div class="days">${days.map((d, i) => `<div title="${lbl(d)}：寫程式 ${dm[i]} 分鐘、${by[d] ? by[d].ppl.size : 0} 人、PVP ${pv[d] || 0} 場"><b>${by[d] && by[d].ppl.size ? by[d].ppl.size + '人' : ''}</b><i style="height:${dm[i] / mmax * 82}%"></i>${lbl(d)}</div>`).join('')}</div>
    <p class="mute" style="font-size:13px;margin:8px 0 0">這 14 天共寫程式 ${dm.reduce((a, b) => a + b, 0)} 分鐘、PVP 對戰 ${days.reduce((a, d) => a + (pv[d] || 0), 0)} 場。</p></div>`;
  // 需要關心
  const list = (title, xs, why) => xs.length ? `<h4>${title}（${xs.length}）</h4><div>${xs.slice(0, 12).map(x => `<a data-d="${x.u.id}" title="${esc(why(x))}">${esc(x.u.name)}</a>`).join('')}${xs.length > 12 ? `<span class="mute">還有 ${xs.length - 12} 位</span>` : ''}</div>` : '';
  const never = all.filter(x => x.u.must_change), idle = all.filter(x => !x.u.must_change && !(x.u.last_seen > t - 7 * D)), behind = all.filter(x => !x.u.must_change && nmod(x) < 3), flag = all.filter(x => x.flags.length);
  const careBody = list('還沒登入過', never, () => '帳號還沒啟用') + list('超過 7 天沒上線', idle, x => '最近上線 ' + fmt(x.u.last_seen)) + list('進度比較慢（裝不到 3 個模組）', behind, x => nmod(x) + '/6') + list('建議看看過程', flag, x => x.flags.map(f => f[0]).join('、'));
  const care = `<div class="card care"><h2>需要關心的同學</h2>${careBody || '<p class="mute">目前沒有。</p>'}<p class="mute" style="font-size:12.5px;margin:10px 0 0">點名字可以看他的過程。</p></div>`;
  const top = ready.slice().sort((a, b) => b.lo.rating - a.lo.rating).slice(0, 5);
  const top5 = `<div class="card"><h2>PVP 積分前 5 名</h2>${top.length ? `<ol class="top5">${top.map(x => `<li><a data-d="${x.u.id}" style="color:var(--ink);cursor:pointer">${esc(x.u.name)}</a><span>${Math.round(x.lo.rating)} 分・${x.lo.wins}/${x.lo.games} 勝</span></li>`).join('')}</ol>` : '<p class="mute">還沒有人完成機甲。</p>'}</div>`;
  $('dash').innerHTML = trend + prog + mod + care + top5;
}
$('dash').onclick = e => { const a = e.target.closest('[data-d]'); if (a) openDetail(+a.dataset.d); };
$('stbl').onclick = async e => {
  const h = e.target.closest('th[data-k]'); if (h) { if (sortK === h.dataset.k) sortD = -sortD; else { sortK = h.dataset.k; sortD = 1; } return renderStudents(); }
  const d = e.target.closest('[data-d]'); if (d) return openDetail(+d.dataset.d);
};
$('dClose').onclick = () => { $('drawer').hidden = true; };
$('drawer').onclick = async e => {
  if (e.target === $('drawer')) $('drawer').hidden = true;
  const r = e.target.closest('[data-r]');
  if (r) { const x = AG[+r.dataset.r]; if (!confirm(`把 ${x.u.name} 的密碼重設成學號？學生下次登入要重新設定密碼。`)) return; try { await api('t/resetpw', { id: x.u.id }); alert('已重設，現在的密碼是學號 ' + x.u.login); loadStudents(); } catch (er) { alert(er.message); } }
};
document.addEventListener('keydown', e => { if (e.key === 'Escape') $('drawer').hidden = true; });

/* ---------- 驗算評等：用學生的原始碼在這台電腦重新跑測試 ---------- */
let PYMSG = () => {};
async function py() { if (!PY) { PYMSG('正在準備核對工具（第一次約需半分鐘）…'); PY = await startPython(); } return PY; }
const pyCall = (fn, ...a) => JSON.parse(PY.globals.get(fn)(...a));
function gradeAll(rows) { // rows: {user_id, slot, src}
  return rows.map(m => { let g; try { g = pyCall('grade', m.slot, m.src); } catch (e) { g = { ok: false }; } return { user_id: m.user_id, slot: m.slot, rank: g.ok && g.rank ? g.rank : 'X', src: m.src }; });
}
let VERIFIED = false;
async function verifyAll(say) { // 用學生的原始碼在這台電腦重新跑測試，評等以這個結果為準
  PYMSG = say; await py(); const ids = Object.keys(AG).map(Number);
  say('正在核對每位學生的程式…'); const sp = await api('t/specs', { ids }); await new Promise(r => setTimeout(r, 30));
  const res = gradeAll(sp.mods);
  for (let i = 0; i < res.length; i += 100) await api('t/verify', { rows: res.slice(i, i + 100) });
  VERIFIED = true; await loadStudents();
  return res.filter(r => { const m = AG[r.user_id] && AG[r.user_id].mods[r.slot]; return m && m.rank !== r.rank; }).length;
}

/* ---------- 個別歷程 ---------- */
const AUD = { login: '登入', login_fail: '有人多次輸入錯誤密碼', flood: '短時間大量送出請求', not_page: '不是從網站頁面送出', fast_test: '測試次數異常密集', judge_fail: '程式算不完', rank_diff: '回報的評等和伺服器測試不同', tel_over: '回報的寫程式時間或字數超過實際', loadout_diff: '回報的機甲評等不符', bad_tactic: '戰術晶片沒通過檢查', old_finish: '嘗試自行回報 PVP 勝負', pvp_fast: '冷卻時間內重複配對', day_limit: '達到每日天梯上限', bot_rhythm: '配對間隔固定，疑似自動程式', battle_fail: '對戰算不完', pvp_forged: 'PVP 勝負與重算結果不符（已更正）' };
const flat = v => v === null ? '沒通過' : Array.isArray(v) ? v.join(' 比 ') : typeof v === 'object' ? Object.entries(v).map(([k, y]) => (SN[k] || k) + ' ' + flat(y)).join('、') : String(v);
const infoTxt = t => { try { const o = JSON.parse(t); return o && typeof o === 'object' ? Object.entries(o).filter(([, v]) => v !== '').map(([k, v]) => (k === 'slot' ? '模組' : k) + '：' + (k === 'slot' ? SN[v] || v : flat(v))).join('；') : String(t || ''); } catch (e) { return String(t || ''); } };
function audHtml(d, id) {
  const a = d.audit || [], bad = a.filter(x => x.level >= 1), log = a.filter(x => x.kind === 'login' || x.kind === 'login_fail'), open = bad.filter(x => x.level >= 2 && !x.ok);
  const br = ua => /Edg/.test(ua) ? 'Edge' : /Chrome|CriOS/.test(ua) ? 'Chrome' : /Firefox/.test(ua) ? 'Firefox' : /Safari/.test(ua) ? 'Safari' : ua ? ua.slice(0, 24) : '不明';
  const row = x => `<tr><td>${fmt(x.last_at)}</td><td>${x.level >= 3 ? '<span class="flag warn">疑似作弊</span>' : x.level === 2 ? '<span class="flag warn">異常</span>' : '<span class="mute">注意</span>'}</td><td>${esc(AUD[x.kind] || x.kind)}${x.n > 1 ? ` <span class="mute">${x.n} 次</span>` : ''}</td><td class="mute" style="max-width:380px;overflow-wrap:anywhere">${esc(infoTxt(x.info))}</td><td class="mute">${esc(x.ip || '')}<br>${esc(br(x.ua || ''))}</td><td>${x.ok ? '已處理' : ''}</td></tr>`;
  return `<div class="card"><div class="row"><h2 style="margin:0">系統異常紀錄</h2><span class="sp"></span>${open.length ? `<button class="btn sm ghost" data-aok="${id}" data-upto="${Math.max(...a.map(x => x.id))}">標示為已處理</button>` : ''}</div>
    ${bad.length ? `<table><tr><th>時間</th><th>程度</th><th>事件</th><th>內容</th><th>來源</th><th></th></tr>${bad.map(row).join('')}</table>` : '<p class="mute">沒有異常。</p>'}
    <details class="fold" style="margin-top:8px"><summary>登入紀錄（${log.length}）</summary><table><tr><th>時間</th><th>次數</th><th>來源</th><th>瀏覽器</th></tr>${log.map(x => `<tr><td>${fmt(x.last_at)}${x.kind === 'login_fail' ? ' <span class="mute">密碼錯誤多次</span>' : ''}</td><td>${x.n}</td><td class="mono">${esc(x.ip || '')}</td><td>${esc(br(x.ua || ''))}</td></tr>`).join('')}</table></details></div>`;
}
document.addEventListener('click', async e => { const b = e.target.closest('[data-aok]'); if (!b) return; b.disabled = true; try { await api('t/audit/ok', { id: +b.dataset.aok, upto: +b.dataset.upto }); await loadStudents(); openDetail(+b.dataset.aok); } catch (er) { alert(er.message); } });
async function openDetail(id) {
  $('drawer').hidden = false; $('detail').innerHTML = '<div class="card">載入中…</div>';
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
  $('detail').innerHTML = `<div class="card"><div class="row"><h2 style="margin:0">${esc(u.name)} <span class="mute mono">${esc(u.login)}</span></h2><span class="mute">${esc(u.grp || '')}・最近上線 ${fmt(u.last_seen)}</span><span class="sp"></span>${(x ? x.flags : []).map(([f, c]) => `<span class="flag ${c}">${f}</span>`).join('')}<button class="btn sm ghost" data-r="${u.id}">忘記密碼？重設成學號</button></div>
    <div class="kpi" style="margin-top:10px"><div><span class="mute">專注寫程式</span><b>${mins(sum('active_ms'))} 分</b></div><div><span class="mute">自己打的字</span><b>${sum('typed')}</b></div><div><span class="mute">貼上的字</span><b>${sum('pasted')}</b><span class="mute">${sum('paste_events')} 次</span></div><div><span class="mute">執行測試</span><b>${d.versions.filter(v => v.kind === 'test').length} 次</b></div><div><span class="mute">程式版本</span><b>${d.versions.length}</b></div><div><span class="mute">PVP</span><b>${d.pvp.length} 場</b></div></div></div>
    ${audHtml(d, id)}
    ${slots.map(s => { const t = telBy[s] || {}, m = d.mods.find(q => q.slot === s); return `<details class="card fold"><summary style="color:var(--ink)"><span class="row" style="display:inline-flex"><b style="font-size:16px">${SN[s]}</b>${m ? `<span class="rk ${m.v_rank || m.rank} ${m.v_rank ? 'v' : ''}">${m.v_rank || m.rank}</span><span class="mute">安裝於 ${fmt(m.updated_at)}</span>` : ''}<span class="mute">專注 ${mins(t.ms)} 分・打字 ${t.typed || 0}・貼上 ${t.pasted || 0}（${t.pe || 0} 次）・測試 ${(bySlot[s] || []).filter(v => v.kind === 'test').length} 次・${(bySlot[s] || []).length} 個版本</span></span></summary>${verHtml(s)}</details>`; }).join('')}
    <div class="card"><h2>PVP 紀錄</h2><table><tr><th>時間</th><th>對手</th><th>結果</th><th class="num">積分變化</th></tr>${d.pvp.map(p => { const a = p.a === id, won = a ? p.winner === 0 : p.winner === 1; return `<tr><td>${fmt(p.done_at)}</td><td>${esc(a ? (p.npc ? '電腦對手' : p.bn) : p.an)}</td><td>${won ? '勝' : '敗'}</td><td class="num">${a ? p.delta : -p.delta}</td></tr>`; }).join('') || '<tr><td colspan="4" class="mute">沒有</td></tr>'}</table></div>`;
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
    const k = Math.floor(r / 2), cnt = P / 2 ** (k + 1 + r % 2);
    for (let j = 1; j <= cnt; j++) {
      if (r % 2 === 0) add(`L${r}-${j}`, cnt > 1 ? `${label} ${j}` : label, { w: `L${r - 1}-${j}` }, { l: `W${k + 1}-${cnt + 1 - j}` });
      else add(`L${r}-${j}`, cnt > 1 ? `${label} ${j}` : label, { w: `L${r - 1}-${2 * j - 1}` }, { w: `L${r - 1}-${2 * j}` });
    }
  }
  rounds.push({ key: 'G1', label: '總決賽' }, { key: 'G2', label: '總決賽加賽' });
  add('G1-1', '總決賽', { w: `W${R}-1` }, LR ? { w: `L${LR}-1` } : { l: `W${R}-1` });
  add('G2-1', '總決賽加賽', { w: 'G1-1', side: 0 }, { w: 'G1-1', side: 1 });
  // 依實際人數標出真的會打的場次（real），輪次與場次的編號只算這些
  const W = {}, L = {}, has = s => s.seed ? s.seed <= N : s.w ? W[s.w] : L[s.l];
  Object.values(M).forEach(m => { const a = has(m.A), b = has(m.B); m.real = !!(a && b); W[m.k] = !!(a || b); L[m.k] = m.real; });
  let ln = 0;
  rounds.forEach(r => {
    const ms = Object.values(M).filter(m => m.real && m.k.split('-')[0] === r.key); if (!ms.length) return;
    if (r.key[0] === 'L') { ln++; if (r.label !== '敗部決賽') r.label = `敗部第 ${ln} 輪`; }
    ms.forEach((m, i) => { m.label = ms.length > 1 ? `${r.label} ${i + 1}` : r.label; });
  });
  return { size: P, rounds, M };
}
// 賽程表只列真的會打的場次
const shown = (st, m) => { const x = st.res[m.k]; if (x) return !x.bye && !x.void; const g = st.res['G1-1']; return m.real !== false && (m.k !== 'G2-1' || !!(g && !airing(g))); };
const airing = x => !!(x && x.end && x.end > serverNow()); // 還在直播：後台也先不揭曉，跟學生畫面同步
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
    changed = false; ready.length = 0;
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
const dtText = t => { const d = new Date(t); return `${d.getMonth() + 1} 月 ${d.getDate()} 日（${'日一二三四五六'[d.getDay()]}）${hhmm(t)}`; };
const hhmm = t => { const d = new Date(t); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
/* ---------- 賽事列表與主控台 ---------- */
let HOST = null; // { id, name, st }
async function loadEvents() {
  const l = await api(cq('t/events'));
  $('evList').innerHTML = l.rows.length ? `<table><tr><th>名稱</th><th>狀態</th><th>舉辦時間</th><th></th></tr>${l.rows.map(r => `<tr><td>${esc(r.name)}</td><td>${{ draft: '準備中', running: '進行中', done: '已結束' }[r.status] || r.status}</td><td>${fmt(r.created_at)}</td><td><button class="btn sm" data-open="${r.id}">${r.status === 'done' ? '查看結果' : '回到比賽'}</button> ${r.status !== 'running' ? `<button class="btn sm danger" data-del="${r.id}">刪除</button>` : ''}</td></tr>`).join('')}</table>` : '<p class="mute">還沒有舉辦過。</p>';
  const gs = $('gEv'); const cur = gs.value, done = l.rows.filter(r => r.status === 'done');
  gs.innerHTML = '<option value="">（不計入淘汰賽）</option>' + done.map(r => `<option value="${r.id}">${esc(r.name)}（${fmt(r.created_at)}）</option>`).join('');
  if (cur && done.some(r => r.id === +cur)) gs.value = cur; else if (done.length) gs.value = done[0].id;
  return l.rows;
}
$('evList').onclick = async e => {
  const o = e.target.closest('[data-open]'), d = e.target.closest('[data-del]');
  if (o) { $('evHost').dataset.key = ''; await openHost(+o.dataset.open); scrollTo(0, 0); }
  if (d && confirm('確定刪除這個賽事？刪除後成績也不會再計入。')) { await api('t/event/delete', { id: +d.dataset.del }); if (HOST && HOST.id === +d.dataset.del) HOST = null; showEvents(); }
};
async function showEvents() { // 進行中的比賽優先；否則顯示「舉辦新比賽」
  await loadEvents();
  if (HOST && HOST.status === 'running') return renderHost();
  if (HOST && HOST.status === 'done' && HOST.keep) return renderHost();
  renderNew();
}
let EV_SCOPE = 'cls', EV_AT = 0; // EV_AT：約好的開打時間，0 是現在
async function renderNew(keepTime) {
  HOST = null; $('evHost').dataset.key = ''; $('evHost').innerHTML = '<div class="card">載入中…</div>';
  const cc = curCls(), term = cc && cc.term, termN = term ? CLASSES.filter(c => c.term === term).length : 0;
  const [mine, sameTerm, every] = (await Promise.all([CUR ? api(cq('t/ready')) : null, term ? api('t/ready?term=' + encodeURIComponent(term)) : null, api('t/ready?all=1')])).map(noDemo);
  const opts = [];
  if (mine) opts.push(['cls', `${esc(curName())} 自己比`, `${mine.rows.length} 位同學的機甲已完成`, mine]);
  if (sameTerm && (IS_ADMIN || termN > 1 || sameTerm.rows.length > (mine ? mine.rows.length : 0))) opts.push(['term', `${esc(term)} 全部班級一起比`, `${sameTerm.rows.length} 位同學的機甲已完成`, sameTerm]);
  const last = opts.length ? opts[opts.length - 1][3] : null;
  if (!last || every.rows.length > last.rows.length) opts.push(['all', term ? '全部學生一起比（包含其他學年度的學長姐）' : '全部學生一起比', `${every.rows.length} 位同學的機甲已完成`, every]);
  if (!opts.some(o => o[0] === EV_SCOPE)) EV_SCOPE = opts[0][0];
  const r = opts.find(o => o[0] === EV_SCOPE)[3];
  const scopeBox = opts.length > 1 ? `<p class="step" style="margin-top:4px">誰要參加？</p><div class="scope">${opts.map(([k, t1, t2]) => `<label class="${k === EV_SCOPE ? 'on' : ''}"><input type="radio" name="escope" value="${k}" ${k === EV_SCOPE ? 'checked' : ''}><b>${t1}</b><span>${t2}</span></label>`).join('')}</div>`
    : `<p class="step">${opts[0][1]}：<b>${r.rows.length}</b> 位同學的機甲已完成。</p>`;
  const bindScope = () => document.querySelectorAll('[name=escope]').forEach(x => x.onchange = () => { EV_SCOPE = x.value; renderNew($('etotal') ? +$('etotal').value : 0); });
  const scopeText = (opts.find(o => o[0] === EV_SCOPE)[1]).replace(/<[^>]+>/g, '').replace(/&amp;/g, '&');
  if (r.rows.length < 2) { $('evHost').innerHTML = `<div class="card"><h2>舉辦淘汰賽</h2>${scopeBox}<p class="step">目前只有 <b>${r.rows.length}</b> 位同學的機甲完成（六個模組都裝好），至少要 2 位才能比賽。</p><p class="mute">可以在「① 班級儀表板」看誰已經可以比賽。</p></div>`; bindScope(); return; }
  let total = keepTime || 120; const local = t => new Date(t - new Date(t).getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  $('evHost').innerHTML = `<div class="card"><h2>舉辦淘汰賽</h2>
    ${scopeBox}
    <p class="step" style="margin-top:16px">什麼時候開始？</p>
    <div class="chips" id="ewhen"><button data-w="now" class="${EV_AT ? '' : 'on'}">現在（2 分鐘後開打）</button><button data-w="at" class="${EV_AT ? 'on' : ''}">約好時間</button><input type="datetime-local" id="eat" value="${local(EV_AT || Math.ceil((serverNow() + 3600000) / 1800000) * 1800000)}" ${EV_AT ? '' : 'hidden'}></div>
    <p class="step" style="margin-top:16px">這次比賽有多少時間？</p>
    <div class="chips" id="etime">${[60, 90, 120, 150, 180].map(m => `<button data-m="${m}" class="${m === total ? 'on' : ''}">${m >= 60 && m % 60 === 0 ? m / 60 + ' 小時' : Math.floor(m / 60) + ' 小時 ' + m % 60 + ' 分'}</button>`).join('')}<label class="row mute" style="gap:6px">其他 <input id="etotal" type="number" min="10" max="600" value="${total}" style="width:80px"> 分鐘</label></div>
    <p id="eplan" style="font-size:16px;margin:14px 0"></p>
    <button class="btn hot big" id="ecreate">開始比賽</button>
    <details class="fold adm" style="margin-top:16px"><summary>進階設定（管理員）</summary>
      <div class="row"><label>比賽名稱 <input id="enm" value="期末機甲淘汰賽" style="width:220px"></label></div>
      <div class="row" style="margin-top:8px"><label><input type="checkbox" id="efixed"> 不依總時間分配，每輪固定整備 <input id="eprep" type="number" min="0" max="30" value="3" style="width:64px"> 分鐘</label></div>
      <p class="mute" style="margin:10px 0 4px">參賽名單（依 PVP 積分排種子，取消勾選就不參加）　<button class="btn sm ghost" id="eall">全選</button> <button class="btn sm ghost" id="enone">全不選</button></p>
      <div style="columns:3 220px">${r.rows.map((x, i) => `<label style="display:block"><input type="checkbox" class="ep" value="${x.id}" data-n="${esc(x.name)}" checked> ${i + 1}. ${esc(x.name)} <span class="mute">${Math.round(x.rating)}</span></label>`).join('')}</div>
      <p class="mute" style="margin-top:10px">比賽方式：雙敗淘汰，輸兩場才出局。每一輪開打的瞬間會鎖定學生當下的程式，輪與輪之間學生可以回去修改機甲（整備時間），系統會依剩下的時間自動調整每輪整備多久。</p></details></div>`;
  const startAt = () => EV_AT || serverNow() + 120000;
  const players = () => [...document.querySelectorAll('.ep:checked')];
  const plan = () => {
    if (!$('eplan') || !$('etotal')) return null;
    const ids = players().map(c => +c.value); if (ids.length < 2) { $('eplan').innerHTML = '<b style="color:var(--red)">至少要勾選 2 位同學。</b>'; return null; }
    const st = { players: ids, B: buildBracket(ids), res: {} }, w = estimateWaves(st), t0 = startAt();
    if (EV_AT && !(t0 > serverNow() + 60000)) { $('eplan').innerHTML = '<b style="color:var(--red)">開始時間要比現在晚。</b>'; return null; }
    const end = m => { const x = t0 + m * 60000; return EV_AT ? dtText(x) : hhmm(x); };
    const tot = +$('etotal').value || 120;
    if (!$('efixed').checked) {
      const prep = (tot - w * MATCH_MS / 60000) / w;
      $('eplan').innerHTML = prep < 0.5 ? `<b style="color:var(--red)">時間不夠：${ids.length} 位同學最多要打 ${w} 輪，至少需要約 ${Math.ceil(w * (MATCH_MS / 60000 + 0.5))} 分鐘。</b>` : `${ids.length} 位同學，最多打 <b>${w} 輪</b>，每輪中間讓學生修改程式約 <b>${prep.toFixed(0)} 分鐘</b>，大約 <b>${end(tot)}</b> 結束。`;
      return prep >= 0.5 ? { w, end: end(tot) } : null;
    }
    const prep = +$('eprep').value || 0, m = w * (MATCH_MS / 60000 + prep);
    $('eplan').innerHTML = `${ids.length} 位同學，最多打 <b>${w} 輪</b>，大約 <b>${Math.ceil(m)} 分鐘</b>，約 <b>${end(m)}</b> 結束。`;
    return { w, end: end(m) };
  };
  $('etime').onclick = e => { const b = e.target.closest('[data-m]'); if (!b) return; $('etotal').value = b.dataset.m; document.querySelectorAll('#etime [data-m]').forEach(x => x.classList.toggle('on', x === b)); plan(); };
  $('evHost').oninput = e => { if (e.target.id === 'etotal') document.querySelectorAll('#etime [data-m]').forEach(x => x.classList.toggle('on', x.dataset.m === e.target.value)); plan(); };
  $('ewhen').onclick = e => { const b = e.target.closest('[data-w]'); if (!b) return; EV_AT = b.dataset.w === 'at' ? new Date($('eat').value).getTime() : 0; $('eat').hidden = !EV_AT; document.querySelectorAll('#ewhen [data-w]').forEach(x => x.classList.toggle('on', x === b)); btnText(); plan(); };
  $('eat').onchange = () => { EV_AT = new Date($('eat').value).getTime() || 1; btnText(); plan(); };
  const btnText = () => { $('ecreate').textContent = EV_AT ? '預約比賽' : '開始比賽'; }; btnText();
  $('evHost').onchange = plan; plan(); bindScope();
  $('eall').onclick = () => { document.querySelectorAll('.ep').forEach(c => c.checked = true); plan(); };
  $('enone').onclick = () => { document.querySelectorAll('.ep').forEach(c => c.checked = false); plan(); };
  $('ecreate').onclick = async () => {
    const p = plan(); if (!p) return alert('請先確認上面的紅字。');
    const pick = players(), t0 = startAt();
    if (!confirm(`${EV_AT ? '預約' : '開始'}「${$('enm').value || '淘汰賽'}」？\n\n${scopeText}，目前 ${pick.length} 位同學參加，${EV_AT ? dtText(t0) : '2 分鐘後'}開打第一輪，大約 ${p.end} 結束。\n${EV_AT ? '開打前完成機甲的同學會自動加入。\n' : ''}比賽會自動進行，不用一直開著這個頁面。`)) return;
    $('ecreate').disabled = true;
    const players_ = pick.map(c => +c.value), names = Object.fromEntries(pick.map(c => [c.value, c.dataset.n]));
    const B = buildBracket(players_), prep = Math.max(0, +$('eprep').value || 0);
    const budget = !$('efixed').checked ? { end_at: t0 + Math.max(10, +$('etotal').value || 120) * 60000 } : null;
    const st = { players: players_, names, B, res: {}, wave: 0, prep, budget, playedMs: 0, rounds: B.rounds, next_at: t0, next_label: '第 1 輪', phase_text: '鎖定程式，馬上開打！', out: [],
      auto: EV_AT ? { scope: EV_SCOPE, class_id: CUR || 0, term: term || '', skip: [...document.querySelectorAll('.ep:not(:checked)')].map(c => +c.value) } : null };
    try {
      const { id } = await api('t/event', { name: $('enm').value || '淘汰賽', data: pub(st), class_id: EV_SCOPE === 'cls' ? CUR || null : null, all: EV_SCOPE !== 'cls' });
      HOST = { id, name: $('enm').value || '淘汰賽', st, status: 'running' };
      await pushMatches(Object.values(B.M).filter(m => m.real).map(m => ({ mkey: m.k, label: m.label }))); await settleAndPush();
      await saveHost(); await api('t/host', { id, op: 'start' }); EV_AT = 0;
    } catch (e) { HOST = null; $('ecreate').disabled = false; return alert('沒有設定成功：' + e.message + '\n請再試一次。'); }
    loadEvents(); hostLoop();
  };
}
const pub = st => ({ due: st.next_at || 0, players: st.players, names: st.names, rounds: st.rounds, next_at: st.next_at, next_label: st.next_label, out: st.out, champion: st.champion || null, phase_text: st.phase_text || '', placements: st.placements || null, host: st });
async function saveHost() { await api('t/event', { id: HOST.id, name: HOST.name, status: HOST.status, data: pub(HOST.st) }); }
async function pushMatches(rows) { for (let i = 0; i < rows.length; i += 4) await api('t/matches', { event: HOST.id, rows: rows.slice(i, i + 4) }); }
async function settleAndPush() { // 輪空直接晉級，並把已決定的對手寫上賽程
  const st = HOST.st; settle(st);
  const rows = Object.values(st.B.M).filter(m => m.real !== false).map(m => { const r = st.res[m.k]; const a = r ? r.a : resolve(st, m.A), b = r ? r.b : resolve(st, m.B); return { mkey: m.k, label: m.label, a: a > 0 ? a : null, b: b > 0 ? b : null, winner: r && (r.bye || r.void) ? (r.win === r.a ? 0 : 1) : undefined }; })
    .filter(x => x.a || x.b);
  await pushMatches(rows);
}
async function openHost(id) {
  const d = await api('event?id=' + id);
  if (!d.event.data.host) return alert('這個賽事資料不完整');
  HOST = { id, name: d.event.name, st: d.event.data.host, status: d.event.status, upd: d.event.updated_at, keep: true };
  renderHost(); if (HOST.status === 'running') hostLoop();
}
async function resumeHost() { try { const l = await api(cq('t/events')); const r = l.rows.find(x => x.status === 'running'); if (r) { await openHost(r.id); tab('events'); } } catch (e) {} }

// 比賽由伺服器自動進行，這裡只負責顯示；關掉頁面不影響比賽
let looping = false;
async function refreshHost(force) {
  const id = HOST.id, d = await api(`event?id=${id}${HOST.upd && !force ? '&since=' + HOST.upd : ''}`);
  if (!HOST || HOST.id !== id || d.same) return;
  const was = HOST.status; Object.assign(HOST, { st: d.event.data.host, status: d.event.status, upd: d.event.updated_at });
  if (was === 'running' && HOST.status !== 'running') { HOST.keep = true; loadEvents(); }
}
async function hostLoop() {
  if (looping) return; looping = true; let last = 0;
  while (HOST && HOST.status === 'running') {
    const t = serverNow(), due = HOST.st.busyUntil || HOST.st.next_at || 0;
    if (t - last > (due - t < 5000 ? 2000 : 8000)) { last = t; try { await refreshHost(); if ($('hmsg')) $('hmsg').textContent = ''; } catch (e) { if ($('hmsg')) $('hmsg').textContent = '連線不穩，畫面會自動恢復（比賽不受影響）。'; } }
    renderHost();
    await new Promise(r => setTimeout(r, 1000));
  }
  looping = false; renderHost();
}
async function hostOp(op, v) { try { await api('t/host', { id: HOST.id, op, v }); await refreshHost(true); renderHost(); } catch (e) { if ($('hmsg')) $('hmsg').textContent = e.message; } }
function renderHost() {
  if (!HOST) return; const st = HOST.st, t = serverNow();
  const busy = new Set(Object.values(st.res).filter(airing).flatMap(x => [x.a, x.b])), wait = v => busy.has(v) ? null : v;
  const lane = pre => st.rounds.filter(r => r.key[0] === pre).map(r => {
    const ms = Object.values(st.B.M).filter(m => m.k.split('-')[0] === r.key && shown(st, m));
    if (!ms.length) return '';
    return `<div class="rcol"><small>${esc(r.label)}</small>${ms.map(m => { const y = st.res[m.k], on = airing(y), x = on ? null : y, a = y ? y.a : wait(resolve(st, m.A)), b = y ? y.b : wait(resolve(st, m.B)); const nm = v => v == null ? '待定' : v === BYE ? '輪空' : esc(st.names[v]); return `<div class="match ${x ? 'done' : ''}"><div class="${x && x.win === a ? 'w' : ''}">${nm(a)}</div><div class="${x && x.win === b ? 'w' : ''}">${nm(b)}</div><div class="mute" style="font-size:11px">${esc(m.label)}${on ? ' <b style="color:var(--red)">● 比賽中</b>' : ''}${y ? ` <a href="/?watch=${HOST.id}:${m.k}" target="_blank" style="color:var(--cy)">觀看</a>` : ''}</div></div>`; }).join('')}</div>`;
  }).join('');
  const cd = st.next_at ? Math.max(0, Math.ceil((st.next_at - t) / 1000)) : null;
  const live2 = st.busyUntil && t < st.busyUntil, run = HOST.status === 'running';
  const openB = document.querySelector('#evHost details.bracket'), wasOpen = openB ? openB.open : false;
  const moreB = document.querySelector('#evHost details.more'), moreOpen = moreB ? moreB.open : false;
  const stopped = !run && !st.placements;
  let main;
  if (run && live2) main = `<p class="bigline"><b style="color:var(--red)">● 比賽中</b>　${esc(st.phase_text)}</p><p class="mute">還有 <span data-live>${Math.ceil((st.busyUntil - t) / 1000)}</span> 秒，打完會自動進入下一輪的整備時間。</p>`;
  else if (run && cd > 3600) main = `<p class="bigline">預約開打時間</p><div class="cd">${dtText(st.next_at)}</div><p class="mute">時間到會自動開打，到時候已經完成機甲的同學都會自動加入。</p>
      <div class="row" style="margin-top:10px"><button class="btn ghost" id="hgo">現在就開打</button></div>`;
  else if (run && cd) main = `<p class="bigline">${esc(st.next_label)}倒數</p><div class="cd" data-live>${Math.floor(cd / 60)}:${String(cd % 60).padStart(2, '0')}</div><p class="mute">現在是整備時間，學生可以回去修改機甲；時間到會自動開打。</p>
      <div class="row" style="margin-top:10px"><button class="btn hot big" id="hgo">現在就開打</button><button class="btn big" id="hplus">多給 1 分鐘</button><button class="btn ghost" id="hminus">少 1 分鐘</button></div>`;
  else if (run) main = `<p class="bigline">${esc(st.phase_text || '準備中…')}</p>`;
  else if (stopped) main = `<p class="bigline">這場比賽已中止。</p>`;
  else main = `<p class="mute" style="margin:0">比賽結束，冠軍是</p><div class="champ">${esc(st.names[st.champion] || '')}</div>
      <div class="row" style="margin:12px 0"><a class="btn hot big" href="/?award=${HOST.id}" target="_blank" style="text-decoration:none">播放頒獎典禮（可以投影）</a><button class="btn big" id="hgrade">看期末成績</button><button class="btn ghost" id="hnew">舉辦新的比賽</button></div>
      <h3>名次</h3><ol style="columns:2 220px;margin:0">${Object.entries(st.placements).sort((a, b) => a[1] - b[1]).map(([id, p]) => `<li value="${p}">${esc(st.names[id])}</li>`).join('')}</ol>`;
  const html = `<div class="card"><div class="row"><h2 style="margin:0">${esc(HOST.name)}</h2><span class="mute">${st.players.length} 位參賽・已打完 ${st.wave - (live2 ? 1 : 0)} 輪${run && st.budget ? `・預計 ${st.budget.end_at - t > 72000000 ? dtText(st.budget.end_at) : hhmm(st.budget.end_at)} 結束` : ''}</span></div>
    ${run ? '<p class="mute" style="margin:6px 0 0">比賽會自動進行，可以關掉這個頁面，隨時再回來看。</p>' : ''}
    <div style="margin-top:12px">${main}</div><div class="msg" id="hmsg"></div>
    <details class="fold bracket" style="margin-top:16px" ${wasOpen ? 'open' : ''}><summary>看完整賽程表（每一場都可以點「觀看」開直播）</summary><h3>勝部</h3><div class="lanes">${lane('W')}</div><h3>敗部（輸一場的同學）</h3><div class="lanes">${lane('L')}</div><h3>決賽</h3><div class="lanes">${lane('G')}</div></details>
    ${run ? `<details class="fold more" style="margin-top:10px" ${moreOpen ? 'open' : ''}><summary>其他操作</summary><div class="row">${st.budget ? '<button class="btn ghost" id="hend">改結束時間</button>' : ''}<button class="btn danger" id="hstop">中止比賽</button></div></details>` : ''}</div>`;
  // 每秒重畫時，畫面結構沒變就只更新倒數數字，避免按鈕被換掉而按不到
  const key = html.replace(/(<[^>]*data-live[^>]*>)[^<]*/g, '$1');
  if ($('evHost').dataset.key === key && document.querySelector('#evHost [data-live]')) {
    const tmp = document.createElement('div'); tmp.innerHTML = html;
    const nv = tmp.querySelectorAll('[data-live]'), ov = document.querySelectorAll('#evHost [data-live]');
    ov.forEach((el, k) => { if (nv[k] && el.textContent !== nv[k].textContent) el.textContent = nv[k].textContent; });
    return;
  }
  if ($('evHost').dataset.key === key) return;
  $('evHost').onclick = null; $('evHost').oninput = null; $('evHost').onchange = null;
  const sc = [...document.querySelectorAll('#evHost .lanes')].map(x => x.scrollLeft);
  $('evHost').dataset.key = key; $('evHost').innerHTML = html;
  document.querySelectorAll('#evHost .lanes').forEach((x, i) => { x.scrollLeft = sc[i] || 0; });
  if ($('hplus')) $('hplus').onclick = () => hostOp('shift', 60000);
  if ($('hminus')) $('hminus').onclick = () => hostOp('shift', -60000);
  if ($('hend')) $('hend').onclick = async () => { const v = prompt('比賽要在幾點幾分結束？（例如 15:40）', hhmm(st.budget.end_at)); const m = v && v.match(/^(\d{1,2})[:：](\d{2})$/); if (!m) return; const d = new Date(serverNow()); d.setHours(+m[1], +m[2], 0, 0); if (d.getTime() < serverNow()) d.setDate(d.getDate() + 1); hostOp('end', d.getTime()); };
  if ($('hgo')) $('hgo').onclick = e => { e.target.disabled = true; hostOp('go'); };
  if ($('hstop')) $('hstop').onclick = async () => { if (!confirm('中止後無法繼續，確定？')) return; hostOp('stop'); };
  if ($('hgrade')) $('hgrade').onclick = () => { $('gEv').value = HOST.id; tab('grades'); };
  if ($('hnew')) $('hnew').onclick = () => renderNew();
}

/* ================= 期末成績 ================= */
const W0 = { mod: 35, proc: 25, pvp: 15, cup: 15, cre: 10 }, WN = { mod: '模組', proc: '歷程', pvp: 'PVP', cup: '淘汰賽', cre: '創意' };
let SET = null, GRADES = [];
async function calcGrades() {
  if (!DATA) await loadStudents();
  if (!SET) SET = await api('t/settings');
  $('gFoldT').textContent = IS_ADMIN ? '進階：配分比例與計算方式' : '成績怎麼算';
  await loadEvents();
  const W = Object.assign({}, W0, SET.g_weights || {}), ADJ = SET.g_adjust || {};
  if (!document.activeElement || !document.activeElement.dataset || !document.activeElement.dataset.w) $('wts').innerHTML = Object.keys(W0).map(k => `<label>${WN[k]} <input type="number" min="0" max="100" value="${W[k]}" data-w="${k}" style="width:64px">%</label>`).join('') + `<span class="mute" id="wsum"></span><button class="btn sm" id="wsave">儲存配分</button><button class="btn sm ghost" id="wreset">恢復預設</button>`;
  $('wreset').onclick = async () => { await api('t/settings', { key: 'g_weights', value: W0 }); SET.g_weights = { ...W0 }; calcGrades(); };
  const sumW = () => Object.keys(W0).reduce((a, k) => a + (+document.querySelector(`[data-w="${k}"]`).value || 0), 0);
  $('wsum').textContent = `合計 ${sumW()}%`; $('wts').oninput = () => $('wsum').textContent = `合計 ${sumW()}%`;
  $('wsave').onclick = async () => { const w = Object.fromEntries(Object.keys(W0).map(k => [k, +document.querySelector(`[data-w="${k}"]`).value || 0])); await api('t/settings', { key: 'g_weights', value: w }); SET.g_weights = w; calcGrades(); };
  let place = null, nPl = 0;
  if ($('gEv').value) { const d = await api('event?id=' + $('gEv').value); place = d.event.data.placements; nPl = d.event.data.players ? d.event.data.players.length : 0; }
  const ready = Object.values(AG).filter(x => x.lo && x.lo.ready && !isDemo(x.u)).map(x => x.lo.rating).sort((a, b) => a - b);
  GRADES = Object.values(AG).filter(x => !isDemo(x.u)).sort((a, b) => a.u.login.localeCompare(b.u.login)).map(x => {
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
  const evName = $('gEv').value ? ($('gEv').selectedOptions[0] || {}).textContent : '';
  $('gInfo').innerHTML = `${CUR ? esc(curName()) + '，' : ''}共 ${GRADES.length} 位學生。${evName ? `淘汰賽名次採用「${esc(evName)}」。` : '還沒有結束的淘汰賽，淘汰賽一項先以 0 分計。'}${VERIFIED ? '　<span style="color:var(--ok)">✓ 模組評等已核對</span>' : ''}`;
  const Wn = Object.keys(W0).map(k => `${WN[k]} ${W[k]}%`).join('、');
  $('gtbl').innerHTML = `<tr><th>學號</th><th>姓名</th><th class="num">總分</th><th class="num">淘汰賽名次</th><th>加減分</th><th>原因</th>${Object.keys(W0).map(k => `<th class="num" title="配分：${Wn}">${WN[k]}</th>`).join('')}<th>提醒</th></tr>` +
    GRADES.map(g => `<tr><td class="mono">${esc(g.x.u.login)}</td><td>${esc(g.x.u.name)}</td><td class="num tot">${g.total.toFixed(1)}</td><td class="num">${g.pl || '–'}</td>
      <td><input type="number" step="1" value="${g.adj || ''}" data-adj="${g.x.u.id}" style="width:64px" placeholder="0"></td><td><input value="${esc(g.note)}" data-note="${g.x.u.id}" style="width:150px" placeholder="例如 課堂表現"></td>
      ${Object.keys(W0).map(k => `<td class="num sub">${Math.round(g.parts[k])}</td>`).join('')}<td>${g.x.flags.length ? '<span class="flag">建議看看過程</span>' : ''}</td></tr>`).join('');
}
$('gEv').onchange = calcGrades;
$('gtbl').onchange = async e => {
  const id = e.target.dataset.adj || e.target.dataset.note; if (!id) return;
  const v = +document.querySelector(`[data-adj="${id}"]`).value || 0, note = document.querySelector(`[data-note="${id}"]`).value;
  try { await api('t/adjust', { id: +id, v, note }); SET = null; $('gmsg').className = 'msg ok'; $('gmsg').textContent = '已儲存加減分'; calcGrades(); } catch (er) { $('gmsg').className = 'msg bad'; $('gmsg').textContent = er.message; }
};
$('gCsv').onclick = async () => {
  const b = $('gCsv'), say = t => { $('gmsg').className = 'msg'; $('gmsg').textContent = t; };
  if (!VERIFIED) {
    b.disabled = true;
    try { const n = await verifyAll(say); await calcGrades(); $('gmsg').className = 'msg ok'; $('gmsg').textContent = n ? `核對完成：有 ${n} 個模組重新測試的結果和學生端不同，已改用核對結果。成績檔已下載。` : '核對完成，全部正確。成績檔已下載。'; }
    catch (e) { b.disabled = false; $('gmsg').className = 'msg bad'; $('gmsg').textContent = '核對時發生問題：' + e.message; return; }
    b.disabled = false;
  } else { $('gmsg').className = 'msg ok'; $('gmsg').textContent = '成績檔已下載。'; }
  const head = ['學號', '姓名', '組別', '系所', ...Object.keys(W0).map(k => WN[k] + '（' + ((SET.g_weights || W0)[k] ?? W0[k]) + '%）'), '淘汰賽名次', '教師調整', '調整原因', '總分', '模組評等', '專注分鐘', '自行打字比例', '測試次數', 'PVP 積分', 'PVP 場數', '留意'];
  const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [head.map(q).join(',')].concat(GRADES.map(g => [g.x.u.login, g.x.u.name, g.x.u.grp, g.x.u.dept, ...Object.keys(W0).map(k => Math.round(g.parts[k])), g.pl || '', g.adj || '', g.note, g.total.toFixed(1),
    SLOTS.map(s => { const m = g.x.mods[s]; return m ? (m.v_rank || m.rank) : '-'; }).join(''), mins(g.x.tel.ms), g.x.ratio == null ? '' : Math.round(g.x.ratio * 100) + '%', g.x.tel.tests || 0, g.x.lo && g.x.lo.ready ? Math.round(g.x.lo.rating) : '', g.x.lo ? g.x.lo.games : 0, g.x.flags.map(f => f[0]).join('、')].map(q).join(',')));
  const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `Python機甲研究所_${CUR ? curName().replace(/[^\w\u4e00-\u9fff-]/g, '') + '_' : ''}期末成績_${new Date().toISOString().slice(0, 10)}.csv`; a.click();
};

/* ================= 帳號與名單 ================= */
async function loadAdmin() {
  const [r, c] = await Promise.all([api('a/teachers'), api('t/classes')]); CLASSES = c.rows;
  const teachers = r.rows.filter(u => u.role === 'teacher' && u.active);
  const tsel = (sel, id) => `<select ${id ? `data-ct="${id}"` : 'id="cteach"'}><option value="">（還沒指定老師）</option>${teachers.map(u => `<option value="${u.id}" ${u.id === sel ? 'selected' : ''}>${esc(u.name)}</option>`).join('')}</select>`;
  $('ctbl').innerHTML = `<tr><th>學年度</th><th>班級名稱</th><th>授課老師</th><th class="num">學生</th><th></th></tr>` + (CLASSES.map(k => `<tr><td><input value="${esc(k.term || '')}" data-cterm="${k.id}" style="width:90px" placeholder="例如 115-1"></td><td><input value="${esc(k.name)}" data-cn="${k.id}" style="width:180px"></td><td>${tsel(k.teacher_id, k.id)}</td><td class="num">${k.n}</td><td><button class="btn sm" data-cs="${k.id}">儲存</button></td></tr>`).join('') || '<tr><td colspan="5" class="mute">還沒有班級。</td></tr>');
  if (!$('cterm').value) $('cterm').value = (CLASSES.map(c => c.term).filter(Boolean).sort().pop()) || '';
  $('cteach').outerHTML = tsel(null);
  $('xcls').innerHTML = CLASSES.map(k => `<option value="${k.id}" ${k.id === CUR ? 'selected' : ''}>匯入到 ${esc(clsLabel(k))}</option>`).join('') + '<option value="">不加入班級</option>';
  $('ttbl').innerHTML = `<tr><th>帳號</th><th>姓名</th><th>身分</th><th>最近上線</th><th></th></tr>` + r.rows.map(u => `<tr><td class="mono">${esc(u.login)}</td><td>${esc(u.name)}</td><td>${u.role === 'admin' ? '管理員' : '教師'}</td><td>${fmt(u.last_seen)}</td><td>${u.role === 'teacher' ? `<button class="btn sm ghost" data-act="${u.id}" data-v="${u.active ? 0 : 1}">${u.active ? '停用' : '啟用'}</button>` : ''}</td></tr>`).join('');
}
$('ctbl').onclick = async e => {
  const b = e.target.closest('[data-cs]'); if (!b) return; const id = +b.dataset.cs;
  try { await api('a/class', { id, term: document.querySelector(`[data-cterm="${id}"]`).value, name: document.querySelector(`[data-cn="${id}"]`).value, teacher_id: +document.querySelector(`[data-ct="${id}"]`).value || null }); $('cmsg').className = 'msg ok'; $('cmsg').textContent = '已儲存'; await loadClasses(); loadAdmin(); } catch (er) { $('cmsg').className = 'msg bad'; $('cmsg').textContent = er.message; }
};
$('cadd').onclick = async () => {
  try { await api('a/class', { term: $('cterm').value, name: $('cname').value, teacher_id: +$('cteach').value || null, all_students: $('call').checked }); $('cname').value = ''; $('call').checked = false; $('cmsg').className = 'msg ok'; $('cmsg').textContent = '班級已建立'; await loadClasses(); loadAdmin(); } catch (er) { $('cmsg').className = 'msg bad'; $('cmsg').textContent = er.message; }
};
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
    const d = await api('a/import', { rows: out, class_id: +$('xcls').value || null }); $('xmsg').className = 'msg ok'; $('xmsg').textContent = `匯入 ${d.n} 位`; await loadClasses(); loadAdmin(); loadStudents();
  } catch (e) { $('xmsg').className = 'msg bad'; $('xmsg').textContent = e.message || '匯入失敗'; }
};
init();
