import test from "node:test";
import assert from "node:assert/strict";
import { createHandler, backupIfNeeded, BACKUP_KEEP } from "../netlify/functions/api.mjs";

process.env.PICHE_ADMIN_EMAIL = "a@b.c";
process.env.PICHE_ADMIN_PASSWORD = "secret-pass";
process.env.PICHE_TOKEN_SECRET = "x".repeat(40);

function fakeStore() {
  const m = new Map();
  return {
    m,
    get: async (k) => (m.has(k) ? JSON.parse(m.get(k)) : null),
    setJSON: async (k, v) => { m.set(k, JSON.stringify(v)); },
    delete: async (k) => { m.delete(k); },
    list: async ({ prefix }) => ({ blobs: [...m.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })) }),
  };
}
const mk = (n = 1) => ({ vehicles: Array.from({ length: n }, (_, i) => ({ id: i + 1 })), types: [{ id: 1 }], maintenance: [], odometer: [] });

async function setup() {
  const store = fakeStore();
  const h = createHandler(() => store);
  const login = await h(new Request("http://x/api/login", { method: "POST", body: JSON.stringify({ email: "a@b.c", password: "secret-pass" }) }));
  const { token } = await login.json();
  const call = (method, path, body) => h(new Request("http://x/api/" + path, { method, headers: { Authorization: "Bearer " + token }, body: body ? JSON.stringify(body) : undefined }));
  return { store, call, h };
}

test("sin token no hay acceso a state ni backups", async () => {
  const { h } = await setup();
  for (const p of ["state", "backups"]) assert.equal((await h(new Request("http://x/api/" + p))).status, 401);
});

test("primer guardado y lectura devuelven la misma revisión", async () => {
  const { call } = await setup();
  const put = await (await call("PUT", "state", { state: mk(), baseRev: null })).json();
  const get = await (await call("GET", "state")).json();
  assert.equal(get.rev, put.rev);
  assert.equal(get.state.vehicles.length, 1);
});

test("escritura sobre revisión vieja devuelve 409 y no cambia los datos", async () => {
  const { call } = await setup();
  const first = await (await call("PUT", "state", { state: mk(1), baseRev: null })).json();
  await new Promise((r) => setTimeout(r, 5));
  await call("PUT", "state", { state: mk(2), baseRev: first.rev });
  const stale = await call("PUT", "state", { state: mk(5), baseRev: first.rev });
  assert.equal(stale.status, 409);
  assert.equal((await (await call("GET", "state")).json()).state.vehicles.length, 2);
});

test("cliente antiguo sin baseRev y estado crudo sigue funcionando", async () => {
  const { call } = await setup();
  assert.equal((await call("PUT", "state", mk(3))).status, 200);
  assert.equal((await call("PUT", "state", mk(4))).status, 200);
  assert.equal((await (await call("GET", "state")).json()).state.vehicles.length, 4);
});

test("datos existentes sin _updatedAt se pueden actualizar con baseRev null", async () => {
  const { call, store } = await setup();
  await store.setJSON("state", mk(2));
  assert.equal((await call("PUT", "state", { state: mk(3), baseRev: null })).status, 200);
});

test("la primera escritura sobre datos existentes crea respaldo con el estado previo", async () => {
  const { call, store } = await setup();
  await store.setJSON("state", mk(7));
  await call("PUT", "state", { state: mk(8), baseRev: null });
  const list = (await (await call("GET", "backups")).json()).backups;
  assert.equal(list.length, 1);
  const b = await (await call("GET", "backup?key=" + encodeURIComponent(list[0].key))).json();
  assert.equal(b.state.vehicles.length, 7);
});

test("un guardado normal reciente no genera otro respaldo, pero una reducción sí", async () => {
  const { store } = await setup();
  const now = new Date("2026-01-01T10:00:00Z");
  assert.ok(await backupIfNeeded(store, mk(3), mk(3), now));
  assert.equal(await backupIfNeeded(store, mk(3), mk(4), new Date(now.getTime() + 60000)), null);
  assert.ok(await backupIfNeeded(store, mk(3), mk(2), new Date(now.getTime() + 120000)));
});

test("se conservan como máximo BACKUP_KEEP respaldos, los más recientes", async () => {
  const { store } = await setup();
  const t0 = Date.parse("2026-01-01T00:00:00Z");
  for (let i = 0; i < BACKUP_KEEP + 5; i++) await backupIfNeeded(store, mk(1), mk(1), new Date(t0 + i * 3600000));
  const keys = [...store.m.keys()].filter((k) => k.startsWith("backups/"));
  assert.equal(keys.length, BACKUP_KEEP);
  assert.ok(!keys.includes("backups/2026-01-01T00-00-00-000Z"));
});

test("formato inválido devuelve 400, clave de copia inválida 400, y un fallo del almacén 500 sin escribir", async () => {
  const { call, store } = await setup();
  assert.equal((await call("PUT", "state", { state: { vehicles: [] } })).status, 400);
  assert.equal((await call("GET", "backup?key=state")).status, 400);
  await store.setJSON("state", mk(2));
  const before = JSON.stringify(await store.get("state"));
  store.setJSON = async () => { throw new Error("boom"); };
  assert.equal((await call("PUT", "state", { state: mk(3), baseRev: null })).status, 500);
  assert.equal(JSON.stringify(await store.get("state")), before);
});

test("GET /api/rev devuelve solo la revisión y exige sesión", async () => {
  const { call, h } = await setup();
  assert.equal((await h(new Request("http://x/api/rev"))).status, 401);
  assert.deepEqual(await (await call("GET", "rev")).json(), { rev: null });
  const put = await (await call("PUT", "state", { state: mk(), baseRev: null })).json();
  const r = await (await call("GET", "rev")).json();
  assert.deepEqual(r, { rev: put.rev });
});
