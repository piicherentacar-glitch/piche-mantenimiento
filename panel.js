/* PICHE · Panel de informes: indicadores, gráficos interactivos, detalle por unidad,
   actualización en vivo y bloque de indicadores para el PDF.
   Solo LEE los datos (state); no modifica nada. Se carga antes de app.js. */

const DC = { red: '#E30613', ink: '#1b1c1e', gray: '#6b7078', grid: '#e3e4e6', ok: '#176c37', soon: '#b26a00', bad: '#a00000', none: '#8a8f98' };
const DSTATUS = {
  'vencido': { label: 'Vencido', icon: '⚠', color: DC.bad, cls: 'status-overdue', rank: 0 },
  'proximo': { label: 'Próximo', icon: '◷', color: DC.soon, cls: 'status-programmed', rank: 1 },
  'al-dia': { label: 'Al día', icon: '✓', color: DC.ok, cls: 'status-finalized', rank: 2 },
  'sin-servicio': { label: 'Sin servicios', icon: '–', color: DC.none, cls: 'status-none', rank: 3 },
};
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
let dashUi = { sort: 'total', status: '', q: '' };

const fmtK = (n) => (n >= 10000 ? '$' + Math.round(n / 1000) + 'k' : n >= 1000 ? '$' + (n / 1000).toFixed(1) + 'k' : '$' + Math.round(n));
const monthLabel = (key, long) => { const [y, m] = key.split('-'); return MESES[Number(m) - 1] + (long ? ' ' + y : " '" + y.slice(2)); };
const pctOf = (a, b) => (b > 0 ? Math.round((a / b) * 100) : 0);
const daysTxt = (d) => (d === null || d === undefined ? '—' : d < 0 ? 'fecha futura' : d === 0 ? 'hoy' : d === 1 ? 'hace 1 día' : d < 60 ? 'hace ' + d + ' días' : 'hace ' + Math.round(d / 30) + ' meses');

function dashData() {
  const rows = reportRows(null);
  const r = fleetMetrics(state, rows, today());
  r.units.forEach((u) => { u.external = typeof ownership === 'function' && ownership(vehicle(u.id)) === 'Externo'; });
  return { rows, ...r };
}

/* ---------- Gráficos ---------- */
function monthBarsSvg(months, opt = {}) {
  const W = 640, H = opt.h || 230, pl = 46, pr = 8, pt = 22, pb = 30, n = months.length || 1;
  const max = Math.max(1, ...months.map((m) => m.cost));
  const mag = Math.pow(10, Math.floor(Math.log10(max))), top = Math.ceil(max / mag * 2) / 2 * mag || 1;
  const iw = W - pl - pr, ih = H - pt - pb, bw = iw / n, y = (v) => pt + ih - (v / top) * ih;
  let g = '';
  for (let i = 0; i <= 4; i++) { const v = (top / 4) * i, yy = y(v); g += `<line x1="${pl}" x2="${W - pr}" y1="${yy}" y2="${yy}" stroke="${DC.grid}"/><text x="${pl - 6}" y="${yy + 4}" text-anchor="end" font-size="11" fill="${DC.gray}">${fmtK(v)}</text>`; }
  const every = n > 14 ? 2 : 1;
  months.forEach((m, i) => {
    const x = pl + i * bw, h = (m.cost / top) * ih, sel = opt.selected === m.key;
    const label = `${monthLabel(m.key, true)}: ${money(m.cost)} en ${m.n} servicio(s)`;
    const bar = `<rect x="${x + bw * 0.19}" y="${y(m.cost)}" width="${bw * 0.62}" height="${Math.max(h, m.cost > 0 ? 2 : 0)}" rx="3" fill="${sel ? DC.ink : DC.red}" class="dbar-rect"/>`;
    const val = m.cost > 0 && (opt.values || n <= 13) ? `<text x="${x + bw / 2}" y="${y(m.cost) - 5}" text-anchor="middle" font-size="10.5" font-weight="700" fill="${DC.ink}">${fmtK(m.cost)}</text>` : '';
    const xl = i % every === 0 ? `<text x="${x + bw / 2}" y="${H - 10}" text-anchor="middle" font-size="11" fill="${DC.gray}">${monthLabel(m.key)}</text>` : '';
    g += opt.interactive
      ? `<g class="dbar" tabindex="0" role="button" data-dash="month" data-key="${m.key}" aria-pressed="${sel}" aria-label="${esc(label)}"><title>${esc(label)}</title><rect x="${x}" y="${pt}" width="${bw}" height="${ih + 20}" fill="transparent"/>${bar}${val}${xl}</g>`
      : `<g>${bar}${val}${xl}</g>`;
  });
  return `<div class="chart-scroll"><svg viewBox="0 0 ${W} ${H}" class="chart-svg" role="img" aria-label="Costo de mantenimiento por mes">${g}</svg></div>`;
}

