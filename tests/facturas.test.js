// Fase 3: facturas desde partes, presupuestos y anticipos; rectificativas.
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
  const client = b.post({ action: 'saveClient', token: admin.token, client: { nombre: 'EGD LOGISTICS SL', nif: 'B66587833', direccion: 'Pol. Les Arenelles, 43814 Vila-rodona' } }).data;
  const other = b.post({ action: 'saveClient', token: admin.token, client: { nombre: 'Otro' } }).data;
  return { ...b, admin, joan, joanId: w.id, client, other };
}

function doneParte(ctx, extra = {}) {
  const { post, admin, joan, joanId, client } = ctx;
  const a = post({ action: 'assignEntry', token: admin.token, entry: { trabajadorId: joanId, fecha: '2027-01-08', clienteId: client.id, clase: 'sat', ...extra } }).data;
  const r = post({ action: 'saveEntry', token: joan.token, entry: { id: a.id, fecha: '2027-01-08', horas: 2, cliente: a.cliente, desplazamiento: 'menos50', materiales: [{ nombre: 'Gas R32', precio: 45 }], estado: 'hecho', firma: FIRMA } });
  assert.ok(r.ok, r.error);
  return r.data;
}

test('factura desde partes: líneas, numeración, marca de facturado y rectificativa', () => {
  const ctx = setup();
  const { post, admin, joan } = ctx;
  const p1 = doneParte(ctx);
  const p2 = doneParte(ctx);
  const pend = post({ action: 'billingPending', token: admin.token }).data;
  assert.strictEqual(pend.partes.length, 2);
  assert.strictEqual(post({ action: 'createInvoice', token: joan.token, tipo: 'partes', entryIds: [p1.id], fecha: '2027-01-10' }).ok, false, 'solo jefe');

  const prev = post({ action: 'createInvoice', token: admin.token, dryRun: true, tipo: 'partes', entryIds: [p1.id, p2.id] });
  assert.ok(prev.ok, prev.error);
  assert.strictEqual(prev.data.lineas.length, 6);
  assert.strictEqual(prev.data.base, 2 * (80 + 20 + 45));
  assert.strictEqual(prev.data.iva, 60.9);
  assert.strictEqual(prev.data.total, 350.9);
  assert.strictEqual(post({ action: 'listInvoices', token: admin.token }).data.length, 0, 'la vista previa no emite');

  const f1 = post({ action: 'createInvoice', token: admin.token, tipo: 'partes', entryIds: [p1.id, p2.id], fecha: '2027-01-10' });
  assert.ok(f1.ok, f1.error);
  assert.strictEqual(f1.data.ref, '1-000001');
  assert.strictEqual(f1.data.cliente, 'EGD LOGISTICS SL');
  assert.strictEqual(f1.data.clienteNif, 'B66587833');
  assert.strictEqual(f1.data.vencimiento, '2027-01-10');
  const mine = post({ action: 'myEntries', token: joan.token }).data;
  assert.ok(mine.every((e) => e.estado === 'facturado' && e.facturaHolded === '1-000001'));
  assert.strictEqual(post({ action: 'createInvoice', token: admin.token, tipo: 'partes', entryIds: [p1.id], fecha: '2027-01-10' }).ok, false, 'no se factura dos veces');
  assert.strictEqual(post({ action: 'billingPending', token: admin.token }).data.partes.length, 0);

  // Cobrada
  assert.strictEqual(post({ action: 'setInvoicePaid', token: admin.token, id: f1.data.id, paid: true }).data.estado, 'cobrada');

  // Rectificativa: serie R, importes en negativo, partes otra vez por facturar
  assert.strictEqual(post({ action: 'rectifyInvoice', token: admin.token, id: f1.data.id }).ok, false, 'motivo obligatorio');
  const r = post({ action: 'rectifyInvoice', token: admin.token, id: f1.data.id, motivo: 'Error en las horas' });
  assert.ok(r.ok, r.error);
  assert.strictEqual(r.data.ref, 'R-000001');
  assert.strictEqual(r.data.total, -350.9);
  assert.match(r.data.referencia, /1-000001/);
  assert.strictEqual(post({ action: 'getInvoice', token: admin.token, id: f1.data.id }).data.estado, 'rectificada');
  assert.strictEqual(post({ action: 'rectifyInvoice', token: admin.token, id: f1.data.id, motivo: 'x' }).ok, false);
  assert.strictEqual(post({ action: 'billingPending', token: admin.token }).data.partes.length, 2);
  const f2 = post({ action: 'createInvoice', token: admin.token, tipo: 'partes', entryIds: [p1.id], fecha: '2027-01-11' }).data;
  assert.strictEqual(f2.ref, '1-000002', 'numeración correlativa sin huecos');
  assert.deepStrictEqual(post({ action: 'listInvoices', token: admin.token }).data.map((x) => x.ref).sort(), ['1-000001', '1-000002', 'R-000001']);
});

