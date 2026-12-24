/* PICHE · Efectos de interfaz: revelado al desplazar, texto, parallax, cinta, barra de avance,
   sección fija e interruptor «Animaciones». Solo presentación: no lee ni escribe datos guardados
   (la única preferencia es local, en este equipo). Se carga después de app.js. */
(() => {
  const root = document.documentElement, app = document.getElementById('app');
  if (!app) return;
  const KEY_FX = 'pichefx';
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const stored = () => { try { return localStorage.getItem(KEY_FX); } catch (_) { return null; } };
  let on = stored() ? stored() === '1' : !calm.matches;
  let lastPage = null, io = null, ticking = false;

  /* ----- interruptor ----- */
  const toggle = document.createElement('button');
  toggle.type = 'button'; toggle.className = 'fx-switch'; toggle.setAttribute('role', 'switch');
  toggle.innerHTML = '<span class="fx-knob" aria-hidden="true"></span><span>Animaciones</span>';
  const actions = document.querySelector('.topbar-actions'); if (actions) actions.prepend(toggle);
  const bar = document.createElement('div'); bar.className = 'fx-progress'; bar.setAttribute('aria-hidden', 'true'); document.body.append(bar);

  function setOn(v, save) {
    on = v; root.classList.toggle('fx', on); toggle.setAttribute('aria-checked', String(on));
    if (save) { try { localStorage.setItem(KEY_FX, on ? '1' : '0'); } catch (_) {} }
    if (!on) app.querySelectorAll('.fx-reveal').forEach((el) => el.classList.add('in'));
    onScroll();
  }
  toggle.addEventListener('click', () => setOn(!on, true));

  /* ----- portada del Resumen con parallax y cinta ----- */
  function hero() {
    const h1 = app.querySelector('h1');
    if (!h1 || app.querySelector('.fx-hero')) return;
    const box = document.createElement('div'); box.className = 'fx-hero';
    box.innerHTML = '<span class="fx-layer fx-l1" aria-hidden="true"></span><span class="fx-layer fx-l2" aria-hidden="true"></span><p class="fx-kicker">PICHE Rent a Car · Control de mantenimiento</p>';
    h1.before(box); box.append(h1);
    const items = [...app.querySelectorAll('.alert')].slice(0, 12).map((a) => {
      const c = a.cloneNode(true); c.querySelectorAll('button,.badge').forEach((x) => x.remove());
      return { text: c.textContent.trim(), bad: a.classList.contains('danger') };
    });
    if (!items.length) items.push({ text: 'Flota sin alertas pendientes', bad: false });
    const mq = document.createElement('div'); mq.className = 'fx-marquee';
    mq.setAttribute('aria-hidden', 'true'); // la misma información está en la lista de alertas
    const track = document.createElement('div'); track.className = 'fx-track';
    for (let copy = 0; copy < 2; copy++) items.forEach((it) => {
      const s = document.createElement('span'); s.className = 'fx-item' + (it.bad ? ' bad' : '') + (copy ? ' dup' : '');
      s.textContent = (it.bad ? '⚠ ' : '◷ ') + it.text; track.append(s);
    });
    track.style.setProperty('--fx-dur', Math.max(20, items.length * 7) + 's');
    mq.append(track); box.append(mq);
  }

  /* ----- sección fija: el estado de la flota cambia al desplazarse ----- */
  function pinned() {
    if (app.querySelector('.fx-pin') || typeof state === 'undefined' || typeof due !== 'function') return;
    const bad = new Set(), soon = new Set();
    state.maintenance.forEach((m) => due(m).forEach((d) => (d.bad ? bad : soon).add(Number(m.vehicleId))));
    bad.forEach((id) => soon.delete(id));
    const steps = [
      { n: bad.size, t: 'con servicio vencido', d: 'Atiéndelas primero: su fecha o kilometraje ya pasó.', c: 'fx-bad' },
      { n: soon.size, t: 'con servicio próximo', d: 'Programa el taller antes de que venzan.', c: 'fx-warn' },
      { n: Math.max(0, state.vehicles.length - bad.size - soon.size), t: 'sin alertas', d: 'Disponibles sin mantenimiento pendiente.', c: 'fx-ok' },
    ];
    const sec = document.createElement('section'); sec.className = 'fx-pin'; sec.setAttribute('aria-label', 'Estado de la flota');
    sec.innerHTML = '<div class="fx-pin-inner"><h2>Estado de la flota</h2><div class="fx-steps">' + steps.map((s, i) => `<div class="fx-step ${s.c}${i ? '' : ' active'}"><strong data-count="${s.n}">${s.n}</strong><span>unidad(es) ${s.t}</span><p>${s.d}</p></div>`).join('') + '</div><div class="fx-dots" aria-hidden="true"><i class="active"></i><i></i><i></i></div></div>';
    app.append(sec);
  }

  /* ----- revelado y texto: solo al entrar a una pantalla, no en cada guardado ----- */
  function splitText(h) {
    if (h.children.length || h.dataset.split) return;
    const words = h.textContent.trim().split(/\s+/); h.dataset.split = '1'; h.setAttribute('aria-label', words.join(' '));
    h.textContent = '';
    words.forEach((w, i) => { const s = document.createElement('span'); s.className = 'fx-word'; s.setAttribute('aria-hidden', 'true'); s.style.setProperty('--i', i); s.textContent = w; h.append(s, ' '); });
  }
  function reveal() {
    if (io) io.disconnect();
    if (!on || !('IntersectionObserver' in window)) return;
    io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }), { threshold: 0 });
    app.querySelectorAll('.cards > .card, .panel, .fx-pin h2').forEach((el) => {
      const i = el.classList.contains('card') ? [...el.parentElement.children].indexOf(el) : 0;
      el.style.setProperty('--d', (i * 70) + 'ms'); el.classList.add('fx-reveal'); io.observe(el);
    });
    app.querySelectorAll('h1').forEach(splitText);
  }

  function apply() {
    const current = typeof page !== 'undefined' ? page : '';
    if (current === 'dashboard' && app.querySelector('.cards')) { hero(); pinned(); }
    if (current !== lastPage && app.firstElementChild) { lastPage = current; reveal(); }
    onScroll();
  }

  /* ----- desplazamiento: barra de avance, parallax y paso fijado ----- */
  function frame() {
    ticking = false;
    const max = root.scrollHeight - innerHeight;
    bar.style.transform = `scaleX(${max > 0 ? Math.min(1, scrollY / max) : 0})`;
    const top = document.querySelector('.topbar'); if (top) root.style.setProperty('--fx-top', top.offsetHeight + 'px');
    const l1 = app.querySelector('.fx-l1'), l2 = app.querySelector('.fx-l2');
    if (l1) { l1.style.transform = on ? `translate3d(0,${scrollY * 0.28}px,0)` : ''; l2.style.transform = on ? `translate3d(0,${scrollY * -0.14}px,0)` : ''; }
    const pin = app.querySelector('.fx-pin');
    if (pin && on) {
      const r = pin.getBoundingClientRect(), inner = pin.firstElementChild, travel = r.height - inner.offsetHeight;
      const offset = top ? top.offsetHeight : 0;
      const p = travel > 0 ? Math.min(0.999, Math.max(0, (offset - r.top) / travel)) : 0, idx = Math.floor(p * 3);
      pin.querySelectorAll('.fx-step').forEach((s, i) => s.classList.toggle('active', i === idx));
      pin.querySelectorAll('.fx-dots i').forEach((s, i) => s.classList.toggle('active', i === idx));
    }
  }
  function onScroll() { if (!ticking) { ticking = true; requestAnimationFrame(frame); } }
  addEventListener('scroll', onScroll, { passive: true });
  addEventListener('resize', onScroll);

  new MutationObserver(apply).observe(app, { childList: true });
  setOn(on, false);
  apply();
})();
