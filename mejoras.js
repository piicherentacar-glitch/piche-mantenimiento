/* PICHE · mejoras de uso, informes y modo sin conexión.
   Se carga ANTES de app.js; solo declara funciones y variables. No toca los datos guardados. */

/* ===== Modo solo consulta (sin conexión) ===== */
let readOnly = false;
const READONLY_ALLOWED = ['calendar-prev', 'calendar-next', 'vehicle-report', 'fleet-report', 'backup', 'export-maint-csv', 'export-all-csv', 'report-clear', 'veh-own', 'clear-maint-filter'];
function blockedOffline(action) {
  if (!readOnly || READONLY_ALLOWED.includes(action)) return false;
  notify('Sin conexión: esta pantalla es solo de consulta. Los cambios se habilitan al volver la red.', 'error');
  return true;
}
function tryOffline(err) {
  if (!(err instanceof TypeError) || !apiToken) return false;
  let cached = null;
  try { cached = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { /* sin copia */ }
  if (!cached || !Array.isArray(cached.vehicles) || !Array.isArray(cached.maintenance) || !Array.isArray(cached.types)) return false;
  readOnly = true;
  cloudReady = false;
  state = normalizeState(cached);
  showGate(false);
  setCloudStatus('Sin conexión: mostrando la última copia guardada en este equipo, solo para consulta. No se guardarán cambios hasta que vuelva la red.', true);
  render();
  return true;
}
window.addEventListener('online', () => { if (readOnly) location.reload(); });
document.addEventListener('change', (e) => {
  if (readOnly && e.target.id === 'restore') { e.stopImmediatePropagation(); e.target.value = ''; notify('Sin conexión: no se puede importar.', 'error'); }
}, true);

/* ===== Avisos y diálogos propios (reemplazan alert / confirm / prompt) ===== */
function notify(message, kind = 'info') {
  let box = document.querySelector('.snack-box');
  if (!box) { box = document.createElement('div'); box.className = 'snack-box'; document.body.append(box); }
  const el = document.createElement('div');
  el.className = 'snack snack-' + kind;
  el.setAttribute('role', kind === 'error' ? 'alert' : 'status');
  el.textContent = message;
  box.append(el);
  const ms = kind === 'error' ? 7000 : 4500;
  setTimeout(() => el.classList.add('snack-out'), ms);
  setTimeout(() => el.remove(), ms + 400);
}
function askDialog(buildBody, onReady) {
  return new Promise((resolve) => {
    const previous = document.activeElement;
    const wrap = document.createElement('div');
    wrap.className = 'modal-backdrop';
    wrap.setAttribute('role', 'alertdialog');
    wrap.setAttribute('aria-modal', 'true');
    wrap.innerHTML = '<div class="modal panel confirm-dialog">' + buildBody + '</div>';
    document.body.append(wrap);
    document.body.classList.add('modal-open');
    const finish = (value) => {
      wrap.remove();
      document.removeEventListener('keydown', onKey, true);
      if (!document.querySelector('.modal-backdrop')) document.body.classList.remove('modal-open');
      if (previous && previous.focus) previous.focus({ preventScroll: true });
      resolve(value);
    };
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); finish(null); } };
    document.addEventListener('keydown', onKey, true);
    wrap.addEventListener('mousedown', (e) => { if (e.target === wrap) finish(null); });
    onReady(wrap, finish);
  });
}
function askConfirm(message, opts = {}) {
  const ok = opts.ok || 'Aceptar', cancel = opts.cancel || 'Cancelar';
  return askDialog(
    '<div class="confirm-body"><p>' + esc(message) + '</p></div><div class="form-actions confirm-actions"><button type="button" class="light" data-no>' + esc(cancel) + '</button><button type="button" data-yes class="' + (opts.danger ? 'danger' : '') + '">' + esc(ok) + '</button></div>',
    (wrap, finish) => {
      wrap.querySelector('[data-yes]').onclick = () => finish(true);
      wrap.querySelector('[data-no]').onclick = () => finish(false);
      wrap.querySelector(opts.danger ? '[data-no]' : '[data-yes]').focus();
    }
  ).then((v) => v === true);
}
function askNumber(title, label, value) {
  return askDialog(
    '<form class="confirm-body"><h2>' + esc(title) + '</h2><div class="field"><label for="ask-number">' + esc(label) + '</label><input id="ask-number" type="number" min="0" required value="' + esc(value) + '"></div><div class="form-actions confirm-actions"><button type="button" class="light" data-no>Cancelar</button><button>Guardar</button></div></form>',
    (wrap, finish) => {
      const input = wrap.querySelector('input');
      wrap.querySelector('[data-no]').onclick = () => finish(null);
      wrap.querySelector('form').onsubmit = (e) => { e.preventDefault(); finish(input.value); };
      input.focus(); input.select();
    }
  );
}