function donutSvg(f) {
  const parts = ['vencido', 'proximo', 'al-dia', 'sin-servicio'].map((k) => ({ k, n: f[{ 'vencido': 'overdue', 'proximo': 'soon', 'al-dia': 'ok', 'sin-servicio': 'none' }[k]] }));
  const total = parts.reduce((s, p) => s + p.n, 0) || 1, R = 52, C = 2 * Math.PI * R;
  let off = 0, arcs = '';
  parts.filter((p) => p.n > 0).forEach((p) => { const len = (p.n / total) * C; arcs += `<circle cx="70" cy="70" r="${R}" fill="none" stroke="${DSTATUS[p.k].color}" stroke-width="20" stroke-dasharray="${len} ${C - len}" stroke-dashoffset="${-off}" transform="rotate(-90 70 70)"/>`; off += len; });
  if (!arcs) arcs = `<circle cx="70" cy="70" r="${R}" fill="none" stroke="${DC.grid}" stroke-width="20"/>`;
  return `<svg viewBox="0 0 140 140" class="donut-svg" role="img" aria-label="Estado de la flota">${arcs}<text x="70" y="68" text-anchor="middle" font-size="26" font-weight="800" fill="${DC.ink}">${f.vehicles}</text><text x="70" y="86" text-anchor="middle" font-size="10.5" fill="${DC.gray}">unidades</text></svg>`;
}

function hBars(items, opt = {}) {
  if (!items.length) return '<div class="empty">Sin datos para mostrar.</div>';
  const max = Math.max(1, ...items.map((i) => i.value));
  return '<ul class="hbars">' + items.map((i) => {
    const inner = `<span class="hb-label">${esc(i.label)}</span><span class="hb-track"><span class="hb-fill" style="width:${Math.max(2, (i.value / max) * 100)}%;background:${i.color || DC.red}"></span></span><span class="hb-val">${esc(i.text)}</span>`;
    return '<li>' + (opt.interactive ? `<button type="button" class="hbar${i.selected ? ' sel' : ''}" data-dash="${opt.kind}" data-key="${esc(i.key)}" aria-pressed="${!!i.selected}">${inner}</button>` : `<div class="hbar">${inner}</div>`) + '</li>';
  }).join('') + '</ul>';
}

/* ---------- Indicadores y hallazgos ---------- */
function kpi(label, value, sub, tone) { return `<div class="kpi ${tone || ''}"><span class="kpi-l">${esc(label)}</span><strong class="kpi-v">${value}</strong>${sub ? `<span class="kpi-s">${sub}</span>` : ''}</div>`; }
function trendTxt(f) { return f.trendPct === null ? 'sin base de comparación' : (f.trendPct > 0 ? '▲ +' : f.trendPct < 0 ? '▼ ' : '= ') + f.trendPct + '% vs. 3 meses previos'; }

