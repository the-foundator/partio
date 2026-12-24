// Guarda la app en la tablet para que abra sin conexión.
// Cambia VERSION en cada publicación para que las tablets descarguen la nueva.
const VERSION = 'partio-v10';
const FILES = ['./', 'index.html', 'styles.css', 'app.js', 'api.js', 'ui.js', 'admin.js', 'parte.js', 'oficina.js', 'presupuestos.js', 'facturas.js', 'inicio.js', 'gastos.js', 'pdf.js', 'parte-pdf.js', 'vendor/html2canvas.min.js', 'vendor/jspdf.umd.min.js', 'empresa.js', 'img/logo.jpg', 'config.js', 'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.includes('/api')) return;
  // Primero la red (para recibir actualizaciones), si falla, la copia guardada.
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        // Solo se guardan respuestas buenas de esta web: nunca la página de entrada de Cloudflare Access.
        if (res.ok && res.type === 'basic' && !res.redirected) {
          const copy = res.clone();
          caches.open(VERSION).then((c) => c.put(e.request, copy));
        }
        return res;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match('index.html')))
  );
});
