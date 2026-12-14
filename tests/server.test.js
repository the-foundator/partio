// Servidor propio (server/): HTTP, CORS, datos en disco y transacciones.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { once } = require('events');
const { start } = require('../server/server');
const { createRuntime } = require('../server/runtime');

const tmpDb = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'partio-')), 'partio.db');

async function boot(dbPath) {
  const s = start({ port: 0, dbPath, log: () => {} });
  await once(s.server, 'listening');
  const url = `http://127.0.0.1:${s.server.address().port}/`;
  const post = async (body, origin = 'https://partio.es') => {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8', Origin: origin }, body: JSON.stringify(body) });
    return { res, body: await res.json() };
  };
  return { ...s, url, post };
}

test('HTTP: salud, CORS y datos que sobreviven a un reinicio', async () => {
  const dbPath = tmpDb();
  let s = await boot(dbPath);
  const health = await fetch(s.url + 'health');
  assert.deepStrictEqual(await health.json(), { ok: true, app: 'partio' });

  const { res, body } = await s.post({ action: 'workers' });
  assert.strictEqual(res.headers.get('access-control-allow-origin'), 'https://partio.es');
  const other = await s.post({ action: 'workers' }, 'https://otra-web.com');
  assert.strictEqual(other.res.headers.get('access-control-allow-origin'), null);

  const admin = (await s.post({ action: 'login', workerId: body.data[0].id, pin: '1234' })).body.data;
  assert.ok(admin.token);
  const saved = await s.post({ action: 'saveEntry', token: admin.token, entry: { id: 'e1', fecha: '2026-12-12', horas: 2, cliente: 'Bar Pepe' } });
  assert.ok(saved.body.ok, saved.body.error);
  assert.strictEqual(saved.body.data.numero, '0001');
  const bad = await fetch(s.url, { method: 'POST', body: '{no es json' });
  assert.strictEqual((await bad.json()).ok, false);
  await s.stop();

  // Mismo fichero: la sesión, el parte y la numeración siguen ahí.
  s = await boot(dbPath);
  assert.strictEqual((await s.post({ action: 'workers' })).body.data.length, 1, 'no crea otro administrador');
  const again = await s.post({ action: 'saveEntry', token: admin.token, entry: { id: 'e2', fecha: '2026-12-13', horas: 1, cliente: 'Bar Pepe' } });
  assert.ok(again.body.ok, again.body.error);
  assert.strictEqual(again.body.data.numero, '0002');
  const list = await s.post({ action: 'listEntries', token: admin.token, filter: {} });
  assert.deepStrictEqual(list.body.data.map((e) => e.id).sort(), ['e1', 'e2']);
  await s.stop();
});

test('una acción que falla no deja nada a medias', () => {
  const rt = createRuntime();
  rt.setup();
  rt.ctx.ACTIONS.prueba = { public: true, fn: () => {
    rt.ctx.appendRow_('clients', { id: 'c1', nombre: 'A medias' });
    throw new rt.ctx.AppError('falla después de escribir');
  } };
  assert.strictEqual(rt.post({ action: 'prueba' }).ok, false);
  assert.strictEqual(rt.db.prepare('SELECT COUNT(*) AS n FROM clients').get().n, 0);
});

test('borrar y reescribir filas en bloque', () => {
  const rt = createRuntime();
  rt.setup();
  const id = rt.post({ action: 'workers' }).data[0].id;
  const admin = rt.post({ action: 'login', workerId: id, pin: '1234' }).data;
  for (const e of ['a', 'b', 'c']) {
    assert.ok(rt.post({ action: 'saveEntry', token: admin.token, entry: { id: e, fecha: '2026-12-12', horas: 1, cliente: 'X' } }).ok);
  }
  assert.ok(rt.post({ action: 'deleteEntry', token: admin.token, id: 'b' }).ok);
  const ids = rt.db.prepare('SELECT id FROM entries ORDER BY _pos').all().map((r) => r.id);
  assert.deepStrictEqual(ids, ['a', 'c']);
  assert.strictEqual(rt.post({ action: 'getEntry', token: admin.token, id: 'c' }).data.id, 'c');
  // Holded no existe en el servidor propio: error claro, sin caerse.
  const h = rt.post({ action: 'holdedEstimates', token: admin.token });
  assert.strictEqual(h.ok, false);
});

test('copias horarias y diarias con límite', () => {
  const { snapshot, prune } = require('../server/backup');
  const { DatabaseSync } = require('node:sqlite');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'partio-bk-'));
  const rt = createRuntime({ dbPath: path.join(dir, 'partio.db') });
  rt.setup();
  const out = path.join(dir, 'copias');
  const first = snapshot(rt.db, out, new Date('2026-12-11T10:30:00Z'));
  snapshot(rt.db, out, new Date('2026-12-11T10:50:00Z')); // misma hora: no repite
  snapshot(rt.db, out, new Date('2026-12-11T11:05:00Z'));
  assert.strictEqual(fs.readdirSync(path.join(out, 'hourly')).length, 2);
  assert.strictEqual(fs.readdirSync(path.join(out, 'daily')).length, 1);
  const copy = new DatabaseSync(first, { readOnly: true });
  assert.strictEqual(copy.prepare('SELECT COUNT(*) AS n FROM workers').get().n, 1);
  copy.close();
  prune(path.join(out, 'hourly'), 1);
  assert.deepStrictEqual(fs.readdirSync(path.join(out, 'hourly')), ['partio-2026-12-11-11.db']);
  rt.close();
});