function kpiBand(f) {
  return kpi('Costo total', money(f.total), trendTxt(f), f.trendPct > 0 ? 'warn' : '') +
    kpi('Servicios', f.services, 'Promedio ' + money(f.avgPerService) + ' c/u') +
    kpi('Costo por unidad', money(f.avgPerVehicle), f.vehicles + ' vehículos') +
    kpi('Cumplimiento', f.compliance === null ? '—' : f.compliance + '%', 'unidades al día', f.compliance !== null && f.compliance < 70 ? 'bad' : 'good') +
    kpi('Vencidos', f.overdue, f.soon + ' próximos a vencer', f.overdue ? 'bad' : 'good') +
    kpi('Próximos 30 días', f.upcoming30, f.upcoming60 + ' en 60 · ' + f.upcoming90 + ' en 90 días');
}

function insights(d) {
  const f = d.fleet, out = [], names = (list) => list.slice(0, 4).map((u) => u.plate).join(', ') + (list.length > 4 ? ' y ' + (list.length - 4) + ' más' : '');
  const over = d.units.filter((u) => u.status === 'vencido');
  if (over.length) out.push({ tone: 'bad', text: `<b>${over.length} unidad(es) con servicio vencido:</b> ${esc(names(over))}.` });
  else if (f.vehicles) out.push({ tone: 'good', text: '<b>Ninguna unidad con servicios vencidos.</b>' });
  const top = d.units.slice().sort((a, b) => b.total - a.total)[0];
  if (top && top.total > 0 && f.total > 0) out.push({ tone: '', text: `<b>Mayor gasto:</b> ${esc(top.plate)} con ${money(top.total)} (${pctOf(top.total, f.total)}% del total).` });
  if (f.byType[0] && f.total > 0) out.push({ tone: '', text: `<b>Servicio más costoso:</b> ${esc(f.byType[0].name)}, ${money(f.byType[0].cost)} en ${f.byType[0].n} servicio(s).` });
  if (f.trendPct !== null && Math.abs(f.trendPct) >= 10) out.push({ tone: f.trendPct > 0 ? 'warn' : 'good', text: `<b>El costo de los últimos 3 meses ${f.trendPct > 0 ? 'subió' : 'bajó'} ${Math.abs(f.trendPct)}%</b> (${money(f.last3)} contra ${money(f.prev3)}).` });
  const idle = d.units.filter((u) => u.status !== 'sin-servicio' && u.daysSince !== null && u.daysSince > 180);
  if (idle.length) out.push({ tone: 'warn', text: `<b>${idle.length} unidad(es) sin servicio hace más de 6 meses:</b> ${esc(names(idle))}.` });
  const none = d.units.filter((u) => u.status === 'sin-servicio');
  if (none.length) out.push({ tone: 'warn', text: `<b>${none.length} unidad(es) sin ningún servicio registrado:</b> ${esc(names(none))}.` });
  const nokm = d.units.filter((u) => !u.km);
  if (nokm.length) out.push({ tone: 'warn', text: `<b>${nokm.length} unidad(es) sin kilometraje actual</b> (${esc(names(nokm))}): sus alertas por kilometraje no pueden calcularse. Actualiza el km desde Vehículos.` });
  if (f.upcoming30) out.push({ tone: '', text: `<b>${f.upcoming30} servicio(s) programado(s) en los próximos 30 días.</b>` });
  return out;
}

