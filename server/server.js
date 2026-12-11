// Servidor HTTP de Partio: el mismo protocolo que Apps Script (POST con { action, token, ... }).
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { createRuntime } = require('./runtime');
const { snapshot } = require('./backup');

const PORT = Number(process.env.PORT || 8080);
const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'data', 'partio.db');
const ORIGINS = (process.env.ALLOWED_ORIGINS || 'https://partio.es,https://www.partio.es,https://the-foundator.github.io')
  .split(',').map((s) => s.trim()).filter(Boolean);
const BACKUP_DIR = process.env.BACKUP_DIR || ''; // vacío = sin copias (tests)
// La app (carpeta app/) se sirve desde aquí en partio.es, con la API en /api: así Cloudflare Access
// protege las dos con una sola entrada y la app llama a la API sin CORS ni cookies de otro dominio.
const APP_DIR = process.env.APP_DIR === undefined ? path.join(__dirname, '..', 'app') : process.env.APP_DIR;
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.ico': 'image/x-icon', '.woff2': 'font/woff2'
};
const MAX_BODY = 2 * 1024 * 1024; // firmas de hasta 48 KB y listas de materiales: sobra

function start({ port = PORT, dbPath = DB_PATH, backupDir = BACKUP_DIR, appDir = APP_DIR, log = console.log } = {}) {
  appDir = appDir && fs.existsSync(path.join(appDir, 'index.html')) ? path.resolve(appDir) : '';
  if (dbPath !== ':memory:') fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const rt = createRuntime({ dbPath, log });
  // Para que las sesiones abiertas en Apps Script sigan valiendo tras el cambio.
  const props = rt.ctx.PropertiesService.getScriptProperties();
  if (process.env.TOKEN_SECRET && !props.getProperty('TOKEN_SECRET')) props.setProperty('TOKEN_SECRET', process.env.TOKEN_SECRET);
  rt.setup(); // crea el secreto y el usuario Administrador (PIN 1234) solo si faltan

  const cors = (req, res) => {
    const origin = req.headers.origin;
    if (origin && ORIGINS.includes(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      res.setHeader('Access-Control-Max-Age', '86400');
    }
  };
  const send = (res, status, obj) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(obj));
  };

  const serveApp = (pathname, res) => {
    const headers = { 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin' };
    if (pathname === '/config.js') {
      res.writeHead(200, { ...headers, 'Content-Type': TYPES['.js'] });
      return res.end("export const API_URL = '/api';\n");
    }
    const file = path.normalize(path.join(appDir, pathname === '/' ? 'index.html' : pathname));
    if (!file.startsWith(appDir + path.sep)) return send(res, 404, { ok: false, error: 'No encontrado' });
    fs.readFile(file, (err, data) => {
      if (err) return send(res, 404, { ok: false, error: 'No encontrado' });
      res.writeHead(200, { ...headers, 'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream' });
      res.end(data);
    });
  };

  const server = http.createServer((req, res) => {
    cors(req, res);
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
    let pathname;
    try { pathname = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { return send(res, 400, { ok: false, error: 'Dirección no válida' }); }
    if (req.method === 'GET' || req.method === 'HEAD') {
      if (pathname === '/health' || pathname === '/api/health' || (pathname === '/' && !appDir)) {
        try { rt.db.prepare('SELECT 1').get(); } catch { return send(res, 503, { ok: false }); }
        return send(res, 200, { ok: true, app: 'partio' });
      }
      if (appDir) return serveApp(pathname, res);
      return send(res, 404, { ok: false, error: 'No encontrado' });
    }
    if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'Método no permitido' });
    if (!['/', '/api', '/api/'].includes(pathname)) return send(res, 404, { ok: false, error: 'No encontrado' });

    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { send(res, 413, { ok: false, error: 'Petición demasiado grande' }); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (res.writableEnded) return;
      const t0 = Date.now();
      const body = Buffer.concat(chunks).toString('utf8');
      let action = '?';
      try { action = String(JSON.parse(body).action || '?'); } catch { /* doPost responde "Petición no válida" */ }
      let out;
      try {
        out = rt.post(body);
      } catch (err) {
        console.error(err && err.stack || err);
        out = { ok: false, error: 'Error del servidor' };
      }
      log(`${new Date().toISOString()} ${action} ${out.ok ? 'ok' : 'error:' + (out.code || 'error')} ${Date.now() - t0}ms`);
      send(res, 200, out);
    });
  });

  let timer = null;
  if (backupDir) {
    const backup = () => {
      try { snapshot(rt.db, backupDir); } catch (err) { console.error('Copia fallida:', err && err.message); }
    };
    backup();
    timer = setInterval(backup, 5 * 60 * 1000); // revisa cada 5 min; crea una copia nueva cada hora
  }

  server.listen(port);
  const stop = () => new Promise((resolve) => {
    clearInterval(timer);
    server.close(() => { rt.close(); resolve(); });
  });
  return { server, rt, stop };
}

if (require.main === module) {
  const { stop } = start();
  console.log(`Partio escuchando en el puerto ${PORT}, datos en ${DB_PATH}`);
  for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => stop().then(() => process.exit(0)));
}

module.exports = { start };
