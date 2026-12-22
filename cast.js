/* 賽事播報：依對戰資料產生主播與賽評的字幕。
   每一句只用「到那個回合為止」的資料，不會提早透露結果；同一場比賽每位觀眾看到的內容相同。 */
const hash = n => { let x = (n | 0) + 0x9e3779b9; x = Math.imul(x ^ (x >>> 16), 0x21f0aaad); x = Math.imul(x ^ (x >>> 15), 0x735a2d97); return ((x ^ (x >>> 15)) >>> 0) / 4294967296; };
const PART = { sensor: '頭部', weapon: '武器', armor: '胸甲', core: '核心', energy: '能源', thrust: '推進' };

export function makeCast(b) {
  const rs = b.res.rounds, N = [b.a.name, b.b.name], label = (b.ctx && b.ctx.label) || '';
  let k = rs[0].seed || 1; const last = {};
  let tag = {}; // 真的播出的句子才算用過；同一場裡全部講過一輪才會重複
  const pick = (id, arr) => {
    const u = last[id] = last[id] || []; if (u.length >= arr.length) u.splice(0, u.length - 1);
    const left = arr.map((_, i) => i).filter(i => !u.includes(i) || arr.length < 2), i = left[Math.floor(hash(++k) * left.length)];
    tag[arr[i]] = [id, i]; return arr[i];
  };
  const air = l => { const g = tag[l.text]; if (g) last[g[0]].push(g[1]); tag = {}; return l; };
  const H = t => ({ who: '主播', text: t }), C = t => ({ who: '賽評', text: t }), big = l => ({ ...l, big: 1 });

  /* 開場 */
  const cnt = i => Object.values(b[i ? 'b' : 'a'].ranks || {}).filter(r => r === 'S').length, s = [cnt(0), cnt(1)];
  const top = i => { const r = b[i ? 'b' : 'a'].ranks || {}; return Object.keys(PART).find(x => r[x] === 'S'); };
  const intro = [
    big(H(`${label ? label + '，' : ''}${N[0]}對上${N[1]}！`)),
    C(label.startsWith('敗部') ? pick('i1', ['這裡是敗部，再輸一場就要回觀眾席吃零食了！', '敗部沒有明天，只有現在！兩邊都要拚了！'])
      : label.startsWith('總決賽') ? '總決賽！冠軍只有一個，今天誰會笑到最後？'
        : s[0] !== s[1] ? `${N[s[0] > s[1] ? 0 : 1]}有 ${Math.max(...s)} 個 S 級模組，紙上贏了，不過比賽不是在紙上打的！`
          : s[0] ? `兩邊都有 ${s[0]} 個 S 級模組${top(0) !== top(1) ? '，專長還不一樣' : ''}，這場有得看了！` : '兩邊實力很接近，就看昨天晚上誰有認真寫戰術！'),
    H('兩台機甲就位！沒有 bug 的請舉手！'),
  ];

  const wins = [0, 0];
  const rounds = rs.map((r, ri) => {
    const n = r.turns.length, out = [], mh = r.max_hp, st = { parry: [0, 0], lead: 0, act: [{}, {}], steps: [0, 0], said: {} };
    const once = (key, l) => { if (st.said[key]) return null; return { ...l, key }; };
    const start = ri === 0 ? H(pick('s0', [`第 1 局開始！請繫好安全帶！`, `比賽開始！程式已送出，現在後悔來不及了！`, `開打！兩台機甲看起來都沒睡飽，但火力很飽！`]))
      : wins[0] === wins[1] ? big(H('一比一！兩邊再換場地，決勝局，不准眨眼！')) : H(`第 ${ri + 1} 局開始，兩邊交換場地！${N[wins[0] < wins[1] ? 0 : 1]}沒有退路了！`);
    out.push(air({ at: 0, ...start }));
    let lastAt = 0, prevOrb = null;
    for (let t = 1; t <= n; t++) {
      const tr = r.turns[t - 1], p = tr.p, c = [], add = (pr, l) => { if (l) c.push({ pr, ...l }); };
      const hp = [0, 1].map(i => p[i].hp / mh[i]), df = hp[0] - hp[1];
      [0, 1].forEach(i => { st.act[i][p[i].act] = (st.act[i][p[i].act] || 0) + 1; st.steps[i] += p[i].steps; });
      if (t === n) break; // 最後一回合交給結尾
      [0, 1].forEach(i => {
        const j = 1 - i, x = p[i], y = p[j], me = N[i], op = N[j]; // i 是受到攻擊的一方
        if (x.dmg && x.fx && x.fx.includes('crit')) add(9, big(H(pick('crit', [`爆擊！${op}這一下打掉 ${x.dmg} 點，隔壁教室都聽到了！`, `哇！${op}打出爆擊 ${x.dmg} 點，這要送原廠維修了！`, `${x.dmg} 點爆擊！${op}今天是吃了什麼！`]))));
        else if (x.dmg && x.act === 'charge' && (x.hit === 'laser' || x.hit === 'punch')) add(8, big(H(pick('open', [`${me}正在充能，結果被充了一頓！傷害加倍！`, `充電中請勿打擾！${op}完全沒在管，傷害加倍！`, `${op}專挑人家充電的時候出手，傷害加倍，有夠壞！`]))));
        if (x.hit === 'parry') {
          const m = ++st.parry[i];
          add(m === 1 ? 8 : 6, H(m >= 3 ? pick('pm', [`又退貨！${me}這局第 ${m} 次反擊，${op}要不要換個方法？`, `第 ${m} 次反擊！${me}的護盾今天生意很好！`, `又彈回去！第 ${m} 次了，${me}根本在打網球！`]) : pick('parry', [`${me}舉盾反擊！${op}的光束軍刀：我是誰，我在哪？`, `退貨！${me}把這一刀原封不動退回去！`, `${op}衝上來，一頭撞上${me}的護盾，好痛！`])));
          if (x.used && x.used.includes('predict')) add(3.5, once('pr' + i, C(`${me}的核心模組有先預測對手，這不是運氣，是寫出來的！`)));
        }
        if (x.hit === 'dodge') add(7.5, H(pick('dodge', [`閃過了！${op}這一擊打到空氣，空氣表示很無辜！`, `好險！${me}側身一閃，差點就要進保健室！`, `沒打中！${me}這個走位，可以去跳街舞了！`])));
        if (x.hit === 'blocked') { add(4.5, H(pick('block', [`${me}舉盾擋下光束，就當作曬了一下太陽。`, `光束步槍打在護盾上，${me}連眼睛都沒眨！`, `${me}：不好意思，今天不收光束。`]))); if (x.used && x.used.includes('threat_level')) add(3.2, once('th' + i, C(`${me}的頭部模組有先判斷威脅，這個 if 寫得值得！`))); }
        if (x.hit === 'miss') add(5, H(pick('miss', [`太遠了！${op}這一刀是在幫場地趕蚊子嗎！`, `${op}揮空了！氣勢滿分，距離零分！`])));
        if (x.err === '能量不足') add(6, C(pick('noen', [`${me}想出招，結果沒電了，尷尬地站在原地。`, `${me}能量不足！出門前記得先充電啊！`])));
        if (hp[i] <= 0.25 && hp[i] > 0) add(8.5, once('low' + i, big(H(pick('low', [`${me}的血量剩不到四分之一，駕駛艙的警報吵死人了！`, `${me}全身冒煙！這台還在保固期嗎！`, `${me}剩一口氣！現在存檔還來得及嗎！`])))));
      });
      if (p[0].hit === 'laser' && p[1].hit === 'laser' && p[0].dmg && p[1].dmg) add(4, H(pick('ll', [`兩邊同時開火！有禮貌，一人一發！`, `光束交錯！這個燈光效果不用錢！`, `兩台都中彈！誰也沒佔到便宜！`])));
      if (p[0].hit === 'punch' && p[1].hit === 'punch' && p[0].dmg && p[1].dmg) add(4, H(pick('pp', [`近身對砍！誰先退誰請飲料！`, `軍刀對軍刀！鐵板燒開始了！`, `兩台貼身互砍，完全沒有社交距離！`])));
      if (p[0].act === 'shield' && p[1].act === 'shield') add(2.5, C(pick('ss', [`兩邊都舉盾，現場氣氛像在等對方先付錢。`, `你舉盾，我也舉盾，兩位要不要坐下來喝杯茶？`])));
      if (p[0].act === 'charge' && p[1].act === 'charge') {
        const m = st.cc = (st.cc || 0) + 1;
        if (m === 1) add(2.5, C(pick('cc', [`兩邊一起充電，這裡是比賽現場，不是充電站！`, `大家都在充能，各位觀眾可以趁現在喝口水。`, `兩邊都不出手，現場安靜得像在考程式設計。`])));
      }
      const e2 = [p[0].en, p[1].en], rich = e2[0] >= e2[1] ? 0 : 1;
      if (t >= 4 && e2[rich] - e2[1 - rich] >= 4) add(2.9, once('en', C(`${N[rich]}存了 ${e2[rich]} 點能量，這位是能量界的有錢人！`)));
      if (t >= 6 && Math.abs(df) >= 0.1 && Math.abs(df) < 0.4) add(2.7, once('hp' + (t >> 3), C(pick('hp', [`目前血量 ${p[0].hp} 比 ${p[1].hp}，${N[df > 0 ? 0 : 1]}${Math.abs(df) < 0.18 ? "稍微" : ""}領先，先別急著慶祝！`, `${N[df > 0 ? 0 : 1]}占上風，不過${N[df > 0 ? 1 : 0]}的表情說還沒完！`]))));
      if (tr.dist >= 6 && t >= 4) add(2.4, once('far', C(pick('far', ['離這麼遠，是在談遠距離戀愛嗎？這時候光束步槍最吃香！', '兩台隔空對望，這個距離只有光束步槍說得上話。']))));
      if (tr.dist <= 2 && t >= 2) add(2.4, once('near', C(pick('near', ['貼這麼近！現在揮刀很爽，被盾彈回來也很痛！', '進到近身距離！揮刀前請先確認對方有沒有舉盾。']))));
      if (tr.got !== null && tr.got !== undefined) add(6.5, H(pick('orb', [`${N[tr.got]}搶到能量球！手腳比搶演唱會門票還快！`, `能量球被${N[tr.got]}撿走了！五秒內撿起來不算髒！`])));
      else if (tr.orb !== null && prevOrb === null) add(5.5, H(pick('orb0', ['能量球出現！限量一顆，先搶先贏！', '場上掉下一顆能量球，免費的最貴，快搶！'])));
      prevOrb = tr.orb;
      // 局勢
      const ld = Math.abs(df) < 0.05 ? 0 : df > 0 ? 1 : -1;
      if (ld && st.lead && ld !== st.lead) add(8.2, big(H(pick('rev', [`逆轉！${N[ld > 0 ? 0 : 1]}超車了，剛剛先去廁所的觀眾虧大了！`, `風向變了！${N[ld > 0 ? 0 : 1]}的血量反超！`, `劇本換人寫！${N[ld > 0 ? 0 : 1]}逆轉領先！`]))));
      if (ld) st.lead = ld;
      if (Math.abs(df) >= 0.4) add(5, once('lead', C(`${N[df > 0 ? 0 : 1]}領先很多，${N[df > 0 ? 1 : 0]}該拿出壓箱寶了！`)));
      if (t >= 10 && Math.abs(df) < 0.06) add(4.2, once('close', C(pick('close', [`打了 ${t} 個回合還是難分高下，你們兩個是約好的嗎！`, `${t} 個回合過去，血量差不多，裁判頭很痛！`]))));
      if (t === 40) add(9, big(H('只剩最後 10 回合！比交作業的截止時間還緊張！')));
      // 賽評分析
      if (t >= 5) [0, 1].forEach(i => {
        const a = st.act[i], e = Object.entries(a).sort((x, y) => y[1] - x[1])[0];
        if (e[1] / t >= 0.45) {
          const say = { laser: `${N[i]}超愛光束步槍，能用射的就絕不走路！`, punch: `${N[i]}的軍刀揮個不停，今天是來練臂力的！`, shield: `${N[i]}盾不離手，比出門帶雨傘還勤勞！`, charge: `${N[i]}一直在充電，跟我的手機一模一樣！` }[e[0]];
          if (say) add(3, once('style' + i, C(say)));
        }
        const av = st.steps.map(v => v / t);
        if (av[i] * 1.6 < av[1 - i]) add(2.8, once('step', C(`${N[i]}平均每回合只算 ${Math.max(1, Math.round(av[i]))} 步，寫程式跟點餐一樣乾脆！`)));
      });
      if (!c.length) continue;
      c.sort((x, y) => y.pr - x.pr);
      const gap = t - lastAt, w = c[0];
      if (gap < (w.pr >= 8 ? 2 : 3)) continue;
      if (w.key) st.said[w.key] = 1;
      out.push(air({ at: t, who: w.who, text: w.text, big: w.big })); lastAt = t;
    }
    /* 一局結束 */
    const W = r.winner, L = 1 - W, e = r.turns[n - 1].p, ko = [0, 1].map(i => e[i].hp === 0); wins[W]++;
    const nth = `第 ${ri + 1} 局`;
    const end = r.by === 'steps' ? `${ko[0] && ko[1] ? '兩台同時倒下' : '血量一模一樣'}！${r.steps[W] < r.steps[L] ? `${N[W]}的程式步數比較少，拿下${nth}！` : `${nth}判給${N[W]}！`}`
      : ko[L] ? (e[W].hit === 'first' ? `${N[W]}快了一步！${N[L]}的招式還在載入中！` : e[W].hp === mh[W] ? `毫髮無傷！${N[W]}拿下${nth}，烤漆都沒刮到！` : e[W].hp / mh[W] <= 0.15 ? pick('near2', [`只剩 ${e[W].hp} 點血量！${N[W]}驚險打倒${N[L]}，心臟借我放一下！`, `好險！${N[W]}靠最後 ${e[W].hp} 點血量撐過去，拿下${nth}！`]) : pick('ko', [`${N[L]}倒下了！${N[W]}拿下${nth}！`, `決定性的一擊！${N[W]}打倒${N[L]}，地板都震了一下！`, `收工！${N[W]}把${nth}打包帶走！`]))
        : `時間到！${N[W]}剩的血量比較多，拿下${nth}！`;
    out.push(air({ at: n, ...big(H(end)) }));
    return out;
  });
  const W = b.res.winner, fin = big(H(`${b.res.wins[W]} 比 ${b.res.wins[1 - W]}，${N[W]}贏得這場比賽！${pick('fin', ['掌聲鼓勵！', '兩位都辛苦了！', '精彩！'])}`));
  return { intro, rounds, fin };
}

/* 現在該顯示哪一句：r 第幾局、t 播到第幾回合（含小數）、end 局末秒數、waiting 開打前秒數 */
export function castAt(cast, { r, t, end, waiting, last }) {
  if (waiting > 0) return waiting > 7 ? cast.intro[0] : waiting > 3 ? cast.intro[1] : cast.intro[2];
  if (last && end > 1.1) return cast.fin;
  let cur = null; for (const l of cast.rounds[r]) if (l.at === 0 || t >= l.at - 0.45) cur = l; // 和打擊效果同時出現
  return cur;
}
