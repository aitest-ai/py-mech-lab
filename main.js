import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { loadTemplate, makeMech, SLOTS } from './rig.js';
import { startPython } from './pyboot.js';
import { api, token, serverNow } from './api.js';
import { progress, DIFF_CSS } from './diff.js';
import { makeCast, castAt } from './cast.js';
{ const st = document.createElement('style'); st.textContent = DIFF_CSS; document.head.appendChild(st); }

const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const clamp01 = x => x < 0 ? 0 : x > 1 ? 1 : x;
const ease = x => { x = clamp01(x); return x * x * (3 - 2 * x); };
const ACT = { forward: '前進', back: '後退', punch: '光束軍刀', laser: '光束步槍', shield: '能量護盾', charge: '充能', idle: '待機' };
const SHORT = { sensor: '頭部', weapon: '武器', armor: '胸甲', core: '核心', energy: '能源', thrust: '推進' };
const FUNC2SLOT = { threat_level: 'sensor', choose_weapon: 'weapon', count_moves: 'armor', predict: 'core', turns_to_charge: 'energy', scan: 'thrust' };
const RANKV = { S: 3, A: 2, B: 1, C: 0.5 };
const CHAPTERS = [
  { id: 1, name: '第一章 啟動', slots: ['sensor', 'weapon'], opp: 't1', goal: '寫好頭部感測器與武器管制，打倒訓練機 T-1' },
  { id: 2, name: '第二章 讀懂對手', slots: ['armor', 'core'], opp: 'shield', goal: '寫好戰鬥紀錄器與 AI 預測核心，打倒阿盾' },
  { id: 3, name: '第三章 全裝備', slots: ['energy', 'thrust'], opp: 'sniper', goal: '寫好能源排程與推進雷達，打倒遠鷹' },
  { id: 4, name: '終章 實戰', slots: [], opp: null, goal: 'PVP 對戰，參加老師舉辦的正式賽事' },
];
const CUP_NPCS = ['shield', 'rush', 'sniper', 'wall', 'reader', 'brute', 'gale'];

/* ---------- 存檔（雲端） ---------- */
const BLANK = () => ({ pilot: '', mods: {}, tactic: null, cleared: [], drafts: {}, paint: null, paintSrc: null, seenHelp: 0, last: {} });
let S = BLANK(), USER = null, LO = null, saveT = null;
const saveNow = () => { clearTimeout(saveT); saveT = null; const { mods, ...rest } = S; return api('save', { data: rest }).catch(e => toast('存檔失敗：' + e.message, 4000)); };
const save = () => { clearTimeout(saveT); saveT = setTimeout(saveNow, 2500); };
addEventListener('pagehide', () => { if (saveT) { const { mods, ...rest } = S; api('save', { data: rest }, { keepalive: true }).catch(() => {}); } flushTel(true); });
async function loadState() {
  const d = await api('save');
  S = Object.assign(BLANK(), d.data || {});
  S.mods = {}; (d.mods || []).forEach(m => S.mods[m.slot] = { src: m.src, rank: m.rank, steps: m.steps, nodes: m.nodes });
  S.pilot = USER.name; LO = d.loadout;
}
const curCh = () => CHAPTERS.find(c => !S.cleared.includes(c.id)) || CHAPTERS[3];
const slotCh = slot => CHAPTERS.find(c => c.slots.includes(slot));
const unlocked = slot => slotCh(slot).id <= curCh().id;
const ranks = () => Object.fromEntries(Object.entries(S.mods).filter(([, v]) => v.rank).map(([k, v]) => [k, v.rank]));
const allInstalled = () => SLOTS.every(s => S.mods[s] && S.mods[s].rank);
const mySpec = () => ({ mods: Object.fromEntries(Object.entries(S.mods).map(([k, v]) => [k, v.src])), ranks: ranks(), tactic: allInstalled() ? S.tactic : null });
const look = () => S.paint || 'hero';
/* 機甲上場資料：把模組與戰術晶片編譯成 bytecode 上傳（對手看不到原始碼） */
async function publishLoadout() {
  const r = pyCall('bundle_bc', JSON.stringify(mySpec().mods), allInstalled() ? (S.tactic || '') : '');
  if (!r.ok) { toast('上傳機甲失敗：' + r.errors[0], 5000); return; }
  try { const x = await api('loadout', { bc: r.bc, ranks: ranks(), paint: S.paint }); if (x.ready && !(LO && LO.ready)) toast('機甲可以上場 PVP 了！', 3000); LO = Object.assign(LO || { rating: 1000, games: 0, wins: 0 }, { ready: x.ready }); }
  catch (e) { toast('上傳機甲失敗：' + e.message, 5000); }
}
/* ---------- 學習歷程紀錄：打字、貼上、刪除、專注時間、測試次數 ---------- */
const TEL = {};
function telFor(slot) { return TEL[slot] || (TEL[slot] = { slot, started_at: Date.now(), ended_at: Date.now(), active_ms: 0, typed: 0, pasted: 0, paste_events: 0, deleted: 0, tests: 0, last: 0 }); }
function telTouch(slot) { const t = telFor(slot), n = Date.now(); if (t.last && n - t.last < 30000) t.active_ms += n - t.last; t.last = n; t.ended_at = n; return t; }
function trackEditor(ta, slotFn) {
  ta.addEventListener('beforeinput', e => {
    const slot = slotFn(); if (!slot) return; const t = telTouch(slot), it = e.inputType || '';
    if (it === 'insertFromPaste' || it === 'insertFromDrop') { const n = (e.data || '').length || (e.dataTransfer ? e.dataTransfer.getData('text').length : 0) || t._p || 1; t.pasted += n; t.paste_events++; t._p = 0; }
    else if (it.startsWith('insert')) t.typed += Math.max(1, (e.data || '').length);
    else if (it.startsWith('delete')) t.deleted++;
  });
  ta.addEventListener('paste', e => { const slot = slotFn(); if (!slot) return; telFor(slot)._p = ((e.clipboardData && e.clipboardData.getData('text')) || '').length; });
  ta.addEventListener('keydown', e => { const slot = slotFn(); if (slot && (e.key === 'Tab' || e.key === 'Enter')) telTouch(slot).typed++; });
}
let telTimer = null;
function flushTel(keep) {
  const rows = Object.values(TEL).filter(t => t.typed || t.pasted || t.deleted || t.tests || t.active_ms > 1000).map(({ last, _p, ...r }) => r);
  for (const k in TEL) delete TEL[k];
  if (rows.length && USER) api('telemetry', { rows }, { keepalive: !!keep }).catch(() => {});
}
setInterval(() => flushTel(), 60000);
const logVersion = v => api('version', v).catch(() => {});

function toast(msg, ms = 2600) { const d = document.createElement('div'); d.textContent = msg; $('toast').appendChild(d); setTimeout(() => d.remove(), ms); }
function layer(id, on = true) { $(id).classList.toggle('on', on); }

/* ================= 3D 基礎 ================= */
const view = $('view');
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.0;
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
view.appendChild(renderer.domElement);
const scene = new THREE.Scene(); scene.background = new THREE.Color(0x07090d); scene.fog = new THREE.FogExp2(0x07090d, 0.035);
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture; scene.environmentIntensity = 0.5;
const cam = new THREE.PerspectiveCamera(34, 1, 0.25, 120);
const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, cam));
composer.addPass(new UnrealBloomPass(new THREE.Vector2(512, 512), 0.4, 0.45, 1.35));
composer.addPass(new OutputPass());
function resize() { const w = innerWidth, h = innerHeight; renderer.setSize(w, h); composer.setSize(w, h); cam.aspect = w / h; cam.updateProjectionMatrix(); }
addEventListener('resize', resize); resize();

const texL = new THREE.TextureLoader();
const T = (u, srgb, rep) => { const t = texL.load('assets/' + u); if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; t.wrapS = t.wrapT = THREE.RepeatWrapping; if (rep) t.repeat.set(rep[0], rep[1]); return t; };
const glowM = (c, k = 1.6) => new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: k, toneMapped: false });
function hazardTex() {
  const c = document.createElement('canvas'); c.width = 256; c.height = 32; const g = c.getContext('2d');
  g.fillStyle = '#f2b01e'; g.fillRect(0, 0, 256, 32); g.fillStyle = '#1a1a1a';
  for (let x = -32; x < 288; x += 32) { g.beginPath(); g.moveTo(x, 32); g.lineTo(x + 16, 0); g.lineTo(x + 32, 0); g.lineTo(x + 16, 32); g.fill(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.RepeatWrapping; return t;
}
function signTex(lines, w = 1024, h = 256, bg = '#06141a', fg = '#52f6ff') {
  const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d');
  g.fillStyle = bg; g.fillRect(0, 0, w, h); g.strokeStyle = fg; g.lineWidth = 6; g.strokeRect(10, 10, w - 20, h - 20);
  g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle';
  lines.forEach(([t, size, y]) => { g.font = `700 ${size}px "Chakra Petch","Noto Sans TC",sans-serif`; g.fillText(t, w / 2, y); });
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

/* ---------- 機庫場景 ---------- */
const hangar = new THREE.Group(); scene.add(hangar);
{
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), new THREE.MeshStandardMaterial({ map: T('g_c.jpg', 1, [16, 16]), normalMap: T('g_n.jpg', 0, [16, 16]), color: 0x7a808a, metalness: 0.8, roughness: 0.55 }));
  floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; hangar.add(floor);
  const plat = new THREE.Mesh(new THREE.CylinderGeometry(1.7, 1.8, 0.14, 64), new THREE.MeshStandardMaterial({ map: T('f_c.jpg', 1, [2, 2]), normalMap: T('f_n.jpg', 0, [2, 2]), color: 0x9aa0a8, metalness: 0.7, roughness: 0.5 }));
  plat.position.y = 0.07; plat.receiveShadow = true; hangar.add(plat);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(1.74, 0.025, 8, 96), glowM(0x52f6ff, 2.2)); ring.rotation.x = Math.PI / 2; ring.position.y = 0.145; hangar.add(ring);
  const hz = new THREE.Mesh(new THREE.CylinderGeometry(1.81, 1.81, 0.1, 64, 1, true), new THREE.MeshStandardMaterial({ map: (() => { const t = hazardTex(); t.repeat.set(14, 1); return t; })(), roughness: 0.6 }));
  hz.position.y = 0.05; hangar.add(hz);
  const steel = new THREE.MeshStandardMaterial({ color: 0x2a3038, metalness: 0.85, roughness: 0.38 });
  const yellow = new THREE.MeshStandardMaterial({ color: 0xd99a14, metalness: 0.3, roughness: 0.45 });
  // 整備塔架
  for (const s of [-1, 1]) {
    const tw = new THREE.Group(); tw.position.set(s * 2.4, 0, -0.6); hangar.add(tw);
    for (const dx of [-0.35, 0.35]) for (const dz of [-0.35, 0.35]) { const p = new THREE.Mesh(new THREE.BoxGeometry(0.12, 4.2, 0.12), steel); p.position.set(dx, 2.1, dz); p.castShadow = true; tw.add(p); }
    for (let y = 0.6; y < 4.2; y += 0.7) { const b = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.06, 0.84), steel); b.position.y = y; tw.add(b); }
    for (const y of [1.25, 2.3]) {
      const arm = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.14, 0.35), yellow); arm.position.set(-s * 0.85, y, 0.35); arm.castShadow = true; tw.add(arm);
      const pad = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.3, 0.4), steel); pad.position.set(-s * 1.4, y, 0.35); tw.add(pad);
      const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.05, 0.05), glowM(0xffb020, 2)); lamp.position.set(-s * 0.85, y - 0.1, 0.53); tw.add(lamp);
    }
  }
  const walk = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.08, 0.7), steel); walk.position.set(0, 3.2, -1.3); hangar.add(walk);
  const rail = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.04, 0.04), yellow); rail.position.set(0, 3.7, -0.97); hangar.add(rail);
  // 背牆與看板
  const wall = new THREE.Mesh(new THREE.PlaneGeometry(30, 12), new THREE.MeshStandardMaterial({ map: T('p_c.jpg', 1, [10, 4]), normalMap: T('p_n.jpg', 0, [10, 4]), color: 0x5c636e, metalness: 0.6, roughness: 0.6 }));
  wall.position.set(0, 6, -5); wall.receiveShadow = true; hangar.add(wall);
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(4.6, 1.15), new THREE.MeshBasicMaterial({ map: signTex([['PY MECH LAB', 110, 105], ['機 甲 研 究 所', 52, 195]]), toneMapped: false }));
  sign.position.set(0, 5.2, -4.95); hangar.add(sign);
  for (const s of [-1, 1]) { const st = new THREE.Mesh(new THREE.BoxGeometry(0.08, 8, 0.08), glowM(s < 0 ? 0x52f6ff : 0xffb020, 1.4)); st.position.set(s * 5, 4, -4.9); hangar.add(st); }
  // 貨箱
  const crateM = new THREE.MeshStandardMaterial({ color: 0x3b4450, metalness: 0.5, roughness: 0.6 });
  [[-4.2, 0.4, 1.2, 0.8], [-3.6, 0.3, 2.2, 0.6], [4.1, 0.45, 1.6, 0.9], [3.4, 0.3, 2.6, 0.6]].forEach(([x, h, z, w]) => { const c = new THREE.Mesh(new THREE.BoxGeometry(w, h * 2, w), crateM); c.position.set(x, h, z); c.castShadow = c.receiveShadow = true; hangar.add(c); });
  const sp = new THREE.SpotLight(0xfff1dc, 24, 22, 0.5, 0.5, 1.4); sp.position.set(1.5, 8, 4); sp.target.position.set(0, 1, 0); sp.castShadow = true; sp.shadow.mapSize.set(2048, 2048); sp.shadow.bias = -0.0001; sp.shadow.normalBias = 0.025; hangar.add(sp, sp.target);
  const rimA = new THREE.DirectionalLight(0x5fa8ff, 2.2); rimA.position.set(-5, 4, -4); hangar.add(rimA);
  const rimB = new THREE.DirectionalLight(0xffa060, 1.0); rimB.position.set(5, 3, -3); hangar.add(rimB);
  hangar.add(new THREE.HemisphereLight(0x8fa8c8, 0x15110c, 0.5));
}

