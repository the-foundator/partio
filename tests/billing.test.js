const test = require('node:test');
const assert = require('node:assert');
const { createBackend } = require('./gas-mock');

function fakeHolded() {
  const invoices = {};
  let n = 0;
  const state = { invoices, calls: [] };
  state.handler = (req) => {
    state.calls.push(req.method + ' ' + req.path);
    if (req.path === '/estimates' && req.method === 'get') return [200, { items: [] }];
    if (req.path === '/estimates/est1') return [200, { id: 'est1', document_number: 'P-7', contact_id: 'c1', contact_name: 'Bar Pepe', description: 'Mantenimiento anual' }];
    if (req.path === '/contacts/c1') return [200, { id: 'c1' }];
    if (req.path === '/documents/convert') {
      const id = 'inv' + (++n);
      invoices[id] = { id, document_number: null, draft: true, contact_id: 'c1', contact_name: 'Bar Pepe', date: '2026-12-20T00:00:00+01:00', from: { id: req.body.source_id, doc_type: 'estimate' },
        lines: [{ line_id: 'l1', name: 'Revisión anual equipos', units: 1, price: 300, tax: 21, taxes: ['s_iva_21'], discount: 0 }], total: 363 };
      return [201, { id }];
    }
    if (req.path === '/invoices' && req.method === 'post') {
      const id = 'inv' + (++n);
      invoices[id] = { id, document_number: null, draft: true, contact_id: req.body.contact_id, lines: req.body.items, total: 0 };
      return [201, { id }];
    }
    const m = req.path.match(/^\/invoices\/(\w+)$/);
    if (m && invoices[m[1]]) {
      if (req.method === 'get') return [200, invoices[m[1]]];
      if (req.method === 'put') { invoices[m[1]] = { ...invoices[m[1]], ...req.body, lines: req.body.items }; delete invoices[m[1]].items; return [200, { id: m[1] }]; }
    }
    return [404, { message: 'not found' }];
  };
  return state;
}

function setup() {
  const h = fakeHolded();
  const b = createBackend({ holded: (r) => h.handler(r) });
  const { post } = b;
  const id = post({ action: 'workers' }).data[0].id;
  const admin = post({ action: 'login', workerId: id, pin: '1234' }).data;
  post({ action: 'setHoldedKey', token: admin.token, key: 'k' });
  const job = post({ action: 'jobFromEstimate', token: admin.token, estimateId: 'est1' }).data;
  const add = (eid, fecha, horas, estado = 'aprobada') => {
    post({ action: 'saveEntry', token: admin.token, entry: { id: eid, trabajoId: job.id, fecha, inicio: '09:00', fin: '11:00', horas, tipo: 'Mantenimiento', descripcion: 'Filtros', materiales: 'Gas R32' } });
    if (estado === 'aprobada') post({ action: 'setEntriesStatus', token: admin.token, ids: [eid], estado });
  };
  return { ...b, h, admin, job, add };
}

