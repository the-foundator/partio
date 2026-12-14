// Fase 1: clientes y trabajos asignados desde la oficina.
const test = require('node:test');
const assert = require('node:assert');
const { createBackend, SQLITE } = require('./gas-mock');
const { FIRMA } = require('./helpers');

function setupUsers() {
  const b = createBackend();
  const adminId = b.post({ action: 'workers' }).data[0].id;
  const admin = b.post({ action: 'login', workerId: adminId, pin: '1234' }).data;
  const w = b.post({ action: 'saveWorker', token: admin.token, worker: { nombre: 'Joan', pin: '5678' } }).data;
  const joan = b.post({ action: 'login', workerId: w.id, pin: '5678' }).data;
  return { ...b, admin, joan, joanId: w.id };
}

test('clientes: solo el jefe los crea y se listan por nombre', () => {
  const { post, admin, joan } = setupUsers();
  assert.strictEqual(post({ action: 'saveClient', token: joan.token, client: { nombre: 'X' } }).ok, false);
  assert.strictEqual(post({ action: 'saveClient', token: admin.token, client: {} }).ok, false);
  const c = post({ action: 'saveClient', token: admin.token, client: { nombre: 'Bar Pepe', nif: 'b12345678', direccion: 'C/ Mayor 5', telefono: '600' } });
  assert.ok(c.ok, c.error);
  assert.strictEqual(c.data.nif, 'B12345678');
  post({ action: 'saveClient', token: admin.token, client: { nombre: 'Ana López' } });
  const edited = post({ action: 'saveClient', token: admin.token, client: { ...c.data, telefono: '611' } }).data;
  assert.strictEqual(edited.id, c.data.id);
  const list = post({ action: 'listClients', token: admin.token }).data;
  assert.deepStrictEqual(list.map((x) => x.nombre), ['Ana López', 'Bar Pepe']);
  assert.strictEqual(list[1].telefono, '611');
});

test('el jefe asigna un trabajo y el trabajador lo rellena y lo hace firmar', () => {
  const { post, admin, joan, joanId } = setupUsers();
  const c = post({ action: 'saveClient', token: admin.token, client: { nombre: 'Bar Pepe', direccion: 'C/ Mayor 5', telefono: '600' } }).data;
  assert.strictEqual(post({ action: 'assignEntry', token: joan.token, entry: { trabajadorId: joanId, fecha: '2026-12-15', clienteId: c.id } }).ok, false);
  assert.strictEqual(post({ action: 'assignEntry', token: admin.token, entry: { trabajadorId: joanId, clienteId: c.id } }).ok, false, 'sin fecha');
  const r = post({ action: 'assignEntry', token: admin.token, entry: { trabajadorId: joanId, fecha: '2026-12-15', clienteId: c.id, clase: 'sat', descripcion: 'No enfría' } });
  assert.ok(r.ok, r.error);
  const a = r.data;
  assert.strictEqual(a.estado, 'por_hacer');
  assert.strictEqual(a.clase, 'sat');
  assert.strictEqual(a.tipo, 'Reparación');
  assert.strictEqual(a.cliente, 'Bar Pepe');
  assert.strictEqual(a.direccion, 'C/ Mayor 5');
  assert.strictEqual(a.telefono, '600');
  assert.ok(a.numero);

  // Cambio de día por el jefe mientras sigue por hacer.
  const moved = post({ action: 'assignEntry', token: admin.token, entry: { id: a.id, trabajadorId: joanId, fecha: '2026-12-16', clienteId: c.id, clase: 'sat' } }).data;
  assert.strictEqual(moved.fecha, '2026-12-16');
  assert.strictEqual(moved.numero, a.numero);

  // El trabajador lo ve y no lo puede borrar.
  const mine = post({ action: 'myEntries', token: joan.token }).data;
  assert.strictEqual(mine.length, 1);
  assert.strictEqual(post({ action: 'deleteEntry', token: joan.token, id: a.id }).ok, false);

  // Lo rellena y el cliente firma: se conservan cliente, clase y teléfono.
  const done = post({ action: 'saveEntry', token: joan.token, entry: { id: a.id, fecha: '2026-12-16', horas: 2, cliente: 'Bar Pepe', direccion: 'C/ Mayor 5', estado: 'hecho', firma: FIRMA, firmante: 'Pepe' } });
  assert.ok(done.ok, done.error);
  assert.strictEqual(done.data.clase, 'sat');
  assert.strictEqual(done.data.clienteId, c.id);
  assert.strictEqual(done.data.telefono, '600');
  assert.strictEqual(done.data.total, 80);

  // Ya empezado: el jefe no lo reasigna desde la planificación.
  assert.strictEqual(post({ action: 'assignEntry', token: admin.token, entry: { id: a.id, trabajadorId: joanId, fecha: '2026-12-17', clienteId: c.id } }).ok, false);
});