/* ---------- 擂台場景 ---------- */
const arena = new THREE.Group(); scene.add(arena); arena.visible = false;
const CELL = 1.25, X = p => (p - 5) * CELL;
const cellMarks = [];
{
  const W = 11 * CELL + 1.6, D = 6;
  const floorM = new THREE.MeshStandardMaterial({ map: T('f_c.jpg', 1, [3, 1.2]), normalMap: T('f_n.jpg', 0, [3, 1.2]), roughnessMap: T('f_o.jpg', 0, [3, 1.2]), metalness: 0.6, roughness: 1, color: 0x7d828b });
  const side = new THREE.MeshStandardMaterial({ color: 0x15171c, metalness: 0.8, roughness: 0.35 });
  const deck = new THREE.Mesh(new THREE.BoxGeometry(W, 0.6, D), [side, side, floorM, side, side, side]); deck.position.y = -0.3; deck.receiveShadow = true; arena.add(deck);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(80, 60), new THREE.MeshStandardMaterial({ map: T('g_c.jpg', 1, [20, 15]), normalMap: T('g_n.jpg', 0, [20, 15]), color: 0x60666e, metalness: 0.8, roughness: 0.55 }));
  ground.rotation.x = -Math.PI / 2; ground.position.y = -0.62; ground.receiveShadow = true; arena.add(ground);
  const strip = (w, d, x, z, c) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, 0.05, d), glowM(c)); m.position.set(x, 0.01, z); arena.add(m); };
  strip(W - 0.2, 0.06, 0, D / 2 - 0.12, 0xffb020); strip(W - 0.2, 0.06, 0, -D / 2 + 0.12, 0xffb020);
  strip(0.06, D - 0.3, -W / 2 + 0.12, 0, 0x52f6ff); strip(0.06, D - 0.3, W / 2 - 0.12, 0, 0xff6b4a);
  for (let i = 0; i <= 10; i++) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(CELL - 0.12, 3), new THREE.MeshBasicMaterial({ color: 0xffd23f, transparent: true, opacity: 0, depthWrite: false, toneMapped: false }));
    m.rotation.x = -Math.PI / 2; m.position.set(X(i), 0.015, 0); arena.add(m); cellMarks.push(m);
    const tk = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.02, 3), new THREE.MeshBasicMaterial({ color: 0x3a4556 })); tk.position.set(X(i) - CELL / 2, 0.012, 0); arena.add(tk);
  }
  const postM = new THREE.MeshStandardMaterial({ color: 0x23262d, metalness: 0.9, roughness: 0.3 });
  for (const x of [-W / 2, W / 2]) for (const z of [-D / 2, D / 2]) {
    const p = new THREE.Mesh(new THREE.BoxGeometry(0.34, 2.6, 0.34), postM); p.position.set(x, 1.3, z); p.castShadow = true; arena.add(p);
    const g = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.08, 0.36), glowM(x < 0 ? 0x52f6ff : 0xff6b4a)); g.position.set(x, 2.3, z); arena.add(g);
  }
  for (const y of [1.1, 1.9]) { const r = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, W, 8), new THREE.MeshStandardMaterial({ color: 0x9fe8ff, emissive: 0x1d4c58, emissiveIntensity: 0.6 })); r.rotation.z = Math.PI / 2; r.position.set(0, y, -D / 2); arena.add(r); }
  const wall = new THREE.Mesh(new THREE.CylinderGeometry(24, 24, 14, 48, 1, true, Math.PI * 0.62, Math.PI * 0.76), new THREE.MeshStandardMaterial({ map: T('p_c.jpg', 1, [10, 2]), normalMap: T('p_n.jpg', 0, [10, 2]), color: 0x6a707a, metalness: 0.7, roughness: 0.6, side: THREE.BackSide }));
  wall.position.set(0, 6, 2); arena.add(wall);
  for (let i = 0; i < 3; i++) { const r = new THREE.Mesh(new THREE.TorusGeometry(23.6, 0.05, 6, 96, Math.PI * 0.76), glowM(i % 2 ? 0x52f6ff : 0xff6b4a)); r.rotation.x = Math.PI / 2; r.rotation.z = Math.PI * 0.62 + Math.PI / 2; r.position.set(0, 1.5 + i * 2.6, 2); arena.add(r); }
  const sc = new THREE.Mesh(new THREE.PlaneGeometry(7, 1.75), new THREE.MeshBasicMaterial({ map: signTex([['MECH CODE ARENA', 100, 128]]), toneMapped: false })); sc.position.set(0, 7.5, -16); arena.add(sc);
  const sp = new THREE.SpotLight(0xfff4e6, 120, 40, 0.6, 0.5, 1.6); sp.position.set(0, 16, 6); sp.target.position.set(0, 0, 0); sp.castShadow = true; sp.shadow.mapSize.set(2048, 2048); sp.shadow.bias = -0.0001; sp.shadow.normalBias = 0.03; arena.add(sp, sp.target);
  const a = new THREE.PointLight(0x52f6ff, 40, 22, 1.6); a.position.set(-9, 3.5, 2); arena.add(a);
  const b = new THREE.PointLight(0xff6b4a, 40, 22, 1.6); b.position.set(9, 3.5, 2); arena.add(b);
  const f = new THREE.DirectionalLight(0xdfe8ff, 0.9); f.position.set(0, 4, 14); arena.add(f);
  arena.add(new THREE.HemisphereLight(0x8fa8c8, 0x15110c, 0.35));
}
const orb = new THREE.Mesh(new THREE.IcosahedronGeometry(0.26, 1), new THREE.MeshStandardMaterial({ color: 0xffd23f, emissive: 0xffc020, emissiveIntensity: 4, flatShading: true, toneMapped: false }));
orb.add(new THREE.PointLight(0xffc020, 8, 5)); arena.add(orb); orb.visible = false;
/* 雷射光束 */
function beam(c) {
  const g = new THREE.Group();
  const o = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 1, 16, 1, true), new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
  const i = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 1, 10, 1, true), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, toneMapped: false }));
  g.add(o, i); arena.add(g); const l = new THREE.PointLight(c, 0, 6); arena.add(l);
  return { g, o, i, l, set(a, b, k) { const d = b.clone().sub(a), len = d.length(); g.position.copy(a).add(b).multiplyScalar(0.5); g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()); g.scale.set(1 + Math.sin(performance.now() / 20) * 0.15 * k, Math.max(0.01, len), 1); o.material.opacity = 0.85 * k; i.material.opacity = k; l.position.copy(b); l.intensity = 30 * k; } };
}
/* 火花 */
const sparkN = 160, sparkG = new THREE.BufferGeometry(); sparkG.setAttribute('position', new THREE.BufferAttribute(new Float32Array(sparkN * 3), 3));
const sparkM = new THREE.PointsMaterial({ color: 0xffd9a0, size: 0.07, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false });
scene.add(new THREE.Points(sparkG, sparkM));
const sparks = Array.from({ length: sparkN }, () => ({ p: new THREE.Vector3(), v: new THREE.Vector3(), life: 0 }));
function burst(pos, n, col) { sparkM.color.setHex(col || 0xffd9a0); let c = 0; for (const s of sparks) { if (s.life > 0) continue; s.p.copy(pos); s.v.set((Math.random() - 0.5) * 5, Math.random() * 4.5, (Math.random() - 0.5) * 5); s.life = 0.4 + Math.random() * 0.5; if (++c >= n) break; } }
function tickSparks(dt) { const a = sparkG.attributes.position.array; sparks.forEach((s, i) => { if (s.life > 0) { s.life -= dt; s.v.y -= 9 * dt; s.p.addScaledVector(s.v, dt); } a[i * 3] = s.p.x; a[i * 3 + 1] = s.life > 0 ? s.p.y : -50; a[i * 3 + 2] = s.p.z; }); sparkG.attributes.position.needsUpdate = true; }

/* ================= 載入 ================= */
let TPL = null, py = null, MODS = [], NPCS = {}, DEFAULT_TACTIC = '', hero = null;
const ld = (p, t) => { $('ldBar').style.width = p + '%'; $('ldTxt').textContent = t; };
async function boot() {
  ld(15, '正在組裝機甲…');
  const { default: b64 } = await import('./assets/mechglb.js');
  TPL = await loadTemplate(b64);
  hero = makeMech(TPL, 'hero'); hangar.add(hero.root); hero.root.position.y = 0.14;
  ld(45, '正在啟動 Python 核心…');
  py = await startPython();
  ld(85, '正在載入模組規格…');
  MODS = JSON.parse(py.globals.get('modules_json')());
  NPCS = JSON.parse(py.globals.get('npcs_json')());
  DEFAULT_TACTIC = py.globals.get('DEFAULT_TACTIC');
  ld(100, '完成');
  setTimeout(() => $('loading').remove(), 300);
  SLOTS.forEach(s => hero.setInstalled(s, 1)); mode = 'title'; layer('title');
  if (token.get()) { try { USER = (await api('me')).user; return afterLogin(); } catch (e) { token.set(null); } }
  showAuth('loginBox');
}
function rebuildHero() {
  if (!TPL) return;
  const was = hero; hero = makeMech(TPL, look());
  if (was) { const p = was.root.parent; was.dispose(); if (p) p.add(hero.root); }
  hero.root.position.set(0, 0.14, 0);
  SLOTS.forEach(s => hero.setInstalled(s, S.mods[s] && S.mods[s].rank ? 1 : 0));
}
/* ---------- 登入 ---------- */
const AUTH = ['loginBox', 'setupBox', 'enterBox'];
function showAuth(id, msg = '', ok = false) { AUTH.forEach(k => $(k).hidden = k !== id); $('lgMsg').textContent = msg; $('lgMsg').className = ok ? 'ok' : ''; const f = $(id).querySelector('input'); if (f && innerWidth > 820) setTimeout(() => f.focus(), 50); }
const busy = (btn, on) => { btn.disabled = on; };
$('loginBox').onsubmit = async e => {
  e.preventDefault(); busy($('lgBtn'), true);
  try { const d = await api('login', { login: $('lgId').value.trim(), pw: $('lgPw').value }); token.set(d.token); USER = d.user; $('lgPw').value = ''; await afterLogin(); }
  catch (err) { $('lgMsg').textContent = err.message; $('lgMsg').className = ''; }
  busy($('lgBtn'), false);
};
async function afterLogin() {
  if (USER.role !== 'student') { $('lgMsg').innerHTML = ''; showAuth('enterBox'); $('hello').innerHTML = `${esc(USER.name)} 老師您好。<br>教師後台在 <a href="/teacher" style="color:var(--cy)">/teacher</a>，也可以進機庫試玩（進度會存在您的帳號）。`; }
  if (USER.must_change) return showAuth('setupBox');
  await loadState(); rebuildHero();
  if (USER.role === 'student') { showAuth('enterBox'); $('hello').textContent = `${USER.name}，歡迎回到機甲研究所。`; }
  if (WATCH) { const [eid, k] = WATCH.split(':'); WATCH = null; layer('title', false); await openEvents(+eid); watchMatch(+eid, k); }
  else if (AWARD) { const eid = +AWARD; AWARD = null; awMark(eid); await startAward(eid); }
}
let WATCH = new URLSearchParams(location.search).get('watch'), AWARD = new URLSearchParams(location.search).get('award');
$('setupBox').onsubmit = async e => {
  e.preventDefault();
  if ($('suPw').value !== $('suPw2').value) return showAuth('setupBox', '兩次輸入的新密碼不一樣');
  busy($('suBtn'), true);
  try { await api('account', { pw: $('suPw').value }); USER.must_change = false; $('suPw').value = $('suPw2').value = ''; await afterLogin(); $('lgMsg').textContent = '新密碼設定好了'; $('lgMsg').className = 'ok'; }
  catch (err) { $('lgMsg').textContent = err.message; $('lgMsg').className = ''; }
  busy($('suBtn'), false);
};
async function logout() { flushTel(); if (saveT) await saveNow(); api('logout', {}).catch(() => {}); token.set(null); location.href = location.pathname; }
$('logoutBtn').onclick = logout;
boot().catch(e => { console.error(e); ld(100, '載入失敗：' + (e && e.message || e) + ''); window.ldFail && window.ldFail(); });
const pyCall = (fn, ...a) => JSON.parse(py.globals.get(fn)(...a));

/* ================= 機庫 ================= */
let mode = 'loading', camT = 0, focusSlot = null;
$('startBtn').onclick = () => { enterHangar(); if (!S.seenHelp) { S.seenHelp = 1; save(); layer('help'); } };
$('helpBtn').onclick = () => layer('help');
$('statBtn').onclick = () => $('stats').classList.toggle('open'); $('helpClose').onclick = () => layer('help', false);
function enterHangar() {
  if (AW) endAward();
  mode = 'hangar'; hangar.visible = true; arena.visible = false;
  ['title', 'battle', 'cup', 'pvp', 'events', 'paint', 'term', 'tac', 'acct'].forEach(k => layer(k, false)); layer('hangar'); hideBanner(); B = null; leaveLive();
  if (!hangar.children.includes(hero.root)) { hangar.add(hero.root); }
  hero.root.position.set(0, 0.14, 0); hero.root.rotation.set(0, 0, 0); Object.assign(hero.pose, { walk: 0, aim: 0, melee: 0, slash: 0, guard: 0, charge: 0, hit: 0, ko: 0, boost: 0 });
  SLOTS.forEach(s => hero.setInstalled(s, S.mods[s] && S.mods[s].rank ? 1 : 0));
  renderHangar();
}
function renderHangar() {
  const ch = curCh();
  $('who').innerHTML = `${esc(S.pilot)}<small>${esc(ch.name)}</small>`;
  $('chList').innerHTML = CHAPTERS.map(c => {
    const st = S.cleared.includes(c.id) ? 'done' : c.id === ch.id ? 'cur' : c.id > ch.id ? 'lock' : '';
    return `<div class="ch ${st}"><b>${esc(c.name)}</b><span>${esc(c.goal)}</span></div>`;
  }).join('');
  const r = ranks();
  $('statList').innerHTML = MODS.map(m => { const k = r[m.slot]; return `<div class="st"><span>${m.stat_name}</span><div class="b"><i style="width:${k ? RANKV[k] / 3 * 100 : 4}%"></i></div><span class="rank ${k || 'none'}">${k || '–'}</span></div>`; }).join('');
  const n = Object.keys(r).length, tot = Object.values(r).reduce((a, k) => a + RANKV[k], 0);
  $('rating').textContent = n ? `已安裝 ${n}/6 個模組，機體評價 ${tot.toFixed(1)} / 18${S.tactic && allInstalled() ? '・已裝戰術晶片' : ''}` : '還沒安裝任何模組。點機甲身上發光的圓點開始。';
  const ready = ch.slots.every(s => r[s]);
  $('chBtn').textContent = ch.opp ? `章節對戰：${NPCS[ch.opp].name}` : 'PVP 配對';
  $('chBtn').disabled = ch.opp ? !ready : !allInstalled();
  $('chBtn').hidden = !ch.opp;
  $('tacBtn').disabled = !allInstalled();
  $('cupBtn').disabled = !S.cleared.includes(3);
  $('simBtn').disabled = n === 0;
  $('pvpBtn').title = allInstalled() ? '' : '六個模組都安裝好才能上 PVP 天梯（可以先看排行榜）';
  $('spots').innerHTML = '<svg id="lines"></svg>' + MODS.map(m => {
    const k = r[m.slot], lock = !unlocked(m.slot), st = lock ? 'lock' : k ? '' : 'todo';
    return `<b class="hdot ${st}" data-d="${m.slot}"></b><button class="hot-spot ${st} ${SIDE[m.slot]}" data-s="${m.slot}" aria-label="${esc(m.part)}"><i></i><span><em class="full">${esc(m.part)}</em><em class="short">${SHORT[m.slot]}</em>${k ? `<b class="rank ${k}" style="width:20px;height:20px;font-size:12px">${k}</b>` : lock ? '・未解鎖' : '・待安裝'}</span></button>`;
  }).join('');
}
const SIDE = { sensor: 'L', energy: 'L', armor: 'L', core: 'R', weapon: 'R', thrust: 'R' };
function layoutSpots() {
  hero.root.updateMatrixWorld(true);
  const narrow = innerWidth < 820, cx = innerWidth / 2, off = narrow ? Math.min(cx - 8, 150) : Math.min(185, cx - 290);
  const pts = SLOTS.map(sl => ({ sl, ...proj(hero.partPos(sl)) }));
  let svg = '';
  for (const side of ['L', 'R']) {
    const g = pts.filter(p => SIDE[p.sl] === side).sort((a, b) => a.y - b.y);
    let y = -1e9; const gap = narrow ? 40 : 48;
    g.forEach(p => { p.ly = Math.max(p.y, y + gap); y = p.ly; });
    const top = narrow ? 150 : 90;
    if (narrow) { g.forEach(p => { const lx = side === 'L' ? 10 : innerWidth - 10; const b = document.querySelector(`.hot-spot[data-s="${p.sl}"]`), d = document.querySelector(`.hdot[data-d="${p.sl}"]`); if (!b) return; b.style.left = lx + 'px'; b.style.top = p.ly + 'px'; d.style.left = p.x + 'px'; d.style.top = p.y + 'px'; const col = b.classList.contains('lock') ? '#3a4556' : b.classList.contains('todo') ? '#ffb020' : '#52f6ff'; const ex = side === 'L' ? lx + b.offsetWidth : lx - b.offsetWidth; svg += `<polyline points="${p.x},${p.y} ${ex},${p.ly}" fill="none" stroke="${col}" stroke-width="1.2" opacity=".75"/>`; }); continue; } const sh = Math.max(0, top - g[0].ly); g.forEach(p => p.ly += sh);
    g.forEach(p => {
      const lx = side === 'L' ? cx - off : cx + off;
      const b = document.querySelector(`.hot-spot[data-s="${p.sl}"]`), d = document.querySelector(`.hdot[data-d="${p.sl}"]`);
      if (!b) return;
      b.style.left = lx + 'px'; b.style.top = p.ly + 'px'; d.style.left = p.x + 'px'; d.style.top = p.y + 'px';
      const col = b.classList.contains('lock') ? '#3a4556' : b.classList.contains('todo') ? '#ffb020' : '#52f6ff';
      svg += `<polyline points="${p.x},${p.y} ${(p.x + lx) / 2},${p.ly} ${lx},${p.ly}" fill="none" stroke="${col}" stroke-width="1.2" opacity=".75"/>`;
    });
  }
  const l = document.getElementById('lines'); if (l) l.innerHTML = svg;
}
$('spots').onclick = e => { const b = e.target.closest('.hot-spot'); if (!b) return; const s = b.dataset.s; if (!unlocked(s)) return toast(`${slotCh(s).name}才會解鎖這個模組`); openTerm(s); };
$('chBtn').onclick = () => { const ch = curCh(); if (!ch.opp) return openPvp(); startBattle(ch.opp, { chapter: ch.id }); };
$('pvpBtn').onclick = () => openPvp();
$('evBtn').onclick = () => openEvents();
$('paintBtn').onclick = () => openPaint();
$('acctBtn').onclick = () => openAcct();
$('simBtn').onclick = () => pickOpponent();
$('tacBtn').onclick = () => openTac();
$('cupBtn').onclick = () => openCup();