test('partes sin cliente de la lista o de clientes distintos', () => {
  const ctx = setup();
  const { post, admin, joan, client, other } = ctx;
  // Parte hecho por el trabajador con un cliente escrito a mano (sin ficha)
  const r = post({ action: 'saveEntry', token: joan.token, entry: { id: 'libre', fecha: '2027-01-08', horas: 1, cliente: 'Vecino', estado: 'hecho', firma: FIRMA } }).data;
  assert.strictEqual(post({ action: 'createInvoice', token: admin.token, dryRun: true, tipo: 'partes', entryIds: [r.id] }).code, 'need_client');
  const ok = post({ action: 'createInvoice', token: admin.token, dryRun: true, tipo: 'partes', entryIds: [r.id], clienteId: other.id });
  assert.ok(ok.ok, ok.error);
  assert.strictEqual(ok.data.cliente, 'Otro');
  const p = doneParte(ctx);
  assert.strictEqual(post({ action: 'createInvoice', token: admin.token, dryRun: true, tipo: 'partes', entryIds: [p.id], clienteId: other.id }).ok, false);
  assert.ok(client);
});

test('presupuesto: anticipo, factura final que lo descuenta y rectificación', () => {
  const ctx = setup();
  const { post, admin, joanId, client } = ctx;
  const b = post({ action: 'saveBudget', token: admin.token, budget: { clienteId: client.id, fecha: '2027-01-04', asunto: 'Instalación', lineas: [{ cantidad: 1, descripcion: 'Equipo', precio: 2000 }, { cantidad: 2, descripcion: 'Jornada', precio: 500 }], anticipoPct: 50 } }).data;
  assert.strictEqual(post({ action: 'createInvoice', token: admin.token, tipo: 'anticipo', presupuestoId: b.id, fecha: '2027-01-05' }).ok, false, 'sin aceptar');
  post({ action: 'setBudgetState', token: admin.token, id: b.id, estado: 'aceptado' });
  assert.strictEqual(post({ action: 'billingPending', token: admin.token }).data.anticipos.length, 1);
  const ant = post({ action: 'createInvoice', token: admin.token, tipo: 'anticipo', presupuestoId: b.id, fecha: '2027-01-05' });
  assert.ok(ant.ok, ant.error);
  assert.strictEqual(ant.data.base, 1500);
  assert.strictEqual(ant.data.total, 1815);
  assert.strictEqual(post({ action: 'createInvoice', token: admin.token, tipo: 'anticipo', presupuestoId: b.id, fecha: '2027-01-05' }).ok, false, 'un solo anticipo');
  assert.strictEqual(post({ action: 'billingPending', token: admin.token }).data.anticipos.length, 0);
  assert.strictEqual(post({ action: 'createInvoice', token: admin.token, tipo: 'presupuesto', presupuestoId: b.id, fecha: '2027-01-20' }).ok, false, 'sin cerrar');

  const o = post({ action: 'assignEntry', token: admin.token, entry: { trabajadorId: joanId, fecha: '2027-01-12', clase: 'orden', presupuestoId: b.id } }).data;
  assert.strictEqual(post({ action: 'createInvoice', token: admin.token, dryRun: true, tipo: 'partes', entryIds: [o.id] }).ok, false, 'las órdenes van con el presupuesto');
  post({ action: 'setBudgetState', token: admin.token, id: b.id, estado: 'cerrado', force: true });
  assert.strictEqual(post({ action: 'billingPending', token: admin.token }).data.presupuestos.length, 1);
  const fin = post({ action: 'createInvoice', token: admin.token, tipo: 'presupuesto', presupuestoId: b.id, fecha: '2027-01-20' });
  assert.ok(fin.ok, fin.error);
  assert.strictEqual(fin.data.lineas.length, 3);
  assert.strictEqual(fin.data.lineas[2].importe, -1500);
  assert.strictEqual(fin.data.base, 1500);
  assert.strictEqual(post({ action: 'getBudget', token: admin.token, id: b.id }).data.estado, 'facturado');
  assert.strictEqual(post({ action: 'billingPending', token: admin.token }).data.presupuestos.length, 0);
  post({ action: 'rectifyInvoice', token: admin.token, id: fin.data.id, motivo: 'Cambio de precio' });
  assert.strictEqual(post({ action: 'getBudget', token: admin.token, id: b.id }).data.estado, 'cerrado');
});