test('exportar a CSV e importar en otra base de datos', () => {
  const { exportAll, importAll, parseCsv } = require('../server/tools');
  assert.deepStrictEqual(parseCsv('a,"b ""c""",d\r\n"x,\ny",,\n'), [['a', 'b "c"', 'd'], ['x,\ny', '', '']]);
  const src = createRuntime();
  src.setup();
  const id = src.post({ action: 'workers' }).data[0].id;
  const admin = src.post({ action: 'login', workerId: id, pin: '1234' }).data;
  assert.ok(src.post({ action: 'saveClient', token: admin.token, client: { nombre: 'Bar, "Pepe"', notas: 'línea 1\nlínea 2' } }).ok);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'partio-csv-'));
  const quiet = console.log;
  console.log = () => {};
  try {
    exportAll(dir, src);
    const dst = createRuntime();
    dst.setup();
    importAll(dir, dst, false);
    // Mismo secreto y mismos usuarios: la sesión sigue valiendo en el servidor nuevo.
    const clients = dst.post({ action: 'listClients', token: admin.token });
    assert.ok(clients.ok, clients.error);
    assert.strictEqual(clients.data[0].nombre, 'Bar, "Pepe"');
    assert.strictEqual(clients.data[0].notas, 'línea 1\nlínea 2');
    assert.throws(() => importAll(dir, dst, false), /ya tiene datos/);
  } finally {
    console.log = quiet;
  }
});

test('sirve la app en / y la API en /api (misma web para Cloudflare Access)', async () => {
  const s = await boot(tmpDb());
  try {
    const home = await fetch(s.url);
    assert.strictEqual(home.status, 200);
    assert.match(home.headers.get('content-type'), /text\/html/);
    assert.match(await home.text(), /<html/i);
    assert.strictEqual(await (await fetch(s.url + 'config.js')).text(), "export const API_URL = '/api';\n");
    assert.match((await fetch(s.url + 'sw.js')).headers.get('content-type'), /javascript/);
    assert.strictEqual((await fetch(s.url + '..%2f..%2fpackage.json')).status, 404);
    assert.strictEqual((await fetch(s.url + 'no-existe.js')).status, 404);
    assert.deepStrictEqual(await (await fetch(s.url + 'api/health')).json(), { ok: true, app: 'partio' });
    const api = await fetch(s.url + 'api', { method: 'POST', body: JSON.stringify({ action: 'workers' }) });
    assert.strictEqual((await api.json()).data.length, 1);
    const other = await fetch(s.url + 'otra', { method: 'POST', body: '{}' });
    assert.strictEqual(other.status, 404);
  } finally {
    await s.stop();
  }
});

test('el bloqueo tras PIN fallidos sigue después de reiniciar', async () => {
  const dbPath = tmpDb();
  let s = await boot(dbPath);
  const id = (await s.post({ action: 'workers' })).body.data[0].id;
  for (let i = 0; i < 5; i++) assert.strictEqual((await s.post({ action: 'login', workerId: id, pin: '0000' })).body.code, 'bad_pin');
  assert.strictEqual((await s.post({ action: 'login', workerId: id, pin: '1234' })).body.code, 'locked');
  await s.stop();
  s = await boot(dbPath);
  assert.strictEqual((await s.post({ action: 'login', workerId: id, pin: '1234' })).body.code, 'locked', 'reiniciar no quita el bloqueo');
  await s.stop();
});

test('tablet con llave de Cloudflare: se reconoce y, si se pide, no hace tareas de oficina', async () => {
  const jwt = (p) => ['x', Buffer.from(JSON.stringify(p)).toString('base64url'), 'firma'].join('.');
  const tablet = jwt({ type: 'app', common_name: 'abc123.access' });
  const persona = jwt({ type: 'app', email: 'jefe@ejemplo.es' });
  const lines = [];
  const s = start({ port: 0, dbPath: ':memory:', log: (l) => lines.push(l), tabletSinOficina: true });
  await once(s.server, 'listening');
  const url = `http://127.0.0.1:${s.server.address().port}/api`;
  const post = async (body, assertion) => (await fetch(url, {
    method: 'POST', body: JSON.stringify(body), headers: assertion ? { 'Cf-Access-Jwt-Assertion': assertion } : {}
  })).json();
  const id = (await post({ action: 'workers' }, tablet)).data[0].id;
  const { token } = (await post({ action: 'login', workerId: id, pin: '1234' }, tablet)).data;
  assert.strictEqual((await post({ action: 'listWorkers', token }, tablet)).code, 'tablet');
  assert.ok((await post({ action: 'myEntries', token }, tablet)).ok, 'lo del trabajador sí');
  assert.ok((await post({ action: 'listWorkers', token }, persona)).ok, 'desde el ordenador sí');
  assert.ok((await post({ action: 'listWorkers', token })).ok);
  assert.ok(lines.some((l) => l.includes('listWorkers tablet:abc123 error:tablet')), lines.join('\n'));
  await s.stop();
});
