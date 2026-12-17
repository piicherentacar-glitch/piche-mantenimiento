/* PICHE · Métricas de flota (cálculo puro, sin DOM, sin tocar los datos).
   fleetMetrics(state, rows, now) -> { fleet, units }
   - state: el estado de la aplicación (vehicles, types, maintenance, odometer)
   - rows:  los mantenimientos a analizar (ya filtrados por fecha/vehículo/servicio)
   - now:   fecha de hoy en formato AAAA-MM-DD */
(function (root) {
  const DAY = 86400000;
  const iso = (s) => {
    if (typeof s !== 'string') return '';
    const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return '';
    const y = Number(m[1]);
    return (y >= 0 && y < 100 ? String(2000 + y) : m[1]) + '-' + m[2] + '-' + m[3];
  };
  const ms = (s) => { const d = iso(s); return d ? Date.parse(d + 'T00:00:00Z') : NaN; };
  const diffDays = (a, b) => Math.round((ms(a) - ms(b)) / DAY);
  const num = (n) => (Number.isFinite(Number(n)) ? Number(n) : 0);
  const monthKey = (d) => iso(d).slice(0, 7);
  const addMonths = (key, n) => { const [y, m] = key.split('-').map(Number); const t = y * 12 + (m - 1) + n; return Math.floor(t / 12) + '-' + String((t % 12) + 1).padStart(2, '0'); };

  // Estado de un mantenimiento abierto respecto a hoy (misma lógica de alertas de la app)
  function openStatus(m, v, type, now) {
    if (m.status === 'Finalizado') return null;
    let level = null;
    const bump = (l) => { if (!level || l === 'vencido') level = l; };
    if (m.nextDate && iso(m.nextDate)) {
      const days = diffDays(m.nextDate, now);
      if (days < 0) bump('vencido');
      else if (days <= (num(type?.alertDays) || 15)) bump('proximo');
    }
    if (m.nextKm !== null && m.nextKm !== undefined && m.nextKm !== '' && num(m.nextKm) > 0 && v && num(v.km) > 0) {
      const left = num(m.nextKm) - num(v.km);
      if (left < 0) bump('vencido');
      else if (left <= (num(type?.alertKm) || 500)) bump('proximo');
    }
    return level;
  }

  function fleetMetrics(state, rows, now) {
    const vehicles = state.vehicles || [], types = state.types || [];
    const typeById = new Map(types.map((t) => [Number(t.id), t]));
    const allByVeh = new Map();
    (state.maintenance || []).forEach((m) => { const k = Number(m.vehicleId); if (!allByVeh.has(k)) allByVeh.set(k, []); allByVeh.get(k).push(m); });
    const rowsByVeh = new Map();
    rows.forEach((m) => { const k = Number(m.vehicleId); if (!rowsByVeh.has(k)) rowsByVeh.set(k, []); rowsByVeh.get(k).push(m); });
    const odoByVeh = new Map();
    (state.odometer || []).forEach((o) => { const k = Number(o.vehicleId); if (!odoByVeh.has(k)) odoByVeh.set(k, []); odoByVeh.get(k).push(o); });
    const yearAgo = new Date(ms(now) - 365 * DAY).toISOString().slice(0, 10);

    const units = vehicles.map((v) => {
      const mine = (rowsByVeh.get(Number(v.id)) || []).slice().sort((a, b) => iso(a.date).localeCompare(iso(b.date)));
      const everything = allByVeh.get(Number(v.id)) || [];   // el estado es de HOY, no depende del filtro
      const total = mine.reduce((s, m) => s + num(m.cost), 0);
      const cost12m = mine.filter((m) => iso(m.date) >= yearAgo).reduce((s, m) => s + num(m.cost), 0);
      const dates = mine.map((m) => iso(m.date)).filter(Boolean);
      const gaps = []; for (let i = 1; i < dates.length; i++) { const g = diffDays(dates[i], dates[i - 1]); if (g > 0) gaps.push(g); }
      const last = mine.length ? mine[mine.length - 1] : null;
      const lastDate = last ? iso(last.date) : '';
      const kms = [num(v.km), ...mine.map((m) => num(m.km)), ...(odoByVeh.get(Number(v.id)) || []).map((o) => num(o.km))].filter((k) => k > 0);
      const span = kms.length ? Math.max(...kms) - Math.min(...kms) : 0;
      let level = null, nextDue = null;
      everything.forEach((m) => {
        const l = openStatus(m, v, typeById.get(Number(m.typeId)), now);
        if (l) { if (!level || l === 'vencido') level = l; }
        if (m.status !== 'Finalizado' && iso(m.nextDate) && (!nextDue || iso(m.nextDate) < nextDue.date)) nextDue = { date: iso(m.nextDate), type: typeById.get(Number(m.typeId))?.name || '', km: m.nextKm ? num(m.nextKm) : null };
      });
      const byType = new Map();
      mine.forEach((m) => { const k = Number(m.typeId); const c = byType.get(k) || { name: typeById.get(k)?.name || 'Otro', n: 0, cost: 0 }; c.n++; c.cost += num(m.cost); byType.set(k, c); });
      const status = everything.length === 0 ? 'sin-servicio' : (level || 'al-dia');
      return {
        id: v.id, label: (v.plate || '') + ' · ' + [v.brand, v.model].filter(Boolean).join(' '), plate: v.plate || '', year: v.year, km: num(v.km), external: v.ownership === 'Externo',
        services: mine.length, total, cost12m, avgCost: mine.length ? total / mine.length : 0,
        lastDate, daysSince: lastDate ? diffDays(now, lastDate) : null, lastKm: last ? num(last.km) : null,
        kmSinceLast: last && num(last.km) > 0 && num(v.km) > 0 ? Math.max(0, num(v.km) - num(last.km)) : null,
        avgIntervalDays: gaps.length ? Math.round(gaps.reduce((s, g) => s + g, 0) / gaps.length) : null,
        costPerKm: span > 0 && total > 0 ? total / span : null, status, nextDue,
        byType: [...byType.values()].sort((a, b) => b.cost - a.cost),
      };
    });

    // Serie mensual: los últimos 12 meses (o el rango filtrado si es más corto/largo hasta 24)
    const dated = rows.map((m) => monthKey(m.date)).filter(Boolean).sort();
    const lastDated = dated.length ? dated[dated.length - 1] : '';
    const endKey = lastDated > monthKey(now) && lastDated <= addMonths(monthKey(now), 12) ? lastDated : monthKey(now);
    let startKey = addMonths(endKey, -11);
    if (dated.length && dated[0] < startKey) startKey = dated[0] < addMonths(endKey, -23) ? addMonths(endKey, -23) : dated[0];
    const months = []; for (let k = startKey; k <= endKey; k = addMonths(k, 1)) months.push({ key: k, cost: 0, n: 0 });
    const monthIdx = new Map(months.map((m, i) => [m.key, i]));
    rows.forEach((m) => { const i = monthIdx.get(monthKey(m.date)); if (i !== undefined) { months[i].cost += num(m.cost); months[i].n++; } });

    const typeAgg = new Map();
    rows.forEach((m) => { const k = Number(m.typeId); const c = typeAgg.get(k) || { id: k, name: typeById.get(k)?.name || 'Otro', n: 0, cost: 0 }; c.n++; c.cost += num(m.cost); typeAgg.set(k, c); });

    const total = rows.reduce((s, m) => s + num(m.cost), 0);
    const count = (st) => units.filter((u) => u.status === st).length;
    const withHistory = units.length - count('sin-servicio');
    const last3 = months.slice(-3).reduce((s, m) => s + m.cost, 0), prev3 = months.slice(-6, -3).reduce((s, m) => s + m.cost, 0);
    const horizon = (n) => (state.maintenance || []).filter((m) => m.status !== 'Finalizado' && iso(m.nextDate) && diffDays(m.nextDate, now) >= 0 && diffDays(m.nextDate, now) <= n).length;

    return {
      units,
      fleet: {
        vehicles: units.length, services: rows.length, total,
        avgPerService: rows.length ? total / rows.length : 0,
        avgPerVehicle: units.length ? total / units.length : 0,
        overdue: count('vencido'), soon: count('proximo'), ok: count('al-dia'), none: count('sin-servicio'),
        compliance: withHistory ? Math.round((count('al-dia') / withHistory) * 100) : null,
        upcoming30: horizon(30), upcoming60: horizon(60), upcoming90: horizon(90),
        trendPct: prev3 > 0 ? Math.round(((last3 - prev3) / prev3) * 100) : null, last3, prev3,
        months, byType: [...typeAgg.values()].sort((a, b) => b.cost - a.cost),
        idle: units.filter((u) => u.status !== 'sin-servicio' && u.daysSince !== null && u.daysSince > 180).length,
      },
    };
  }

  root.fleetMetrics = fleetMetrics;
  if (typeof module !== 'undefined' && module.exports) module.exports = { fleetMetrics };
})(typeof window !== 'undefined' ? window : globalThis);
