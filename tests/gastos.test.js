// Gastos: apuntar, material de los partes y gastos que se repiten cada mes.
const test = require('node:test');
const assert = require('node:assert');
const { createBackend } = require('./gas-mock');

function setup() {
  const b = createBackend();
  const adminId = b.post({ action: 'workers' }).data[0].id;
  const token = b.post({ action: 'login', workerId: adminId, pin: '1234' }).data.token;
  const w = b.post({ action: 'saveWorker', token, worker: { nombre: 'Joan', pin: '5678' } }).data;
  const joan = b.post({ action: 'login', workerId: w.id, pin: '5678' }).data.token;
  const save = (expense) => b.post({ action: 'saveExpense', token, expense: { fecha: '2026-03-10', proveedor: 'Repsol', categoria: 'Vehículos y gasolina', ivaPct: 21, total: 60.5, ...expense } });
  const list = (filter) => b.post({ action: 'listExpenses', token, filter }).data;
  return { ...b, token, joan, save, list };
}

/** Fecha de hace n meses, el día 1 (así siempre toca ya este mes). */
function monthsAgo(n) {
  const [y, m] = new Date().toISOString().split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 - n, 1)).toISOString().slice(0, 10);
}

test('apuntar, corregir, borrar y deshacer; solo el administrador', () => {
  const { post, token, joan, save, list } = setup();
  const g = save({ id: 'g1' });
  assert.ok(g.ok, g.error);
  assert.strictEqual(g.data.base, 50);
  assert.strictEqual(g.data.iva, 10.5);
  assert.strictEqual(save({ id: 'g1', total: 121 }).data.base, 100);
  assert.strictEqual(list().length, 1);
  assert.strictEqual(list({ desde: '2026-04-01' }).length, 0);
  assert.strictEqual(post({ action: 'deleteExpense', token, id: 'g1' }).data.deleted, true);
  assert.strictEqual(list().length, 0);
  save({ id: 'g1' });
  assert.strictEqual(list().length, 1, 'deshacer lo recupera');
  for (const action of ['listExpenses', 'saveExpense', 'deleteExpense']) assert.strictEqual(post({ action, token: joan }).ok, false);
  for (const bad of [{ fecha: '' }, { proveedor: ' ' }, { categoria: 'Otra' }, { ivaPct: 7 }, { total: 0 }, { total: 'abc' }]) assert.strictEqual(save({ id: 'x', ...bad }).ok, false, JSON.stringify(bad));
});

test('el material de los partes guardados cuenta como gasto', () => {
  const { post, joan, list } = setup();
  const entry = { id: 'p1', fecha: '2026-03-12', horas: 2, cliente: 'Bar', materiales: [{ nombre: 'Gas R32', sitio: 'Almacén', precio: 45 }, { nombre: 'Bridas', precio: 0 }] };
  post({ action: 'saveEntry', token: joan, entry: { ...entry, estado: 'por_hacer' } });
  assert.strictEqual(list().length, 0, 'un borrador no cuenta');
  const p = post({ action: 'saveEntry', token: joan, entry }).data;
  const l = list();
  assert.strictEqual(l.length, 1);
  assert.deepStrictEqual([l[0].base, l[0].proveedor, l[0].categoria, l[0].origen, l[0].entryId, l[0].parteNumero], [45, 'Almacén', 'Material', 'parte', 'p1', p.numero]);
});

test('los gastos que se repiten se apuntan una vez al mes', () => {
  const { post, token, save, list } = setup();
  save({ id: 'a', fecha: monthsAgo(3), repite: true });
  assert.deepStrictEqual(list().map((x) => x.fecha), [0, 1, 2, 3].map(monthsAgo));
  assert.strictEqual(list().length, 4, 'no se duplican');
  const [last] = list();
  post({ action: 'deleteExpense', token, id: last.id });
  assert.strictEqual(list().length, 3, 'el mes borrado no vuelve');
  save({ ...list()[0], total: 242 });
  assert.strictEqual(list().length, 3);
  save({ ...list()[2], repite: false });
  assert.ok(list().every((x) => !x.repite), 'quitar la marca detiene la serie');
});

test('un gasto del día 31 va al último día de los meses cortos', () => {
  const { save, list } = setup();
  save({ id: 'a', fecha: '2026-01-31', repite: true });
  const f = list({ hasta: '2026-04-30' }).map((x) => x.fecha);
  assert.deepStrictEqual(f, ['2026-04-30', '2026-03-31', '2026-02-28', '2026-01-31']);
});