function pickOpponent() {
  const keys = ['t1', 'shield', 'rush', 'sniper', 'wall', 'reader', 'brute', 'gale'];
  showBanner('SIMULATION', '自由模擬戰', '<p>選一位對手（不影響進度）。</p>', keys.map(k => [NPCS[k].name, () => startBattle(k, {})]).concat([['取消', () => { hideBanner(); layer('battle', false); }]]));
  layer('battle'); $('battle').querySelector('.top').style.visibility = 'hidden'; $('battle').querySelector('.ctl').style.visibility = 'hidden';
}

/* ================= 模組終端機 ================= */
const tCode = $('tCode');
function gutter(ta, g) { const n = ta.value.split('\n').length; g.textContent = Array.from({ length: n }, (_, i) => i + 1).join('\n'); g.scrollTop = ta.scrollTop; }
function wireEditor(ta, g, onInput) {
  ta.addEventListener('input', () => { gutter(ta, g); onInput && onInput(); });
  ta.addEventListener('scroll', () => g.scrollTop = ta.scrollTop);
  ta.addEventListener('keydown', e => {
    if (e.key === 'Tab') { e.preventDefault(); ta.setRangeText('    ', ta.selectionStart, ta.selectionEnd, 'end'); ta.dispatchEvent(new Event('input')); }
    if (e.key === 'Enter') { const s = ta.selectionStart, ls = ta.value.lastIndexOf('\n', s - 1) + 1, line = ta.value.slice(ls, s); let ind = line.match(/^ */)[0]; if (/:\s*$/.test(line)) ind += '    '; e.preventDefault(); ta.setRangeText('\n' + ind, s, ta.selectionEnd, 'end'); ta.dispatchEvent(new Event('input')); }
  });
}
wireEditor(tCode, $('tGut'), () => { if (focusSlot) { S.drafts[focusSlot] = tCode.value; save(); } $('tInstall').disabled = true; });
trackEditor(tCode, () => focusSlot);
let lastGrade = null;
const starter = m => `${m.sig}\n    # 在這裡寫你的程式\n    return None\n`;
function openTerm(slot) {
  const m = MODS.find(x => x.slot === slot); focusSlot = slot; lastGrade = null;
  $('tUnit').textContent = `練習：${m.unit}・強化：${m.stat_name}`;
  $('tTitle').textContent = `${m.part}　${m.func}()`;
  $('tBrief').innerHTML = `<p style="margin:0 0 6px">${esc(m.brief[0])}</p><ul>${m.brief.slice(1).map(b => `<li>${esc(b)}</li>`).join('')}</ul>`;
  $('tEx').innerHTML = `<tr><th>輸入</th><th>應該回傳</th></tr>` + m.examples.map(e => `<tr><td><code>${esc(e.args)}</code></td><td><code>${esc(e.expected)}</code></td></tr>`).join('');
  $('tNote').textContent = `共 ${m.ntests} 筆測試，全部通過才能安裝。`;
  tCode.value = S.drafts[slot] || (S.mods[slot] && S.mods[slot].src) || starter(m);
  gutter(tCode, $('tGut'));
  $('tres').innerHTML = ''; $('termErr').innerHTML = ''; $('gradeCard').classList.remove('on'); $('tInstall').disabled = true; $('progBox').hidden = true;
  layer('term'); mode = 'term';
}
$('tClose').onclick = () => { flushTel(); layer('term', false); mode = 'hangar'; focusSlot = null; };
$('tReset').onclick = () => { const m = MODS.find(x => x.slot === focusSlot); tCode.value = starter(m); tCode.dispatchEvent(new Event('input')); };
$('tRun').onclick = () => {
  const m = MODS.find(x => x.slot === focusSlot);
  $('tRun').disabled = true; $('tRun').textContent = '測試中…';
  setTimeout(() => {
    let r; try { r = pyCall('grade', focusSlot, tCode.value); } catch (e) { r = { ok: false, errors: ['執行環境出錯：' + e.message] }; }
    $('tRun').disabled = false; $('tRun').textContent = '執行測試';
    $('termErr').innerHTML = ''; $('tres').innerHTML = ''; $('gradeCard').classList.remove('on');
    telTouch(focusSlot).tests++;
    logVersion({ slot: focusSlot, kind: 'test', src: tCode.value, passed: r.ok ? r.passed : 0, total: r.ok ? r.total : null, rank: r.rank || null, steps: r.steps ?? null, nodes: r.nodes ?? null, err: r.ok ? null : r.errors[0] });
    // 和上一版比較（上一次執行測試的版本）
    const curV = { src: tCode.value, passed: r.ok ? r.passed : 0, total: r.ok ? r.total : null, steps: r.ok ? r.steps : null, nodes: r.ok ? r.nodes : null, rank: r.rank || null };
    const prevV = (S.last || {})[focusSlot];
    if (prevV && prevV.src !== curV.src) { const p = progress(prevV, curV); $('progSum').textContent = p.summary; $('progBody').innerHTML = p.html; $('progBox').hidden = false; } else $('progBox').hidden = true;
    S.last = S.last || {}; S.last[focusSlot] = curV; save();
    if (!r.ok) { $('termErr').innerHTML = r.errors.map(x => `<div>${esc(x)}</div>`).join(''); return; }
    lastGrade = r;
    $('tres').innerHTML = r.results.map((x, i) => `<div class="${x.ok ? 'ok' : 'bad'}"><span>${x.ok ? '✓' : '✗'}</span><span>${m.func}(<code>${esc(x.args)}</code>) → 應為 <code>${esc(x.expected)}</code>${x.ok ? '' : `，你的是 <code>${esc(x.got)}</code>`}${x.err ? `<br><span style="color:#ffb3c0">${esc(x.err)}</span>` : ''}</span></div>`).join('');
    const gc = $('gradeCard'); gc.classList.add('on');
    if (r.rank) {
      $('gRank').textContent = r.rank; $('gRank').className = 'big rank ' + r.rank; $('gRank').style.border = 0; $('gRank').style.background = 'none';
      $('gMsg').textContent = `全部 ${r.total} 筆通過！評等 ${r.rank}` + (r.rank === 'S' ? '' : '：還可以更精簡');
      const bar = (name, v, ref) => `<div class="mbar"><span>${name}</span><div class="b"><i style="width:${Math.min(100, v / ref / 2.5 * 100)}%"></i><u style="left:${40}%"></u></div><span>${v}（參考 ${ref}）</span></div>`;
      $('gBars').innerHTML = bar('執行步數', r.steps, r.ref_steps) + bar('程式大小', r.nodes, r.ref_nodes) + '<div style="font-size:11px;color:var(--mute)">橘線是 S 級標準，越短越好。</div>';
      $('tInstall').disabled = false;
    } else {
      $('gRank').textContent = `${r.passed}/${r.total}`; $('gRank').className = 'big'; $('gRank').style.fontSize = '30px';
      $('gMsg').textContent = '有測試沒通過，看下面紅色的那幾筆';
      $('gBars').innerHTML = '';
    }
  }, 30);
};
$('tInstall').onclick = () => {
  if (!lastGrade || !lastGrade.rank) return;
  const slot = focusSlot, m = MODS.find(x => x.slot === slot);
  const prev = S.mods[slot] && S.mods[slot].rank;
  S.mods[slot] = { src: tCode.value, rank: lastGrade.rank, steps: lastGrade.steps, nodes: lastGrade.nodes }; delete S.drafts[slot]; save();
  logVersion({ slot, kind: 'install', src: tCode.value, passed: lastGrade.passed, total: lastGrade.total, rank: lastGrade.rank, steps: lastGrade.steps, nodes: lastGrade.nodes, used: lastGrade.used }).then(() => publishLoadout());
  flushTel(); layer('term', false); mode = 'install'; focusSlot = null;
  installAnim(slot, () => { toast(`${m.part} 安裝完成：${lastGrade.rank} 級${prev && prev !== lastGrade.rank ? `（原本 ${prev}）` : ''}`); mode = 'hangar'; renderHangar(); });
};
let installing = null;
function installAnim(slot, done) { installing = { slot, t: 0, done }; hero.setInstalled(slot, 0.01); }

/* ================= 戰術晶片 ================= */
wireEditor($('tacCode'), $('tacGut'));
trackEditor($('tacCode'), () => $('tac').classList.contains('on') ? 'tactic' : null);
const TAC_FN = {
  threat_level: ['m.threat_level(state["distance"], state["opp"]["energy"])', '回傳對手的威脅等級 0～3（3 最危險）。', '一律回傳 1'],
  choose_weapon: ['m.choose_weapon(state["distance"], state["me"]["energy"])', '回傳 "punch"、"laser" 或 "none"（現在不適合攻擊）。', '只有距離 1 格內又有能量才回傳 "punch"，其他都是 "none"'],
  count_moves: ['m.count_moves(state["opp_history"])', '回傳每種招式出現幾次的 dict，例如 {"punch": 2, "shield": 1}。可以只放最近幾招：state["opp_history"][-6:]。', '一律回傳 {}'],
  predict: ['m.predict(counts, last)', '傳入 count_moves 的結果和對手上一招，回傳猜測的下一招；沒資料回傳 "none"。', '一律回傳 "none"'],
  turns_to_charge: ['m.turns_to_charge(state["me"]["energy"], 3)', '回傳還要連續充能幾回合，能量才會到達目標；已經夠了回傳 0。', '不夠回傳 1，夠了回傳 0'],
  scan: ['m.scan(state["radar"], (1, state["me"]["pos"]))', '回傳最近的能量球位置 (列, 行)，用 orb[1] 取得第幾格；沒有球回傳 None。', '一律回傳 None'],
};
function renderTacMods() {
  $('tacMods').innerHTML = MODS.map(md => {
    const f = TAC_FN[md.func] || [md.func + '(...)', '', ''], rk = S.mods[md.slot] && S.mods[md.slot].rank;
    return `<div class="md"><b>${esc(md.part)}</b> <span class="rank ${rk || 'none'}" style="font-size:12px">${rk || '還沒裝'}</span><br><code>${esc(f[0])}</code><br>${esc(f[1])}${rk ? '' : `<br><span style="color:#ffb3c0">還沒裝，目前用陽春版：${esc(f[2])}</span>`}</div>`;
  }).join('');
}
$('tacHelpBtn').onclick = () => $('tacBody').classList.toggle('nohelp');
const TAC_STEPS = [{"t": "最簡單的晶片", "p": "晶片就是一個函式：每回合被呼叫一次，回傳一個動作。先放進這個只會往前走的晶片，裝上後去 PVP 打一場，看看它怎麼輸。", "code": "def tactic(state, m):\n    return \"forward\"\n", "mark": [0, 1]}, {"t": "讀戰況，能打就打", "p": "從 state 讀出距離和自己的能量，交給武器模組決定要不要攻擊。武器回傳 \"none\" 就繼續往前。", "code": "def tactic(state, m):\n    d = state[\"distance\"]\n    me = state[\"me\"]\n    en = me[\"energy\"]\n    weapon = m.choose_weapon(d, en)\n    if weapon != \"none\":\n        return weapon\n    return \"forward\"\n", "mark": [1, 2, 3, 4, 5, 6]}, {"t": "沒能量時先充能", "p": "能量不夠時一直往前沒有用。用感測器看威脅，安全的時候才充能（充能時被打中，傷害會變兩倍）。", "code": "def tactic(state, m):\n    d = state[\"distance\"]\n    me = state[\"me\"]\n    en = me[\"energy\"]\n    threat = m.threat_level(d, state[\"opp\"][\"energy\"])\n    weapon = m.choose_weapon(d, en)\n    if weapon != \"none\":\n        return weapon\n    if threat <= 1 and en < 3:\n        return \"charge\"\n    return \"forward\"\n", "mark": [4, 8, 9]}, {"t": "猜對手下一招，先防守", "p": "用戰鬥紀錄器數對手最近 6 招，再交給預測核心猜下一招。猜到對手要攻擊、而且很危險，就擋盾。最重要的判斷要放最上面，因為一 return，下面的程式就不會執行。", "code": "def tactic(state, m):\n    d = state[\"distance\"]\n    me = state[\"me\"]\n    en = me[\"energy\"]\n    hist = state[\"opp_history\"]\n    threat = m.threat_level(d, state[\"opp\"][\"energy\"])\n    weapon = m.choose_weapon(d, en)\n    counts = m.count_moves(hist[-6:])\n    last = hist[-1] if hist else \"none\"\n    guess = m.predict(counts, last)\n\n    # 先防守：猜對手要攻擊，而且擋得起\n    if guess in (\"punch\", \"laser\") and threat >= 2:\n        if en >= state[\"shield_cost\"]:\n            return \"shield\"\n    # 能打就打\n    if weapon != \"none\":\n        return weapon\n    # 安全的時候充能\n    if threat <= 1 and en < 3:\n        return \"charge\"\n    # 其他時候往前\n    return \"forward\"\n", "mark": [4, 7, 8, 9, 11, 12, 13, 14, 15, 18, 21]}, {"t": "對手要擋盾就趁機充能", "p": "對手擋盾時，你的攻擊會被擋掉，軍刀還會被反彈。不如趁這回合充能。", "code": "def tactic(state, m):\n    d = state[\"distance\"]\n    me = state[\"me\"]\n    en = me[\"energy\"]\n    hist = state[\"opp_history\"]\n    threat = m.threat_level(d, state[\"opp\"][\"energy\"])\n    weapon = m.choose_weapon(d, en)\n    counts = m.count_moves(hist[-6:])\n    last = hist[-1] if hist else \"none\"\n    guess = m.predict(counts, last)\n\n    # 先防守：猜對手要攻擊，而且擋得起\n    if guess in (\"punch\", \"laser\") and threat >= 2:\n        if en >= state[\"shield_cost\"]:\n            return \"shield\"\n    # 猜對手要擋盾：攻擊會被擋，不如趁機充能\n    if guess == \"shield\" and en < 8:\n        return \"charge\"\n    # 能打就打\n    if weapon != \"none\":\n        return weapon\n    # 安全的時候充能\n    if threat <= 1 and en < 3:\n        return \"charge\"\n    # 其他時候往前\n    return \"forward\"\n", "mark": [15, 16, 17]}, {"t": "去撿能量球", "p": "對手還遠的時候去撿能量球，可以多 3 點能量。用推進器雷達找最近的球：球和對手在同一邊就前進，不然就後退。", "code": "def tactic(state, m):\n    d = state[\"distance\"]\n    me = state[\"me\"]\n    en = me[\"energy\"]\n    hist = state[\"opp_history\"]\n    threat = m.threat_level(d, state[\"opp\"][\"energy\"])\n    weapon = m.choose_weapon(d, en)\n    counts = m.count_moves(hist[-6:])\n    last = hist[-1] if hist else \"none\"\n    guess = m.predict(counts, last)\n\n    # 先防守：猜對手要攻擊，而且擋得起\n    if guess in (\"punch\", \"laser\") and threat >= 2:\n        if en >= state[\"shield_cost\"]:\n            return \"shield\"\n    # 猜對手要擋盾：攻擊會被擋，不如趁機充能\n    if guess == \"shield\" and en < 8:\n        return \"charge\"\n    # 能打就打\n    if weapon != \"none\":\n        return weapon\n    # 安全的時候充能\n    if threat <= 1 and en < 3:\n        return \"charge\"\n    # 對手還遠，就去撿能量球\n    orb = m.scan(state[\"radar\"], (1, me[\"pos\"]))\n    if orb is not None and d >= 3:\n        to_orb = orb[1] - me[\"pos\"]\n        to_opp = state[\"opp\"][\"pos\"] - me[\"pos\"]\n        if to_orb * to_opp > 0:\n            return \"forward\"\n        return \"back\"\n    # 其他時候往前\n    return \"forward\"\n", "mark": [24, 25, 26, 27, 28, 29, 30, 31]}];
function renderTacGuide() {
  if ($('tacGuide').dataset.done) return; $('tacGuide').dataset.done = 1;
  $('tacGuide').innerHTML = TAC_STEPS.map((st, i) => `<div class="gs"><div class="gh"><b>第 ${i + 1} 步</b>${esc(st.t)}</div><p>${esc(st.p)}</p>
    <pre class="tx">${st.code.replace(/\n$/, '').split('\n').map((l, k) => `<span class="${st.mark.includes(k) ? 'nw' : ''}">${esc(l) || ' '}</span>`).join('\n')}</pre>
    <button class="btn ghost sm" data-step="${i}">把第 ${i + 1} 步放進編輯器</button></div>`).join('') +
    `<div class="gs"><div class="gh"><b>第 7 步</b>測試、比較、再改</div><ul>
      <li>每放進一步，就按「檢查並裝上晶片」，再到 PVP 打幾場，看重播裡你每回合出了什麼招。</li>
      <li>一次只改一個地方，例如調換判斷的順序，或把 <code>en &lt; 3</code> 改成 <code>en &lt; 5</code>，再打幾場比較。</li>
      <li>加了新規則不一定會變強，要實際對打才知道。</li>
      <li>想讓機甲記住事情或說話，看「規則查詢」的第 9 點。</li></ul></div>`;
}
$('tacGuide').onclick = e => {
  const b = e.target.closest('[data-step]'); if (!b) return;
  const st = TAC_STEPS[+b.dataset.step], cur = $('tacCode').value;
  const known = cur === DEFAULT_TACTIC || TAC_STEPS.some(x => x.code === cur) || !cur.trim();
  if (!known && !confirm('會換掉編輯器裡你現在寫的程式，確定嗎？')) return;
  $('tacCode').value = st.code; gutter($('tacCode'), $('tacGut'));
  $('tacMsg').textContent = `已放進第 ${+b.dataset.step + 1} 步，按「檢查並裝上晶片」試試看。`;
  if (innerWidth <= 900) $('tacBody').classList.add('nohelp');
};
document.querySelectorAll('[data-tg]').forEach(b => b.onclick = () => {
  document.querySelectorAll('[data-tg]').forEach(x => x.classList.toggle('on', x === b));
  $('tacGuide').hidden = b.dataset.tg !== 'guide'; $('tacRef').hidden = b.dataset.tg !== 'ref';
});
function openTac() { renderTacMods(); renderTacGuide(); if (innerWidth <= 900) $('tacBody').classList.add('nohelp'); $('tacCode').value = S.tactic || DEFAULT_TACTIC; gutter($('tacCode'), $('tacGut')); $('tacMsg').textContent = S.tactic ? '目前已裝上你的戰術晶片。' : '目前是預設戰術，可以直接改寫。'; layer('tac'); }
$('tacClose').onclick = () => { flushTel(); layer('tac', false); };
$('tacReset').onclick = () => { $('tacCode').value = DEFAULT_TACTIC; gutter($('tacCode'), $('tacGut')); };
$('tacSave').onclick = () => {
  const src = $('tacCode').value;
  const r = pyCall('battle', JSON.stringify({ mods: mySpec().mods, ranks: ranks(), tactic: src }), JSON.stringify({ npc: 't1' }), 7);
  telTouch('tactic').tests++;
  const errs = r.ok ? r.rounds.flatMap(rd => rd.turns.map(t => t.p[0].err).filter(Boolean)) : r.errors;
  logVersion({ slot: 'tactic', kind: errs.length ? 'test' : 'install', src, err: errs[0] || null, steps: r.ok ? Math.round(r.avg_steps[0]) : null });
  if (!r.ok) { $('tacMsg').innerHTML = `<span style="color:#ffb3c0">${esc(r.errors.join('；'))}</span>`; return; }
  if (errs.length) { $('tacMsg').innerHTML = `<span style="color:#ffb3c0">試跑時出錯：${esc(errs[0])}</span>`; return; }
  S.tactic = src === DEFAULT_TACTIC ? null : src; save(); publishLoadout();
  $('tacMsg').innerHTML = `<span style="color:var(--ok)">晶片已裝上。試跑平均每回合 ${r.avg_steps[0]} 步。</span>`; renderHangar();
};