test('se puede facturar un parte guardado sin firma, y la rectificativa lo deja por firmar', () => {
  const ctx = setup();
  const { post, admin, joan, joanId, client } = ctx;
  const a = post({ action: 'assignEntry', token: admin.token, entry: { trabajadorId: joanId, fecha: '2027-01-08', clienteId: client.id, clase: 'parte' } }).data;
  const borrador = post({ action: 'billingPending', token: admin.token }).data.partes;
  assert.strictEqual(borrador.length, 0, 'un trabajo por hacer no se factura');
  assert.match(post({ action: 'createInvoice', token: admin.token, dryRun: true, tipo: 'partes', entryIds: [a.id] }).error, /borrador/);
  const r = post({ action: 'saveEntry', token: joan.token, entry: { id: a.id, fecha: '2027-01-08', horas: 1, cliente: a.cliente, estado: 'por_firmar' } });
  assert.ok(r.ok, r.error);
  const pend = post({ action: 'billingPending', token: admin.token }).data.partes;
  assert.deepStrictEqual(pend.map((e) => e.estado), ['por_firmar']);
  const f = post({ action: 'createInvoice', token: admin.token, tipo: 'partes', entryIds: [a.id], fecha: '2027-01-10' });
  assert.ok(f.ok, f.error);
  assert.strictEqual(f.data.base, 40);
  assert.ok(post({ action: 'rectifyInvoice', token: admin.token, id: f.data.id, motivo: 'Prueba' }).ok);
  assert.strictEqual(post({ action: 'getEntry', token: admin.token, id: a.id }).data.estado, 'por_firmar');
});

test('número de desplazamientos: se multiplica por el precio y sale en la factura', () => {
  const ctx = setup();
  const { post, admin, joan, joanId, client } = ctx;
  const a = post({ action: 'assignEntry', token: admin.token, entry: { trabajadorId: joanId, fecha: '2027-01-08', clienteId: client.id, clase: 'sat' } }).data;
  const base = { id: a.id, fecha: '2027-01-08', horas: 2, cliente: a.cliente, desplazamiento: 'mas50', estado: 'hecho', firma: FIRMA };
  assert.match(post({ action: 'saveEntry', token: joan.token, entry: { ...base, desplazamientos: 0 } }).error, /desplazamientos/);
  assert.match(post({ action: 'saveEntry', token: joan.token, entry: { ...base, desplazamientos: 1.5 } }).error, /desplazamientos/);
  const r = post({ action: 'saveEntry', token: joan.token, entry: { ...base, desplazamientos: 3 } });
  assert.ok(r.ok, r.error);
  assert.deepStrictEqual([r.data.desplazamientos, r.data.importeDesplazamiento, r.data.total], [3, 90, 170]);
  const prev = post({ action: 'createInvoice', token: admin.token, dryRun: true, tipo: 'partes', entryIds: [a.id] }).data;
  const linea = prev.lineas.find((l) => /^Desplazamientos/.test(l.descripcion));
  assert.deepStrictEqual([linea.cantidad, linea.precio, linea.importe], [3, 30, 90]);
  assert.strictEqual(prev.base, 170);
});

test('partes antiguos sin número de desplazamientos cuentan uno', () => {
  const ctx = setup();
  const p = doneParte(ctx);
  const { post, admin } = ctx;
  assert.deepStrictEqual([p.desplazamientos, p.importeDesplazamiento], [1, 20]);
  const sinDesp = post({ action: 'getEntry', token: admin.token, id: p.id }).data;
  assert.strictEqual(sinDesp.desplazamientos, 1);
});

test('PDF del parte: DNI de quien firma y datos de la ficha del cliente', () => {
  const ctx = setup();
  const { post, admin, joan, joanId, client } = ctx;
  const a = post({ action: 'assignEntry', token: admin.token, entry: { trabajadorId: joanId, fecha: '2027-01-08', clienteId: client.id, clase: 'sat' } }).data;
  const r = post({ action: 'saveEntry', token: joan.token, entry: { id: a.id, fecha: '2027-01-08', horas: 1, cliente: a.cliente, estado: 'hecho', firma: FIRMA, firmante: 'Marta Soler', firmanteDni: ' 47123456x ' } });
  assert.ok(r.ok, r.error);
  const e = post({ action: 'getEntry', token: joan.token, id: a.id }).data;
  assert.deepStrictEqual([e.firmante, e.firmanteDni, e.clienteNif, e.clienteDireccion], ['Marta Soler', '47123456X', 'B66587833', 'Pol. Les Arenelles, 43814 Vila-rodona']);
  assert.ok(e.firmadoEn && e.firma);
  post({ action: 'reopenEntries', token: admin.token, ids: [a.id] });
  const back = post({ action: 'getEntry', token: admin.token, id: a.id }).data;
  assert.deepStrictEqual([back.estado, back.firmante, back.firmanteDni], ['por_firmar', '', '']);
});