/* ---------- Tabla por unidad ---------- */
const SORTS = {
  total: ['Costo total (mayor primero)', (a, b) => b.total - a.total],
  cost12m: ['Costo últimos 12 meses', (a, b) => b.cost12m - a.cost12m],
  services: ['Cantidad de servicios', (a, b) => b.services - a.services],
  avgCost: ['Costo promedio por servicio', (a, b) => b.avgCost - a.avgCost],
  status: ['Estado (vencidos primero)', (a, b) => DSTATUS[a.status].rank - DSTATUS[b.status].rank || b.total - a.total],
  daysSince: ['Más tiempo sin servicio', (a, b) => (b.daysSince ?? -1) - (a.daysSince ?? -1)],
  plate: ['Placa (A–Z)', (a, b) => a.plate.localeCompare(b.plate)],
};
function unitBadge(u) { const s = DSTATUS[u.status]; return `<span class="status-badge ${s.cls}">${s.icon} ${s.label.toUpperCase()}</span>`; }
function unitRows(d) {
  const q = dashUi.q.trim().toLowerCase();
  return d.units.filter((u) => (!dashUi.status || u.status === dashUi.status) && (!q || u.label.toLowerCase().includes(q))).sort(SORTS[dashUi.sort][1]);
}
function unitsTable(d) {
  const list = unitRows(d);
  const chips = ['', 'vencido', 'proximo', 'al-dia', 'sin-servicio'].map((k) => `<button type="button" class="chip${dashUi.status === k ? ' on' : ''}" data-dash="status" data-key="${k}" aria-pressed="${dashUi.status === k}">${k ? DSTATUS[k].icon + ' ' + DSTATUS[k].label : 'Todas'}</button>`).join('');
  const body = list.map((u) => `<tr><td><strong>${esc(u.label)}</strong>${u.external ? ' <span class="muted nowrap">(externo)</span>' : ''}</td><td>${unitBadge(u)}</td><td>${u.services}</td><td>${money(u.total)}${u.services ? '<br><span class="muted">prom. ' + money(u.avgCost) + '</span>' : ''}</td><td>${u.lastDate ? '<span class="nowrap">' + date(u.lastDate) + '</span><br><span class="muted">' + daysTxt(u.daysSince) + '</span>' : '—'}</td><td>${u.kmSinceLast === null ? '—' : u.kmSinceLast.toLocaleString() + ' km'}</td><td>${u.costPerKm === null ? '—' : '$' + u.costPerKm.toFixed(3) + '/km'}</td><td>${u.nextDue ? '<span class="nowrap">' + date(u.nextDue.date) + '</span><br><span class="muted">' + esc(u.nextDue.type) + '</span>' : '—'}</td><td><div class="toolbar"><button type="button" class="small" data-dash="unit" data-key="${u.id}">Detalle</button><button type="button" class="small light" data-action="vehicle-report" data-id="${u.id}">PDF</button></div></td></tr>`).join('');
  return `<div class="filter-bar unit-tools"><div class="field"><label for="du-q">Buscar unidad</label><input id="du-q" type="search" data-dash-in="q" placeholder="Placa, marca o modelo" value="${esc(dashUi.q)}"></div><div class="field"><label for="du-sort">Ordenar por</label><select id="du-sort" data-dash-in="sort">${Object.entries(SORTS).map(([k, v]) => `<option value="${k}"${dashUi.sort === k ? ' selected' : ''}>${v[0]}</option>`).join('')}</select></div></div><div class="chips" role="group" aria-label="Filtrar por estado">${chips}</div><p class="filter-count">Mostrando <strong>${list.length}</strong> de ${d.units.length} unidades</p><div class="table-wrap"><table><thead><tr><th>Unidad</th><th>Estado</th><th>Servicios</th><th>Costo total</th><th>Último servicio</th><th>Km desde el último</th><th>Costo por km</th><th>Próximo servicio</th><th>Acciones</th></tr></thead><tbody>${body || '<tr><td colspan="9">Ninguna unidad coincide.</td></tr>'}</tbody></table></div>`;
}

