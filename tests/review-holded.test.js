const test = require('node:test');
const assert = require('node:assert');
const { createBackend } = require('./gas-mock');

function fakeHolded(req) {
  if (req.headers.Authorization !== 'Bearer buena') return [401, { message: 'Unauthorized' }];
  if (req.path === '/estimates' && req.method === 'get') {
    return [200, { items: [{ id: 'est1', document_number: 'P-0007', contact_id: 'c1', contact_name: 'Bar Pepe', description: 'Mantenimiento anual splits', date: '2026-12-01', total: 500, status: 'completed' }], has_more: false, cursor: null }];
  }
  if (req.path === '/estimates/est1') return [200, { id: 'est1', document_number: 'P-0007', contact_id: 'c1', contact_name: 'Bar Pepe', description: 'Mantenimiento anual splits' }];
  if (req.path === '/contacts/c1') return [200, { id: 'c1', billing_address: { address: 'C/ Mayor 5', postal_code: '25001', city: 'Lleida' } }];
  return [404, { message: 'not found' }];
}

function adminLogin(post) {
  const id = post({ action: 'workers' }).data[0].id;
  return post({ action: 'login', workerId: id, pin: '1234' }).data;
}

test('revisión: listar y aprobar visitas', () => {
  const { post } = createBackend();
  const admin = adminLogin(post);
  const w = post({ action: 'saveWorker', token: admin.token, worker: { nombre: 'Joan', pin: '5678' } }).data;
  const joan = post({ action: 'login', workerId: w.id, pin: '5678' }).data;
  for (const [id, fecha] of [['a', '2026-12-01'], ['b', '2026-12-05'], ['c', '2026-12-10']]) {
    assert.ok(post({ action: 'saveEntry', token: joan.token, entry: { id, fecha, horas: 2, cliente: 'X' } }).ok);
  }
  assert.strictEqual(post({ action: 'listEntries', token: joan.token }).ok, false);
  const pend = post({ action: 'listEntries', token: admin.token, filter: { estado: 'pendiente', desde: '2026-12-02' } }).data;
  assert.deepStrictEqual(pend.map((e) => e.id), ['c', 'b']);

  assert.strictEqual(post({ action: 'setEntriesStatus', token: admin.token, ids: ['a', 'b'], estado: 'aprobada' }).data.changed, 2);
  // El trabajador ya no puede editar ni borrar una aprobada
  assert.strictEqual(post({ action: 'saveEntry', token: joan.token, entry: { id: 'a', fecha: '2026-12-01', horas: 3 } }).ok, false);
  assert.strictEqual(post({ action: 'deleteEntry', token: joan.token, id: 'b' }).ok, false);
  // El administrador sí puede corregirla
  const fixed = post({ action: 'saveEntry', token: admin.token, entry: { id: 'a', fecha: '2026-12-01', horas: 3, cliente: 'X' } }).data;
  assert.strictEqual(fixed.horas, 3);
  assert.strictEqual(fixed.estado, 'aprobada');
  assert.strictEqual(fixed.trabajador, 'Joan');
  assert.strictEqual(post({ action: 'listEntries', token: admin.token, filter: { estado: 'aprobada' } }).data.length, 2);
  assert.strictEqual(post({ action: 'setEntriesStatus', token: admin.token, ids: ['a'], estado: 'facturada' }).ok, false);
});

test('Holded: clave y trabajos desde presupuestos', () => {
  const { post, fetches, props } = createBackend({ holded: fakeHolded });
  const admin = adminLogin(post);
  assert.deepStrictEqual(post({ action: 'holdedStatus', token: admin.token }).data, { configured: false });
  const bad = post({ action: 'setHoldedKey', token: admin.token, key: 'mala' });
  assert.strictEqual(bad.ok, false);
  assert.match(bad.error, /no acepta/);
  assert.strictEqual(props.HOLDED_API_KEY, undefined);
  assert.ok(post({ action: 'setHoldedKey', token: admin.token, key: 'buena' }).ok);
  assert.strictEqual(post({ action: 'holdedStatus', token: admin.token }).data.ok, true);

  const ests = post({ action: 'holdedEstimates', token: admin.token }).data;
  assert.strictEqual(ests[0].numero, 'P-0007');
  assert.strictEqual(ests[0].trabajoId, '');

  const job = post({ action: 'jobFromEstimate', token: admin.token, estimateId: 'est1' }).data;
  assert.strictEqual(job.cliente, 'Bar Pepe');
  assert.strictEqual(job.direccion, 'C/ Mayor 5, 25001, Lleida');
  assert.strictEqual(job.presupuesto, 'P-0007');
  // Repetir no duplica
  assert.strictEqual(post({ action: 'jobFromEstimate', token: admin.token, estimateId: 'est1' }).data.id, job.id);
  assert.strictEqual(post({ action: 'holdedEstimates', token: admin.token }).data[0].trabajoId, job.id);
  assert.strictEqual(post({ action: 'config', token: admin.token }).data.jobs[0].presupuesto, 'P-0007');
  assert.ok(fetches.every((f) => f.headers.Accept === 'application/json'));
  // La clave nunca se devuelve
  assert.ok(!JSON.stringify(post({ action: 'holdedStatus', token: admin.token })).includes('buena'));
});
