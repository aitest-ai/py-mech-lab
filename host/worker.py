"""py-mech-host：每場賽事一個 Durable Object，用鬧鐘自己醒來進行比賽。
比賽邏輯（host.py）和對戰引擎讀取網站目前的版本，跟學生端永遠一致。"""
import json, time, marshal, base64, traceback
from js import fetch
from workers import DurableObject, WorkerEntrypoint, Response

CODE = {}


class Ctx:
    def __init__(self, env, eid, code): self.db, self.eid, self.host, self.engine = env.DB, eid, code["host"], code["engine"]
    def now(self): return int(time.time() * 1000)
    async def q(self, sql, *a): return (await (self.db.prepare(sql).bind(*a) if a else self.db.prepare(sql)).all()).results.to_py()
    async def batch(self, items):
        from pyodide.ffi import to_js
        await self.db.batch(to_js([self.db.prepare(s).bind(*a) for s, a in items]))


async def text(env, sha, path):
    base = getattr(env, "STATIC_BASE", None)
    for u in ([base + path] if base else [f"https://cdn.jsdelivr.net/gh/aitest-ai/py-mech-lab@{sha}{path}", f"https://raw.githubusercontent.com/aitest-ai/py-mech-lab/{sha}{path}"]):
        try:
            r = await fetch(u)
            if r.ok: return await r.text()
        except Exception: pass
    raise RuntimeError("讀不到 " + path)


async def code(env, sha=None):
    if not sha:
        row = await env.DB.prepare("SELECT v FROM settings WHERE k='web_sha'").first()
        sha = row.v if row else "main"
    if CODE.get("sha") != sha:
        h, e = {"__name__": "host"}, {"__name__": "engine"}
        exec(compile(await text(env, sha, "/host/host.py"), "host.py", "exec"), h)
        exec(marshal.loads(base64.b64decode((await text(env, sha, "/assets/engine.bin.txt")).strip())), e)
        CODE.update(sha=sha, host=h, engine=e)
    return CODE


class Host(DurableObject):
    def __init__(self, ctx, env):
        super().__init__(ctx, env)
        self.busy = False

    async def fetch(self, req):
        d = json.loads(await req.text())
        if d["op"] == "probe":  # 自我檢查：用鬧鐘算 60 場電腦對戰，不碰任何賽事資料
            if d.get("sha"):
                await self.ctx.storage.put("probe", d["sha"]); await self.ctx.storage.put("err", "running")
                await self.ctx.storage.setAlarm(int(time.time() * 1000) + 500)
            return Response(str(await self.ctx.storage.get("err")))
        eid, op = int(d["id"]), d["op"]
        await self.ctx.storage.put("eid", eid)
        if op in ("start", "poke"):
            await self.ctx.storage.setAlarm(int(time.time() * 1000) + 50)
            return Response("{}")
        if self.busy: return Response("busy", status=503)
        await self.run(op, d.get("v") or 0)
        return Response("{}")

    async def alarm(self, *a):
        sha = await self.ctx.storage.get("probe")
        if sha:
            await self.ctx.storage.delete("probe")
            try:
                e, n = (await code(self.env, sha))["engine"], 0
                sp = json.dumps({"npc": "reader", "top": True}); sq = json.dumps({"npc": "sniper", "top": True})
                for i in range(60): n += len(json.loads(e["battle"](sp, sq, i + 1))["rounds"])
                w = CODE["host"]["estimate_waves"]({"players": list(range(1, 65)), "B": CODE["host"]["build_bracket"](64), "res": {}})
                await self.ctx.storage.put("err", f"ok 60 battles, {n} rounds, waves {w}")
            except Exception: await self.ctx.storage.put("err", traceback.format_exc()[-1500:])
            return
        await self.run("tick")

    async def run(self, op, v=0):
        if self.busy: return
        self.busy = True
        st = self.ctx.storage
        try:
            eid = await st.get("eid")
            if not eid: return
            c = Ctx(self.env, int(eid), await code(self.env))
            nxt = await (c.host["tick"](c) if op == "tick" else c.host["command"](c, op, v))
            if nxt: await st.setAlarm(int(max(nxt, c.now() + 20)))
            else: await st.deleteAlarm()
            await st.put("err", "")
        except Exception:
            err = traceback.format_exc()[-1500:]
            print(err)
            await st.put("err", err)
            await st.setAlarm(int(time.time() * 1000) + 5000)  # 5 秒後整步重來
            if op != "tick": raise
        finally: self.busy = False


class Default(WorkerEntrypoint):
    async def fetch(self, req): return Response("py-mech-host")
