// Ejecutar con: node --test tests/
const test = require('node:test');
const assert = require('node:assert');
const { createBackend } = require('./gas-mock');
const { FIRMA } = require('./helpers');

test('flujo de registro de horas', () => {
  const { post } = createBackend();
  const workers = post({ action: 'workers' }).data;
  assert.strictEqual(workers.length, 1);
  const adminId = workers[0].id;

  assert.strictEqual(post({ action: 'login', workerId: adminId, pin: '0000' }).code, 'bad_pin');
  const admin = post({ action: 'login', workerId: adminId, pin: '1234' }).data;
  assert.strictEqual(admin.user.rol, 'admin');

  const w = post({ action: 'saveWorker', token: admin.token, worker: { nombre: 'Joan', pin: '5678' } });
  assert.ok(w.ok, w.error);
  const job = post({ action: 'saveJob', token: admin.token, job: { nombre: 'Mantenimiento', cliente: 'Bar Pepe', direccion: 'C/ Mayor 5' } }).data;

  const joan = post({ action: 'login', workerId: w.data.id, pin: '5678' }).data;
  assert.strictEqual(post({ action: 'listWorkers', token: joan.token }).ok, false, 'trabajador no es admin');
  assert.strictEqual(post({ action: 'listWorkers' }).code, 'auth');

  const cfg = post({ action: 'config', token: joan.token }).data;
  assert.strictEqual(cfg.jobs[0].cliente, 'Bar Pepe');

  const entry = { id: 'e1', trabajoId: job.id, fecha: '2026-12-12', horas: 2.5, tipo: 'Mantenimiento' };
  const saved = post({ action: 'saveEntry', token: joan.token, entry });
  assert.ok(saved.ok, saved.error);
  assert.strictEqual(saved.data.cliente, 'Bar Pepe');
  // Reenvío idempotente (cola sin conexión) no duplica
  post({ action: 'saveEntry', token: joan.token, entry: { ...entry, horas: 3 } });
  const mine = post({ action: 'myEntries', token: joan.token }).data;
  assert.strictEqual(mine.length, 1);
  assert.strictEqual(mine[0].horas, 3);
  assert.strictEqual(mine[0].estado, 'por_firmar');
  assert.strictEqual(mine[0].numero, '0001');
  assert.strictEqual(mine[0].total, 120);

  assert.strictEqual(post({ action: 'saveEntry', token: joan.token, entry: { ...entry, id: 'e2', horas: 0 } }).ok, false);
  assert.strictEqual(post({ action: 'myEntries', token: admin.token }).data.length, 0);

  // Cambiar PIN invalida la sesión anterior
  assert.ok(post({ action: 'changePin', token: joan.token, oldPin: '5678', newPin: '9999' }).ok);
  assert.strictEqual(post({ action: 'myEntries', token: joan.token }).code, 'auth');

  // Token manipulado
  assert.strictEqual(post({ action: 'me', token: admin.token.replace(/.$/, 'x') }).code, 'auth');

  const joan2 = post({ action: 'login', workerId: w.data.id, pin: '9999' }).data;
  assert.ok(post({ action: 'deleteEntry', token: joan2.token, id: 'e1' }).data.deleted);
});

test('bloqueo tras 5 PIN incorrectos', () => {
  const { post } = createBackend();
  const id = post({ action: 'workers' }).data[0].id;
  for (let i = 0; i < 5; i++) post({ action: 'login', workerId: id, pin: '0' });
  assert.strictEqual(post({ action: 'login', workerId: id, pin: '1234' }).code, 'locked');
});

