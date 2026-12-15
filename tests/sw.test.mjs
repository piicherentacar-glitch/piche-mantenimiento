import test from "node:test";
import fs from "node:fs"; import vm from "node:vm"; import assert from "node:assert/strict";
const store = new Map(); const handlers = {};
const caches = { open: async () => ({ add: async () => {}, put: async (r, res) => { store.set(r.url, res); } }), keys: async () => ['old', 'piche-shell-v1'], delete: async () => true, match: async (r) => store.get(typeof r === 'string' ? 'http://x.test' + r : r.url) };
let online = true; const fetched = [];
const fetchFn = async (req) => { fetched.push(req.url); if (!online) throw new TypeError('offline'); return { ok: true, clone() { return this; }, body: req.url }; };
const ctx = { self: { addEventListener: (n, f) => { handlers[n] = f; }, skipWaiting() {}, clients: { claim() {}, matchAll: async () => [] } }, caches, fetch: fetchFn, location: { origin: 'http://x.test' }, URL, Response: { error: () => 'ERR' }, Promise };
vm.createContext(ctx); vm.runInContext(fs.readFileSync(new URL("../sw.js", import.meta.url), "utf8"), ctx);
const run = async (url, mode = 'no-cors', method = 'GET') => { let p; handlers.fetch({ request: { url, method, mode }, respondWith: (x) => { p = x; } }); return p; };
test("service worker: nunca intercepta la API y sirve copia sin red", async () => {
  // 1) API nunca se intercepta
  assert.equal(await run('http://x.test/api/state'), undefined);
  assert.equal(await run('http://x.test/.netlify/functions/api/state'), undefined);
  assert.equal(await run('http://x.test/api/state', 'cors', 'PUT'), undefined);
  assert.equal(await run('https://fonts.googleapis.com/css'), undefined);
  // 2) con red: responde y guarda copia
  const r1 = await run('http://x.test/app.js?v=7'); assert.equal(r1.body, 'http://x.test/app.js?v=7');
  await new Promise(r => setTimeout(r, 5)); assert.ok(store.has('http://x.test/app.js?v=7'));
  // 3) sin red: sirve la copia guardada
  online = false; const r2 = await run('http://x.test/app.js?v=7'); assert.equal(r2.body, 'http://x.test/app.js?v=7');
  // 4) navegación sin red y sin copia exacta: cae a index.html
  store.set('http://x.test/index.html', 'INDEX'); const r3 = await run('http://x.test/otra', 'navigate'); assert.equal(r3, 'INDEX');
  // 5) recurso desconocido sin red: error de red (no responde datos inventados)
  assert.equal(await run('http://x.test/zzz.js'), 'ERR');
  
  
});