/* ================= 對戰 ================= */
let B = null; // 目前播放中的對戰
const blue = beam(0x52f6ff), red = beam(0xff6b4a);
const npcSpecFor = (key, ctx) => ({ npc: key, top: !!(ctx && ctx.top) });
function startBattle(key, ctx) {
  hideBanner();
  const seed = 1 + Math.floor(Math.random() * 9999);
  const res = pyCall('battle', JSON.stringify(mySpec()), JSON.stringify(npcSpecFor(key, ctx)), seed);
  if (!res.ok) { toast(res.errors[0], 5000); return; }
  playBattle({ res, a: { name: S.pilot, palette: look(), ranks: ranks() }, b: { name: NPCS[key].name, desc: NPCS[key].desc, palette: NPCS[key].palette, ranks: NPCS[key].ranks }, key, ctx });
}
const fighters = [null, null];
function playBattle(b) {
  B = Object.assign(b, { r: 0, t: 0, playing: true, speed: 1, fxDone: -1, end: 0 });
  mode = 'battle'; hangar.visible = false; arena.visible = true;
  layer('hangar', false); layer('cup', false); layer('battle');
  $('battle').querySelector('.top').style.visibility = ''; $('battle').querySelector('.ctl').style.visibility = '';
  $('bPause').hidden = $('bSpeed').hidden = !!b.live; $('bSkip').textContent = b.live ? '離開直播' : '跳到結果';
  $('bPause').textContent = '暫停'; $('bSpeed').textContent = '速度 1×'; layer('pvp', false); layer('events', false);
  fighters.forEach(f => f && f !== hero && f.dispose());
  hero.root.removeFromParent();
  const A = makeMech(TPL, b.a.palette), Bm = makeMech(TPL, b.b.palette);
  [A, Bm].forEach((m, i) => { arena.add(m.root); SLOTS.forEach(s => m.setInstalled(s, (i ? b.b.ranks : b.a.ranks)[s] ? 1 : 0)); });
  fighters[0] = A; fighters[1] = Bm;
  $('nA').innerHTML = `${esc(b.a.name)} <small>${Object.keys(b.a.ranks).length}/6 模組</small>`;
  $('nB').innerHTML = `<small>${esc(b.b.desc || '')}</small> ${esc(b.b.name)}`;
  const chips = rk => SLOTS.map(s => `<span data-s="${s}" class="${rk[s] ? 'has' : ''}">${SHORT[s]}${rk[s] ? ' ' + rk[s] : ''}</span>`).join('');
  $('mA').innerHTML = chips(b.a.ranks); $('mB').innerHTML = chips(b.b.ranks);
  hideBanner(); loadRound(0);
  try { B.cast = b.ctx.event || b.ctx.pvp || b.ctx.replay || b.ctx.cup ? makeCast(B) : null; } catch (e) { console.error(e); B.cast = null; }
  drawCast(null);
}
let castCur = null;
function drawCast(l) {
  if (l === castCur) return; castCur = l; const el = $('cast'); el.hidden = !l; if (!l) return;
  el.className = (l.who === '賽評' ? 'c' : '') + (l.big ? ' big' : ''); el.innerHTML = `<b>${l.who}</b><span>${esc(l.text)}</span>`;
  el.style.animation = 'none'; void el.offsetWidth; el.style.animation = '';
}
/* 直播：依伺服器時間決定現在該播到哪一局、哪一回合，所有觀眾看到同一個瞬間 */
function liveSeek() {
  const el = (serverNow() - B.live.start) / 1000, rs = B.res.rounds;
  B.waiting = el < 0 ? -el : 0;
  if (el < 0) { if (B.r !== 0) loadRound(0); B.t = 0; B.end = 0; return; }
  let acc = 0;
  for (let r = 0; r < rs.length; r++) {
    const n = rs[r].turns.length, d = n + 2;
    if (el < acc + d || r === rs.length - 1) {
      if (B.r !== r) loadRound(r);
      const x = el - acc;
      if (x < n) { B.t = x; B.end = 0; } else { B.t = n; B.end = Math.min(2.5, x - n + 0.001); }
      if (r === rs.length - 1 && x >= n + 2 && !B.shown) { B.shown = 1; B.end = 3; finishBattle(); }
      return;
    }
    acc += d;
  }
}
function leaveLive() { }
function loadRound(i) { B.r = i; B.t = 0; B.fxDone = -1; B.end = 0; fighters.forEach(f => Object.assign(f.pose, { ko: 0, hit: 0 })); clearFx(); }
const R = () => B.res.rounds[B.r];
$('bPause').onclick = () => { B.playing = !B.playing; $('bPause').textContent = B.playing ? '暫停' : '繼續'; };
$('bSpeed').onclick = () => { B.speed = B.speed === 1 ? 2 : B.speed === 2 ? 4 : 1; $('bSpeed').textContent = `速度 ${B.speed}×`; };
$('bSkip').onclick = () => { if (B && B.live) return openEvents(B.ctx.event); B.r = B.res.rounds.length - 1; B.t = R().turns.length; B.end = 3; finishBattle(); };
function snap(k) {
  const r = R();
  if (k <= 0) return { p: [0, 1].map(i => ({ pos: r.start[i], hp: r.max_hp[i], en: 3 })), orb: null };
  const tr = r.turns[k - 1]; return { p: tr.p.map(x => ({ pos: x.pos, hp: x.hp, en: x.en })), orb: tr.orb };
}
const fxEls = [];
function clearFx() { fxEls.splice(0).forEach(e => e.remove()); }
function proj(v) { const p = v.clone().project(cam); return { x: (p.x + 1) / 2 * innerWidth, y: (1 - p.y) / 2 * innerHeight }; }
function pop(i, text, color, dy = 0) {
  const q = proj(fighters[i].root.position.clone().add(new THREE.Vector3(0, 2.7 + dy, 0)));
  const el = document.createElement('div'); el.className = 'fx'; el.textContent = text; el.style.color = color; el.style.left = q.x + 'px'; el.style.top = q.y + 'px';
  $('fxLayer').appendChild(el); fxEls.push(el); setTimeout(() => el.remove(), 1100);
}
const bubs = [0, 1].map(() => { const d = document.createElement('div'); d.className = 'bub'; d.style.display = 'none'; $('fxLayer').appendChild(d); return d; });
const tags = [0, 1].map(() => { const d = document.createElement('div'); d.className = 'act'; d.style.display = 'none'; $('fxLayer').appendChild(d); return d; });
const pips = (el, n, max) => { el.innerHTML = Array.from({ length: max }, (_, i) => `<span class="${i < n ? 'on' : ''}"></span>`).join(''); };