/* ---------- Página ---------- */
function dashBody() {
  const d = dashData(), f = d.fleet, sel = reportFilter;
  const first = sel.from && sel.from.slice(0, 7), selMonth = first && sel.from === first + '-01' && sel.to && sel.to.startsWith(first) ? first : '';
  const typeItems = f.byType.slice(0, 8).map((t) => ({ key: t.id, label: t.name, value: t.cost, text: money(t.cost) + ' · ' + t.n, selected: Number(sel.type) === t.id }));
  const topItems = d.units.filter((u) => u.total > 0).sort((a, b) => b.total - a.total).slice(0, 6).map((u) => ({ key: u.id, label: u.label, value: u.total, text: money(u.total), color: DC.ink }));
  const legend = ['vencido', 'proximo', 'al-dia', 'sin-servicio'].map((k) => { const n = f[{ 'vencido': 'overdue', 'proximo': 'soon', 'al-dia': 'ok', 'sin-servicio': 'none' }[k]]; return `<button type="button" class="legend-row${dashUi.status === k ? ' sel' : ''}" data-dash="status" data-key="${k}"><i style="background:${DSTATUS[k].color}"></i>${DSTATUS[k].icon} ${DSTATUS[k].label}<b>${n}</b></button>`; }).join('');
  const ins = insights(d);
  return `<div class="kpis">${kpiBand(f)}</div>
  ${ins.length ? `<div class="panel insights"><h2>Hallazgos de interés</h2><ul>${ins.map((i) => `<li class="ins ${i.tone}">${i.text}</li>`).join('')}</ul></div>` : ''}
  <div class="dash-grid">
    <div class="panel wide"><h2>Costo por mes</h2><p class="muted small-note">Toca un mes para filtrar todo el panel por ese mes.</p>${monthBarsSvg(f.months, { interactive: true, selected: selMonth })}</div>
    <div class="panel"><h2>Estado de la flota</h2><div class="donut-wrap">${donutSvg(f)}<div class="legend">${legend}</div></div></div>
    <div class="panel"><h2>Costo por tipo de servicio</h2><p class="muted small-note">Toca un servicio para filtrar.</p>${hBars(typeItems, { interactive: true, kind: 'type' })}</div>
    <div class="panel"><h2>Unidades con mayor gasto</h2><p class="muted small-note">Toca una unidad para ver su detalle.</p>${hBars(topItems, { interactive: true, kind: 'unit' })}</div>
  </div>
  <div class="panel"><h2>Indicadores por unidad</h2>${unitsTable(d)}</div>
  <details class="panel"><summary>Ver tablas de costo por mes y por vehículo</summary>${reportSummary()}</details>`;
}
function refreshDash() { const el = document.querySelector('#dash-body'); if (el) el.innerHTML = dashBody(); updateLive(); }

function downloadsPanel() {
  return `<div class="panel"><h2>Descargas</h2><p>Los informes PDF incluyen los indicadores, gráficos y el historial respetando los filtros de arriba. Usa la opción de impresión del navegador y elige <strong>Guardar como PDF</strong>.</p><div class="toolbar"><button data-action="fleet-report">Informe general de flota (PDF)</button><button class="secondary" data-action="export-all-csv">Exportar historial a CSV (Excel)</button><button class="secondary" data-action="backup">Exportar copia de seguridad JSON</button><label class="btn light" for="restore">Importar copia JSON</label><input id="restore" type="file" accept="application/json" hidden></div></div>`;
}
function dashboardPage() {
  setTimeout(updateLive, 0);
  return `<div class="dash-head"><h1>Informes y panel de flota</h1><div class="live"><span id="live-badge" class="live-badge" role="status"></span><button type="button" class="small light" data-dash="refresh">Actualizar ahora</button></div></div>
  <div class="panel"><h2>Filtros</h2><p class="muted small-note">Los filtros aplican a todo el panel, al PDF y a la exportación CSV.</p>${reportFilterPanel()}</div>
  <div id="dash-body">${dashBody()}</div>${downloadsPanel()}`;
}

