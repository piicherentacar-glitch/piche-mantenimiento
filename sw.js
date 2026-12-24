// Service worker de PICHE Rent a Car: notificaciones + copia local para consulta sin conexión.
// Estrategia: red primero (así cada despliegue se ve al instante) y, si no hay red, la última copia guardada.
// Nunca guarda ni sirve datos de /api/: los datos viven solo en la nube y en la copia del navegador.
const CACHE = 'piche-shell-v3';
const SHELL = ['/', '/index.html', '/style.css', '/mejoras.js', '/metricas.js', '/panel.js', '/app.js', '/efectos.js', '/efectos.css', '/logo.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => Promise.allSettled(SHELL.map(u => c.add(u)))).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/.netlify/')) return;
  e.respondWith(fetch(req).then(res => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
    return res;
  }).catch(() => caches.match(req).then(hit => hit || (req.mode === 'navigate' ? caches.match('/index.html') : undefined) || Response.error())));
});
self.addEventListener('notificationclick',e=>{e.notification.close();const url=(e.notification.data&&e.notification.data.url)||'/';e.waitUntil(self.clients.matchAll({type:'window',includeUncontrolled:true}).then(list=>{for(const c of list){if('focus' in c)return c.focus()}return self.clients.openWindow(url)}))});
