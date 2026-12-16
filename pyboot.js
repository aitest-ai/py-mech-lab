// 啟動 Pyodide（官方 CDN）並載入編譯好的對戰引擎
const BASE = 'https://cdn.jsdelivr.net/pyodide/v0.27.2/full/';
function addScript(src) {
  return new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => no(new Error('Python 核心下載失敗')); document.head.appendChild(s); });
}
export async function startPython() {
  if (!window.loadPyodide) await addScript(BASE + 'pyodide.js');
  const py = await window.loadPyodide({ indexURL: BASE });
  const b64 = await (await fetch(new URL('./assets/engine.bin.txt', import.meta.url))).text();
  py.globals.set('ENGINE_B64', b64.trim());
  py.runPython('import marshal, base64\nexec(marshal.loads(base64.b64decode(ENGINE_B64)), globals())\ndel ENGINE_B64');
  return py;
}
