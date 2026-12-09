// Ejecutar con: node --test tests/
const test = require('node:test');
const assert = require('node:assert');
const { createBackend } = require('./gas-mock');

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

  const entry = { id: 'e1', trabajoId: job.id, fecha: '2026-12-12', inicio: '09:00', fin: '11:30', horas: 2.5, tipo: 'Mantenimiento' };
  const saved = post({ action: 'saveEntry', token: joan.token, entry });
  assert.ok(saved.ok, saved.error);
  assert.strictEqual(saved.data.cliente, 'Bar Pepe');
  // Reenvío idempotente (cola sin conexión) no duplica
  post({ action: 'saveEntry', token: joan.token, entry: { ...entry, horas: 3 } });
  const mine = post({ action: 'myEntries', token: joan.token }).data;
  assert.strictEqual(mine.length, 1);
  assert.strictEqual(mine[0].horas, 3);
  assert.strictEqual(mine[0].estado, 'pendiente');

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