/* ---------- Detalle de una unidad ---------- */
function openUnitDetail(id) {
  const v = vehicle(id); if (!v) return;
  const returnFocus = document.activeElement;
  const rows = reportRows(v).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  const d = fleetMetrics(state, rows, today()), u = d.units.find((x) => x.id === v.id), f = d.fleet;
  const types = u.byType.map((t) => ({ label: t.name, value: t.cost, text: money(t.cost) + ' · ' + t.n }));
  const wrap = document.createElement('div'); wrap.className = 'modal-backdrop';
  wrap.innerHTML = `<div class="modal panel unit-detail" role="dialog" aria-modal="true" aria-label="Detalle de ${esc(u.label)}"><div class="modal-head"><h2>${esc(u.label)} ${unitBadge(u)}</h2><button type="button" class="small light" data-close aria-label="Cerrar">✕</button></div>
  <div class="kpis compact">${kpi('Servicios', u.services, 'Prom. ' + (u.services ? money(u.avgCost) : '—'))}${kpi('Costo total', money(u.total), 'Últimos 12 m: ' + money(u.cost12m))}${kpi('Último servicio', u.lastDate ? date(u.lastDate) : '—', daysTxt(u.daysSince))}${kpi('Km actual', u.km ? u.km.toLocaleString() : '—', u.kmSinceLast === null ? '' : u.kmSinceLast.toLocaleString() + ' km desde el último')}${kpi('Cada cuántos días', u.avgIntervalDays === null ? '—' : u.avgIntervalDays + ' días', 'intervalo medio real')}${kpi('Costo por km', u.costPerKm === null ? '—' : '$' + u.costPerKm.toFixed(3), u.nextDue ? 'Próximo: ' + date(u.nextDue.date) : 'Sin próximo servicio')}</div>
  <h3>Costo por mes</h3>${monthBarsSvg(f.months, { h: 190 })}
  <h3>Por tipo de servicio</h3>${hBars(types)}
  <h3>Últimos servicios</h3><div class="table-wrap"><table><thead><tr><th>Fecha</th><th>Servicio</th><th>Km</th><th>Costo</th><th>Estado</th></tr></thead><tbody>${rows.slice(0, 8).map((m) => `<tr><td>${date(m.date)}</td><td>${esc(type(m.typeId)?.name || '')}</td><td>${Number(m.km || 0).toLocaleString()}</td><td>${money(m.cost)}</td><td>${statusBadge(m)}</td></tr>`).join('') || '<tr><td colspan="5">Sin servicios en el periodo filtrado.</td></tr>'}</tbody></table></div>
  <div class="form-actions"><button type="button" data-action="vehicle-report" data-id="${v.id}">Informe PDF de esta unidad</button><button type="button" class="light" data-close>Cerrar</button></div></div>`;
  const close = () => { document.removeEventListener('keydown', onKey); wrap.remove(); if (returnFocus && returnFocus.isConnected && returnFocus.focus) returnFocus.focus({ preventScroll: true }); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  wrap.addEventListener('click', (e) => { if (e.target === wrap || e.target.closest('[data-close]')) close(); });
  document.addEventListener('keydown', onKey);
  document.body.append(wrap);
  const first = wrap.querySelector('[data-close]'); if (first) first.focus();
}

/* ---------- Interacciones ---------- */
function setReportFilter(patch) {
  Object.assign(reportFilter, patch);
  [['rf-from', 'from'], ['rf-to', 'to'], ['rf-veh', 'vehicle'], ['rf-type', 'type']].forEach(([id, k]) => { const el = document.getElementById(id); if (el) el.value = reportFilter[k] || ''; });
  refreshDash();
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-dash]'); if (!b) return;
  const k = b.dataset.key;
  switch (b.dataset.dash) {
    case 'month': {
      const [y, m] = k.split('-').map(Number), last = new Date(y, m, 0).getDate(), from = k + '-01', to = k + '-' + String(last).padStart(2, '0');
      if (reportFilter.from === from && reportFilter.to === to) setReportFilter({ from: '', to: '' }); else setReportFilter({ from, to });
      break;
    }
    case 'type': setReportFilter({ type: String(reportFilter.type) === String(k) ? '' : k }); break;
    case 'unit': openUnitDetail(k); break;
    case 'status': dashUi.status = dashUi.status === k ? '' : k; refreshDash(); break;
    case 'refresh': liveCheck(true, true); break;
  }
});
document.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches && e.target.matches('g.dbar')) { e.preventDefault(); e.target.dispatchEvent(new MouseEvent('click', { bubbles: true })); } });
document.addEventListener('input', (e) => {
  const t = e.target; if (!t.dataset || !t.dataset.dashIn) return;
  dashUi[t.dataset.dashIn] = t.value;
  const body = document.querySelector('#dash-body'), pos = t.selectionStart, id = t.id;
  refreshDash();
  const again = document.getElementById(id); if (again && t.type === 'search') { again.focus(); try { again.setSelectionRange(pos, pos); } catch (_) {} }
});