function stepBattle(dt) {
  if (B.live) liveSeek();
  const n = R().turns.length;
  if (!B.live && B.playing && B.end === 0) { B.t = Math.min(n, B.t + dt * B.speed / 1.0); if (B.t >= n) B.end = 0.001; }
  if (!B.live && B.end > 0 && B.end < 3) { B.end += dt * B.speed; if (B.end > 2) { if (B.r + 1 < B.res.rounds.length) loadRound(B.r + 1); else { B.end = 3; finishBattle(); } } }
  const k = Math.min(n, Math.floor(B.t)), f = B.t - k, done = B.t >= n;
  const cur = k < n ? k + 1 : n, A = snap(cur - 1), Bs = snap(cur), tr = R().turns[cur - 1];
  const mv = done ? 1 : ease(f / 0.35);
  // 先算兩台的位置，再保持最小間距，避免肉搏時穿模
  const bx = [0, 1].map(i => X(A.p[i].pos + (Bs.p[i].pos - A.p[i].pos) * mv));
  const side = bx[1] >= bx[0] ? 1 : -1;
  const REST = 2.3, MINGAP = 1.75;
  if ((bx[1] - bx[0]) * side < REST) { const m = (bx[0] + bx[1]) / 2; bx[0] = m - side * REST / 2; bx[1] = m + side * REST / 2; }
  const fx = [0, 1].map(i => {
    const a = tr ? tr.p[i].act : 'idle', d = i === 0 ? side : -side;
    let o = 0;
    if (a === 'punch') o += d * (ease((f - 0.25) / 0.2) * (1 - ease((f - 0.5) / 0.12)) + ease((f - 0.5) / 0.1) * (1 - ease((f - 0.8) / 0.2))) * 0.45;
    if (tr && tr.p[i].dmg > 0 && f > 0.55 && f < 0.75 && !done) o -= d * Math.sin((f - 0.55) * 14) * 0.08;
    return bx[i] + o;
  });
  if ((fx[1] - fx[0]) * side < MINGAP) { const m = (fx[0] + fx[1]) / 2; fx[0] = m - side * MINGAP / 2; fx[1] = m + side * MINGAP / 2; }
  fighters.forEach((F, i) => {
    const x = fx[i], dir = i === 0 ? side : -side;
    F.root.position.set(x, 0, 0);
    F.root.rotation.y = dir > 0 ? Math.PI / 2 - 0.4 : -Math.PI / 2 + 0.4;
    const a = tr ? tr.p[i].act : 'idle', moving = !done && f < 0.38 && A.p[i].pos !== Bs.p[i].pos;
    const af = done ? 0 : ease((f - 0.3) / 0.22) * (1 - ease((f - 0.8) / 0.2));
    const P = F.pose, sm = (k2, v, s = 10) => P[k2] += (v - P[k2]) * Math.min(1, dt * s);
    sm('walk', moving ? 1 : 0); if (moving) P.walkT += dt * 9 * B.speed;
    sm('boost', moving && Math.abs(Bs.p[i].pos - A.p[i].pos) > 1 ? 1 : moving ? 0.35 : 0);
    sm('aim', a === 'laser' && !done && f > 0.15 && f < 0.85 ? 1 : 0, 8);
    P.melee = a === 'punch' ? ease((f - 0.25) / 0.2) * (1 - ease((f - 0.5) / 0.12)) : 0;
    P.slash = a === 'punch' ? ease((f - 0.5) / 0.1) * (1 - ease((f - 0.8) / 0.2)) : 0;
    P.guard = a === 'shield' ? af : 0;
    P.charge = a === 'charge' ? af : 0;
    const hurt = tr && tr.p[i].dmg > 0 && f > 0.55 && !done;
    sm('hit', hurt && f < 0.75 ? 1 : 0, 14);
    const ko = done && Bs.p[i].hp === 0; sm('ko', ko ? 1 : 0, 3);
    F.update(dt);
    // 雷射
    const bm = i ? red : blue, show = a === 'laser' && !done ? ease((f - 0.42) / 0.06) * (1 - ease((f - 0.7) / 0.1)) : 0;
    if (show > 0) {
      F.root.updateMatrixWorld(true);
      const m0 = F.muzzle(), blocked = tr.p[1 - i].hit === 'blocked';
      const tgt = fighters[1 - i].root.position.clone().add(new THREE.Vector3(blocked ? -dir * 1.15 : 0, 1.45, 0));
      bm.set(m0, tgt, show);
    } else bm.set(new THREE.Vector3(), new THREE.Vector3(0, 0.01, 0), 0);
  });
  const orbPos = done ? Bs.orb : (f < 0.6 ? A.orb : Bs.orb);
  orb.visible = orbPos !== null && orbPos !== undefined;
  if (orb.visible) { orb.position.set(X(orbPos), 0.6 + Math.sin(clock * 3) * 0.1, 0); orb.rotation.y += dt * 2; }
  cellMarks.forEach((c, i) => c.material.opacity = orb.visible && i === orbPos ? 0.16 + Math.sin(clock * 4) * 0.06 : 0);
  if (tr && !done && f >= 0.55 && B.fxDone < cur) {
    B.fxDone = cur;
    tr.p.forEach((p, i) => {
      const at = fighters[i].root.position.clone().add(new THREE.Vector3(0, 1.3, 0));
      const H = { parry: ['反擊！', '#8fe9ff'], blocked: ['護盾擋下', '#8fe9ff'], miss: ['落空', '#8a9bb0'], dodge: ['閃避！', '#4dff9a'], first: ['搶先一步！', '#ffb020'] }[p.hit];
      if (H) { pop(i, H[0], H[1]); if (p.hit === 'parry' || p.hit === 'blocked') burst(at, 26, 0x8fe9ff); }
      if (p.dmg) { burst(at, 30, p.hit === 'laser' ? fighters[1 - i].palette.glow : 0xffd9a0); setTimeout(() => pop(i, (p.fx && p.fx.includes('crit') ? '爆擊 ' : '') + '-' + p.dmg, p.hit === 'recoil' ? '#ffb020' : '#ff4d6d', 0.3), p.hit === 'recoil' ? 250 : 0); }
    });
    if (tr.got !== null) { pop(tr.got, '+3 能量', '#ffd23f'); burst(fighters[tr.got].root.position.clone().add(new THREE.Vector3(0, 0.6, 0)), 30, 0xffd23f); }
  }
  // 播報字幕
  if (B.cast) drawCast(B.end >= 3 || B.shown ? null : castAt(B.cast, { r: B.r, t: B.t, end: B.end, waiting: B.waiting, last: B.r === B.res.rounds.length - 1 }));
  // HUD
  const H = (done || f > 0.6) ? Bs : A, mh = R().max_hp;
  $('hpA').style.transform = `scaleX(${H.p[0].hp / mh[0]})`; $('hpB').style.transform = `scaleX(${H.p[1].hp / mh[1]})`;
  pips($('enA'), H.p[0].en, 13); pips($('enB'), H.p[1].en, 13);
  const w = [0, 0]; for (let q = 0; q < (done ? B.r + 1 : B.r); q++) w[B.res.rounds[q].winner]++;
  $('score').textContent = `${w[0]} : ${w[1]}`;
  $('tn').textContent = B.waiting > 0 ? `${B.ctx.label || ''}・${Math.ceil(B.waiting)} 秒後開打` : `${B.ctx.label ? B.ctx.label + '・' : ''}${B.live ? '● 直播・' : ''}第 ${B.r + 1} 局・第 ${cur} / ${n} 回合`;
  if (tr) {
    [0, 1].forEach(i => {
      const used = new Set((tr.p[i].used || []).map(u => FUNC2SLOT[u]));
      document.querySelectorAll(`#m${i ? 'B' : 'A'} span`).forEach(s => s.classList.toggle('use', !done && used.has(s.dataset.s)));
      $(i ? 'cB' : 'cA').textContent = `本回合運算 ${tr.p[i].steps} 步${tr.p[i].err ? '・⚠ ' + tr.p[i].err : ''}`;
      const q = proj(fighters[i].root.position.clone().add(new THREE.Vector3(0, 2.6, 0))), q2 = proj(fighters[i].root.position.clone().add(new THREE.Vector3(0, -0.1, 2)));
      const say = tr.p[i].say; bubs[i].style.display = say && !done ? '' : 'none'; if (say) { bubs[i].textContent = say; bubs[i].style.left = q.x + 'px'; bubs[i].style.top = q.y + 'px'; }
      tags[i].style.display = done ? 'none' : ''; tags[i].textContent = ACT[tr.p[i].act]; tags[i].style.left = q2.x + 'px'; tags[i].style.top = q2.y + 'px'; tags[i].style.color = i ? '#ffb3a3' : '#9ff0f8';
    });
  }
}
function finishBattle() {
  const res = B.res, win = res.winner === 0, ctx = B.ctx, wname = res.winner === 0 ? B.a.name : B.b.name;
  tags.forEach(t => t.style.display = 'none'); bubs.forEach(t => t.style.display = 'none'); drawCast(null);
  let title = (ctx.event || ctx.replay) ? `${wname} 獲勝` : win ? '勝利' : '落敗', extra = '';
  if (ctx.pvp) extra = `<p style="font-family:var(--hud);font-size:18px">積分 ${Math.round(ctx.rating)}（<span class="${ctx.delta >= 0 ? 'win' : 'lose'}">${ctx.delta >= 0 ? '+' : ''}${ctx.delta}</span>）</p>`;
  if (win && ctx.chapter && !S.cleared.includes(ctx.chapter)) { S.cleared.push(ctx.chapter); save(); extra = `<p style="color:var(--ok)">${esc(CHAPTERS[ctx.chapter - 1].name)} 完成！${ctx.chapter < 3 ? '下一章已解鎖。' : 'PVP、戰術晶片和外觀工坊已開放。'}</p>`; }
  const last = res.rounds[res.rounds.length - 1];
  const how = last.by === 'steps' ? '<p>最後一局血量一樣，比程式執行步數決勝。</p>' : '';
  const body = `<div class="cmp"><div>${esc(B.a.name)}</div><div></div><div>${esc(B.b.name)}</div><b>${res.wins[0]}</b><span>局數</span><b>${res.wins[1]}</b><b>${res.avg_steps[0]}</b><span>平均每回合步數</span><b>${res.avg_steps[1]}</b></div>${how}${extra}`;
  const btns = ctx.cup ? [['回練習盃', () => openCup(true)]] : ctx.event ? [['回賽程', () => openEvents(ctx.event)]] : ctx.pvp ? [['再配對一場', () => pvpGo()], ['回 PVP 天梯', () => openPvp()], ['回機庫', enterHangar]] : ctx.replay ? [['回 PVP 天梯', () => openPvp()]] : [['回機庫', enterHangar], ['再打一次', () => startBattle(B.key, ctx)]];
  showBanner(ctx.label || (ctx.pvp ? 'PVP' : 'BATTLE RESULT'), title, body, btns);
}
function showBanner(hd, t, html, btns) {
  $('bnHd').textContent = hd; $('bnT').textContent = t; $('bnP').innerHTML = html;
  $('bnRow').innerHTML = ''; btns.forEach(([label, fn], i) => { const b = document.createElement('button'); b.className = 'btn' + (i === 0 ? ' hot' : ''); b.textContent = label; b.onclick = fn; $('bnRow').appendChild(b); });
  $('banner').classList.add('on');
}
function hideBanner() { $('banner').classList.remove('on'); }

/* ================= 淘汰賽 ================= */
let CUP = null;
$('cupBack').onclick = () => enterHangar();
function openCup(keep) {
  mode = 'cup'; layer('hangar', false); layer('battle', false); layer('cup'); hideBanner(); showArena();
  if (!keep || !CUP) runCup(); else drawCup();
}
function runCup() {
  const ids = ['me'].concat(CUP_NPCS);
  const seed0 = 1 + Math.floor(Math.random() * 9999);
  let rnd = seed0; const rand = () => (rnd = (rnd * 16807) % 2147483647) / 2147483647;
  const order = ids.slice().sort(() => rand() - 0.5);
  CUP = { M: [], order, champ: null, queue: [] };
  const spec = k => k === 'me' ? mySpec() : { npc: k, top: true };
  const meta = k => k === 'me' ? { name: S.pilot, palette: look(), ranks: ranks() } : { name: NPCS[k].name, desc: NPCS[k].desc, palette: NPCS[k].palette, ranks: Object.fromEntries(MODS.map(m => [m.slot, 'S'])) };
  const M = CUP.M;
  const play = (a, b, label, key) => {
    if (b === 'me') [a, b] = [b, a];
    const r = pyCall('battle', JSON.stringify(spec(a)), JSON.stringify(spec(b)), seed0 + M.length * 7);
    if (!r.ok) throw r;
    const m = { a, b, res: r, label, key, win: r.winner === 0 ? a : b, lose: r.winner === 0 ? b : a, am: meta(a), bm: meta(b) };
    M.push(m); return m;
  };
  try {
    const w1 = [0, 1, 2, 3].map(i => play(order[i * 2], order[i * 2 + 1], `勝部第一輪 ${i + 1}`, 'w1'));
    const w2 = [0, 1].map(i => play(w1[i * 2].win, w1[i * 2 + 1].win, `勝部準決賽 ${i + 1}`, 'w2'));
    const wf = play(w2[0].win, w2[1].win, '勝部決賽', 'w3');
    const l1 = [0, 1].map(i => play(w1[i * 2].lose, w1[i * 2 + 1].lose, `敗部第一輪 ${i + 1}`, 'l1'));
    const l2 = [0, 1].map(i => play(l1[i].win, w2[1 - i].lose, `敗部第二輪 ${i + 1}`, 'l2'));
    const l3 = play(l2[0].win, l2[1].win, '敗部第三輪', 'l3');
    const lf = play(l3.win, wf.lose, '敗部決賽', 'l4');
    const gf = play(wf.win, lf.win, '總決賽', 'g1');
    CUP.champ = gf.win;
    if (gf.win === lf.win) CUP.champ = play(gf.a, gf.b, '總決賽加賽', 'g2').win;
  } catch (e) { console.error(e); toast((e.errors && e.errors[0]) || '淘汰賽計算失敗', 5000); }
  drawCup();
}
function nm(k) { return k === 'me' ? S.pilot : NPCS[k].name; }
function drawCup() {
  const M = CUP.M, by = key => M.map((m, i) => [m, i]).filter(([m]) => m.key === key);
  const card = ([m, i]) => { const row = (k, w) => `<div class="r ${m.win === k ? 'w' : 'l'} ${k === 'me' ? 'me' : ''}"><span>${esc(nm(k))}</span><i>${m.res.wins[w]}</i></div>`; return `<button class="mt" data-i="${i}">${row(m.a, 0)}${row(m.b, 1)}<div class="t">${esc(m.label)}</div></button>`; };
  const col = (t, k) => `<div class="col"><small>${t}</small>${by(k).map(card).join('')}</div>`;
  $('brk').innerHTML = `<div class="lane"><h3>勝部</h3>${col('第一輪', 'w1')}${col('準決賽', 'w2')}${col('勝部決賽', 'w3')}${col('總決賽', 'g1')}${by('g2').length ? col('加賽', 'g2') : ''}</div><div class="lane"><h3>敗部</h3>${col('第一輪', 'l1')}${col('第二輪', 'l2')}${col('第三輪', 'l3')}${col('敗部決賽', 'l4')}</div>`;
  const lose = M.filter(m => m.lose === 'me').length, win = M.filter(m => m.win === 'me').length;
  $('cupMsg').innerHTML = CUP.champ ? `冠軍：<b style="color:var(--or)">${esc(nm(CUP.champ))}</b>　你的機甲 ${win} 勝 ${lose} 敗${CUP.champ === 'me' ? '，奪下冠軍！' : '。'}` : '';
}
$('brk').onclick = e => { const b = e.target.closest('.mt'); if (!b) return; const m = CUP.M[+b.dataset.i]; playBattle({ res: m.res, a: m.am, b: m.bm, key: null, ctx: { cup: true, label: m.label } }); };

