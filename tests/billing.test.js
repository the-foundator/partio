const test = require('node:test');
const assert = require('node:assert');
const { createBackend, SQLITE } = require('./gas-mock');
const { FIRMA } = require('./helpers');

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
  const add = (eid, fecha, horas, estado = 'hecho', extra = {}) => {
    const r = post({ action: 'saveEntry', token: admin.token, entry: { id: eid, trabajoId: job.id, fecha, horas, tipo: 'Mantenimiento', descripcion: 'Filtros', estado, firma: estado === 'hecho' ? FIRMA : '', ...extra } });
    assert.ok(r.ok, r.error);
    return r.data;
  };
  return { ...b, h, admin, job, add };
}

test('añade los partes firmados a la factura creada desde el presupuesto', { skip: SQLITE && 'solo Apps Script' }, () => {
  const { post, h, admin, job, add } = setup();
  const pa = add('a', '2026-12-10', 2, 'hecho', { desplazamiento: 'mas50', materiales: [{ nombre: 'Gas R32', sitio: 'Escoda', precio: 45 }] });
  add('b', '2026-12-12', 1.5);
  add('p', '2026-12-13', 1, 'por_firmar');

  assert.match(post({ action: 'billToHolded', token: admin.token, trabajoId: job.id, entryIds: ['a', 'p'] }).error, /firmados/);

  const r = post({ action: 'billToHolded', token: admin.token, trabajoId: job.id, entryIds: ['b', 'a'] });
  assert.ok(r.ok, r.error);
  assert.strictEqual(r.data.created, true);
  assert.strictEqual(r.data.warning, '');
  const inv = h.invoices[r.data.invoiceId];
  assert.deepStrictEqual(inv.lines[0], { name: 'Revisión anual equipos', units: 1, price: 300, discount: 0, taxes: ['s_iva_21'] });
  const names = inv.lines.slice(1).map((l) => [l.name, l.units, l.price]);
  assert.deepStrictEqual(names, [
    [`Mantenimiento · Parte Nº ${pa.numero} · 10/12/2026`, 2, 40],
    [`Desplazamiento (más de 50 km) · Parte Nº ${pa.numero} · 10/12/2026`, 1, 30],
    [`Gas R32 · Parte Nº ${pa.numero} · 10/12/2026`, 1, 45],
    ['Mantenimiento · Parte Nº 0002 · 12/12/2026', 1.5, 40]
  ]);
  assert.strictEqual(inv.lines[3].description, 'Comprado en Escoda');
  assert.strictEqual(inv.contact_id, 'c1');
  assert.strictEqual(inv.date, '2026-12-20');

  const billed = post({ action: 'listEntries', token: admin.token, filter: { estado: 'facturado' } }).data;
  assert.deepStrictEqual(billed.map((e) => e.id).sort(), ['a', 'b']);
  assert.strictEqual(post({ action: 'billToHolded', token: admin.token, trabajoId: job.id, entryIds: ['a'] }).ok, false);
  assert.match(post({ action: 'saveEntry', token: admin.token, entry: { id: 'a', fecha: '2026-12-10', horas: 1 } }).error, /facturado/);

  // Segunda tanda: misma factura, sin convertir otra vez
  add('c', '2026-12-15', 3);
  const info = post({ action: 'billingInfo', token: admin.token, trabajoId: job.id }).data;
  assert.strictEqual(info.invoice.id, r.data.invoiceId);
  const r2 = post({ action: 'billToHolded', token: admin.token, trabajoId: job.id, entryIds: ['c'] });
  assert.strictEqual(r2.data.invoiceId, r.data.invoiceId);
  assert.strictEqual(h.calls.filter((c) => c.includes('convert')).length, 1);
  assert.strictEqual(h.invoices[r.data.invoiceId].lines.length, 6);

  // Factura ya aprobada: se niega y ofrece una nueva
  h.invoices[r.data.invoiceId].draft = false;
  add('d', '2026-12-16', 1);
  assert.strictEqual(post({ action: 'billToHolded', token: admin.token, trabajoId: job.id, entryIds: ['d'] }).code, 'invoice_approved');
  const r4 = post({ action: 'billToHolded', token: admin.token, trabajoId: job.id, entryIds: ['d'], target: 'new' });
  assert.ok(r4.ok, r4.error);
  assert.notStrictEqual(r4.data.invoiceId, r.data.invoiceId);
  assert.strictEqual(h.invoices[r4.data.invoiceId].lines.length, 1);
});

test('marcar como facturadas a mano (exportación)', { skip: SQLITE && 'solo Apps Script' }, () => {
  const { post, admin, job, add } = setup();
  add('a', '2026-12-10', 2);
  assert.strictEqual(post({ action: 'markBilled', token: admin.token, trabajoId: job.id, entryIds: ['a'] }).ok, false);
  assert.strictEqual(post({ action: 'markBilled', token: admin.token, trabajoId: job.id, entryIds: ['a'], factura: 'F260031' }).data.changed, 1);
  const e = post({ action: 'listEntries', token: admin.token, filter: { estado: 'facturado' } }).data[0];
  assert.strictEqual(e.facturaHolded, 'F260031');
});

test('trabajo sin Holded no se puede enviar', { skip: SQLITE && 'solo Apps Script' }, () => {
  const { post, admin } = setup();
  const j = post({ action: 'saveJob', token: admin.token, job: { nombre: 'Manual', cliente: 'Casa' } }).data;
  post({ action: 'saveEntry', token: admin.token, entry: { id: 'z', trabajoId: j.id, fecha: '2026-12-10', horas: 1, estado: 'hecho', firma: FIRMA } });
  assert.match(post({ action: 'billToHolded', token: admin.token, trabajoId: j.id, entryIds: ['z'] }).error, /Exportar/);
  assert.strictEqual(post({ action: 'billingInfo', token: admin.token, trabajoId: j.id }).data.holded, false);
});