/* ---------- Tiempo real: pregunta cada 20 s si otra sesión guardó cambios ---------- */
const live = { at: Date.now(), state: 'ok', pending: false, busy: false };
const LIVE_EVERY = 20000;
function updateLive() {
  const el = document.getElementById('live-badge'); if (!el) return;
  const s = Math.max(0, Math.round((Date.now() - live.at) / 1000)), age = s < 5 ? 'ahora mismo' : s < 60 ? 'hace ' + s + ' s' : 'hace ' + Math.round(s / 60) + ' min';
  let cls = 'live-ok', txt = '● En vivo · actualizado ' + age;
  if (typeof readOnly !== 'undefined' && readOnly) { cls = 'live-off'; txt = '○ Sin conexión · mostrando la última copia guardada'; }
  else if (live.state === 'offline') { cls = 'live-warn'; txt = '◌ Reintentando conexión…'; }
  else if (live.state === 'auth') { cls = 'live-warn'; txt = '◌ Sesión vencida: vuelve a iniciar sesión'; }
  else if (live.pending) { cls = 'live-warn'; txt = '● Hay cambios nuevos · se aplicarán al cerrar el formulario'; }
  el.className = 'live-badge ' + cls; el.textContent = txt;
}
async function liveCheck(force, manual) {
  if (live.busy || !apiToken || !cloudReady || readOnly) return;
  if (document.hidden && !force) return;
  live.busy = true;
  try {
    const r = await fetch('/api/rev', { headers: { Authorization: 'Bearer ' + apiToken } });
    if (r.status === 401) { live.state = 'auth'; return; }
    if (!r.ok) throw new Error('rev ' + r.status);
    const { rev } = await r.json();
    live.at = Date.now(); live.state = 'ok';
    if (rev && rev !== serverRev) await liveApply(rev); else if (manual) notify('Ya tienes los datos más recientes.', 'ok');
  } catch (e) { live.state = 'offline'; }
  finally { live.busy = false; updateLive(); }
}
function liveApply(rev) {
  // Se encadena con la cola de guardado: nunca se mezcla con un guardado en curso ni pisa cambios sin guardar.
  saveQueue = saveQueue.then(async () => {
    const blocked = () => dirty || document.querySelector('.modal-backdrop');
    if (blocked()) { live.pending = true; return; }
    const r = await fetch('/api/state', { headers: { Authorization: 'Bearer ' + apiToken } });
    if (!r.ok) return;
    const d = await r.json();
    if (!d.state || blocked()) { live.pending = true; return; }
    state = normalizeState(d.state); serverRev = d.rev ?? rev;
    localStorage.setItem(KEY, JSON.stringify(state)); live.pending = false;
    if (page === 'reports' && document.querySelector('#dash-body')) refreshDash(); else render();
    notify('Datos actualizados: otra sesión guardó cambios.', 'ok');
  }).catch(() => {});
  return saveQueue;
}
setInterval(() => { liveCheck(false); }, LIVE_EVERY);
setInterval(updateLive, 5000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) liveCheck(true); });
// al cerrar un formulario con cambios pendientes, aplicarlos sin esperar
new MutationObserver(() => { if (live.pending && !document.querySelector('.modal-backdrop')) liveCheck(true); }).observe(document.body, { childList: true });

