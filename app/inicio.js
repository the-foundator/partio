// Inicio (oficina): la primera pantalla del administrador. Trabajos de hoy y mañana de todo el equipo,
// lo que queda por facturar (con «Facturar» en cada cliente) y los presupuestos abiertos.
import { call } from './api.js';
import { esc, today, addDays, toast, eur, fmtHours, entryCache, ESTADO_TAG } from './ui.js';
import { invoiceSheet } from './facturas.js';
import { downloadSheetPdf, pdfName } from './pdf.js';

const $view = () => document.getElementById('view');
// Inicio también se abre sin ruta (#, #/ o vacío): es la pantalla por defecto del administrador.
const isCurrent = () => /^(#\/?)?$/.test(location.hash) || location.hash.startsWith('#/inicio');
const errorBox = (msg) => `<section class="card"><div class="error"><span>${esc(msg)}</span><button type="button" class="small" data-retry>Reintentar</button></div></section>`;
const skel = '<section class="card"><div class="skel" aria-label="Cargando"><i></i><i></i><i></i></div></section>';
const longDate = (iso) => new Date(iso + 'T12:00').toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'short' });

export async function viewHome() {
  const $v = $view();
  const t = today();
  const head = `<div class="page-head home-head"><h1>Inicio</h1><span class="muted">${esc(longDate(t))}</span></div>`;
  $v.innerHTML = head + skel;
  let jobs, pending, budgets;
  try {
    [jobs, pending, budgets] = await Promise.all([
      call('listEntries', { filter: { desde: t, hasta: addDays(t, 1) } }),
      call('billingPending'),
      call('listBudgets')
    ]);
  } catch (err) {
    $v.innerHTML = head + errorBox(err.message);
    return;
  }
  if (!isCurrent()) return;
  jobs.forEach((e) => entryCache.set(e.id, e));
  pending.partes.forEach((e) => entryCache.set(e.id, e));

  const sortJobs = (l) => l.sort((a, b) => ((a.horaInicio || '') + a.trabajador + (a.numero || '')).localeCompare((b.horaInicio || '') + b.trabajador + (b.numero || ''), 'es'));
  const day = (d) => sortJobs(jobs.filter((e) => e.fecha === d));
  // Filas como en la maqueta: número y cliente, debajo tipo y técnico, y el estado a la derecha.
  const jobHref = (e) => `#/${e.estado === 'por_hacer' ? 'asignar' : 'parte'}/${encodeURIComponent(e.id)}`;
  const jobRow = (e) => `
    <a class="hrow" href="${jobHref(e)}">
      <span class="hl"><span class="hn"><b class="num">${esc(e.numero || '—')}</b>${esc(e.cliente || 'Sin cliente')}</span><span class="hs">${[e.tipo, e.trabajador].filter(Boolean).map(esc).join(' · ')}</span></span>
      ${ESTADO_TAG[e.estado] || ''}
    </a>`;
  const group = (title, l, empty) => `
    <div class="gt"><span>${title}</span><span class="num">${l.length}</span></div>
    <div class="g">${l.length ? l.map(jobRow).join('') : `<div class="empty"><p>${empty}</p></div>`}</div>`;

  // Partes hechos, agrupados por cliente: cada grupo es una factura.
  const groups = new Map();
  pending.partes.forEach((e) => {
    const k = e.clienteId || 'nombre:' + e.cliente;
    if (!groups.has(k)) groups.set(k, { cliente: e.cliente, list: [] });
    groups.get(k).list.push(e);
  });
  const bills = [...groups.values()].map((g) => ({ ...g, total: g.list.reduce((s, e) => s + Number(e.total || 0), 0), horas: g.list.reduce((s, e) => s + Number(e.horas || 0), 0) }));
  const otros = pending.presupuestos.length + pending.anticipos.length;
  const totalPartes = bills.reduce((s, b) => s + b.total, 0);
  const open = budgets.filter((b) => b.estado === 'borrador' || b.estado === 'aceptado');

  $v.innerHTML = head + `
    <div class="home">
      <section>
        ${group('Hoy', day(t), 'Nadie tiene trabajos hoy.')}
        ${group('Mañana', day(addDays(t, 1)), 'Nada planificado para mañana.')}
      </section>
      <section>
        <div class="gt"><span>Por facturar</span><span class="num">${pending.partes.length === 1 ? '1 parte' : `${pending.partes.length} partes`}</span></div>
        <div class="g">
          <div class="home-total"><strong class="num">${eur(totalPartes)}</strong><span class="muted small">Sin IVA</span></div>
          ${bills.map((b, i) => `
            <div class="hrow">
              <span class="hl"><span class="hn">${esc(b.cliente || 'Sin cliente')}</span><span class="hs">${b.list.length === 1 ? '1 parte' : `${b.list.length} partes`} · ${fmtHours(b.horas)}</span></span>
              <span class="hend"><span class="amt">${eur(b.total)}</span><button type="button" class="soft" data-bill="${i}">Facturar</button></span>
            </div>`).join('')}
          ${otros ? `<a class="rowbtn" href="#/facturas">Presupuestos y anticipos (${otros}) ›</a>` : ''}
          ${!bills.length && !otros ? '<div class="empty"><p>No hay nada pendiente de facturar.</p></div>' : ''}
        </div>
        <div class="gt"><span>Presupuestos abiertos</span><span class="num">${open.length}</span></div>
        <div class="g">${open.length ? open.slice(0, 5).map((b) => `
          <a class="hrow" href="#/presupuesto/${encodeURIComponent(b.id)}">
            <span class="hl"><span class="hn">${esc(b.cliente)}</span><span class="hs">${esc(b.ref)}${b.asunto ? ' · ' + esc(b.asunto) : ''}</span></span>
            <span class="amt">${eur(b.base)}</span>
          </a>`).join('') + (open.length > 5 ? '<a class="rowbtn" href="#/presupuestos">Ver todos ›</a>' : '') : '<div class="empty"><p>No hay presupuestos abiertos.</p></div>'}</div>
      </section>
    </div>`;

  $v.querySelectorAll('[data-bill]').forEach((btn) => {
    btn.onclick = () => billGroup(bills[Number(btn.dataset.bill)], btn);
  });
}