function showArena() { }
function closeAll() { ['hangar', 'battle', 'cup', 'pvp', 'events', 'paint', 'term', 'tac', 'acct', 'award'].forEach(k => layer(k, false)); hideBanner(); }
const fmtT = t => { if (!t) return ''; const d = new Date(t); return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const allS = () => Object.fromEntries(SLOTS.map(s => [s, 'S']));

/* ================= PVP 天梯 ================= */
async function openPvp() {
  closeAll(); mode = 'pvp'; B = null; hangar.visible = true; arena.visible = false; layer('pvp');
  $('pvpGo').disabled = !allInstalled();
  $('pvpGo').title = allInstalled() ? '' : '六個模組都安裝好才能上場';
  await refreshPvp();
}
async function refreshPvp() {
  try {
    const [b, h] = await Promise.all([api('board'), api('pvp/history')]);
    const meRow = b.rows.find(r => r.id === USER.id);
    $('pvpMe').textContent = meRow ? `我的積分 ${Math.round(meRow.rating)}・第 ${b.rows.indexOf(meRow) + 1} 名` : allInstalled() ? '機甲登錄中…' : '六個模組裝好就能上場';
    $('pvpBoard').innerHTML = '<tr><th>#</th><th>駕駛員</th><th class="num">積分</th><th class="num">勝／場</th></tr>' + (b.rows.map((r, i) => `<tr class="${r.id === USER.id ? 'me' : ''}"><td>${i + 1}</td><td>${esc(r.name)}</td><td class="num">${Math.round(r.rating)}</td><td class="num">${r.wins}／${r.games}</td></tr>`).join('') || '<tr><td colspan="4" style="color:var(--mute)">還沒有同學的機甲上場</td></tr>');
    $('pvpHist').innerHTML = '<tr><th>時間</th><th>對手</th><th>結果</th><th class="num">積分</th><th></th></tr>' + (h.rows.map(r => {
      const iamA = r.a === USER.id, opp = iamA ? (r.npc ? (NPCS[r.npc] ? NPCS[r.npc].name + '（電腦）' : r.npc) : r.bn) : r.an + '（向你挑戰）';
      const won = iamA ? r.winner === 0 : r.winner === 1, d = iamA ? r.delta : -r.delta;
      return `<tr><td>${fmtT(r.done_at)}</td><td>${esc(opp)}</td><td class="${won ? 'win' : 'lose'}">${won ? '勝' : '敗'} ${iamA ? r.wins_a : r.wins_b}:${iamA ? r.wins_b : r.wins_a}</td><td class="num ${d >= 0 ? 'win' : 'lose'}">${d >= 0 ? '+' : ''}${d}</td><td><button class="btn ghost" style="min-height:30px;padding:0 10px" data-rp="${r.id}">重播</button></td></tr>`;
    }).join('') || '<tr><td colspan="5" style="color:var(--mute)">還沒有對戰紀錄</td></tr>');
  } catch (e) { toast(e.message, 4000); }
}
$('pvpBack').onclick = () => enterHangar();
$('pvpHist').onclick = e => { const b = e.target.closest('[data-rp]'); if (b) replayPvp(+b.dataset.rp); };
$('pvpGo').onclick = () => pvpGo();
async function pvpGo() {
  if (!allInstalled()) return toast('六個模組都安裝好才能上場');
  $('pvpGo').disabled = true; $('pvpGo').textContent = '配對中…';
  try {
    if (!LO || !LO.ready) await publishLoadout();
    const d = await api('pvp/start', {});
    const opp = d.npc ? { npc: d.npc } : { ranks: d.opp.ranks, bc: d.opp.bc };
    const res = pyCall('battle', JSON.stringify({ ranks: d.me.ranks, bc: d.me.bc }), JSON.stringify(opp), d.seed);
    if (!res.ok) throw new Error(res.errors[0]);
    const f = await api('pvp/finish', { id: d.id, winner: res.winner, wins: res.wins, steps: res.avg_steps });
    const bm = d.npc ? { name: NPCS[d.npc].name, desc: '電腦機甲', palette: NPCS[d.npc].palette, ranks: NPCS[d.npc].ranks } : { name: d.opp.name, desc: `積分 ${Math.round(d.opp.rating)}`, palette: d.opp.paint || 'crimson', ranks: d.opp.ranks };
    playBattle({ res, a: { name: S.pilot, palette: d.me.paint || look(), ranks: d.me.ranks }, b: bm, key: null, ctx: { pvp: true, delta: f.delta, rating: f.rating } });
  } catch (e) { toast(e.message, 4500); }
  $('pvpGo').disabled = !allInstalled(); $('pvpGo').textContent = '配對對手';
}
async function replayPvp(id) {
  try {
    const d = await api('pvp/replay?id=' + id), m = d.match;
    const sa = { ranks: d.a.ranks, bc: d.a.bc }, sb = m.npc ? { npc: m.npc } : { ranks: d.b.ranks, bc: d.b.bc };
    const res = pyCall('battle', JSON.stringify(sa), JSON.stringify(sb), m.seed);
    if (!res.ok) throw new Error(res.errors[0]);
    const bm = m.npc ? { name: NPCS[m.npc].name, desc: '電腦機甲', palette: NPCS[m.npc].palette, ranks: NPCS[m.npc].ranks } : { name: d.b.name, palette: d.b.paint || 'crimson', ranks: d.b.ranks };
    playBattle({ res, a: { name: d.a.name, palette: d.a.paint || 'hero', ranks: d.a.ranks }, b: bm, key: null, ctx: { replay: true, label: 'PVP 重播' } });
  } catch (e) { toast(e.message, 4000); }
}

/* ================= 外觀工坊 ================= */
const PAINT_EX = [
  ['1. 直接指定顏色', `def paint(m):
    # 顏色用 "#RRGGBB"（紅綠藍各兩位 16 進位）
    m["armor"] = "#f2f2f2"    # 主裝甲
    m["accent"] = "#1f6fe0"   # 胸口、肩甲的配色
    m["trim"] = "#ffcc00"     # 金屬飾條
    m["antenna"] = "V"        # 天線："V"、"單角"、"無"
    return m
`],
  ['2. 變數與 RGB', `def paint(m):
    # 也可以用 (紅, 綠, 藍) 三個 0~255 的數字
    red = 210
    m["armor"] = (40, 40, 48)
    m["accent"] = (red, 30, 40)
    m["glow"] = (255, 80, 60)       # 眼睛、推進器的光
    m["saber"] = m["glow"]          # 光束軍刀跟著同色
    m["shoulder"] = 1.25            # 肩甲大小 0.8 ~ 1.3
    return m
`],
  ['3. 用 if 選主題', `def paint(m):
    theme = "海洋"   # 改成 "火焰" 或 "森林" 試試看
    if theme == "火焰":
        m["armor"] = "#2b1d1a"
        m["accent"] = "#ff5a1f"
        m["glow"] = "#ffb020"
    elif theme == "森林":
        m["armor"] = "#e8efe4"
        m["accent"] = "#2f8f5b"
        m["glow"] = "#5dff8a"
    else:
        m["armor"] = "#eef6fb"
        m["accent"] = "#1f9bd6"
        m["glow"] = "#35d6ff"
    m["wings"] = theme != "森林"   # 森林主題不要背翼
    return m
`],
  ['4. dict 和 for 套整組', `def paint(m):
    kit = {
        "armor": "#ffb6d5",
        "accent": "#7a3cff",
        "trim": "#ffffff",
        "glow": "#c35cff",
        "saber": "#c35cff",
    }
    for part in kit:
        m[part] = kit[part]
    m["name"] = "紫晶號"     # 機甲名稱（12 字以內）
    return m
`],
  ['5. 造型零件', `def paint(m):
    m["finish"] = "金屬"      # 亮面、霧面、金屬
    m["spikes"] = True        # 肩上尖刺
    m["visor"] = True         # 護目鏡
    m["eyes"] = "#ff3040"     # 眼睛顏色
    m["horn"] = 1.4           # 天線變大
    m["height"] = 1.05        # 高一點點
    m["saber_len"] = 1.3      # 光束劍更長
    return m
`],
  ['6. 用數學算顏色', `def paint(m):
    # 用學號最後兩碼當亂數種子，算出只屬於你的顏色
    seed = 37
    r = (seed * 53) % 256
    g = (seed * 97) % 256
    b = (seed * 151) % 256
    m["accent"] = (r, g, b)
    m["glow"] = (255 - r, 255 - g, 255 - b)   # 互補色
    m["shoulder"] = 0.8 + (seed % 6) / 10
    return m
`],
];
wireEditor($('pnCode'), $('pnGut'));
trackEditor($('pnCode'), () => mode === 'paint' ? 'paint' : null);
$('pnHelp').innerHTML = '只改外觀，不影響數值。點範例試試看。<br><b>顏色</b>：armor 主裝甲・accent 配色・trim 飾條・trim2 細節・frame 骨架・glow 發光・eyes 眼睛・saber 光束劍<br><b>造型</b>：antenna（"V"、"單角"、"無"）・horn 天線大小・shoulder 肩甲大小・spikes 尖刺・visor 護目鏡・wings 背翼・finish（"亮面"、"霧面"、"金屬"）・height 身高・saber_len 劍長・name 名稱';
$('pnEx').innerHTML = PAINT_EX.map((e, i) => `<button class="btn ghost" style="min-height:32px;padding:0 10px;font-size:13px" data-ex="${i}">${esc(e[0])}</button>`).join('');
$('pnEx').onclick = e => { const b = e.target.closest('[data-ex]'); if (!b) return; $('pnCode').value = PAINT_EX[+b.dataset.ex][1]; $('pnCode').dispatchEvent(new Event('input')); runPaint(); };
let paintTry = null;
function openPaint() {
  closeAll(); mode = 'paint'; hangar.visible = true; arena.visible = false; B = null;
  if (!hangar.children.includes(hero.root)) hangar.add(hero.root);
  hero.root.position.set(0, 0.14, 0); hero.root.rotation.set(0, 0, 0);
  $('pnCode').value = S.paintSrc || PAINT_EX[0][1]; gutter($('pnCode'), $('pnGut')); $('pnMsg').textContent = S.paint ? '目前套用的是你自己的外觀。' : '';
  paintTry = null; layer('paint');
}
function runPaint() {
  const r = pyCall('run_paint', $('pnCode').value);
  telTouch('paint').tests++;
  if (!r.ok) { $('pnMsg').innerHTML = `<span style="color:#ffb3c0">${esc(r.errors[0])}</span>`; return null; }
  paintTry = r.paint;
  const was = hero; hero = makeMech(TPL, r.paint); was.dispose(); hangar.add(hero.root); hero.root.position.set(0, 0.14, 0);
  SLOTS.forEach(s => hero.setInstalled(s, S.mods[s] && S.mods[s].rank ? 1 : 0.0));
  if (!Object.keys(ranks()).length) SLOTS.forEach(s => hero.setInstalled(s, 1));
  $('pnMsg').innerHTML = `<span style="color:var(--ok)">預覽中${r.paint.name ? '：' + esc(r.paint.name) : ''}。</span>`;
  return r;
}
$('pnRun').onclick = () => runPaint();
$('pnSave').onclick = () => {
  const r = runPaint(); if (!r) return;
  S.paint = r.paint; S.paintSrc = $('pnCode').value; saveNow();
  logVersion({ slot: 'paint', kind: 'install', src: S.paintSrc });
  if (Object.keys(ranks()).length) publishLoadout();
  $('pnMsg').innerHTML = '<span style="color:var(--ok)">外觀已套用。</span>';
};
$('pnClose').onclick = () => { flushTel(); layer('paint', false); rebuildHero(); enterHangar(); };

/* ================= 帳號 ================= */
function openAcct() {
  $('acName').textContent = `${USER.name}（${USER.login}）`;
  ['acOld', 'acPw', 'acPw2'].forEach(k => $(k).value = ''); $('acMsg').textContent = ''; layer('acct');
}
const acMsg = (t, ok) => { $('acMsg').textContent = t; $('acMsg').className = 'msg ' + (ok ? 'ok' : 'bad'); };
$('acClose').onclick = () => layer('acct', false);
$('acOut').onclick = logout;
$('acSave').onclick = async () => {
  const body = {};
  if (!$('acPw').value) return acMsg('請輸入新密碼');
  if ($('acPw').value !== $('acPw2').value) return acMsg('兩次輸入的新密碼不一樣');
  body.old = $('acOld').value; body.pw = $('acPw').value;
  try { await api('account', body); acMsg('密碼已更新', true); ['acOld', 'acPw', 'acPw2'].forEach(k => $(k).value = ''); } catch (e) { acMsg(e.message); }
};

/* ================= 正式賽事（觀戰） ================= */
let EV = null, evTimer = null, evTick = null;
async function openEvents(id) {
  closeAll(); mode = 'events'; B = null; hangar.visible = true; arena.visible = false; layer('events');
  await loadEvent(id);
  clearTimeout(evTimer); const poll = async () => { if (mode !== 'events') return; await loadEvent(EV && EV.event.id, true); evTimer = setTimeout(poll, evDelay()); }; evTimer = setTimeout(poll, evDelay());
  clearInterval(evTick); evTick = setInterval(() => { if (mode === 'events' && EV) renderEvMsg(); else if (mode !== 'events') clearInterval(evTick); }, 1000);
}
// 有比賽正在打或快開打：5 秒更新；整備時間：15 秒；分頁在背景：30 秒
function evDelay() {
  if (document.hidden) return 30000;
  if (!EV || EV.event.status !== 'running') return 15000;
  const t = serverNow(), d = EV.event.data || {};
  if ((d.next_at || 0) - t > 600000) return 60000; // 預約的比賽還很久才開打
  const soon = EV.matches.some(m => m.start_at && m.start_at - 40000 <= t && t < m.start_at + (m.dur || 0) + 5000) || (d.next_at && d.next_at - 40000 <= t);
  return soon ? 5000 : 15000;
}
// 有比賽剛打完（結果還沒公布）就要重新抓完整資料
const evStale = () => EV.matches.some(m => m.winner == null && m.a && m.b && m.start_at && m.start_at + (m.dur || 0) <= serverNow());
async function loadEvent(id, quiet) {
  try {
    if (!id) {
      const l = await api('events');
      if (!l.rows.length) { EV = null; $('evAward').hidden = true; $('evTitle').textContent = '正式賽事'; $('evMsg').textContent = '目前沒有正式賽事。六個模組都完成才能參賽。'; $('evLive').innerHTML = ''; $('evBrk').innerHTML = ''; return; }
      id = l.rows[0].id;
    }
    if (quiet && EV && EV.event.id === id && EV.event.status === 'running' && !evStale()) {
      const r = await api(`event?id=${id}&since=${EV.event.updated_at}`);
      if (r.same) { renderEvMsg(); return; }
      EV = r;
    } else EV = await api('event?id=' + id);
    EV.matches.forEach(m => { if (m.start_at && m.start_at + (m.dur || 0) > serverNow()) m.winner = null; }); // 老師帳號看也一樣，播完才揭曉
    renderEvent();
    if (EV.event.status === 'done' && EV.event.data.placements && mode === 'events' && !awSeen(EV.event.id)) startAward(EV.event.id);
  } catch (e) { if (!quiet) toast(e.message, 4000); }
}
const evName = id => (EV && EV.event.data.names && EV.event.data.names[id]) || (id ? '#' + id : '輪空');
// 正在打（還沒播完）的選手：結果還不能透露
const evBusy = () => { const t = serverNow(), o = new Set(); EV.matches.forEach(m => { if (m.start_at && t < m.start_at + (m.dur || 0)) { o.add(m.a); o.add(m.b); } }); return o; };
function renderEvMsg() {
  const d = EV.event.data, t = serverNow(), me = USER.id;
  let msg = '';
  if (EV.event.status === 'done') msg = (d.champion ? `賽事結束，冠軍：<b style="color:var(--or)">${esc(evName(d.champion))}</b>` : '賽事結束');
  else if (d.next_at && d.next_at > t) { const s = Math.ceil((d.next_at - t) / 1000), dt = new Date(d.next_at); msg = s > 3600 ? `<b style="color:var(--or)">${dt.getMonth() + 1} 月 ${dt.getDate()} 日 ${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}</b> 開打，現在可以修改機甲。` : `${esc(d.next_label || '下一輪')}：<b style="color:var(--or)">${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}</b> 後開打，現在可以修改機甲。`; }
  else msg = d.phase_text ? esc(d.phase_text) : '賽事進行中';
  if (d.players && d.players.includes(me) && EV.event.status === 'done' && d.placements && d.placements[me]) msg += `<br><span style="font-size:14px;color:var(--cy)">你的名次：第 ${d.placements[me]} 名（共 ${d.players.length} 位）</span>`;
  else if (d.players && d.players.includes(me)) {
    const out = (d.out || []).includes(me) && !evBusy().has(me);
    msg += `<br><span style="font-size:14px;color:${out ? 'var(--mute)' : 'var(--cy)'}">${out ? '你已淘汰，可以繼續觀戰。' : (EV.matches.filter(m => m.mkey.startsWith('W1-')).every(m => m.a && m.b) && !EV.matches.some(m => (m.a === me || m.b === me) && (m.mkey.startsWith('W1-') || m.start_at)) ? '你第一輪直接晉級，從第 2 輪開始打。' : '你在賽程中，加油！')}</span>`;
  } else if (EV.event.status !== 'done') msg += '<br><span style="font-size:14px;color:var(--mute)">你不在這次的參賽名單中。</span>';
  $('evMsg').innerHTML = msg; $('evAward').hidden = !(EV.event.status === 'done' && d.placements);
}
function renderEvent() {
  const ev = EV.event, d = ev.data, t = serverNow(), me = USER.id;
  $('evTitle').textContent = ev.name;
  renderEvMsg();
  const live = EV.matches.filter(m => m.start_at && m.start_at <= t + 15000 && t < m.start_at + (m.dur || 0) && m.a && m.b).sort((x, y) => (x.mkey[0] === y.mkey[0] ? x.mkey.localeCompare(y.mkey, undefined, { numeric: true }) : 'WLG'.indexOf(x.mkey[0]) - 'WLG'.indexOf(y.mkey[0])));
  $('evLive').innerHTML = live.map(m => `<button class="room" data-k="${esc(m.mkey)}"><b><span class="dot"></span>${esc(m.label)}${m.start_at > t ? '（即將開打）' : '・直播中'}</b><small>${esc(evName(m.a))} vs ${esc(evName(m.b))}</small></button>`).join('');
  const busy = evBusy(), hide = (m, id) => !m.start_at && busy.has(id) ? null : id;
  const by = {}; EV.matches.filter(m => m.start_at || (m.winner == null && (m.mkey !== 'G2-1' || (m.a && !busy.has(m.a))))).forEach(m => { // 只畫真的會打的場次（輪空、不用打的加賽不畫）
    const r = m.mkey.split('-')[0]; (by[r] = by[r] || []).push(m); });
  const card = m => {
    const done = m.winner != null, isLive = live.includes(m), pa = hide(m, m.a), pb = hide(m, m.b), mine = pa === me || pb === me;
    const row = (id, side) => `<div class="r ${done ? (m.winner === side ? 'w' : 'l') : ''} ${id === me ? 'me' : ''}"><span>${esc(id ? evName(id) : '待定')}</span><i>${done ? (m.winner === side ? '勝' : '') : ''}</i></div>`;
    return `<button class="mt ${isLive ? 'live' : ''} ${mine ? 'mine' : ''} ${!m.start_at ? 'wait' : ''}" data-k="${esc(m.mkey)}">${row(pa, 0)}${row(pb, 1)}<div class="t">${esc(m.label)}${isLive ? '・● 直播' : ''}</div></button>`;
  };
  const lane = (title, keys) => keys.length ? `<div class="lane"><h3>${title}</h3>${keys.map(k => `<div class="col"><small>${esc((d.rounds || []).find(r => r.key === k)?.label || k)}</small><div>${by[k].sort((a, b) => a.mkey.localeCompare(b.mkey, undefined, { numeric: true })).map(card).join('')}</div></div>`).join('')}</div>` : '';
  const ks = Object.keys(by).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  $('evBrk').innerHTML = lane('勝部', ks.filter(k => k[0] === 'W')) + lane('敗部', ks.filter(k => k[0] === 'L')) + lane('決賽', ks.filter(k => k[0] === 'G'));
}
$('evBack').onclick = () => enterHangar();
$('evAward').onclick = () => { if (EV) startAward(EV.event.id); };
$('events').onclick = e => { const b = e.target.closest('[data-k]'); if (b && EV) watchMatch(EV.event.id, b.dataset.k); };
async function watchMatch(eid, k) {
  const m0 = EV && EV.matches.find(m => m.mkey === k);
  if (!m0 || !m0.start_at) return toast('這場還沒排定時間');
  if (!m0.a || !m0.b) return toast('對手還沒決定');
  if (m0.start_at > serverNow() + 15000) return toast('這場還沒開始');
  try {
    const d = await api(`event/match?id=${eid}&k=${encodeURIComponent(k)}`), m = d.match, R0 = m.result;
    const live = serverNow() < m.start_at + (m.dur || 0) ? { start: m.start_at } : null;
    playBattle({ res: R0.res, a: R0.a, b: R0.b, key: null, live, ctx: { event: eid, label: m.label } });
  } catch (e) { toast(e.message, 4000); }
}

/* ================= 頒獎典禮 ================= */
const stage = new THREE.Group(); scene.add(stage); stage.visible = false;
const PODX = [0, -2.7, 2.7], PODH = [1.2, 0.8, 0.55], MEDAL = [0xffc83a, 0xd6e0ee, 0xdc8442], MEDAL_CSS = ['#ffc83a', '#d6e0ee', '#e0894a'], PLACE_TXT = ['冠軍', '亞軍', '季軍'];
const AWS = { beams: [], spots: [], names: [], halo: null, pillar: null, screen: null };
function txtCanvas(w, h, draw) { const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; }
const beamAlpha = txtCanvas(4, 128, (g, w, h) => { const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, '#fff'); gr.addColorStop(0.7, '#777'); gr.addColorStop(1, '#333'); g.fillStyle = gr; g.fillRect(0, 0, w, h); });
{
  const floor = new THREE.Mesh(new THREE.CircleGeometry(16, 96), new THREE.MeshStandardMaterial({ map: T('g_c.jpg', 1, [10, 10]), normalMap: T('g_n.jpg', 0, [10, 10]), color: 0x2a3038, metalness: 0.9, roughness: 0.32 }));
  floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; stage.add(floor);
  [[4.4, 0xffc83a], [6.6, 0x52f6ff], [9.2, 0xff6b4a]].forEach(([r, c]) => { const m = new THREE.Mesh(new THREE.TorusGeometry(r, 0.03, 6, 160), glowM(c, 1.8)); m.rotation.x = Math.PI / 2; m.position.y = 0.012; stage.add(m); });
  const steel = new THREE.MeshStandardMaterial({ color: 0x1c222b, metalness: 0.85, roughness: 0.35 });
  for (let i = 0; i < 3; i++) {
    const h = PODH[i], g = new THREE.Group(); g.position.x = PODX[i]; stage.add(g);
    const body = new THREE.Mesh(new THREE.BoxGeometry(2.1, h, 1.8), steel); body.position.y = h / 2; body.castShadow = body.receiveShadow = true; g.add(body);
    const topM = new THREE.MeshStandardMaterial({ color: MEDAL[i], metalness: 0.9, roughness: 0.3, emissive: MEDAL[i], emissiveIntensity: 0.08 });
    const cap = new THREE.Mesh(new THREE.BoxGeometry(2.14, 0.05, 1.84), topM); cap.position.y = h; cap.receiveShadow = true; g.add(cap);
    for (const [w, d, x, z] of [[2.16, 0.04, 0, 0.92], [2.16, 0.04, 0, -0.92], [0.04, 1.86, 1.07, 0], [0.04, 1.86, -1.07, 0]]) { const e = new THREE.Mesh(new THREE.BoxGeometry(w, 0.04, d), glowM(MEDAL[i], 1.5)); e.position.set(x, h + 0.03, z); g.add(e); }
    for (const s of [-1, 1]) { const e = new THREE.Mesh(new THREE.BoxGeometry(0.04, h, 0.04), glowM(MEDAL[i], 1.4)); e.position.set(s * 1.05, h / 2, 0.9); g.add(e); }
    const ph = Math.min(0.9, h * 0.82), num = txtCanvas(512, 256, (c, w, hh) => {
      c.textAlign = 'center'; c.textBaseline = 'middle'; c.shadowColor = MEDAL_CSS[i]; c.shadowBlur = 24; c.fillStyle = MEDAL_CSS[i];
      c.font = '700 190px "Chakra Petch",sans-serif'; c.fillText(String(i + 1), w * 0.36, hh / 2 + 8);
      c.font = '900 64px "Noto Sans TC",sans-serif'; c.fillText(PLACE_TXT[i], w * 0.7, hh / 2 + 4);
    });
    const plate = new THREE.Mesh(new THREE.PlaneGeometry(ph * 2, ph), new THREE.MeshBasicMaterial({ map: num, transparent: true, toneMapped: false })); plate.position.set(0, h / 2, 0.905); g.add(plate);
  }
  for (let i = 0; i < 9; i++) { const x = (i - 4) * 2.3, hh = 5 + (4 - Math.abs(i - 4)) * 0.9; const p = new THREE.Mesh(new THREE.BoxGeometry(0.1, hh, 0.1), glowM(i % 2 ? 0x52f6ff : 0xffb020, 1.5)); p.position.set(x, hh / 2, -7 + Math.abs(i - 4) * 0.5); stage.add(p); }
  AWS.screen = new THREE.Mesh(new THREE.PlaneGeometry(10, 2.5), new THREE.MeshBasicMaterial({ toneMapped: false })); AWS.screen.position.set(0, 7.4, -7.6); stage.add(AWS.screen);
  [[-7, 10, 3, 0x52f6ff], [-3.5, 11, 4, 0xffb020], [0, 11.5, 4.5, 0xffffff], [3.5, 11, 4, 0xff6b4a], [7, 10, 3, 0x52f6ff]].forEach(([x, y, z, c]) => {
    const geo = new THREE.CylinderGeometry(0.05, 1.0, 1, 32, 1, true); geo.translate(0, -0.5, 0);
    const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: c, alphaMap: beamAlpha, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }));
    m.position.set(x, y, z); stage.add(m); AWS.beams.push({ m, o: new THREE.Vector3(x, y, z), cur: new THREE.Vector3(x * 0.3, 0, 0), want: new THREE.Vector3(), op: 0 });
  });
  for (let i = 0; i < 3; i++) {
    const sp = new THREE.SpotLight(0xfff2dc, 0, 22, 0.33, 0.6, 1.2); sp.position.set(PODX[i] * 1.2, 9, 4.5); sp.target.position.set(PODX[i], PODH[i] + 1, 0);
    if (!i) { sp.castShadow = true; sp.shadow.mapSize.set(1024, 1024); sp.shadow.bias = -0.0001; sp.shadow.normalBias = 0.03; }
    stage.add(sp, sp.target); AWS.spots.push(sp);
  }
  stage.add(new THREE.HemisphereLight(0x8fa8c8, 0x15110c, 0.3));
  const fr = new THREE.DirectionalLight(0xdfe8ff, 0.35); fr.position.set(0, 4, 12); stage.add(fr);
  AWS.halo = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.03, 8, 64), glowM(0xffc83a, 3.2)); AWS.halo.visible = false; stage.add(AWS.halo);
  AWS.pillar = new THREE.Mesh(new THREE.CylinderGeometry(1.0, 1.0, 14, 40, 1, true), new THREE.MeshBasicMaterial({ color: 0xffc83a, alphaMap: beamAlpha, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }));
  AWS.pillar.position.set(0, 7 + PODH[0], 0); stage.add(AWS.pillar);
}
/* 彩帶 */
const CF_N = 700, conf = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.07, 0.12), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, toneMapped: false }), CF_N);
conf.instanceMatrix.setUsage(THREE.DynamicDrawUsage); conf.frustumCulled = false; stage.add(conf);
const CF = Array.from({ length: CF_N }, () => ({ p: new THREE.Vector3(), v: new THREE.Vector3(), r: new THREE.Euler(), w: new THREE.Vector3(), life: 0 }));
{ const cols = [0xffc83a, 0x52f6ff, 0xff6b4a, 0xffffff, 0xff8ad8, 0x4dff9a], c = new THREE.Color(); for (let i = 0; i < CF_N; i++) conf.setColorAt(i, c.setHex(cols[i % cols.length])); }
const cfDummy = new THREE.Object3D();
function confSpawn(n, f) { let k = 0; for (const c of CF) { if (c.life > 0) continue; f(c); c.r.set(Math.random() * 6, Math.random() * 6, Math.random() * 6); c.w.set((Math.random() - 0.5) * 12, (Math.random() - 0.5) * 12, (Math.random() - 0.5) * 12); c.life = 7 + Math.random() * 4; if (++k >= n) break; } }
const confCannon = (x, dir) => confSpawn(160, c => { c.p.set(x, 0.4, 1.5 + Math.random()); c.v.set(dir * (1.5 + Math.random() * 3.5), 7 + Math.random() * 5, (Math.random() - 0.5) * 3); });
const confRain = n => confSpawn(n, c => { c.p.set((Math.random() - 0.5) * 16, 9 + Math.random() * 3, (Math.random() - 0.5) * 7 + 0.5); c.v.set((Math.random() - 0.5) * 0.6, -0.8, 0); });
function tickConf(dt) {
  CF.forEach((c, i) => {
    if (c.life > 0) {
      c.life -= dt;
      if (c.p.y > 0.03) { c.v.x *= 1 - dt * 1.4; c.v.z *= 1 - dt * 1.4; c.v.y = Math.max(c.v.y - 9 * dt, -1.3); c.p.addScaledVector(c.v, dt); c.p.x += Math.sin(clock * 3 + i) * 0.35 * dt; c.r.x += c.w.x * dt; c.r.y += c.w.y * dt; c.r.z += c.w.z * dt; }
      else { c.p.y = 0.03; c.r.x = -Math.PI / 2; c.r.y = 0; }
      cfDummy.position.copy(c.p); cfDummy.rotation.copy(c.r); cfDummy.scale.setScalar(c.life > 0.6 ? 1 : c.life / 0.6);
    } else cfDummy.scale.setScalar(0);
    cfDummy.updateMatrix(); conf.setMatrixAt(i, cfDummy.matrix);
  });
  conf.instanceMatrix.needsUpdate = true;
}
/* 音效（合成，不用音檔） */
let AC = null, NOISE = null;
const sndOn = () => { try { return localStorage.getItem('pml.snd') !== '0'; } catch (e) { return true; } };
function audio() {
  if (!AC) { try { AC = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { return null; } }
  if (AC.state === 'suspended') AC.resume().catch(() => {});
  if (!NOISE) { NOISE = AC.createBuffer(1, AC.sampleRate * 3, AC.sampleRate); const d = NOISE.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; }
  return AC;
}
function sfx(kind) {
  if (!sndOn() || (AW && AW.silent)) return; const a = audio(); if (!a || a.state !== 'running') return;
  const t = a.currentTime, out = a.createGain(); out.gain.value = 0.45; out.connect(a.destination);
  const noise = (dur, type, f, q) => { const s = a.createBufferSource(); s.buffer = NOISE; const fl = a.createBiquadFilter(); fl.type = type; fl.frequency.value = f; if (q) fl.Q.value = q; const g = a.createGain(); s.connect(fl).connect(g).connect(out); s.start(t, Math.random(), dur); return { g, fl }; };
  const tone = (f, at, dur, type = 'triangle', v = 0.25) => { const o = a.createOscillator(); o.type = type; o.frequency.value = f; const g = a.createGain(); g.gain.setValueAtTime(0, t + at); g.gain.linearRampToValueAtTime(v, t + at + 0.03); g.gain.exponentialRampToValueAtTime(0.001, t + at + dur); const lp = a.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2600; o.connect(lp).connect(g).connect(out); o.start(t + at); o.stop(t + at + dur + 0.05); };
  if (kind === 'whoosh') { const n = noise(1.2, 'bandpass', 500, 1.2); n.fl.frequency.exponentialRampToValueAtTime(2600, t + 0.9); n.g.gain.setValueAtTime(0, t); n.g.gain.linearRampToValueAtTime(0.5, t + 0.6); n.g.gain.linearRampToValueAtTime(0, t + 1.2); }
  if (kind === 'thud') { const o = a.createOscillator(), g = a.createGain(); o.frequency.setValueAtTime(110, t); o.frequency.exponentialRampToValueAtTime(38, t + 0.4); g.gain.setValueAtTime(1, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.5); o.connect(g).connect(out); o.start(t); o.stop(t + 0.55); const n = noise(0.3, 'lowpass', 900); n.g.gain.setValueAtTime(0.6, t); n.g.gain.exponentialRampToValueAtTime(0.001, t + 0.3); }
  if (kind === 'chime') { tone(784, 0.05, 1.1); tone(1175, 0.2, 1.4); }
  if (kind === 'roll') { const n = noise(2.6, 'bandpass', 1500, 0.8); for (let i = 0; i < 46; i++) { const k = i / 46, at = t + i * 0.055; n.g.gain.setValueAtTime(0.05 + k * 0.5, at); n.g.gain.exponentialRampToValueAtTime(0.02, at + 0.045); } n.g.gain.setValueAtTime(0, t + 2.6); }
  if (kind === 'fanfare') {
    const n = noise(2.4, 'highpass', 3500); n.g.gain.setValueAtTime(0.7, t); n.g.gain.exponentialRampToValueAtTime(0.001, t + 2.4);
    [[523.25, 0], [659.25, 0.13], [783.99, 0.26]].forEach(([f, at]) => tone(f, at, 0.3, 'sawtooth', 0.14));
    [523.25, 659.25, 783.99, 1046.5].forEach(f => tone(f, 0.42, 2.2, 'sawtooth', 0.09));
    [261.63, 130.81].forEach(f => tone(f, 0.42, 2.4, 'triangle', 0.22));
  }
}
/* 時間軸（秒） */
const AT = { title: 0.5, p3: 3.4, p2: 8.4, roll: 13.4, p1: 16.2, final: 22.5, end: 24.5 }, DROP = 1.4;
let AW = null;
function nameSprite(i, name) {
  const t = txtCanvas(1024, 256, (g, w, h) => {
    g.textAlign = 'center'; g.textBaseline = 'middle';
    const gr = g.createLinearGradient(0, 0, w, 0); gr.addColorStop(0, 'rgba(6,10,16,0)'); gr.addColorStop(0.2, 'rgba(6,10,16,.78)'); gr.addColorStop(0.8, 'rgba(6,10,16,.78)'); gr.addColorStop(1, 'rgba(6,10,16,0)');
    g.fillStyle = gr; g.fillRect(0, 40, w, 190); g.fillStyle = MEDAL_CSS[i]; g.fillRect(170, 40, w - 340, 4); g.fillRect(170, 226, w - 340, 4);
    g.font = '900 46px "Noto Sans TC",sans-serif'; g.fillText(PLACE_TXT[i], w / 2, 82);
    g.shadowColor = MEDAL_CSS[i]; g.shadowBlur = 18; g.fillStyle = '#fff'; g.font = '900 96px "Noto Sans TC",sans-serif'; g.fillText(name, w / 2, 160, w - 200);
  });
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, transparent: true, opacity: 0, toneMapped: false, depthWrite: false })); s.scale.set(2.6, 0.65, 1); return s;
}
async function awardLooks(ev, ids) {
  return Promise.all(ids.map(async id => {
    if (!id) return null;
    const ms = ev.matches.filter(m => (m.a === id || m.b === id) && m.a && m.b && m.start_at).sort((x, y) => ((y.a === id) - (x.a === id)) || ((y.wave || 0) - (x.wave || 0)));
    for (const m of ms.slice(0, 3)) { try { const r = (await api(`event/match?id=${ev.event.id}&k=${encodeURIComponent(m.mkey)}`)).match.result; const s = m.a === id ? r.a : r.b; if (s) return s; } catch (e) { } }
    return null;
  }));
}
async function startAward(eid) {
  let ev; try { ev = await api('event?id=' + eid); } catch (e) { return toast(e.message, 4000); }
  const d = ev.event.data, pl = d.placements; awMark(eid);
  if (ev.event.status !== 'done' || !pl) return toast('賽事還沒結束');
  try { await document.fonts.ready; } catch (e) { }
  const byRank = r => +(Object.keys(pl).find(k => pl[k] === r) || 0);
  const ids = [byRank(1), byRank(2), byRank(3)], looks = await awardLooks(ev, ids);
  endAward(true);
  closeAll(); layer('title', false); mode = 'award'; B = null; hangar.visible = false; arena.visible = false; stage.visible = true;
  const nm = id => (d.names && d.names[id]) || '';
  const mechs = ids.map((id, i) => {
    if (!id) return null;
    const lk = looks[i], m = makeMech(TPL, lk && lk.palette || 'hero'); SLOTS.forEach(s => m.setInstalled(s, 1));
    m.root.position.set(PODX[i], PODH[i] + 9, 0); m.root.rotation.y = i === 1 ? 0.28 : i === 2 ? -0.28 : 0; m.root.visible = false; stage.add(m.root);
    m.root.traverse(o => { if (o.isMesh) o.castShadow = true; });
    return m;
  });
  const top = mechs[0] ? new THREE.Box3().setFromObject(mechs[0].root).max.y - mechs[0].root.position.y : 2.4;
  const sprites = ids.map((id, i) => { if (!id) return null; const s = nameSprite(i, nm(id)); s.position.set(PODX[i], PODH[i] + top + 0.55, 0); stage.add(s); return s; });
  if (AWS.screen.material.map) AWS.screen.material.map.dispose();
  AWS.screen.material.map = signTex([[ev.event.name, 96, 100], ['AWARD CEREMONY ・ 頒獎典禮', 50, 190]], 1024, 256, '#05080d', '#ffc83a'); AWS.screen.material.needsUpdate = true;
  CF.forEach(c => c.life = 0); AWS.spots.forEach(s => s.intensity = 0); AWS.beams.forEach(b => b.op = 0);
  AW = { eid, t: 0, mechs, sprites, top, ids, names: ids.map(nm), done: {}, shake: 0, camP: new THREE.Vector3(0, 7, 18), camL: new THREE.Vector3(0, 2.5, 0) };
  cam.position.copy(AW.camP); cam.lookAt(AW.camL);
  $('awEv').textContent = ev.event.name;
  const me = USER && USER.id, rows = Object.entries(pl).sort((a, b) => a[1] - b[1]);
  $('awList').innerHTML = rows.map(([id, p]) => `<li class="${+id === me ? 'me' : ''} ${p <= 3 ? 'm' + p : ''}"><span>第 ${p} 名</span><b>${esc(nm(+id))}</b></li>`).join('');
  $('awMe').textContent = me && pl[me] ? `你的名次：第 ${pl[me]} 名（共 ${rows.length} 位）` : '';
  ['awTitle', 'awCap', 'awEnd'].forEach(k => $(k).classList.remove('show')); $('award').classList.remove('fin');
  layer('award'); awSndLabel();
}
function endAward(keepLayer) {
  if (!AW) return;
  AW.mechs.forEach(m => m && m.dispose()); AW.sprites.forEach(s => { if (s) { s.material.map.dispose(); s.material.dispose(); s.removeFromParent(); } });
  AW = null; stage.visible = false; AWS.halo.visible = false; CF.forEach(c => c.life = 0);
  if (!keepLayer) layer('award', false);
}
function awCap(i, show) {
  const c = $('awCap');
  if (!show) return c.classList.remove('show');
  c.style.setProperty('--mc', i == null ? '#ffc83a' : MEDAL_CSS[i]); c.classList.toggle('big', i === 0);
  $('awCapS').textContent = i == null ? '' : PLACE_TXT[i]; $('awCapN').textContent = i == null ? '冠軍是……' : AW.names[i];
  c.classList.add('show');
}
function stepAward(dt) {
  const A = AW; A.t += dt; const t = A.t, once = (k, at, f) => { if (t >= at && !A.done[k]) { A.done[k] = 1; f(); } };
  const narrow = cam.aspect < 0.9;
  once('w', 0.05, () => sfx('whoosh'));
  once('ti', AT.title, () => $('awTitle').classList.add('show'));
  once('to', AT.p3 - 0.4, () => $('awTitle').classList.remove('show'));
  // 三名機甲從天而降
  [[2, AT.p3], [1, AT.p2], [0, AT.p1]].forEach(([i, at]) => {
    const m = A.mechs[i]; if (!m) return;
    const k = clamp01((t - at) / DROP); m.root.visible = t >= at - 0.05;
    m.root.position.y = PODH[i] + 9 * Math.pow(1 - k, 3); m.pose.boost = t < at + DROP ? 1 - k * 0.6 : Math.max(0, m.pose.boost - dt * 2);
    once('d' + i, at, () => sfx('whoosh'));
    once('l' + i, at + DROP, () => {
      const p = new THREE.Vector3(PODX[i], PODH[i] + 0.1, 0.4); burst(p, i ? 60 : 160, i ? MEDAL[i] : 0xffd23f); sfx('thud'); A.shake = i ? 0.25 : 0.6;
      if (i) { sfx('chime'); awCap(i, true); }
      else { sfx('fanfare'); awCap(0, true); confCannon(-6, 1); confCannon(6, -1); AWS.halo.visible = true; }
    });
    if (t > at + DROP) { const tgt = i ? 0.5 : 0.7; m.pose.aim += (tgt - m.pose.aim) * Math.min(1, dt * 3); if (!i) m.pose.charge += (0.4 - m.pose.charge) * Math.min(1, dt * 2); }
    const s = A.sprites[i]; if (s) s.material.opacity = clamp01((t - at - DROP - 0.2) / 0.5);
    m.update(dt);
  });
  once('c3', AT.p2 - 0.4, () => awCap(2, false));
  once('c2', AT.roll - 0.3, () => awCap(1, false));
  once('r', AT.roll, () => { sfx('roll'); awCap(null, true); });
  once('cr', AT.p1 - 0.2, () => awCap(null, false));
  once('f', AT.final, () => { awCap(0, false); confRain(220); });
  once('e', AT.end, () => { $('award').classList.add('fin'); $('awEnd').classList.add('show'); });
  if (t > AT.final + 1 && Math.random() < dt * 6) confRain(6);
  // 燈光
  const lit = [t > AT.p1 + DROP, t > AT.p2 + DROP, t > AT.p3 + DROP], dark = t > AT.roll && t < AT.p1 + DROP;
  AWS.spots.forEach((s, i) => { const want = dark ? (i === 0 ? 0 : 5) : lit[i] ? (i ? 55 : 70) : 0; s.intensity += (want - s.intensity) * Math.min(1, dt * 4); });
  const pod = i => new THREE.Vector3(PODX[i], PODH[i], 0);
  AWS.beams.forEach((b, i) => {
    let want, op = 0.2;
    const sweep = (sp, r) => new THREE.Vector3(Math.sin(t * sp + i * 1.7) * r, 0, Math.cos(t * sp * 0.8 + i) * 3);
    if (t < AT.p3 + DROP) want = sweep(0.9, 6);
    else if (t < AT.roll) want = (i < 2 || (t > AT.p2 + DROP && i < 4)) ? pod(i < 2 ? 2 : 1) : sweep(0.6, 6);
    else if (t < AT.p1 + DROP) { want = sweep(3.2, 5); op = Math.random() < 0.25 ? 0.05 : 0.28; }
    else if (t < AT.final) want = pod(0);
    else { want = i === 2 || i === 1 ? pod(0) : i === 0 ? pod(1) : i === 3 ? pod(2) : sweep(0.5, 7); op = 0.17; }
    b.cur.lerp(want, Math.min(1, dt * (t > AT.roll && t < AT.p1 ? 8 : 3))); b.op += (op - b.op) * Math.min(1, dt * 5);
    const dir = b.cur.clone().sub(b.o), len = dir.length(); b.m.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir.normalize()); b.m.scale.set(1, len, 1); b.m.material.opacity = b.op;
  });
  AWS.pillar.material.opacity = t > AT.p1 - 0.8 && t < AT.p1 + DROP + 1.2 ? Math.min(0.32, (t - AT.p1 + 0.8) * 0.3) * clamp01((AT.p1 + DROP + 1.2 - t) / 0.8) : 0;
  if (AWS.halo.visible) { const k = clamp01((t - AT.p1 - DROP) / 0.8); AWS.halo.position.set(0, PODH[0] + A.top + 0.18 + Math.sin(t * 2) * 0.04, 0); AWS.halo.rotation.set(Math.PI / 2 + 0.25, 0, t * 1.5); AWS.halo.scale.setScalar(0.2 + ease(k) * 0.8); }
  tickConf(dt);
  // 鏡頭
  const f = narrow ? 1.7 : 1;
  let P, L;
  if (t < AT.p3) { P = new THREE.Vector3(0, 6.5 - t * 0.4, (17 - t * 1.2) * f); L = new THREE.Vector3(0, 3.0, 0); }
  else if (t < AT.p2) { P = new THREE.Vector3(PODX[2] + 1.8 * f, 2.6 + 0.4 * f, 7.4 * f); L = new THREE.Vector3(PODX[2], PODH[2] + 1.75, 0); }
  else if (t < AT.roll) { P = new THREE.Vector3(PODX[1] - 1.8 * f, 2.8 + 0.4 * f, 7.4 * f); L = new THREE.Vector3(PODX[1], PODH[1] + 1.75, 0); }
  else if (t < AT.p1 + DROP) { P = new THREE.Vector3(Math.sin(t * 0.7) * 1.5, 3.6, 11 * f); L = new THREE.Vector3(0, PODH[0] + 1.2, 0); }
  else if (t < AT.final) { P = new THREE.Vector3(1.0, PODH[0] + 1.9, 7.6 * f); L = new THREE.Vector3(0, PODH[0] + 1.8, 0); }
  else {
    const a = Math.sin((t - AT.final) * 0.18) * 0.38, panel = t > AT.end - 0.3 ? 1 : 0, dx = panel && !narrow ? 2.4 : 0, dy = panel && narrow ? -2.6 : 0;
    P = new THREE.Vector3(Math.sin(a) * 11.5 * f + dx, 3.9 + dy, Math.cos(a) * 11.5 * f); L = new THREE.Vector3(dx, 2.0 + dy, 0);
  }
  const k = Math.min(1, dt * (t < AT.p3 ? 1.2 : 2.2)); A.camP.lerp(P, k); A.camL.lerp(L, k);
  A.shake = Math.max(0, A.shake - dt * 1.5);
  cam.position.copy(A.camP).add(new THREE.Vector3((Math.random() - 0.5) * A.shake * 0.3, (Math.random() - 0.5) * A.shake * 0.3, 0)); cam.lookAt(A.camL);
  const fov = narrow ? 50 : 34; if (cam.fov !== fov) { cam.fov = fov; cam.updateProjectionMatrix(); }
  A.silent = false;
}
function awSndLabel() { $('awSnd').textContent = !sndOn() ? '音效：關' : (AC && AC.state === 'running') ? '音效：開' : '開啟音效'; }
$('awSnd').onclick = () => { if (sndOn() && !(AC && AC.state === 'running')) { audio(); setTimeout(awSndLabel, 200); return; } try { localStorage.setItem('pml.snd', sndOn() ? '0' : '1'); } catch (e) { } if (sndOn()) audio(); awSndLabel(); };
$('awSkip').onclick = () => { if (!AW) return; if (AW.t >= AT.end) return; AW.silent = true; const dt = 0.05; while (AW.t < AT.end + 0.1) { AW.silent = true; stepAward(dt); } AW.camP.copy(cam.position); };
$('awAgain').onclick = () => { if (AW) startAward(AW.eid); };
$('awBack').onclick = () => { const eid = AW && AW.eid; endAward(); openEvents(eid); };
const awSeen = id => { try { return localStorage.getItem('pml.aw.' + id) === '1'; } catch (e) { return true; } };
const awMark = id => { try { localStorage.setItem('pml.aw.' + id, '1'); } catch (e) { } };