test('parte: por hacer, por firmar, firmado', () => {
  const { post } = createBackend();
  const id = post({ action: 'workers' }).data[0].id;
  const admin = post({ action: 'login', workerId: id, pin: '1234' }).data;
  const w = post({ action: 'saveWorker', token: admin.token, worker: { nombre: 'Joan', pin: '5678' } }).data;
  const joan = post({ action: 'login', workerId: w.id, pin: '5678' }).data;
  const base = { id: 'p1', fecha: '2026-12-12', cliente: 'Bar Pepe', tipo: 'Reparación', direccion: 'C/ Mayor 5' };

  // Borrador sin horas
  let r = post({ action: 'saveEntry', token: joan.token, entry: { ...base, estado: 'por_hacer' } });
  assert.ok(r.ok, r.error);
  assert.strictEqual(r.data.estado, 'por_hacer');
  // Guardar parte exige horas
  assert.match(post({ action: 'saveEntry', token: joan.token, entry: { ...base, estado: 'por_firmar' } }).error, /horas/);
  const full = {
    ...base, estado: 'por_firmar', horas: 3, desplazamiento: 'menos50',
    materiales: [{ nombre: 'Gas R32', sitio: 'Salvador Escoda', precio: '45,50' }, { nombre: '', sitio: '', precio: '' }]
  };
  r = post({ action: 'saveEntry', token: joan.token, entry: full });
  assert.ok(r.ok, r.error);
  assert.strictEqual(r.data.numero, '0001', 'el número se mantiene');
  assert.strictEqual(r.data.importeHoras, 120);
  assert.strictEqual(r.data.importeDesplazamiento, 20);
  assert.deepStrictEqual(r.data.materialesLista, [{ nombre: 'Gas R32', sitio: 'Salvador Escoda', precio: 45.5 }]);
  assert.strictEqual(r.data.total, 185.5);
  assert.strictEqual(post({ action: 'saveEntry', token: joan.token, entry: { ...full, desplazamiento: 'lejos' } }).ok, false);

  // Firmar sin firma falla; con firma queda hecho
  assert.match(post({ action: 'saveEntry', token: joan.token, entry: { ...full, estado: 'hecho' } }).error, /firma/);
  r = post({ action: 'saveEntry', token: joan.token, entry: { ...full, estado: 'hecho', firma: FIRMA, firmante: 'Pepe' } });
  assert.ok(r.ok, r.error);
  assert.strictEqual(r.data.estado, 'hecho');
  assert.strictEqual(r.data.firmado, true);
  assert.strictEqual(r.data.firma, undefined, 'la firma no viaja en las listas');
  assert.strictEqual(post({ action: 'getEntry', token: joan.token, id: 'p1' }).data.firma, FIRMA);
  // Los listados no leen la columna de la firma, pero sí las de antes y después.
  const listed = post({ action: 'myEntries', token: joan.token }).data.find((e) => e.id === 'p1');
  assert.deepStrictEqual([listed.firmado, listed.firma, listed.firmante, listed.total], [true, undefined, 'Pepe', 185.5]);
  // Reenvío idéntico (cola sin conexión) no falla; cambiarlo sí
  assert.ok(post({ action: 'saveEntry', token: joan.token, entry: { ...full, estado: 'hecho', firma: FIRMA } }).ok);
  assert.match(post({ action: 'saveEntry', token: joan.token, entry: { ...full, horas: 5 } }).error, /firmado/);
  assert.strictEqual(post({ action: 'deleteEntry', token: joan.token, id: 'p1' }).ok, false);

  // El administrador lo reabre: vuelve a por firmar sin firma
  assert.strictEqual(post({ action: 'reopenEntries', token: admin.token, ids: ['p1'] }).data.changed, 1);
  const p = post({ action: 'getEntry', token: joan.token, id: 'p1' }).data;
  assert.strictEqual(p.estado, 'por_firmar');
  assert.strictEqual(p.firma, '');
  assert.strictEqual(post({ action: 'config', token: joan.token }).data.precioHora, 40);
});

test('precio por hora de cada trabajador', () => {
  const { post } = createBackend();
  const adminId = post({ action: 'workers' }).data[0].id;
  const admin = post({ action: 'login', workerId: adminId, pin: '1234' }).data;
  const saveWorker = (worker) => post({ action: 'saveWorker', token: admin.token, worker });
  assert.match(saveWorker({ nombre: 'Mal', pin: '5678', precioHora: '-3' }).error, /precio por hora/);
  assert.match(saveWorker({ nombre: 'Mal', pin: '5678', precioHora: 'abc' }).error, /precio por hora/);
  const op = saveWorker({ nombre: 'Operario', pin: '5678', precioHora: '25' }).data;
  assert.strictEqual(op.precioHora, 25);
  const t = post({ action: 'login', workerId: op.id, pin: '5678' }).data.token;
  assert.strictEqual(post({ action: 'config', token: t }).data.precioHora, 25);
  assert.strictEqual(post({ action: 'config', token: admin.token }).data.precioHora, 40);

  const entry = { id: 'h1', cliente: 'Bar Pepe', fecha: '2027-01-08', horas: 2, tipo: 'Mantenimiento' };
  const e = post({ action: 'saveEntry', token: t, entry }).data;
  assert.deepStrictEqual([e.precioHora, e.importeHoras, e.total], [25, 50, 50]);
  // Un trabajo asignado toma el precio de quien lo hace, también al pasarlo a otro.
  const assign = (extra) => post({ action: 'assignEntry', token: admin.token, entry: { fecha: '2027-01-09', cliente: 'Bar Pepe', ...extra } }).data;
  const a = assign({ trabajadorId: op.id });
  assert.strictEqual(a.precioHora, 25);
  assert.strictEqual(assign({ id: a.id, trabajadorId: adminId }).precioHora, 40);

  // Cambiar el precio no toca los partes hechos, tampoco si el administrador los corrige.
  assert.strictEqual(saveWorker({ id: op.id, nombre: 'Operario', precioHora: '27,5' }).data.precioHora, 27.5);
  assert.strictEqual(saveWorker({ id: op.id, nombre: 'Operario' }).data.precioHora, 27.5, 'sin precio se queda como estaba');
  assert.strictEqual(post({ action: 'saveEntry', token: admin.token, entry: { ...entry, horas: 3 } }).data.importeHoras, 75);
  assert.strictEqual(post({ action: 'saveEntry', token: t, entry: { ...entry, id: 'h2' } }).data.importeHoras, 55);
});
