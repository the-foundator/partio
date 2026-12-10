// Fase 2: presupuestos y órdenes de trabajo con referencia.
const test = require('node:test');
const assert = require('node:assert');
const { createBackend } = require('./gas-mock');
const { FIRMA } = require('./helpers');

function setup() {
  const b = createBackend();
  const adminId = b.post({ action: 'workers' }).data[0].id;
  const admin = b.post({ action: 'login', workerId: adminId, pin: '1234' }).data;
  const w = b.post({ action: 'saveWorker', token: admin.token, worker: { nombre: 'Joan', pin: '5678' } }).data;
  const joan = b.post({ action: 'login', workerId: w.id, pin: '5678' }).data;
  const client = b.post({ action: 'saveClient', token: admin.token, client: { nombre: 'SKIDE', nif: 'B1', direccion: 'C/ Sol 1' } }).data;
  return { ...b, admin, joan, joanId: w.id, client };
}

const lineas = [
  { cantidad: 1, descripcion: 'Suministro y colocación de split', precio: '1.995,00'.replace('.', '').replace(',', '.') },
  { cantidad: 2, descripcion: 'Mano de obra (jornada)', precio: 750 },
  { cantidad: 1, descripcion: '', precio: 0 }
];

test('presupuesto: numeración, totales, estados y órdenes', () => {
  const { post, admin, joan, joanId, client } = setup();
  assert.strictEqual(post({ action: 'saveBudget', token: joan.token, budget: {} }).ok, false, 'solo jefe');
  assert.strictEqual(post({ action: 'saveBudget', token: admin.token, budget: { clienteId: client.id, fecha: '2027-01-04', lineas: [] } }).ok, false, 'sin líneas');
  const r = post({ action: 'saveBudget', token: admin.token, budget: { clienteId: client.id, fecha: '2027-01-04', asunto: 'Instalación 1x1', lineas, horasPrevistas: 16, anticipoPct: 30 } });
  assert.ok(r.ok, r.error);
  const b = r.data;
  assert.strictEqual(b.ref, '2-000001');
  assert.strictEqual(b.lineas.length, 2);
  assert.strictEqual(b.base, 3495);
  assert.strictEqual(b.iva, 733.95);
  assert.strictEqual(b.total, 4228.95);
  assert.strictEqual(b.anticipo, 1048.5);
  assert.strictEqual(b.cliente, 'SKIDE');
  const b2 = post({ action: 'saveBudget', token: admin.token, budget: { clienteId: client.id, fecha: '2027-01-05', lineas } }).data;
  assert.strictEqual(b2.ref, '2-000002');
  // Editar mantiene el número
  const ed = post({ action: 'saveBudget', token: admin.token, budget: { ...b, lineas, anticipoPct: 50 } }).data;
  assert.strictEqual(ed.ref, '2-000001');
  assert.strictEqual(ed.anticipoPct, 50);

  // Sin aceptar no hay órdenes
  const orden = { trabajadorId: joanId, fecha: '2027-01-11', clase: 'orden', presupuestoId: b.id, descripcion: 'Día 1: tubos' };
  assert.strictEqual(post({ action: 'assignEntry', token: admin.token, entry: orden }).ok, false);
  assert.strictEqual(post({ action: 'setBudgetState', token: admin.token, id: b.id, estado: 'cerrado' }).ok, false);
  assert.ok(post({ action: 'setBudgetState', token: admin.token, id: b.id, estado: 'aceptado' }).ok);
  assert.strictEqual(post({ action: 'saveBudget', token: admin.token, budget: { ...b, lineas } }).ok, false, 'aceptado no se edita');

  const o1 = post({ action: 'assignEntry', token: admin.token, entry: orden });
  assert.ok(o1.ok, o1.error);
  assert.strictEqual(o1.data.presupuestoNumero, '2-000001');
  assert.strictEqual(o1.data.cliente, 'SKIDE');
  assert.strictEqual(o1.data.tipo, 'Instalación');
  const o2 = post({ action: 'assignEntry', token: admin.token, entry: { ...orden, fecha: '2027-01-12', descripcion: 'Día 2' } }).data;

  // No se vuelve a borrador con órdenes; no se cierra con órdenes pendientes salvo forzando
  assert.strictEqual(post({ action: 'setBudgetState', token: admin.token, id: b.id, estado: 'borrador' }).ok, false);
  assert.strictEqual(post({ action: 'setBudgetState', token: admin.token, id: b.id, estado: 'cerrado' }).code, 'pending_orders');

  // El trabajador hace la primera orden
  const done = post({ action: 'saveEntry', token: joan.token, entry: { id: o1.data.id, fecha: '2027-01-11', horas: 7.5, cliente: 'SKIDE', estado: 'hecho', firma: FIRMA, materiales: [{ nombre: 'Tubo', precio: 40 }] } });
  assert.ok(done.ok, done.error);
  assert.strictEqual(done.data.presupuestoNumero, '2-000001');
  let g = post({ action: 'getBudget', token: admin.token, id: b.id }).data;
  assert.strictEqual(g.ordenesTotal, 2);
  assert.strictEqual(g.ordenesHechas, 1);
  assert.strictEqual(g.horasReales, 7.5);
  assert.strictEqual(g.materialesReales, 40);
  assert.deepStrictEqual(g.ordenes.map((o) => o.id), [o1.data.id, o2.id]);

  post({ action: 'saveEntry', token: joan.token, entry: { id: o2.id, fecha: '2027-01-12', horas: 6, cliente: 'SKIDE', estado: 'hecho', firma: FIRMA } });
  const closed = post({ action: 'setBudgetState', token: admin.token, id: b.id, estado: 'cerrado' });
  assert.ok(closed.ok, closed.error);
  assert.strictEqual(closed.data.horasReales, 13.5);
  const list = post({ action: 'listBudgets', token: admin.token }).data;
  assert.deepStrictEqual(list.map((x) => [x.ref, x.estado]), [['2-000002', 'borrador'], ['2-000001', 'cerrado']]);

  // Borrar: solo borradores sin órdenes
  assert.strictEqual(post({ action: 'deleteBudget', token: admin.token, id: b.id }).ok, false);
  assert.ok(post({ action: 'deleteBudget', token: admin.token, id: b2.id }).data.deleted);
});