/* ===== Interfaz: tablas como tarjetas en móvil, filtros plegables, menú ===== */
let filtersOpen = false;
function labelTables() {
  document.querySelectorAll('.table-wrap table').forEach((table) => {
    const heads = [...table.querySelectorAll('thead th')].map((th) => th.textContent.trim());
    table.querySelectorAll('tbody tr').forEach((tr) => {
      [...tr.children].forEach((td, i) => { if (!td.hasAttribute('colspan') && heads[i] && td.getAttribute('data-label') !== heads[i]) td.setAttribute('data-label', heads[i]); });
    });
  });
}
function enhanceFilters() {
  document.querySelectorAll('.filter-bar').forEach((bar) => {
    bar.classList.toggle('open', filtersOpen);
    if (bar.previousElementSibling && bar.previousElementSibling.classList.contains('filter-toggle')) return;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'filter-toggle small light';
    btn.setAttribute('aria-expanded', String(filtersOpen));
    btn.textContent = filtersOpen ? 'Ocultar filtros' : 'Mostrar filtros';
    bar.before(btn);
  });
}
document.addEventListener('click', (e) => {
  const t = e.target.closest('.filter-toggle');
  if (!t) return;
  filtersOpen = !filtersOpen;
  document.querySelectorAll('.filter-bar').forEach((b) => b.classList.toggle('open', filtersOpen));
  document.querySelectorAll('.filter-toggle').forEach((b) => { b.setAttribute('aria-expanded', String(filtersOpen)); b.textContent = filtersOpen ? 'Ocultar filtros' : 'Mostrar filtros'; });
});
let enhanceTimer = null, lastActiveNav = null;
function enhanceUI() {
  clearTimeout(enhanceTimer);
  enhanceTimer = setTimeout(() => {
    labelTables();
    enhanceFilters();
    const nav = document.querySelector('nav'), active = nav && nav.querySelector('button.active');
    if (active && active !== lastActiveNav && nav.scrollWidth > nav.clientWidth) nav.scrollLeft = active.offsetLeft - (nav.clientWidth - active.offsetWidth) / 2;
    lastActiveNav = active;
  }, 0);
}
new MutationObserver(enhanceUI).observe(document.documentElement, { childList: true, subtree: true });

