// 機甲骨架：載入 Blender 輸出的 GLB、換色、模組外甲顯示、程序動作與特效
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

export const SLOTS = ['sensor', 'weapon', 'armor', 'core', 'energy', 'thrust'];
export const PALETTES = {
  hero:   { armor: 0xa9b0ba, accent: 0x2652c4, trim: 0xf0a41c, trim2: 0xc0202a, frame: 0x2b2f37, joint: 0x15171b, glow: 0x52f6ff, decal: 0x1a1d22, saber: 0xff4fa3 },
  crimson:{ armor: 0x3a3d45, accent: 0xb3202c, trim: 0xd9b25a, trim2: 0xd9b25a, frame: 0x1c1e23, joint: 0x101114, glow: 0xff3b4a, decal: 0xd9b25a, saber: 0xff6a3d },
  azure:  { armor: 0xb7c0ca, accent: 0x1f9bd6, trim: 0x2b2f37, trim2: 0x1f9bd6, frame: 0x262a31, joint: 0x15171b, glow: 0x35d6ff, decal: 0x1a1d22, saber: 0x35d6ff },
  ember:  { armor: 0x2f2a28, accent: 0xff7a2e, trim: 0xf2d35a, trim2: 0xf2d35a, frame: 0x1a1816, joint: 0x0f0e0d, glow: 0xffa040, decal: 0xf2d35a, saber: 0xffa040 },
  violet: { armor: 0x2e2a3a, accent: 0x8b5cf6, trim: 0xd0d4dc, trim2: 0xc35cff, frame: 0x1b1922, joint: 0x0f0e14, glow: 0xc35cff, decal: 0xd0d4dc, saber: 0xc35cff },
  jade:   { armor: 0xb3beb4, accent: 0x2f8f5b, trim: 0x2b2f37, trim2: 0xd9b25a, frame: 0x24292a, joint: 0x141716, glow: 0x5dff8a, decal: 0x1a1d22, saber: 0x5dff8a },
  sun:    { armor: 0xc9bfa6, accent: 0xd4a017, trim: 0x8a2f2f, trim2: 0x8a2f2f, frame: 0x2a2620, joint: 0x151310, glow: 0xffe14d, decal: 0x2a2620, saber: 0xffe14d },
  rose:   { armor: 0xcbbfc6, accent: 0xd63f7d, trim: 0x2b2f37, trim2: 0xd63f7d, frame: 0x2a2328, joint: 0x161214, glow: 0xff4fa3, decal: 0x1a1d22, saber: 0xff4fa3 },
};

const b64buf = s => { const bin = atob(s), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u.buffer; };
export function loadTemplate(b64) {
  return new Promise((ok, no) => new GLTFLoader().parse(b64buf(b64), '', g => ok(g.scene), no));
}

