const test = require('node:test');
const assert = require('node:assert');
const { createBackend, SQLITE } = require('./gas-mock');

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

test('lista de partes con filtros y migración de estados antiguos', { skip: SQLITE && 'solo Apps Script' }, () => {
  const { post, sheets } = createBackend();
  const admin = adminLogin(post);
  for (const [id, fecha, estado] of [['a', '2026-12-01', 'por_hacer'], ['b', '2026-12-05', 'por_firmar'], ['c', '2026-12-10', 'por_firmar']]) {
    assert.ok(post({ action: 'saveEntry', token: admin.token, entry: { id, fecha, horas: 2, cliente: 'X', estado } }).ok);
  }
  const list = post({ action: 'listEntries', token: admin.token, filter: { estado: 'por_firmar', desde: '2026-12-02' } }).data;
  assert.deepStrictEqual(list.map((e) => e.id), ['c', 'b']);
  assert.ok(sheets.Partes && !sheets.Visitas);
  // Una fila antigua con estado "aprobada" se lee como "hecho"
  const rows = sheets.Partes.rows;
  rows[1][17] = 'aprobada';
  assert.strictEqual(post({ action: 'listEntries', token: admin.token, filter: { estado: 'hecho' } }).data.length, 1);
});

test('Holded: clave y trabajos desde presupuestos', { skip: SQLITE && 'solo Apps Script' }, () => {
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
  const job = post({ action: 'jobFromEstimate', token: admin.token, estimateId: 'est1' }).data;
  assert.strictEqual(job.direccion, 'C/ Mayor 5, 25001, Lleida');
  assert.strictEqual(post({ action: 'jobFromEstimate', token: admin.token, estimateId: 'est1' }).data.id, job.id);
  assert.strictEqual(post({ action: 'holdedEstimates', token: admin.token }).data[0].trabajoId, job.id);
  assert.ok(fetches.every((f) => f.headers.Accept === 'application/json'));
  assert.ok(!JSON.stringify(post({ action: 'holdedStatus', token: admin.token })).includes('buena'));
});