/* ================= 主迴圈 ================= */
let last = performance.now(), clock = 0;
const spotsPos = {};
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now; clock += dt;
  if (mode !== 'battle' && mode !== 'award' && cam.fov !== 34) { cam.fov = 34; cam.updateProjectionMatrix(); }
  if (hero && (mode === 'title' || mode === 'hangar' || mode === 'term' || mode === 'install' || mode === 'loading' || mode === 'paint')) {
    hero.update(dt);
    camT += dt * 0.12;
    const narrow = innerWidth < 820, termOn = mode === 'term' || mode === 'paint';
    const r = mode === 'title' ? (narrow ? 8.2 : 6.6) : narrow ? 8.6 : 5.4, ang = mode === 'title' ? Math.sin(camT) * 0.45 + 0.5 : Math.sin(camT * 0.5) * 0.06 - 0.12;
    const tx = termOn && !narrow ? (mode === 'paint' ? 2.1 : 1.35) : 0;
    cam.position.set(Math.sin(ang) * r + tx, 1.75, Math.cos(ang) * r); cam.lookAt(tx, narrow ? 1.05 : 1.25, 0);
    if (mode === 'title') { if (!narrow) { cam.position.x -= 1.6; cam.lookAt(-1.6, 1.25, 0); } else cam.lookAt(0, 0.7, 0); }
    if (installing) {
      const it = installing; it.t += dt;
      const v = ease(it.t / 0.9); hero.setInstalled(it.slot, Math.max(0.01, v));
      if (it.t < 0.05) burst(hero.partPos(it.slot), 50, 0x52f6ff);
      hero.pose.charge = Math.sin(Math.min(1, it.t / 1.2) * Math.PI) * 0.8;
      if (it.t > 1.3) { installing = null; hero.pose.charge = 0; it.done(); }
    }
    if (mode === 'hangar') {
      hero.root.updateMatrixWorld(true);
      layoutSpots();
    }
  } else if (mode === 'award' && AW) {
    stepAward(dt);
  } else if (mode === 'battle' && B) {
    stepBattle(dt);
    const xa = fighters[0].root.position.x, xb = fighters[1].root.position.x;
    const hfT = Math.tan(Math.atan(Math.tan(17 * Math.PI / 180) * cam.aspect));
    const hw = Math.max(3.2, Math.abs(xa - xb) / 2 + 2.2), d = Math.min(30, Math.max(hw / hfT, 3.6 / Math.tan(17 * Math.PI / 180)));
    const mid = (xa + xb) / 2 * 0.8;
    const fov = cam.aspect < 0.8 ? 56 : 34; if (cam.fov !== fov) { cam.fov = fov; cam.updateProjectionMatrix(); }
    if (cam.aspect < 0.8) { const dist = Math.max(7, Math.abs(xa - xb) * 1.0 + 4.5), a = 0.78 + Math.sin(clock * 0.25) * 0.05; cam.position.set(mid + Math.sin(a) * dist, 2.4 + dist * 0.18, Math.cos(a) * dist); cam.lookAt(mid, 1.0, 0); }
    else { cam.position.set(mid + Math.sin(clock * 0.25) * 0.6, 1.4 + d * 0.15, d); cam.lookAt(mid, 1.35, 0); }
  }
  tickSparks(dt);
  composer.render();
  requestAnimationFrame(frame);
}
cam.fov = 34; requestAnimationFrame(frame);
