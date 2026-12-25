"""賽事主機：伺服器端自動進行雙敗淘汰賽，不需要老師開著後台。
tick() 做完一步後回傳下一次該醒來的時間（毫秒）；中途失敗可以整步重來，結果只會寫入一次。"""
import json, random

SLOTS = ("sensor", "weapon", "armor", "core", "energy", "thrust")
BYE = -1
MATCH_MS = 100000  # 一場（含開打倒數）大約 1 分 40 秒，開賽後改用實際平均
LEAD = 12000       # 算完到開打的倒數


# ---------- 賽程（和教師後台 teacher.js 的邏輯相同） ----------
def build_bracket(n):
    p = 1
    while p < n: p *= 2
    p = max(p, 2)
    R, M, rounds, o = p.bit_length() - 1, {}, [], [1]
    while len(o) < p:
        m = len(o) * 2 + 1
        o = [y for x in o for y in (x, m - x)]

    def add(k, A, B): M[k] = {"k": k, "label": "", "A": A, "B": B}
    for r in range(1, R + 1):
        rounds.append({"key": f"W{r}", "label": "勝部決賽" if r == R else "勝部準決賽" if r == R - 1 else f"勝部第 {r} 輪"})
        for j in range(1, p // 2 ** r + 1):
            if r == 1: add(f"W1-{j}", {"seed": o[2 * j - 2]}, {"seed": o[2 * j - 1]})
            else: add(f"W{r}-{j}", {"w": f"W{r-1}-{2*j-1}"}, {"w": f"W{r-1}-{2*j}"})
    LR = 2 * (R - 1)
    for r in range(1, LR + 1):
        rounds.append({"key": f"L{r}", "label": "敗部決賽" if r == LR else f"敗部第 {r} 輪"})
        if r == 1:
            for j in range(1, p // 4 + 1): add(f"L1-{j}", {"l": f"W1-{2*j-1}"}, {"l": f"W1-{2*j}"})
            continue
        k = r // 2
        cnt = p // 2 ** (k + 1 + r % 2)
        for j in range(1, cnt + 1):
            if r % 2 == 0: add(f"L{r}-{j}", {"w": f"L{r-1}-{j}"}, {"l": f"W{k+1}-{cnt+1-j}"})
            else: add(f"L{r}-{j}", {"w": f"L{r-1}-{2*j-1}"}, {"w": f"L{r-1}-{2*j}"})
    rounds += [{"key": "G1", "label": "總決賽"}, {"key": "G2", "label": "總決賽加賽"}]
    add("G1-1", {"w": f"W{R}-1"}, {"w": f"L{LR}-1"} if LR else {"l": f"W{R}-1"})
    add("G2-1", {"w": "G1-1", "side": 0}, {"w": "G1-1", "side": 1})
    W, L = {}, {}
    has = lambda s: s["seed"] <= n if "seed" in s else W[s["w"]] if "w" in s else L[s["l"]]
    for m in M.values():
        a, b = has(m["A"]), has(m["B"])
        m["real"] = a and b; W[m["k"]] = a or b; L[m["k"]] = m["real"]
    ln = 0
    for r in rounds:
        ms = [m for m in M.values() if m["k"].split("-")[0] == r["key"]]
        real = [m for m in ms if m["real"]]
        if real and r["key"][0] == "L":
            ln += 1
            if r["label"] != "敗部決賽": r["label"] = f"敗部第 {ln} 輪"
        for m in ms: m["label"] = r["label"]
        if len(real) > 1:
            for i, m in enumerate(real): m["label"] = f"{r['label']} {i+1}"
    return {"size": p, "rounds": rounds, "M": M}


def resolve(st, s):
    if s.get("seed"):
        return st["players"][s["seed"] - 1] if s["seed"] <= len(st["players"]) else BYE
    r = st["res"].get(s.get("w") or s.get("l"))
    if not r: return None
    if "side" in s: return r["a"] if s["side"] == 0 else r["b"]
    return r["win"] if s.get("w") else r["lose"]


def settle(st):
    res = st["res"]
    while True:
        ready, changed = [], False
        for m in st["B"]["M"].values():
            k = m["k"]
            if k in res: continue
            if k == "G2-1":
                g = res.get("G1-1")
                if not g: continue
                if g["win"] == g["a"]:
                    res[k] = {"void": 1, "a": g["a"], "b": g["b"], "win": g["win"], "lose": g["lose"]}; changed = True
                    continue
            a, b = resolve(st, m["A"]), resolve(st, m["B"])
            if a is None or b is None: continue
            if a == BYE or b == BYE:
                res[k] = {"a": a, "b": b, "win": b if a == BYE else a, "lose": BYE, "bye": 1}; changed = True
                continue
            ready.append({**m, "a": a, "b": b})
        if not changed: return ready


def placements(st):
    res, out = st["res"], {}
    g2 = res.get("G2-1")
    g = g2 if g2 and not g2.get("void") else res.get("G1-1")
    if not g: return None
    out[g["win"]], out[g["lose"]] = 1, 2
    ls = [int(k[1:].split("-")[0]) for k in st["B"]["M"] if k[0] == "L"]
    place = 3
    for r in range(max(ls, default=0), 0, -1):
        lo = [x["lose"] for k, x in res.items() if k.startswith(f"L{r}-") and x["lose"] not in (BYE, None) and x["lose"] not in out]
        for x in lo: out[x] = place
        place += len(lo)
    for x in st["players"]: out.setdefault(x, place)
    return {str(k): v for k, v in out.items()}


def estimate_waves(st, sims=25):
    worst = 0
    for k in range(sims):
        c, w = {"players": st["players"], "B": st["B"], "res": dict(st["res"])}, 0
        while ready := settle(c):
            for m in ready:
                aw = m["k"] != "G1-1" if k == 0 else random.random() < 0.5
                c["res"][m["k"]] = {"a": m["a"], "b": m["b"], "win": m["a"] if aw else m["b"], "lose": m["b"] if aw else m["a"]}
            w += 1
        worst = max(worst, w)
    return worst


def plan_prep(st, now):
    if not st.get("budget"): return st["prep"]
    rem = estimate_waves(st)
    if not rem: return 0
    avg = st["playedMs"] / st["wave"] if st.get("playedMs") and st.get("wave") else MATCH_MS
    return max(0.5, min(20, (st["budget"]["end_at"] - now - rem * avg) / rem / 60000))


# ---------- 寫入資料庫 ----------
UPSERT = """INSERT INTO event_matches (event_id,mkey,label,a,b,winner,wave,start_at,dur,result)
SELECT ?, json_extract(value,'$.mkey'), json_extract(value,'$.label'), json_extract(value,'$.a'), json_extract(value,'$.b'), json_extract(value,'$.winner'),
 json_extract(value,'$.wave'), json_extract(value,'$.start_at'), json_extract(value,'$.dur'), json_extract(value,'$.result') FROM json_each(?) WHERE true
ON CONFLICT(event_id,mkey) DO UPDATE SET label=excluded.label, a=COALESCE(excluded.a,event_matches.a), b=COALESCE(excluded.b,event_matches.b),
 winner=COALESCE(excluded.winner,event_matches.winner), wave=COALESCE(excluded.wave,event_matches.wave), start_at=COALESCE(excluded.start_at,event_matches.start_at),
 dur=COALESCE(excluded.dur,event_matches.dur), result=COALESCE(excluded.result,event_matches.result)"""
dumps = lambda x: json.dumps(x, ensure_ascii=False, separators=(",", ":"))


def pub(st):
    d = {k: st.get(k) for k in ("players", "names", "rounds", "next_at", "next_label", "out", "champion", "phase_text", "placements")}
    d["due"] = st.get("busyUntil") or st.get("next_at") or 0
    d["host"] = st
    return d


def settled_rows(st):
    settle(st)
    rows = []
    for m in st["B"]["M"].values():
        if m.get("real") is False: continue
        r = st["res"].get(m["k"])
        a, b = (r["a"], r["b"]) if r else (resolve(st, m["A"]), resolve(st, m["B"]))
        a, b = a if a and a > 0 else None, b if b and b > 0 else None
        if a or b:
            rows.append({"mkey": m["k"], "label": m["label"], "a": a, "b": b, "winner": (0 if r["win"] == r["a"] else 1) if r and (r.get("bye") or r.get("void")) else None})
    return rows


async def commit(ctx, st, status="running", rows=(), clear=False):
    """賽況和對戰一起寫入，全部成功或全部不寫"""
    q = [("DELETE FROM event_matches WHERE event_id=?", (ctx.eid,))] if clear else []
    rows = list(rows)
    for i in range(0, len(rows), 8): q.append((UPSERT, (ctx.eid, dumps(rows[i:i + 8]))))
    q.append(("UPDATE events SET status=?, data=?, updated_at=? WHERE id=? AND status='running'", (status, dumps(pub(st)), ctx.now(), ctx.eid)))
    await ctx.batch(q)


async def load(ctx):
    r = await ctx.q("SELECT status, data FROM events WHERE id=?", ctx.eid)
    if not r or r[0]["status"] != "running": return None
    return json.loads(r[0]["data"]).get("host")


# ---------- 進行 ----------
async def refresh_roster(ctx, st):
    """預約的比賽：開打時重新抓已經完成整備的同學"""
    au = st.get("auto")
    if not au: return False
    sql = "SELECT u.id, u.name, u.login FROM loadouts l JOIN users u ON u.id=l.user_id WHERE l.ready=1 AND u.role='student' AND u.active=1 AND u.test IS NOT 1 AND lower(u.login) NOT LIKE 'demo-%'"
    args = ()
    if au["scope"] == "cls": sql += " AND u.id IN (SELECT user_id FROM class_members WHERE class_id=?)"; args = (int(au["class_id"]),)
    elif au["scope"] == "term": sql += " AND u.id IN (SELECT m.user_id FROM class_members m JOIN classes c ON c.id=m.class_id WHERE c.term=?)"; args = (au["term"],)
    skip = set(au.get("skip") or [])
    rows = [r for r in await ctx.q(sql + " ORDER BY l.rating DESC", *args) if r["id"] not in skip]
    st["auto"] = None
    ids = [r["id"] for r in rows]
    if len(ids) < 2 or set(ids) == set(st["players"]): return False
    st["players"], st["names"], st["res"] = ids, {str(r["id"]): r["name"] for r in rows}, {}
    st["B"] = build_bracket(len(ids)); st["rounds"] = st["B"]["rounds"]
    return True


async def play_wave(ctx, st):
    fresh = False
    if not st["wave"]: fresh = await refresh_roster(ctx, st)
    ready = settle(st)
    if not ready: return await finish(ctx, st)
    ids = sorted({x for m in ready for x in (m["a"], m["b"])})
    lst = dumps(ids)
    # 用伺服器檢查過的上場版本（模組、評等、戰術晶片、外觀）；瀏覽器無法直接改到這裡
    lo = {r["user_id"]: r for r in await ctx.q("SELECT l.user_id, v.src, v.bc, v.ranks, v.paint FROM loadouts l JOIN loadout_versions v ON v.id=l.ver WHERE l.user_id IN (SELECT value FROM json_each(?))", lst)}

    def spec(i, mode=0):  # mode 1：不用戰術晶片；2：連模組都換成陽春版
        r = lo.get(i)
        if not r: return {"ranks": {}, "mods": {}, "tactic": None}
        ranks = json.loads(r["ranks"])
        if mode == 2: return {"ranks": ranks, "mods": {}, "tactic": None}
        if r["src"]:
            x = json.loads(r["src"])
            return {"ranks": ranks, "mods": x["mods"], "tactic": None if mode else x["tactic"]}
        bc = json.loads(r["bc"])
        if mode: bc.pop("tactic", None)
        return {"ranks": ranks, "bc": bc}

    def meta(i, pal):
        r = lo.get(i)
        return {"name": st["names"][str(i)], "palette": (json.loads(r["paint"] or "null") if r else None) or pal, "ranks": json.loads(r["ranks"]) if r else {}}

    async def fight(m, seed):  # 算不完的程式不能拖垮整場比賽：逐步退回陽春版
        for mode in (0, 1, 2):
            try:
                r = await ctx.judge({"op": "battle", "a": spec(m["a"], mode), "b": spec(m["b"], mode), "seed": seed})
                if not r.get("ok"): continue
            except Exception: continue
            if mode:  # 換成陽春版才算得完，表示是程式的問題（裁判本身沒回應時不會記到學生身上）
                for u in (m["a"], m["b"]): await ctx.q("INSERT INTO audit (user_id,kind,level,info,n,created_at,last_at) VALUES (?,'battle_fail',1,?,1,?,?)", u, "淘汰賽 " + m["label"] + "：程式算不完，改用陽春版", ctx.now(), ctx.now())
            return r
        raise RuntimeError("裁判沒有回應")

    rows, done = [], []
    todo = [(m, random.randint(1, 99999)) for m in ready]
    for k in range(0, len(todo), 5):
        part = todo[k:k + 5]
        try:
            rs = (await ctx.judge({"op": "multi", "jobs": [{"op": "battle", "a": spec(m["a"]), "b": spec(m["b"]), "seed": sd} for m, sd in part]}))["r"]
        except Exception: rs = [None] * len(part)
        for (m, sd), res in zip(part, rs):
            if not res or not res.get("ok"): res = await fight(m, sd)
            done.append((m, res, sum((len(r["turns"]) + 2) * 1000 for r in res["rounds"]) + 1500))
    start = ctx.now() + LEAD
    end = start
    for m, res, dur in done:
        a, b = m["a"], m["b"]
        win, lose = (a, b) if res["winner"] == 0 else (b, a)
        st["res"][m["k"]] = {"a": a, "b": b, "win": win, "lose": lose, "wins": res["wins"], "end": start + dur}
        rows.append({"mkey": m["k"], "label": m["label"], "a": a, "b": b, "winner": res["winner"], "wave": st["wave"] + 1, "start_at": start, "dur": dur,
                     "result": dumps({"res": res, "a": meta(a, "hero"), "b": meta(b, "crimson")})})
        end = max(end, start + dur)
        if sum(1 for r in st["res"].values() if not r.get("bye") and not r.get("void") and r["lose"] == lose) >= 2 and lose not in st["out"]: st["out"].append(lose)
    st["playedMs"] = (st.get("playedMs") or 0) + end - ctx.now() + 1000
    st["wave"] += 1
    st["next_at"], st["next_label"], st["busyUntil"] = None, "", end
    st["phase_text"] = f"第 {st['wave']} 輪直播中（{len(ready)} 場）"
    got = {r["mkey"] for r in rows}
    rest = [r for r in settled_rows(st) if r["mkey"] not in got]
    if fresh:
        have = got | {r["mkey"] for r in rest}
        rest += [{"mkey": m["k"], "label": m["label"]} for m in st["B"]["M"].values() if m["real"] and m["k"] not in have]
    await commit(ctx, st, rows=rows + rest, clear=fresh)
    return end


async def finish(ctx, st):
    st["placements"] = placements(st)
    g2 = st["res"].get("G2-1")
    g = g2 if g2 and not g2.get("void") else st["res"].get("G1-1")
    st["champion"], st["phase_text"], st["next_at"], st["busyUntil"] = g["win"] if g else None, "賽事結束", None, 0
    await commit(ctx, st, "done")
    return None


async def tick(ctx):
    st = await load(ctx)
    if not st: return None
    t = ctx.now()
    if st.get("busyUntil"):
        if t < st["busyUntil"]: return st["busyUntil"]
        base, st["busyUntil"] = st["busyUntil"], 0
        if not settle(st): return await finish(ctx, st)
        st["cur_prep"] = plan_prep(st, t)
        st["next_at"] = int(max(base, t - 5000) + st["cur_prep"] * 60000)
        st["next_label"], st["phase_text"] = f"第 {st['wave'] + 1} 輪", "鎖定程式，馬上開打！"
        await commit(ctx, st)
        return st["next_at"]
    if st.get("next_at") and t < st["next_at"]: return st["next_at"]
    return await play_wave(ctx, st)


async def command(ctx, op, v=0):
    """老師的操作；只有整備時間可以調整"""
    st = await load(ctx)
    if not st: return None
    if op == "stop":
        st["phase_text"], st["next_at"], st["busyUntil"] = "賽事已中止", None, 0
        await commit(ctx, st, "done"); return None
    if st.get("busyUntil") or not st.get("next_at"): return await tick(ctx)
    if op == "go": st["next_at"] = ctx.now()
    elif op == "shift": st["next_at"] = max(ctx.now(), int(st["next_at"] + v))
    elif op == "end" and st.get("budget"):
        st["budget"]["end_at"] = int(v)
        if st["wave"]: st["cur_prep"] = plan_prep(st, ctx.now()); st["next_at"] = int(ctx.now() + st["cur_prep"] * 60000)
    else: return await tick(ctx)
    await commit(ctx, st)
    return st["next_at"]