/* ===== Fechas y CSV ===== */
function addDaysISO(iso, days) {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m || !Number.isFinite(Number(days))) return '';
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3] + Number(days)));
  return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0') + '-' + String(d.getUTCDate()).padStart(2, '0');
}
function csvCell(v) {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // evita fórmulas al abrir en Excel
  return '"' + s.replace(/"/g, '""') + '"';
}
function maintCsv(rows) {
  const head = ['Fecha', 'Placa', 'Vehículo', 'Servicio', 'Descripción', 'Km', 'Responsable', 'Taller', 'Costo', 'Próxima fecha', 'Próximo km', 'Estado', 'Observaciones'];
  const lines = rows.map((m) => {
    const v = vehicle(m.vehicleId);
    return [normalizeDateYear(m.date || ''), v?.plate || '', v ? v.brand + ' ' + v.model : 'Vehículo eliminado', type(m.typeId)?.name || '', m.description || '', m.km ?? '', m.person || '', m.shop || '', Number(m.cost || 0).toFixed(2), normalizeDateYear(m.nextDate || ''), m.nextKm ?? '', maintStatus(m), m.notes || ''];
  });
  return '﻿' + [head, ...lines].map((r) => r.map(csvCell).join(';')).join('\r\n');
}
function downloadText(text, filename, mime) {
  const blob = new Blob([text], { type: mime }), a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = filename; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
function exportMaintCsv() { const rows = filteredMaint(); downloadText(maintCsv(rows), 'mantenimientos-' + today() + '.csv', 'text/csv;charset=utf-8'); notify(rows.length + ' registros exportados.', 'ok'); }
function exportAllCsv() { const rows = reportRows(null); downloadText(maintCsv(rows), 'historial-mantenimientos-' + today() + '.csv', 'text/csv;charset=utf-8'); notify(rows.length + ' registros exportados.', 'ok'); }

/* ===== Informes: filtros y resumen de costos ===== */
let reportFilter = { from: '', to: '', vehicle: '', type: '' };
function reportRows(v) {
  const f = reportFilter;
  return state.maintenance.filter((m) => {
    if (v && m.vehicleId !== v.id) return false;
    if (!v && f.vehicle && Number(m.vehicleId) !== Number(f.vehicle)) return false;
    if (f.type && Number(m.typeId) !== Number(f.type)) return false;
    const d = normalizeDateYear(m.date || '');
    if (f.from && d < f.from) return false;
    if (f.to && d > f.to) return false;
    return true;
  });
}
function reportFilterText() {
  const f = reportFilter, parts = [];
  if (f.from) parts.push('desde ' + date(f.from));
  if (f.to) parts.push('hasta ' + date(f.to));
  if (f.vehicle) parts.push('vehículo ' + vehName(vehicle(f.vehicle)));
  if (f.type) parts.push('servicio ' + (type(f.type)?.name || ''));
  return parts.length ? '<p><b>Filtros aplicados:</b> ' + esc(parts.join(' · ')) + '</p>' : '';
}
function costBy(rows, keyFn, labelFn) {
  const map = new Map();
  rows.forEach((m) => { const k = keyFn(m); const cur = map.get(k) || { n: 0, cost: 0 }; cur.n++; cur.cost += Number(m.cost) || 0; map.set(k, cur); });
  return [...map.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1)).map(([k, x]) => ({ label: labelFn(k), n: x.n, cost: x.cost }));
}
function costTable(title, rows, firstHead) {
  if (!rows.length) return '';
  return '<h3>' + esc(title) + '</h3><div class="table-wrap"><table><thead><tr><th>' + esc(firstHead) + '</th><th>Servicios</th><th>Costo</th></tr></thead><tbody>' +
    rows.map((r) => '<tr><td>' + esc(r.label) + '</td><td>' + r.n + '</td><td>' + money(r.cost) + '</td></tr>').join('') + '</tbody></table></div>';
}
function reportSummary() {
  const rows = reportRows(null), total = rows.reduce((s, m) => s + (Number(m.cost) || 0), 0);
  if (!rows.length) return '<div class="empty">Ningún mantenimiento coincide con los filtros.</div>';
  const byMonth = costBy(rows, (m) => normalizeDateYear(m.date || '').slice(0, 7), (k) => (k ? k.slice(5) + '/' + k.slice(0, 4) : 'Sin fecha'));
  const byVeh = costBy(rows, (m) => m.vehicleId, (k) => vehName(vehicle(k)));
  return '<p class="filter-count">Mostrando <strong>' + rows.length + '</strong> de ' + state.maintenance.length + ' mantenimientos · Costo total: <strong>' + money(total) + '</strong></p>' + costTable('Costo por mes', byMonth, 'Mes') + costTable('Costo por vehículo', byVeh.sort((a, b) => b.cost - a.cost), 'Vehículo');
}
function reportFilterPanel() {
  const f = reportFilter;
  return '<div class="filter-bar"><div class="field"><label for="rf-from">Desde</label><input id="rf-from" type="date" data-rfilter="from" value="' + esc(f.from) + '"></div>' +
    '<div class="field"><label for="rf-to">Hasta</label><input id="rf-to" type="date" data-rfilter="to" value="' + esc(f.to) + '"></div>' +
    '<div class="field"><label for="rf-veh">Vehículo</label><select id="rf-veh" data-rfilter="vehicle"><option value="">Todos</option>' + state.vehicles.map((v) => '<option value="' + v.id + '"' + (String(f.vehicle) === String(v.id) ? ' selected' : '') + '>' + esc(vehName(v)) + '</option>').join('') + '</select></div>' +
    '<div class="field"><label for="rf-type">Servicio</label><select id="rf-type" data-rfilter="type"><option value="">Todos</option>' + state.types.map((t) => '<option value="' + t.id + '"' + (String(f.type) === String(t.id) ? ' selected' : '') + '>' + esc(t.name) + '</option>').join('') + '</select></div>' +
    '<button type="button" class="small light" data-action="report-clear">Limpiar filtros</button></div>';
}
function costSummaryHtml(rows) {
  const byVeh = costBy(rows, (m) => m.vehicleId, (k) => vehName(vehicle(k))).sort((a, b) => b.cost - a.cost);
  return byVeh.length ? '<h2>Costo por vehículo</h2><table><thead><tr><th>Vehículo</th><th>Servicios</th><th>Costo</th></tr></thead><tbody>' + byVeh.map((r) => '<tr><td>' + esc(r.label) + '</td><td>' + r.n + '</td><td>' + money(r.cost) + '</td></tr>').join('') + '</tbody></table>' : '';
}

/* ===== Completar un servicio y programar el siguiente ===== */
async function confirmComplete(id) {
  const m = state.maintenance.find((x) => Number(x.id) === Number(id));
  if (!m) { completeMaint(id); return; }
  const ok = await askConfirm('¿Quieres completar este mantenimiento?\n\nVehículo: ' + vehName(vehicle(m.vehicleId)) + '\nServicio: ' + (type(m.typeId)?.name || 'Mantenimiento'), { ok: 'Sí, completar', cancel: 'No' });
  if (ok) completeMaint(id);
}
function completeMaint(id) {
  const old = state.maintenance.find((m) => Number(m.id) === Number(id));
  if (!old) { notify('No se encontró el mantenimiento.', 'error'); return; }
  const v = vehicle(old.vehicleId), t = type(old.typeId), km0 = Number(v?.km) || 0;
  const hasInterval = (Number(t?.intervalDays) || 0) > 0 || (Number(t?.intervalKm) || 0) > 0;
  const wrap = modal('Completar servicio y programar el siguiente',
    '<form><p class="muted">' + esc(vehName(v)) + ' · ' + esc(t?.name || 'Servicio') + '. El servicio actual se marcará como <b>Finalizado</b> y se registrará el servicio realizado.</p><div class="grid">' +
    '<div class="field"><label>Fecha en que se realizó</label><input type="date" name="date" value="' + today() + '" required></div>' +
    '<div class="field"><label>Kilometraje actual</label><input type="number" name="km" min="0" value="' + km0 + '" required></div>' +
    '<div class="field"><label>Responsable</label><input name="person" required value="' + esc(old.person || '') + '"></div>' +
    '<div class="field"><label>Taller / proveedor</label><input name="shop" value="' + esc(old.shop || '') + '"></div>' +
    '<div class="field"><label>Costo ($)</label><input type="number" name="cost" min="0" step="0.01" value="0"></div>' +
    '<div class="field full"><label>Descripción</label><textarea name="description"></textarea></div>' +
    '<label class="check full"><input type="checkbox" name="schedule" checked> Programar el siguiente servicio' + (hasInterval ? ' (sugerido según el intervalo de ' + esc(t?.name || 'este servicio') + ')' : '') + '</label>' +
    '<div class="field"><label>Próxima fecha de servicio</label><input type="date" name="nextDate"></div>' +
    '<div class="field"><label>Próximo kilometraje</label><input type="number" name="nextKm" min="0"></div>' +
    '</div><div class="form-actions"><button>Guardar y completar</button></div></form>',
    async (d) => {
      const km = Number(d.km), car = vehicle(old.vehicleId);
      if (!car) { notify('No se encontró el vehículo.', 'error'); return false; }
      const schedule = d.schedule === 'on';
      if (schedule && !d.nextDate && d.nextKm === '') { notify('Indica la próxima fecha o el próximo kilometraje, o desmarca «Programar el siguiente servicio».', 'error'); return false; }
      if (km < (car.km || 0) && !(await askConfirm('El kilometraje es menor al actual (' + Number(car.km).toLocaleString() + ' km). ¿Guardar de todos modos?', { ok: 'Guardar' }))) return false;
      old.status = 'Finalizado';
      state.maintenance.push({
        id: state.nextMaintId++, vehicleId: old.vehicleId, typeId: old.typeId, date: normalizeDateYear(d.date), km,
        person: d.person.trim(), shop: (d.shop || '').trim(), cost: Number(d.cost) || 0,
        nextDate: schedule ? normalizeDateYear(d.nextDate || '') : '', nextKm: schedule && d.nextKm !== '' ? Number(d.nextKm) : null,
        status: schedule ? 'Programado' : 'Finalizado', description: d.description || '', notes: ''
      });
      car.km = Math.max(Number(car.km) || 0, km);
      notify(schedule ? 'Servicio completado y siguiente programado.' : 'Servicio completado.', 'ok');
    });
  const form = wrap.querySelector('form'); let touched = false;
  const suggest = () => {
    if (touched) return;
    const date = form.date.value, km = Number(form.km.value);
    if ((Number(t?.intervalDays) || 0) > 0 && date) form.nextDate.value = addDaysISO(date, Number(t.intervalDays));
    if ((Number(t?.intervalKm) || 0) > 0 && Number.isFinite(km)) form.nextKm.value = km + Number(t.intervalKm);
  };
  form.nextDate.addEventListener('input', () => { touched = true; });
  form.nextKm.addEventListener('input', () => { touched = true; });
  form.date.addEventListener('input', suggest);
  form.km.addEventListener('input', suggest);
  suggest();
}