/* ---------- Bloque de indicadores para el PDF ---------- */
function pdfDashboardHtml(v, rows) {
  const d = fleetMetrics(state, rows, today()), f = d.fleet;
  const style = `<style>.kpis{display:grid;grid-template-columns:repeat(6,1fr);gap:8px;margin:10px 0}.kpi{border:1px solid #ccc;border-top:3px solid #E30613;border-radius:6px;padding:8px}.kpi.bad{border-top-color:#a00000}.kpi.good{border-top-color:#176c37}.kpi-l{display:block;font-size:10px;text-transform:uppercase;color:#666;letter-spacing:.04em}.kpi-v{display:block;font-size:19px;margin:3px 0}.kpi-s{display:block;font-size:10.5px;color:#555}.cols{display:flex;gap:18px;align-items:flex-start}.cols>div{flex:1;min-width:0}.chart-svg{width:100%;height:auto}.hbars{list-style:none;padding:0;margin:0}.hbars li{margin:5px 0}.hbar{display:grid;grid-template-columns:34% 1fr auto;gap:8px;align-items:center;font-size:11px}.hb-track{background:#eee;height:11px;border-radius:6px;overflow:hidden;display:block}.hb-fill{display:block;height:100%}.hb-val{font-weight:700}.keep{break-inside:avoid;page-break-inside:avoid}*{-webkit-print-color-adjust:exact;print-color-adjust:exact}.st{font-weight:700}</style>`;
  const types = f.byType.slice(0, 8).map((t) => ({ label: t.name, value: t.cost, text: money(t.cost) + ' · ' + t.n }));
  let units = '';
  if (!v) {
    units = `<h2>Indicadores por unidad</h2><table class="keep"><thead><tr><th>Unidad</th><th>Estado</th><th>Servicios</th><th>Costo total</th><th>Últimos 12 m</th><th>Prom. servicio</th><th>Último servicio</th><th>Km desde el último</th><th>Costo/km</th></tr></thead><tbody>${d.units.slice().sort((a, b) => b.total - a.total).map((u) => `<tr><td>${esc(u.label)}</td><td class="st" style="color:${DSTATUS[u.status].color}">${DSTATUS[u.status].icon} ${DSTATUS[u.status].label}</td><td>${u.services}</td><td>${money(u.total)}</td><td>${money(u.cost12m)}</td><td>${u.services ? money(u.avgCost) : '—'}</td><td>${u.lastDate ? date(u.lastDate) + ' (' + daysTxt(u.daysSince) + ')' : '—'}</td><td>${u.kmSinceLast === null ? '—' : u.kmSinceLast.toLocaleString()}</td><td>${u.costPerKm === null ? '—' : '$' + u.costPerKm.toFixed(3)}</td></tr>`).join('')}</tbody></table>`;
  }
  const u = v ? d.units.find((x) => x.id === v.id) : null;
  const bandUnit = u ? kpi('Estado', `<span style="color:${DSTATUS[u.status].color}">${DSTATUS[u.status].icon} ${DSTATUS[u.status].label}</span>`, u.nextDue ? 'Próximo: ' + date(u.nextDue.date) : 'Sin próximo servicio', u.status === 'vencido' ? 'bad' : u.status === 'al-dia' ? 'good' : '') +
    kpi('Servicios', u.services, 'Prom. ' + (u.services ? money(u.avgCost) : '—')) + kpi('Costo total', money(u.total), 'Últimos 12 m: ' + money(u.cost12m)) +
    kpi('Último servicio', u.lastDate ? date(u.lastDate) : '—', daysTxt(u.daysSince)) + kpi('Km desde el último', u.kmSinceLast === null ? '—' : u.kmSinceLast.toLocaleString(), u.avgIntervalDays === null ? '' : 'Cada ' + u.avgIntervalDays + ' días en promedio') +
    kpi('Costo por km', u.costPerKm === null ? '—' : '$' + u.costPerKm.toFixed(3), 'según km recorrido registrado') : '';
  const band = v ? bandUnit : kpiBand(f);
  const ins = v ? '' : insights(d);
  return style + `<h2>Indicadores clave</h2><div class="kpis keep">${band}</div>` +
    (ins.length ? `<div class="keep"><h3>Hallazgos de interés</h3><ul style="margin:6px 0 0 18px;padding:0">${ins.map((i) => `<li style="margin:3px 0">${i.text}</li>`).join('')}</ul></div>` : '') +
    `<div class="cols keep"><div><h3>Costo por mes</h3>${monthBarsSvg(f.months, { h: 210, values: true })}</div><div><h3>Costo por tipo de servicio</h3>${hBars(types)}</div></div>` + units;
}
