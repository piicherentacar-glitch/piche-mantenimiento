import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
const ctx = {}; vm.createContext(ctx);
vm.runInContext(fs.readFileSync(new URL("../metricas.js", import.meta.url), "utf8"), ctx);
const { fleetMetrics } = ctx;

const NOW = "2026-12-15";
const base = () => ({
  vehicles: [{ id: 1, plate: "A1", brand: "Kia", model: "Picanto", km: 20000 }, { id: 2, plate: "B2", brand: "Kia", model: "Rio", km: 5000 }, { id: 3, plate: "C3", brand: "Hyundai", model: "i10", km: 0 }],
  types: [{ id: 1, name: "Aceite", alertDays: 15, alertKm: 500 }, { id: 2, name: "Frenos", alertDays: 15, alertKm: 500 }],
  odometer: [{ vehicleId: 1, km: 10000 }],
  maintenance: [
    { id: 1, vehicleId: 1, typeId: 1, date: "2026-01-10", km: 10000, cost: 50, status: "Finalizado", nextDate: "2026-07-10", nextKm: 20000 },
    { id: 2, vehicleId: 1, typeId: 1, date: "2026-07-10", km: 19800, cost: 70, status: "Programado", nextDate: "2027-02-10", nextKm: 20200 },
    { id: 3, vehicleId: 1, typeId: 2, date: "2026-11-01", km: 19900, cost: 130, status: "Finalizado", nextDate: "", nextKm: null },
    { id: 4, vehicleId: 2, typeId: 1, date: "2026-12-01", km: 4900, cost: 40, status: "Programado", nextDate: "2026-12-20", nextKm: 15000 },
  ],
});
const run = (s = base(), rows = s.maintenance) => fleetMetrics(s, rows, NOW);

test("costos, conteos y promedios por unidad", () => {
  const u = run().units.find((x) => x.id === 1);
  assert.equal(u.services, 3);
  assert.equal(u.total, 250);
  assert.equal(Math.round(u.avgCost * 100) / 100, 83.33);
  assert.equal(u.lastDate, "2026-11-01");
  assert.equal(u.daysSince, 44);
  assert.equal(u.kmSinceLast, 100);
  assert.equal(u.cost12m, 250);
});

test("intervalo medio entre servicios y costo por km", () => {
  const u = run().units.find((x) => x.id === 1);
  assert.equal(u.avgIntervalDays, Math.round((181 + 114) / 2));
  assert.equal(u.costPerKm, 250 / (20000 - 10000));
});

test("estado: próximo por km o fecha, vencido, sin servicio", () => {
  const { units } = run();
  assert.equal(units.find((x) => x.id === 1).status, "proximo");   // faltan 200 km (umbral 500)
  assert.equal(units.find((x) => x.id === 2).status, "proximo");   // faltan 5 días
  assert.equal(units.find((x) => x.id === 3).status, "sin-servicio");
  const s = base(); s.vehicles[0].km = 20300;                       // excede el km programado
  assert.equal(run(s).units.find((x) => x.id === 1).status, "vencido");
  const s2 = base(); s2.maintenance[3].nextDate = "2026-12-10";     // fecha vencida
  assert.equal(run(s2).units.find((x) => x.id === 2).status, "vencido");
});

test("los filtros cambian costos pero no el estado de hoy", () => {
  const s = base();
  const filtered = s.maintenance.filter((m) => m.typeId === 2);
  const r = fleetMetrics(s, filtered, NOW);
  assert.equal(r.fleet.total, 130);
  assert.equal(r.units.find((x) => x.id === 2).services, 0);
  assert.equal(r.units.find((x) => x.id === 2).status, "proximo");
});

test("serie mensual completa (12 meses con ceros) y mezcla por servicio", () => {
  const f = run().fleet;
  assert.equal(f.months.length, 12);
  assert.equal(f.months[f.months.length - 1].key, "2026-12");
  assert.equal(f.months.find((m) => m.key === "2026-12").cost, 40);
  assert.equal(f.months.find((m) => m.key === "2026-09").cost, 0);
  assert.equal(JSON.stringify(f.byType.map((t) => [t.name, t.cost])), JSON.stringify([["Aceite", 160], ["Frenos", 130]]));
});

test("próximos servicios por horizonte y cumplimiento", () => {
  const f = run().fleet;
  assert.equal(f.upcoming30, 1);          // solo el del 20/12; el del 10/02/2027 está a 57 días
  assert.equal(f.upcoming60, 2);
  assert.equal(f.none, 1);
});

test("datos vacíos o incompletos no rompen el cálculo", () => {
  const r = fleetMetrics({ vehicles: [], types: [], maintenance: [] }, [], NOW);
  assert.equal(r.fleet.total, 0);
  assert.equal(r.fleet.compliance, null);
  assert.equal(r.fleet.months.length, 12);
  const s = { vehicles: [{ id: 1, plate: "X" }], types: [], maintenance: [{ id: 1, vehicleId: 1, typeId: 9, date: "", km: "abc", cost: null, status: "Programado" }] };
  const r2 = fleetMetrics(s, s.maintenance, NOW);
  assert.equal(r2.units[0].total, 0);
  assert.equal(r2.units[0].services, 1);
});

test("años de 2 dígitos se interpretan como 20xx igual que la app", () => {
  const s = base(); s.maintenance[3].date = "0026-12-01";
  assert.equal(run(s).fleet.months.find((m) => m.key === "2026-12").cost, 40);
});