test('añade las horas a la factura creada desde el presupuesto', () => {
  const { post, h, admin, job, add } = setup();
  add('a', '2026-12-10', 2);
  add('b', '2026-12-12', 1.5);
  add('p', '2026-12-13', 1, 'pendiente');

  assert.strictEqual(post({ action: 'billToHolded', token: admin.token, trabajoId: job.id, entryIds: ['a', 'p'], precio: 40 }).ok, false, 'pendiente no se factura');
  assert.strictEqual(post({ action: 'billToHolded', token: admin.token, trabajoId: job.id, entryIds: ['a'] }).ok, false, 'sin precio');

  const r = post({ action: 'billToHolded', token: admin.token, trabajoId: job.id, entryIds: ['b', 'a'], precio: 40, precios: { b: 45 } });
  assert.ok(r.ok, r.error);
  assert.strictEqual(r.data.created, true);
  assert.strictEqual(r.data.warning, '');
  const inv = h.invoices[r.data.invoiceId];
  assert.strictEqual(inv.lines.length, 3, 'línea del presupuesto + 2 visitas');
  assert.deepStrictEqual(inv.lines[0], { name: 'Revisión anual equipos', units: 1, price: 300, discount: 0, taxes: ['s_iva_21'] });
  assert.strictEqual(inv.lines[1].units, 2);
  assert.strictEqual(inv.lines[1].price, 40);
  assert.match(inv.lines[1].name, /^Mantenimiento 10\/12\/2026 · Administrador \(09:00-11:00\)$/);
  assert.match(inv.lines[1].description, /Materiales: Gas R32/);
  assert.strictEqual(inv.lines[2].price, 45);
  assert.strictEqual(inv.contact_id, 'c1');
  assert.strictEqual(inv.date, '2026-12-20');

  // Las visitas quedan facturadas y no se pueden volver a facturar
  const billed = post({ action: 'listEntries', token: admin.token, filter: { estado: 'facturada' } }).data;
  assert.deepStrictEqual(billed.map((e) => e.id).sort(), ['a', 'b']);
  assert.strictEqual(post({ action: 'billToHolded', token: admin.token, trabajoId: job.id, entryIds: ['a'], precio: 40 }).ok, false);

  // Segunda tanda: va a la misma factura, sin convertir otra vez
  add('c', '2026-12-15', 3);
  const info = post({ action: 'billingInfo', token: admin.token, trabajoId: job.id }).data;
  assert.strictEqual(info.lastPrice, 40);
  assert.strictEqual(info.invoice.id, r.data.invoiceId);
  const r2 = post({ action: 'billToHolded', token: admin.token, trabajoId: job.id, entryIds: ['c'], precio: 40, agrupar: true });
  assert.strictEqual(r2.data.invoiceId, r.data.invoiceId);
  assert.strictEqual(h.calls.filter((c) => c.includes('convert')).length, 1);
  assert.strictEqual(h.invoices[r.data.invoiceId].lines.length, 4);
  assert.match(h.invoices[r.data.invoiceId].lines[3].name, /Horas de mantenimiento \(1 visitas, 15\/12\/2026\)/);

  // Si la factura ya está aprobada, se niega y ofrece una nueva
  h.invoices[r.data.invoiceId].draft = false;
  add('d', '2026-12-16', 1);
  const r3 = post({ action: 'billToHolded', token: admin.token, trabajoId: job.id, entryIds: ['d'], precio: 40 });
  assert.strictEqual(r3.code, 'invoice_approved');
  const r4 = post({ action: 'billToHolded', token: admin.token, trabajoId: job.id, entryIds: ['d'], precio: 40, target: 'new' });
  assert.ok(r4.ok, r4.error);
  assert.notStrictEqual(r4.data.invoiceId, r.data.invoiceId);
  assert.strictEqual(h.invoices[r4.data.invoiceId].lines.length, 1);
  assert.strictEqual(h.invoices[r4.data.invoiceId].contact_id, 'c1');
});

test('marcar como facturadas a mano (exportación)', () => {
  const { post, admin, job, add } = setup();
  add('a', '2026-12-10', 2);
  assert.strictEqual(post({ action: 'markBilled', token: admin.token, trabajoId: job.id, entryIds: ['a'] }).ok, false);
  assert.strictEqual(post({ action: 'markBilled', token: admin.token, trabajoId: job.id, entryIds: ['a'], factura: 'F260031', precio: 38 }).data.changed, 1);
  const e = post({ action: 'listEntries', token: admin.token, filter: { estado: 'facturada' } }).data[0];
  assert.strictEqual(e.facturaHolded, 'F260031');
  assert.strictEqual(post({ action: 'billingInfo', token: admin.token, trabajoId: job.id }).data.lastPrice, 38);
});

test('trabajo sin Holded no se puede enviar', () => {
  const { post, admin } = setup();
  const j = post({ action: 'saveJob', token: admin.token, job: { nombre: 'Manual', cliente: 'Casa' } }).data;
  post({ action: 'saveEntry', token: admin.token, entry: { id: 'z', trabajoId: j.id, fecha: '2026-12-10', horas: 1 } });
  post({ action: 'setEntriesStatus', token: admin.token, ids: ['z'], estado: 'aprobada' });
  assert.match(post({ action: 'billToHolded', token: admin.token, trabajoId: j.id, entryIds: ['z'], precio: 30 }).error, /Exportar/);
  assert.strictEqual(post({ action: 'billingInfo', token: admin.token, trabajoId: j.id }).data.holded, false);
});

test('desplazamiento: línea al final con precio editable', () => {
  const { post, h, admin, job, add } = setup();
  add('a', '2026-12-10', 2);
  add('b', '2026-12-12', 1);
  const r = post({ action: 'billToHolded', token: admin.token, trabajoId: job.id, entryIds: ['a', 'b'], precio: 40, desplazamiento: 25 });
  assert.ok(r.ok, r.error);
  const lines = h.invoices[r.data.invoiceId].lines;
  const last = lines[lines.length - 1];
  assert.strictEqual(lines.length, 4);
  assert.strictEqual(last.name, 'Desplazamiento');
  assert.strictEqual(last.units, 2);
  assert.strictEqual(last.price, 25);
  assert.strictEqual(last.description, '10/12/2026, 12/12/2026');
  assert.strictEqual(post({ action: 'billingInfo', token: admin.token, trabajoId: job.id }).data.lastTravel, 25);
  // 0 = sin línea de desplazamiento
  add('c', '2026-12-13', 1);
  const r2 = post({ action: 'billToHolded', token: admin.token, trabajoId: job.id, entryIds: ['c'], precio: 40, desplazamiento: 0 });
  assert.strictEqual(h.invoices[r2.data.invoiceId].lines.length, 5);
});