test('se añade la pestaña Clientes a una hoja antigua', { skip: SQLITE && 'solo Apps Script' }, () => {
  const { post, admin, sheets } = setupUsers();
  delete sheets.Clientes;
  assert.ok(post({ action: 'saveClient', token: admin.token, client: { nombre: 'Nuevo' } }).ok);
  assert.ok(sheets.Clientes);
});

test('parte del técnico con un cliente de la lista', () => {
  const { post, admin, joan } = setupUsers();
  const c = post({ action: 'saveClient', token: admin.token, client: { nombre: 'Bar Pepe', nif: 'B1', direccion: 'C/ Mayor 5', telefono: '600' } }).data;
  const old = post({ action: 'saveClient', token: admin.token, client: { nombre: 'Viejo' } }).data;
  post({ action: 'saveClient', token: admin.token, client: { ...old, activo: false } });

  // El técnico ve los clientes activos en la configuración, sin NIF ni notas.
  const cfg = post({ action: 'config', token: joan.token }).data;
  assert.deepStrictEqual(cfg.clients, [{ id: c.id, nombre: 'Bar Pepe', direccion: 'C/ Mayor 5', telefono: '600' }]);

  const base = { id: 'p1', fecha: '2027-01-05', horas: 1, tipo: 'Reparación' };
  const r = post({ action: 'saveEntry', token: joan.token, entry: { ...base, clienteId: c.id, cliente: 'otro nombre' } });
  assert.ok(r.ok, r.error);
  assert.strictEqual(r.data.clienteId, c.id);
  assert.strictEqual(r.data.cliente, 'Bar Pepe', 'el nombre sale de la ficha');
  assert.strictEqual(r.data.telefono, '600');
  assert.strictEqual(post({ action: 'getEntry', token: joan.token, id: 'p1' }).data.clienteNif, 'B1');

  // Una app antigua que no manda clienteId no borra el cliente enlazado.
  assert.strictEqual(post({ action: 'saveEntry', token: joan.token, entry: { ...base, horas: 2, cliente: 'Bar Pepe' } }).data.clienteId, c.id);
  // Cliente nuevo escrito a mano: el técnico lo da de alta desde el parte.
  const free = post({ action: 'saveEntry', token: joan.token, entry: { ...base, clienteId: '', cliente: 'Sra. García', direccion: 'C/ Sol 1' } }).data;
  assert.strictEqual(free.cliente, 'Sra. García');
  const nueva = post({ action: 'listClients', token: admin.token }).data.find((x) => x.nombre === 'Sra. García');
  assert.ok(nueva, 'se crea la ficha');
  assert.strictEqual(free.clienteId, nueva.id);
  assert.strictEqual(nueva.direccion, 'C/ Sol 1');
  // Mismo nombre escrito otra vez (otras mayúsculas): se enlaza con esa ficha, no se duplica.
  const again = post({ action: 'saveEntry', token: joan.token, entry: { ...base, id: 'p3', clienteId: '', cliente: ' sra.  garcía ' } }).data;
  assert.strictEqual(again.clienteId, nueva.id);
  assert.strictEqual(again.cliente, 'Sra. García');
  assert.strictEqual(post({ action: 'listClients', token: admin.token }).data.filter((x) => /garc/i.test(x.nombre)).length, 1);
  assert.strictEqual(post({ action: 'saveEntry', token: joan.token, entry: { ...base, id: 'p2', clienteId: 'no-existe' } }).ok, false);
});
