import { getStore } from "@netlify/blobs";
import { createHmac, timingSafeEqual } from "node:crypto";

const headers = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" };
const response = (status, body) => new Response(JSON.stringify(body), { status, headers });
const secret = () => process.env.PICHE_TOKEN_SECRET || process.env.PICHE_ADMIN_PASSWORD || "";
function sign(value) { return createHmac("sha256", secret()).update(value).digest("hex"); }
function makeToken(email) { const payload = Buffer.from(JSON.stringify({ email, exp: Date.now() + 12 * 60 * 60 * 1000 })).toString("base64url"); return payload + "." + sign(payload); }
function validToken(req) {
  const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  const [payload, signature] = token.split(".");
  if (!payload || !signature || !secret()) return false;
  const expected = sign(payload);
  try { if (!timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return false; } catch { return false; }
  try { const data = JSON.parse(Buffer.from(payload, "base64url").toString()); return !!data.email && data.exp > Date.now(); } catch { return false; }
}
async function readBody(req) { try { return await req.json(); } catch { return null; } }

// ---- Protección de datos (fase 1) ----
// El registro "state" conserva exactamente el mismo formato de siempre.
// Antes de sobrescribirlo se guarda una copia en "backups/<fecha>" y se
// rechazan escrituras hechas sobre una versión vieja (control de revisión
// con el campo _updatedAt que ya se guardaba).
export const BACKUP_PREFIX = "backups/";
export const BACKUP_KEEP = 60;
export const BACKUP_MIN_GAP_MS = 10 * 60 * 1000;
const keyForDate = (d) => BACKUP_PREFIX + d.toISOString().replace(/[:.]/g, "-");
const dateFromKey = (key) => {
  const m = String(key).match(/^backups\/(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z$/);
  return m ? Date.parse(`${m[1]}T${m[2]}:${m[3]}:${m[4]}.${m[5]}Z`) : NaN;
};
const sizes = (s) => ["vehicles", "types", "maintenance", "odometer"].map((k) => (Array.isArray(s?.[k]) ? s[k].length : 0));
const validState = (s) => !!s && Array.isArray(s.vehicles) && Array.isArray(s.types) && Array.isArray(s.maintenance) && Array.isArray(s.odometer);

async function listBackups(store) {
  const { blobs } = await store.list({ prefix: BACKUP_PREFIX });
  return blobs.map((b) => b.key).filter((k) => !Number.isNaN(dateFromKey(k))).sort();
}

// Guarda una copia del estado actual si hace falta. Devuelve la clave o null.
export async function backupIfNeeded(store, current, next, now = new Date()) {
  if (!current) return null;
  const keys = await listBackups(store);
  const before = sizes(current), after = sizes(next);
  const shrank = after.some((n, i) => n < before[i]);
  const last = keys.length ? dateFromKey(keys[keys.length - 1]) : NaN;
  if (!shrank && Number.isFinite(last) && now.getTime() - last < BACKUP_MIN_GAP_MS) return null;
  const key = keyForDate(now);
  await store.setJSON(key, current);
  const all = [...keys, key].sort();
  for (const old of all.slice(0, Math.max(0, all.length - BACKUP_KEEP))) await store.delete(old);
  return key;
}

export const createHandler = (getStoreFn) => async (req) => {
  const url = new URL(req.url);
  const pathname = url.pathname;
  const path = pathname.includes("/.netlify/functions/api/") ? pathname.split("/.netlify/functions/api/")[1] : pathname.replace(/^\/api\/?/, "");
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: { ...headers, "Access-Control-Allow-Methods": "GET,PUT,POST,OPTIONS", "Access-Control-Allow-Headers": "Content-Type,Authorization" } });
  if (path === "login" && req.method === "POST") {
    const body = await readBody(req);
    const email = String(body?.email || "").trim().toLowerCase();
    const password = String(body?.password || "");
    const adminEmail = String(process.env.PICHE_ADMIN_EMAIL || "").trim().toLowerCase();
    const adminPassword = String(process.env.PICHE_ADMIN_PASSWORD || "");
    if (!adminEmail || !adminPassword || !process.env.PICHE_TOKEN_SECRET) return response(503, { error: "Falta configurar PICHE_ADMIN_EMAIL, PICHE_ADMIN_PASSWORD y PICHE_TOKEN_SECRET en Netlify." });
    if (email !== adminEmail || password !== adminPassword) return response(401, { error: "Correo o contraseña incorrectos." });
    return response(200, { token: makeToken(email) });
  }
  if (path === "state" || path === "rev" || path === "backups" || path === "backup") {
    if (!validToken(req)) return response(401, { error: "Sesión no válida o vencida. Inicia sesión nuevamente." });
    const store = getStoreFn("piche-maintenance-data");
    try {
      if (path === "backups" && req.method === "GET") {
        const keys = await listBackups(store);
        return response(200, { backups: keys.reverse().map((key) => ({ key, savedAt: new Date(dateFromKey(key)).toISOString() })) });
      }
      if (path === "backup" && req.method === "GET") {
        const key = url.searchParams.get("key") || "";
        if (Number.isNaN(dateFromKey(key))) return response(400, { error: "Clave de copia no válida." });
        const state = await store.get(key, { type: "json" });
        return state ? response(200, { state }) : response(404, { error: "Copia no encontrada." });
      }
      if (path === "rev" && req.method === "GET") {
        // Solo la revisión (unos bytes): permite al panel detectar cambios sin descargar todo el estado.
        const state = await store.get("state", { type: "json" });
        return response(200, { rev: state?._updatedAt ?? null });
      }
      if (path === "state" && req.method === "GET") {
        const state = await store.get("state", { type: "json" });
        return response(200, { state: state || null, rev: state?._updatedAt ?? null });
      }
      if (path === "state" && req.method === "PUT") {
        const body = await readBody(req);
        const state = body?.state || body;
        if (!validState(state)) return response(400, { error: "El formato de los datos no es válido." });
        const current = await store.get("state", { type: "json" });
        const currentRev = current?._updatedAt ?? null;
        // baseRev ausente = cliente antiguo: se permite, pero igual se respalda.
        if (body && Object.prototype.hasOwnProperty.call(body, "baseRev") && (body.baseRev ?? null) !== currentRev) {
          return response(409, { error: "Otra sesión guardó cambios más recientes. Recarga para ver la última versión.", rev: currentRev });
        }
        await backupIfNeeded(store, current, state);
        const updatedAt = new Date().toISOString();
        const { _updatedAt, ...clean } = state;
        await store.setJSON("state", { ...clean, _updatedAt: updatedAt });
        return response(200, { ok: true, updatedAt, rev: updatedAt });
      }
    } catch (err) {
      console.error("Error de almacenamiento:", err);
      return response(500, { error: "Error al acceder al almacenamiento. No se modificaron los datos." });
    }
  }
  return response(404, { error: "Ruta no encontrada." });
};

export default createHandler(getStore);