function shieldMat(c) {
  return new THREE.ShaderMaterial({
    uniforms: { c: { value: new THREE.Color(c) }, a: { value: 0 }, time: { value: 0 } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    vertexShader: 'varying vec3 vN; varying vec3 vV; varying vec3 vP; void main(){ vec4 w = modelMatrix*vec4(position,1.); vP = position; vN = normalize(mat3(modelMatrix)*normal); vV = normalize(cameraPosition - w.xyz); gl_Position = projectionMatrix*viewMatrix*w; }',
    fragmentShader: 'uniform vec3 c; uniform float a; uniform float time; varying vec3 vN; varying vec3 vV; varying vec3 vP; void main(){ float f = pow(1.-abs(dot(vN,vV)),2.2); float hex = step(.92, fract(vP.y*9. - time*1.5))*.35 + step(.94, fract(atan(vP.z,vP.x)*4.))*.25; gl_FragColor = vec4(c*(f*2.2+hex+.08), (f+.12+hex)*a); }'
  });
}

// 面板刻線細節貼圖（執行時畫，可無縫拼接）：用物件座標做三向投影，讓裝甲有分件線與鉚釘
let DETAIL = null;
function detailTex() {
  if (DETAIL) return DETAIL;
  const N = 1024, c = document.createElement('canvas'); c.width = c.height = N; const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, N, N);
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const rects = [];
  (function split(x, y, w, h, d) {
    if (d > 4 || (d > 1 && rnd() < 0.28) || w < 90 || h < 90) { rects.push([x, y, w, h]); return; }
    if ((w > h ? rnd() < 0.8 : rnd() < 0.2)) { const k = Math.round(w * (0.3 + rnd() * 0.4)); split(x, y, k, h, d + 1); split(x + k, y, w - k, h, d + 1); }
    else { const k = Math.round(h * (0.3 + rnd() * 0.4)); split(x, y, w, k, d + 1); split(x, y + k, w, h - k, d + 1); }
  })(0, 0, N, N, 0);
  const line = (x0, y0, x1, y1) => { for (const [ox, oy] of [[0, 0], [N, 0], [-N, 0], [0, N], [0, -N]]) { g.beginPath(); g.moveTo(x0 + ox, y0 + oy); g.lineTo(x1 + ox, y1 + oy); g.stroke(); } };
  g.lineCap = 'square';
  g.strokeStyle = 'rgba(0,0,0,0.75)'; g.lineWidth = 3;
  rects.forEach(([x, y, w, h]) => { line(x, y, x + w, y); line(x, y, x, y + h); });
  g.strokeStyle = 'rgba(255,255,255,0.9)'; g.lineWidth = 1.2;
  rects.forEach(([x, y, w, h]) => { line(x + 2.5, y + 2.5, x + w - 2, y + 2.5); line(x + 2.5, y + 2.5, x + 2.5, y + h - 2); });
  g.fillStyle = 'rgba(0,0,0,0.55)';
  rects.forEach(([x, y, w, h]) => {
    if (w > 140 && h > 140 && rnd() < 0.55) for (const [px, py] of [[x + 12, y + 12], [x + w - 12, y + 12], [x + 12, y + h - 12], [x + w - 12, y + h - 12]]) { g.beginPath(); g.arc(px, py, 3.2, 0, 7); g.fill(); }
    if (w > 180 && h > 120 && rnd() < 0.3) { const vx = x + w * 0.25, vy = y + h * 0.35; g.save(); g.strokeStyle = 'rgba(0,0,0,0.5)'; g.lineWidth = 2; for (let i = 0; i < 5; i++) { g.beginPath(); g.moveTo(vx, vy + i * 9); g.lineTo(vx + w * 0.4, vy + i * 9); g.stroke(); } g.restore(); }
  });
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; t.colorSpace = THREE.NoColorSpace;
  return (DETAIL = t);
}
function addDetail(m, amt, scale = 2.2) {
  m.onBeforeCompile = sh => {
    sh.uniforms.uDet = { value: detailTex() }; sh.uniforms.uDetAmt = { value: amt }; sh.uniforms.uDetScale = { value: scale };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vObjP; varying vec3 vObjN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvObjP = position; vObjN = normal;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D uDet; uniform float uDetAmt; uniform float uDetScale; varying vec3 vObjP; varying vec3 vObjN;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec3 an = pow(abs(normalize(vObjN)), vec3(4.0)); an /= (an.x + an.y + an.z + 1e-4);
        vec3 dp = vObjP * uDetScale + 0.37;
        float det = texture2D(uDet, dp.yz).r * an.x + texture2D(uDet, dp.xz).r * an.y + texture2D(uDet, dp.xy).r * an.z;
        diffuseColor.rgb *= mix(1.0, det, uDetAmt);`);
  };
  m.customProgramCacheKey = () => 'det' + amt;
  return m;
}

// 外觀：可以傳調色盤名稱，或學生 paint() 產生的物件 {armor:'#..', ..., antenna, shoulder, wings}
export function makeMech(template, paletteName = 'hero') {
  const look = (paletteName && typeof paletteName === 'object') ? paletteName : null;
  const P = look ? Object.assign({}, PALETTES.hero, Object.fromEntries(['armor', 'accent', 'trim', 'trim2', 'frame', 'glow', 'saber', 'eyes'].filter(k => /^#[0-9a-f]{6}$/i.test(look[k] || '')).map(k => [k, new THREE.Color(look[k]).getHex()]))) : (PALETTES[paletteName] || PALETTES.hero);
  const model = template.clone(true);
  const mats = {};
  const M = n => {
    if (mats[n]) return mats[n];
    let m;
    if (n === 'glow') m = new THREE.MeshStandardMaterial({ color: P.glow, emissive: P.glow, emissiveIntensity: 3, toneMapped: false });
    else if (n === 'glowdim') m = new THREE.MeshStandardMaterial({ color: 0x0b0d12, emissive: P.glow, emissiveIntensity: 0.25, roughness: 0.4 });
    else if (n === 'armor' || n === 'accent') { const fin = look && look.finish; m = new THREE.MeshPhysicalMaterial({ color: P[n], roughness: fin === '霧面' ? 0.85 : fin === '金屬' ? 0.32 : 0.5, metalness: fin === '金屬' ? 0.75 : 0.05, clearcoat: fin === '霧面' ? 0 : 0.3, clearcoatRoughness: 0.4 }); }
    else if (n === 'eye') m = new THREE.MeshStandardMaterial({ color: P.eyes || P.glow, emissive: P.eyes || P.glow, emissiveIntensity: 3, toneMapped: false });
    else if (n === 'trim') m = new THREE.MeshStandardMaterial({ color: P.trim, roughness: 0.3, metalness: 0.6 });
    else if (n === 'trim2') m = new THREE.MeshStandardMaterial({ color: P.trim2, roughness: 0.35, metalness: 0.1 });
    else if (n === 'frame') m = new THREE.MeshStandardMaterial({ color: P.frame, roughness: 0.42, metalness: 0.75 });
    else if (n === 'hand') m = new THREE.MeshStandardMaterial({ color: new THREE.Color(P.frame).lerp(new THREE.Color(P.armor), 0.4), roughness: 0.42, metalness: 0.5 });
    else if (n === 'decal') m = new THREE.MeshStandardMaterial({ color: P.decal, roughness: 0.5 });
    else m = new THREE.MeshStandardMaterial({ color: P.joint, roughness: 0.55, metalness: 0.6 });
    if (n === 'armor') addDetail(m, 0.6); else if (n === 'accent') addDetail(m, 0.55); else if (n === 'frame') addDetail(m, 0.4, 3); else if (n === 'trim2') addDetail(m, 0.35);
    return (mats[n] = m);
  };
  const J = {}, groups = {}; SLOTS.concat(['coredim']).forEach(s => groups[s] = []);
  model.traverse(o => {
    if (o.name.startsWith('J_')) J[o.name.slice(2)] = o;
    if (o.isMesh) {
      o.material = M(look && look.eyes && /__eye[LR]$/.test(o.name) ? 'eye' : o.material.name); o.castShadow = true; o.receiveShadow = true;
      const slot = (o.name.split('__')[0] || '').replace(/[^a-z]/g, '');
      const grp = o.parent && o.parent.name.includes('__') ? o.parent.name.split('__')[0] : slot;
      if (groups[grp]) groups[grp].push(o); else if (groups[slot]) groups[slot].push(o);
    }
  });
  // 有些輸出器會把網格包在同名節點下，往上找有 __ 的名稱
  model.traverse(o => { if (!o.isMesh) return; let p = o, key = null; while (p && !key) { if (p.name && p.name.includes('__')) key = p.name.split('__')[0]; p = p.parent; } if (key && groups[key] && !groups[key].includes(o)) groups[key].push(o); });
  const root = new THREE.Group(); root.add(model);
  if (look) {
    const sh = Math.max(0.8, Math.min(1.3, +look.shoulder || 1));
    model.traverse(o => {
      if (!o.isMesh && !(o.name || '').includes('__')) return;
      const n = o.name || '';
      if ((/antenna|__fin[LR]/.test(n) && (look.antenna === '無' || look.antenna === '單角')) || (/wing[ABE]/.test(n) && look.wings === false)) o.traverse(c => c.userData.hide = true);
      if (/sh(Pad|Side|Lip)/.test(n) && sh !== 1 && !o.userData.s0) { o.position.multiplyScalar(sh); o.scale.multiplyScalar(sh); o.userData.s0 = o.scale.clone(); }
      const hs = Math.max(0.6, Math.min(1.6, +look.horn || 1));
      if (/__fin[LR]$/.test(n) && hs !== 1 && !o.userData.s0) { o.position.multiplyScalar(hs); o.scale.multiplyScalar(hs); o.userData.s0 = o.scale.clone(); }
    });
    const ht = Math.max(0.92, Math.min(1.08, +look.height || 1)); model.scale.setScalar(ht);
    if (look.spikes) for (const k of ['L', 'R']) {
      const sx = k === 'L' ? -1 : 1;
      for (const dz of [-0.06, 0.06]) { const sp = new THREE.Mesh(new THREE.ConeGeometry(0.028, 0.15, 8), M('trim')); sp.position.set(sx * 0.1 * sh, 0.26 * sh, dz); sp.rotation.z = -sx * 0.35; sp.castShadow = true; J['sh' + k].add(sp); groups.armor.push(sp); }
    }
    if (look.visor) {
      model.updateMatrixWorld(true); const c = [], v = new THREE.Vector3();
      model.traverse(o => { if (o.isMesh && /__eye[LR]$/.test(o.name)) { o.geometry.computeBoundingBox(); o.geometry.boundingBox.getCenter(v); c.push(o.localToWorld(v.clone())); } });
      if (c.length === 2) {
        const mid = c[0].clone().add(c[1]).multiplyScalar(0.5), w = c[0].distanceTo(c[1]) + 0.07;
        const vis = new THREE.Mesh(new THREE.BoxGeometry(w, 0.026, 0.012), M('eye')); J.head.add(vis); vis.position.copy(J.head.worldToLocal(mid)); vis.position.z += 0.012; groups.sensor.push(vis);
      }
    }
    if (look.antenna === '單角') {
      const horn = new THREE.Mesh(new THREE.ConeGeometry(0.03, 0.26, 10), M('trim'));
      horn.position.set(0, 0.2, 0.04); horn.rotation.x = -0.3; horn.castShadow = true; J.head.add(horn); groups.sensor.push(horn);
    }
  }

  const SL = look ? Math.max(0.7, Math.min(1.5, +look.saber_len || 1)) : 1;
  // 光束軍刀（左手）、推進火焰、護盾、充能光環
  const saber = new THREE.Group(); J.handL.add(saber); saber.position.set(0, -0.08, 0);
  const sb1 = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.025, 0.85, 12, 1, true), new THREE.MeshBasicMaterial({ color: P.saber, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
  const sb2 = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.01, 0.82, 8, 1, true), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, toneMapped: false }));
  for (const s of [sb1, sb2]) { s.position.y = -0.45; saber.add(s); }
  const flames = ['thrL', 'thrR'].map(k => {
    const f = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.6, 16, 1, true), new THREE.MeshBasicMaterial({ color: P.glow, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
    f.rotation.x = Math.PI; f.position.set(0, -0.48, 0); J[k].add(f); return f;
  });
  const shield = new THREE.Mesh(new THREE.SphereGeometry(1.35, 40, 24), shieldMat(P.glow)); shield.position.y = 1.2; root.add(shield);
  const rings = [0, 1].map(() => { const r = new THREE.Mesh(new THREE.TorusGeometry(0.9, 0.03, 8, 48), new THREE.MeshBasicMaterial({ color: 0xffd23f, transparent: true, opacity: 0, toneMapped: false })); r.rotation.x = Math.PI / 2; root.add(r); return r; });
  const aura = new THREE.PointLight(0xffd23f, 0, 5); aura.position.y = 1.3; root.add(aura);

  const installed = {}; SLOTS.forEach(s => installed[s] = 1);
  function setInstalled(slot, v) {
    installed[slot] = v;
    groups[slot].forEach(o => { o.visible = v > 0.01 && !o.userData.hide; if (o.userData.s0 === undefined) o.userData.s0 = o.scale.clone(); o.scale.copy(o.userData.s0).multiplyScalar(Math.max(0.01, v)); });
    if (slot === 'core') groups.coredim.forEach(o => o.visible = v < 0.99);
  }

  const pose = { walk: 0, walkT: 0, aim: 0, melee: 0, guard: 0, charge: 0, hit: 0, ko: 0, boost: 0, t: 0, slash: 0 };
  const base = {}; for (const k in J) base[k] = { p: J[k].position.clone(), r: J[k].rotation.clone() };
  function update(dt) {
    pose.t += dt;
    const w = pose.walk, wt = pose.walkT, br = Math.sin(pose.t * 1.8) * 0.01;
    const R = (k, x, y, z) => J[k].rotation.set(base[k].r.x + x, base[k].r.y + y, base[k].r.z + z);
    for (const [k, s, ph] of [['L', -1, 0], ['R', 1, Math.PI]]) {
      R('hip' + k, -0.2 - Math.sin(wt + ph) * 0.42 * w - pose.ko * 1.1, s * 0.1, s * 0.08);
      R('knee' + k, 0.36 + Math.max(0, Math.sin(wt + ph + 1.2)) * 0.6 * w + pose.ko * 1.7, 0, 0);
      R('ankle' + k, -0.16 - pose.ko * 0.55, 0, -s * 0.08);
    }
    J.pelvis.position.y = base.pelvis.p.y - 0.045 - pose.ko * 0.5 + Math.abs(Math.sin(wt)) * 0.03 * w + br;
    R('pelvis', 0, Math.sin(wt) * 0.06 * w, 0);
    R('torso', 0.05 + pose.ko * 0.45 - pose.hit * 0.28, -pose.aim * 0.22 - pose.melee * 0.5 + pose.slash * 1.0, 0);
    R('head', -0.05 - pose.ko * 0.3 + pose.hit * 0.2, pose.aim * 0.18, 0);
    // 右手持槍
    R('shR', -0.3 - pose.aim * 1.2 + Math.sin(wt) * 0.18 * w, 0, 0.1 + pose.aim * 0.05);
    R('elR', -0.9 + pose.aim * 0.82, 0, 0);
    J.rifle.rotation.x = base.rifle.r.x - (J.shR.rotation.x - base.shR.r.x + J.elR.rotation.x - base.elR.r.x) + 0.3 * (1 - pose.aim) - 0.05;
    // 左手：盾與軍刀
    const m = pose.melee, sl = pose.slash;
    R('shL', -0.25 - pose.guard * 1.05 - m * 1.9 + sl * 1.6 - Math.sin(wt) * 0.18 * w, 0, -0.15 - pose.guard * 0.12 - m * 0.2);
    R('elL', -0.85 - pose.guard * 0.35 + m * 0.6 - sl * 0.3, 0, 0);
    R('handL', -m * 0.5 + sl * 0.3, 0, 0);
    R('wingL', 0, -0.8 + pose.charge * 0.5 + pose.boost * 0.25, 0.2 - pose.charge * 0.5);
    R('wingR', 0, 0.8 - pose.charge * 0.5 - pose.boost * 0.25, -0.2 + pose.charge * 0.5);
    const f = Math.max(pose.boost, pose.charge * 0.7) * installed.thrust;
    flames.forEach(fl => { fl.material.opacity = f * (0.75 + Math.random() * 0.25); fl.scale.set(1, 0.5 + f * 0.9 + Math.random() * 0.12, 1); });
    const sv = Math.max(m, sl > 0 ? 1 : 0) * installed.weapon;
    sb1.material.opacity = sv * 0.8; sb2.material.opacity = sv; saber.scale.set(1, Math.max(0.01, sv) * SL, 1);
    mats.glow && (mats.glow.emissiveIntensity = 3 + pose.charge * 5);
    shield.material.uniforms.time.value = pose.t;
    shield.material.uniforms.a.value = pose.guard;
    shield.scale.setScalar(0.85 + pose.guard * 0.05);
    rings.forEach((r, i) => { const ph = (pose.t * 1.8 + i * 0.5) % 1; r.material.opacity = pose.charge * (1 - ph); r.position.y = 0.1 + ph * 2.2; r.scale.setScalar(1.1 - ph * 0.4); });
    aura.intensity = pose.charge * 22;
  }
  update(0);
  const tmp = new THREE.Vector3(), ANCH = {};
  return {
    root, J, pose, update, setInstalled, installed, palette: P, groups,
    muzzle: () => J.muzzle.getWorldPosition(tmp).clone(),
    // 指示線要指到「正面看得到」的零件：用零件網格的實際中心點
    partPos: slot => {
      const nm = { sensor: 'sensor__eyeL', weapon: 'weapon__rBody', armor: 'armor__ventFrameL', core: 'core__coreGem', energy: 'energy__saberCapL', thrust: 'thrust__wingER' }[slot];
      let o = ANCH[nm]; if (o === undefined) { o = null; model.traverse(x => { if (!o && x.name === nm) o = x; }); ANCH[nm] = o; }
      if (!o) return J.chest.getWorldPosition(new THREE.Vector3());
      const v = new THREE.Vector3(), sv = o.scale.clone();
      o.scale.copy(o.userData.s0 || (o.scale.x < 0.5 ? new THREE.Vector3(1, 1, 1) : o.scale)); o.updateWorldMatrix(true, true);
      if (o.geometry) { if (!o.geometry.boundingBox) o.geometry.computeBoundingBox(); const bb = o.geometry.boundingBox; bb.getCenter(v); if (slot === 'thrust') v.lerp(bb.max, 0.2); o.localToWorld(v); }
      else new THREE.Box3().setFromObject(o).getCenter(v);
      o.scale.copy(sv); o.updateWorldMatrix(true, true); return v;
    },
    dispose() { root.removeFromParent(); },
  };
}
