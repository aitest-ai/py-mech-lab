"""py-mech-host：每場賽事一個 Durable Object，用鬧鐘自己醒來進行比賽。
比賽邏輯（host.py）讀取網站目前的版本；對戰交給獨立的裁判（py-mech-judge）計算。"""
import json, time, traceback
from js import fetch
from pyodide.ffi import to_js
from workers import DurableObject, WorkerEntrypoint, Response

CODE = {}


class Ctx:
    def __init__(self, env, eid, code): self.env, self.db, self.eid, self.host, self.k = env, env.DB, eid, code["host"], eid
    def now(self): return int(time.time() * 1000)
    async def q(self, sql, *a): return (await (self.db.prepare(sql).bind(*a) if a else self.db.prepare(sql)).all()).results.to_py()
    async def judge(self, job):
        body, err = json.dumps(job, ensure_ascii=False), None
        for _ in range(2):
            self.k += 1
            try:
                r = await self.env.JUDGE.get(self.env.JUDGE.idFromName(f"judge{self.k % 2}")).fetch("https://judge/", method="POST", body=body)
                if r.ok: return json.loads(await r.text())
                err = r.status
            except Exception as e: err = e
        print("judge", repr(err)[:300])
        raise RuntimeError(f"judge {err}")
    async def batch(self, items):
        await self.db.batch(to_js([self.db.prepare(s).bind(*a) for s, a in items]))


async def text(env, sha, path):
    base = getattr(env, "STATIC_BASE", None)
    for u in ([base + path] if base else [f"https://cdn.jsdelivr.net/gh/aitest-ai/py-mech-lab@{sha}{path}", f"https://raw.githubusercontent.com/aitest-ai/py-mech-lab/{sha}{path}"]):
        try:
            r = await fetch(u)
            if r.ok: return await r.text()
        except Exception: pass
    raise RuntimeError("讀不到 " + path)


async def code(env):
    row = await env.DB.prepare("SELECT v FROM settings WHERE k='web_sha'").first()
    sha = row.v if row else "main"
    if CODE.get("sha") != sha:
        h = {"__name__": "host"}
        exec(compile(await text(env, sha, "/host/host.py"), "host.py", "exec"), h)
        CODE.update(sha=sha, host=h)
    return CODE


class Host(DurableObject):
    def __init__(self, ctx, env):
        super().__init__(ctx, env)
        self.busy = False

    async def fetch(self, req):
        d = json.loads(await req.text())
        eid, op = int(d["id"]), d["op"]
        await self.ctx.storage.put("eid", eid)
        if op in ("start", "poke"):
            await self.ctx.storage.setAlarm(int(time.time() * 1000) + 50)
            return Response("{}")
        if self.busy: return Response("busy", status=503)
        await self.run(op, d.get("v") or 0)
        return Response("{}")

    async def alarm(self, *a):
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