/** Factura los partes de un cliente desde Inicio. Si falta algo (ficha o NIF), abre la pantalla de nueva factura. */
async function billGroup(g, btn) {
  const ids = g.list.map((e) => e.id);
  const fullForm = () => { location.hash = '#/factura/nueva/partes/' + ids.map(encodeURIComponent).join(','); };
  btn.disabled = true;
  let prev;
  try {
    prev = await call('createInvoice', { tipo: 'partes', entryIds: ids, dryRun: true });
  } catch (err) {
    btn.disabled = false;
    if (err.code === 'need_client') return fullForm();
    return toast(err.message, 'error');
  }
  if (!prev.clienteNif) { btn.disabled = false; return fullForm(); }
  if (!confirm(`¿Emitir la factura a ${prev.cliente} por ${eur(prev.total)} (IVA incluido)? Después no se podrá borrar.`)) { btn.disabled = false; return; }
  btn.textContent = 'Facturando…';
  let f;
  try {
    const t = today();
    f = await call('createInvoice', { tipo: 'partes', entryIds: ids, fecha: t, vencimiento: t, formaPago: 'TRANSFERENCIA BANCARIA' });
  } catch (err) {
    btn.disabled = false;
    btn.textContent = 'Facturar';
    return toast(err.message, 'error');
  }
  toast(`Factura ${f.ref} · ${f.cliente}`, 'ok', {
    label: 'Descargar PDF',
    run: async (b) => {
      b.disabled = true;
      b.textContent = 'Generando…';
      try {
        const full = await call('getInvoice', { id: f.id });
        const tmp = document.createElement('div');
        tmp.innerHTML = invoiceSheet(full);
        await downloadSheetPdf(tmp.firstElementChild, pdfName('Factura', full.ref, full.cliente));
        b.textContent = 'Descargado';
      } catch (err) {
        b.disabled = false;
        b.textContent = 'Descargar PDF';
        toast(err.message, 'error');
      }
    }
  });
  if (isCurrent()) viewHome();
}
