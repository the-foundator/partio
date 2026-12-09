// Pantallas del administrador: revisión, resumen, trabajos y ajustes de administración.
import { call, store, fetchConfig, fetchWorkers } from './api.js';
import { esc, fmtHours, fmtDate, toast, weekStart, monthStart, addDays, today, entryCache } from './ui.js';

const $view = () => document.getElementById('view');
const isCurrent = (route) => location.hash.startsWith('#/' + route);

const STATUS = {
  pendiente: '<span class="tag">Pendiente</span>',
  aprobada: '<span class="tag ok">Aprobada</span>',
  facturada: '<span class="tag ok">Facturada</span>'
};

let workersCache = null;
async function workers() {
  if (!workersCache) workersCache = await call('listWorkers');
  return workersCache;
}

function jobLabel(e) {
  return [e.trabajo, e.cliente].filter(Boolean).join(' · ') || 'Sin trabajo';
}

// ---------------------------------------------------------------- revisión

const reviewFilter = { estado: 'pendiente', trabajadorId: '', trabajoId: '', desde: '', hasta: '' };

export async function viewReview() {
  const $v = $view();
  $v.innerHTML = '<section class="card"><h1>Revisión</h1><p class="muted">Cargando…</p></section>';
  let list;
  let ws;
  try {
    [ws, list] = await Promise.all([workers(), call('listEntries', { filter: reviewFilter }), fetchConfig().catch(() => {})]);
  } catch (err) {
    $v.innerHTML = `<section class="card"><h1>Revisión</h1><p class="error">${esc(err.message)}</p></section>`;
    return;
  }
  if (!isCurrent('revision')) return;
  list.forEach((e) => entryCache.set(e.id, e));
  const jobs = store.config().jobs;
  const total = list.reduce((s, e) => s + Number(e.horas || 0), 0);
  const opt = (v, label, cur) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(label)}</option>`;

  $v.innerHTML = `
    <section class="card">
      <h1>Revisión</h1>
      <div class="filters">
        <label>Estado
          <select data-f="estado">
            ${opt('pendiente', 'Pendientes', reviewFilter.estado)}${opt('aprobada', 'Aprobadas', reviewFilter.estado)}
            ${opt('facturada', 'Facturadas', reviewFilter.estado)}${opt('', 'Todas', reviewFilter.estado)}
          </select>
        </label>
        <label>Trabajador
          <select data-f="trabajadorId">${opt('', 'Todos', reviewFilter.trabajadorId)}${ws.map((w) => opt(w.id, w.nombre, reviewFilter.trabajadorId)).join('')}</select>
        </label>
        <label>Trabajo
          <select data-f="trabajoId">${opt('', 'Todos', reviewFilter.trabajoId)}${jobs.map((j) => opt(j.id, j.nombre, reviewFilter.trabajoId)).join('')}</select>
        </label>
        <label>Desde <input type="date" data-f="desde" value="${esc(reviewFilter.desde)}"></label>
        <label>Hasta <input type="date" data-f="hasta" value="${esc(reviewFilter.hasta)}"></label>
      </div>
      <div class="row between bar">
        <label class="check"><input type="checkbox" id="all"> Seleccionar todas</label>
        <strong class="total">${list.length} visitas · ${fmtHours(total)}</strong>
      </div>
      ${list.length ? '' : '<p class="muted">No hay visitas con estos filtros.</p>'}
      <ul class="entries review">
        ${list.map((e) => `
          <li>
            <label class="check">${e.estado === 'facturada' ? '<span class="nocheck"></span>' : `<input type="checkbox" data-id="${esc(e.id)}">`}</label>
            <a href="#/editar/${encodeURIComponent(e.id)}">
              <div class="row between">
                <strong>${esc(fmtDate(e.fecha))}${e.inicio ? ` ${esc(e.inicio)}–${esc(e.fin)}` : ''} · ${fmtHours(e.horas)} · ${esc(e.trabajador)}</strong>
                ${STATUS[e.estado] || ''}
              </div>
              <div>${esc(jobLabel(e))} <span class="muted">(${esc(e.tipo)})</span></div>
              <div class="muted">${esc(e.direccion)}</div>
              ${e.descripcion ? `<div class="muted clip">${esc(e.descripcion)}</div>` : ''}
              ${e.materiales ? `<div class="muted clip">Materiales: ${esc(e.materiales)}</div>` : ''}
              ${e.facturaHolded ? `<div class="muted">Factura: ${esc(e.facturaHolded)}</div>` : ''}
            </a>
          </li>`).join('')}
      </ul>
      <div class="actions sticky-actions">
        <button id="unapprove">Volver a pendiente</button>
        <button id="approve" class="primary">Aprobar seleccionadas</button>
      </div>
    </section>`;

  $v.querySelectorAll('[data-f]').forEach((el) => {
    el.onchange = () => { reviewFilter[el.dataset.f] = el.value; viewReview(); };
  });
  const boxes = () => [...$v.querySelectorAll('input[data-id]')];
  $v.querySelector('#all').onchange = (ev) => boxes().forEach((b) => { b.checked = ev.target.checked; });
  const setStatus = async (estado) => {
    const ids = boxes().filter((b) => b.checked).map((b) => b.dataset.id);
    if (!ids.length) return toast('Selecciona alguna visita');
    try {
      const r = await call('setEntriesStatus', { ids, estado });
      toast(`${r.changed} ${r.changed === 1 ? 'visita' : 'visitas'} ${estado === 'aprobada' ? 'aprobada(s)' : 'vuelta(s) a pendiente'}`, 'ok');
      viewReview();
    } catch (err) { toast(err.message, 'error'); }
  };
  $v.querySelector('#approve').onclick = () => setStatus('aprobada');
  $v.querySelector('#unapprove').onclick = () => setStatus('pendiente');
}

// ---------------------------------------------------------------- resumen

let summaryPeriod = 'semana';

function periodRange(p) {
  const t = today();
  if (p === 'semana') return [weekStart(), t];
  if (p === 'semana-ant') { const s = addDays(weekStart(), -7); return [s, addDays(s, 6)]; }
  if (p === 'mes') return [monthStart(), t];
  if (p === 'mes-ant') {
    const d = new Date();
    const s = new Date(d.getFullYear(), d.getMonth() - 1, 1).toLocaleDateString('sv-SE');
    return [s, addDays(monthStart(), -1)];
  }
  return [t.slice(0, 4) + '-01-01', t];
}

function groupTable(title, list, keyFn) {
  const groups = new Map();
  for (const e of list) {
    const k = keyFn(e);
    const g = groups.get(k) || { horas: 0, pendiente: 0, aprobada: 0, facturada: 0, visitas: 0 };
    const h = Number(e.horas || 0);
    g.horas += h;
    g[e.estado] = (g[e.estado] || 0) + h;
    g.visitas++;
    groups.set(k, g);
  }
  const rows = [...groups.entries()].sort((a, b) => b[1].horas - a[1].horas);
  return `
    <section class="card">
      <h2>${esc(title)}</h2>
      ${rows.length ? `
      <table class="table data">
        <thead><tr><th></th><th>Visitas</th><th>Total</th><th>Pendiente</th><th>Aprobado</th><th>Facturado</th></tr></thead>
        <tbody>
          ${rows.map(([k, g]) => `<tr><td>${esc(k)}</td><td>${g.visitas}</td><td><strong>${fmtHours(g.horas)}</strong></td><td>${fmtHours(g.pendiente)}</td><td>${fmtHours(g.aprobada)}</td><td>${fmtHours(g.facturada)}</td></tr>`).join('')}
        </tbody>
      </table>` : '<p class="muted">Sin visitas en este periodo.</p>'}
    </section>`;
}

export async function viewSummary() {
  const $v = $view();
  const [desde, hasta] = periodRange(summaryPeriod);
  $v.innerHTML = '<section class="card"><h1>Resumen</h1><p class="muted">Cargando…</p></section>';
  let list;
  try { list = await call('listEntries', { filter: { desde, hasta } }); } catch (err) {
    $v.innerHTML = `<section class="card"><h1>Resumen</h1><p class="error">${esc(err.message)}</p></section>`;
    return;
  }
  if (!isCurrent('resumen')) return;
  const sum = (f) => list.filter(f).reduce((s, e) => s + Number(e.horas || 0), 0);
  const periods = [['semana', 'Esta semana'], ['semana-ant', 'Semana pasada'], ['mes', 'Este mes'], ['mes-ant', 'Mes pasado'], ['anio', 'Este año']];
  $v.innerHTML = `
    <section class="card">
      <div class="row between">
        <h1>Resumen</h1>
        <select id="period">${periods.map(([k, l]) => `<option value="${k}" ${k === summaryPeriod ? 'selected' : ''}>${l}</option>`).join('')}</select>
      </div>
      <p class="muted">Del ${esc(fmtDate(desde))} al ${esc(fmtDate(hasta))}</p>
      <div class="stats">
        <div class="stat"><span>Horas totales</span><strong>${fmtHours(sum(() => true))}</strong></div>
        <div class="stat"><span>Por revisar</span><strong>${fmtHours(sum((e) => e.estado === 'pendiente'))}</strong></div>
        <div class="stat"><span>Aprobadas sin facturar</span><strong>${fmtHours(sum((e) => e.estado === 'aprobada'))}</strong></div>
        <div class="stat"><span>Facturadas</span><strong>${fmtHours(sum((e) => e.estado === 'facturada'))}</strong></div>
      </div>
    </section>
    ${groupTable('Por trabajador', list, (e) => e.trabajador || '—')}
    ${groupTable('Por trabajo / cliente', list, jobLabel)}`;
  $v.querySelector('#period').onchange = (ev) => { summaryPeriod = ev.target.value; viewSummary(); };
}

// ---------------------------------------------------------------- trabajos

export async function viewJobs() {
  const $v = $view();
  $v.innerHTML = `
    <section class="card" id="jobs-card"><h1>Trabajos abiertos</h1><p class="muted">Cargando…</p></section>
    <section class="card" id="holded-card"><h2>Abrir trabajo desde un presupuesto de Holded</h2><p class="muted">Cargando presupuestos…</p></section>`;
  try { await fetchConfig(); } catch (err) { toast(err.message, 'error'); }
  if (!isCurrent('trabajos')) return;
  renderJobs($v.querySelector('#jobs-card'));
  renderEstimates($v.querySelector('#holded-card'));
}

function renderJobs($el) {
  const jobs = store.config().jobs;
  $el.innerHTML = `
    <h1>Trabajos abiertos</h1>
    <p class="muted">Los técnicos eligen el trabajo de esta lista al registrar una visita.</p>
    <table class="table">
      <thead><tr><th>Trabajo</th><th>Cliente</th><th>Dirección</th><th>Presupuesto</th><th></th></tr></thead>
      <tbody>
        ${jobs.map((j) => `
          <tr data-id="${esc(j.id)}">
            <td><input name="nombre" value="${esc(j.nombre)}"></td>
            <td><input name="cliente" value="${esc(j.cliente)}"></td>
            <td><input name="direccion" value="${esc(j.direccion)}"></td>
            <td>${j.presupuesto ? `<span class="tag">${esc(j.presupuesto)}</span>` : '<span class="muted">—</span>'}</td>
            <td class="row"><button class="small" data-save>Guardar</button><button class="small" data-close>Cerrar</button></td>
          </tr>`).join('')}
        <tr data-id="">
          <td><input name="nombre" placeholder="Nuevo trabajo"></td>
          <td><input name="cliente" placeholder="Cliente"></td>
          <td><input name="direccion" placeholder="Dirección"></td>
          <td></td>
          <td><button class="small primary" data-save>Añadir</button></td>
        </tr>
      </tbody>
    </table>`;
  const save = async (tr, extra = {}) => {
    const d = Object.fromEntries([...tr.querySelectorAll('input')].map((i) => [i.name, i.value.trim()]));
    try {
      await call('saveJob', { job: { id: tr.dataset.id || undefined, ...d, ...extra } });
      toast(extra.estado === 'cerrado' ? 'Trabajo cerrado' : 'Trabajo guardado', 'ok');
      viewJobs();
    } catch (err) { toast(err.message, 'error'); }
  };
  $el.querySelectorAll('[data-save]').forEach((b) => { b.onclick = () => save(b.closest('tr')); });
  $el.querySelectorAll('[data-close]').forEach((b) => {
    b.onclick = () => { if (confirm('¿Cerrar este trabajo? Ya no aparecerá en la lista de los técnicos.')) save(b.closest('tr'), { estado: 'cerrado' }); };
  });
}

const EST_STATUS = { pending: 'Pendiente', completed: 'Aceptado', partial: 'Parcial', cancelled: 'Cancelado', failed: 'Rechazado', overdue: 'Vencido' };

async function renderEstimates($el) {
  let list;
  try {
    list = await call('holdedEstimates', {});
  } catch (err) {
    $el.innerHTML = `
      <h2>Abrir trabajo desde un presupuesto de Holded</h2>
      <p class="muted">${err.code === 'holded_key'
        ? 'Para ver aquí los presupuestos, pon la clave de la API de Holded en <a href="#/ajustes">Ajustes</a>.'
        : esc(err.message)}</p>`;
    return;
  }
  $el.innerHTML = `
    <h2>Abrir trabajo desde un presupuesto de Holded</h2>
    <p class="muted">Últimos 50 presupuestos. Al abrir un trabajo se copian el cliente y su dirección, y las horas quedarán ligadas a ese presupuesto para facturarlas.</p>
    <table class="table data">
      <thead><tr><th>Nº</th><th>Fecha</th><th>Cliente</th><th>Descripción</th><th>Estado</th><th></th></tr></thead>
      <tbody>
        ${list.map((e) => `
          <tr>
            <td>${esc(e.numero)}</td>
            <td>${esc(fmtDate(String(e.fecha).slice(0, 10)))}</td>
            <td>${esc(e.cliente)}</td>
            <td class="clip">${esc(e.descripcion)}</td>
            <td>${esc(EST_STATUS[e.estado] || e.estado || '')}</td>
            <td>${e.trabajoId ? '<span class="tag ok">Abierto</span>' : `<button class="small primary" data-est="${esc(e.id)}">Abrir trabajo</button>`}</td>
          </tr>`).join('')}
      </tbody>
    </table>`;
  $el.querySelectorAll('[data-est]').forEach((b) => {
    b.onclick = async () => {
      b.disabled = true;
      try {
        await call('jobFromEstimate', { estimateId: b.dataset.est });
        toast('Trabajo abierto', 'ok');
        viewJobs();
      } catch (err) { b.disabled = false; toast(err.message, 'error'); }
    };
  });
}

// ---------------------------------------------------------------- ajustes de administración

export async function renderAdminSettings($el) {
  $el.innerHTML = '<section class="card"><p class="muted">Cargando administración…</p></section>';
  let ws, sheet, holded;
  try {
    workersCache = null;
    [ws, sheet, holded] = await Promise.all([workers(), call('sheetUrl'), call('holdedStatus')]);
  } catch (err) {
    $el.innerHTML = `<section class="card"><p class="error">${esc(err.message)}</p></section>`;
    return;
  }
  const holdedText = !holded.configured ? '<span class="tag warn">Sin conectar</span>'
    : holded.ok ? '<span class="tag ok">Conectado</span>'
    : `<span class="tag error">Error: ${esc(holded.error)}</span>`;
  $el.innerHTML = `
    <section class="card">
      <h2>Holded ${holdedText}</h2>
      <p class="muted">En Holded: <em>Configuración → Desarrolladores → Nueva clave de API</em>. La clave se guarda solo en el servidor de Google, nunca en la tablet.</p>
      <form id="holded-form" class="row">
        <input name="key" type="password" autocomplete="off" placeholder="${holded.configured ? 'Clave guardada (escribe otra para cambiarla)' : 'Pega aquí la clave de la API'}">
        <button class="primary">Guardar</button>
      </form>
    </section>
    <section class="card">
      <h2>Trabajadores</h2>
      <table class="table">
        <thead><tr><th>Nombre</th><th>Rol</th><th>Activo</th><th>Nuevo PIN</th><th></th></tr></thead>
        <tbody>
          ${ws.map((w) => `
            <tr data-id="${esc(w.id)}">
              <td><input name="nombre" value="${esc(w.nombre)}"></td>
              <td><select name="rol"><option value="trabajador">Trabajador</option><option value="admin" ${w.rol === 'admin' ? 'selected' : ''}>Administrador</option></select></td>
              <td><input type="checkbox" name="activo" ${w.activo ? 'checked' : ''}></td>
              <td><input name="pin" inputmode="numeric" maxlength="6" placeholder="sin cambios"></td>
              <td><button class="small" data-save-worker>Guardar</button></td>
            </tr>`).join('')}
          <tr data-id="">
            <td><input name="nombre" placeholder="Nombre"></td>
            <td><select name="rol"><option value="trabajador">Trabajador</option><option value="admin">Administrador</option></select></td>
            <td><input type="checkbox" name="activo" checked disabled></td>
            <td><input name="pin" inputmode="numeric" maxlength="6" placeholder="PIN"></td>
            <td><button class="small primary" data-save-worker>Añadir</button></td>
          </tr>
        </tbody>
      </table>
    </section>
    <section class="card">
      <h2>Hoja de datos</h2>
      <p>Todas las visitas están en <a href="${esc(sheet.url)}" target="_blank" rel="noopener">la hoja de Google “Partio datos”</a>.</p>
    </section>`;

  $el.querySelector('#holded-form').onsubmit = async (ev) => {
    ev.preventDefault();
    const key = ev.target.key.value.trim();
    if (!key) return;
    const btn = ev.target.querySelector('button');
    btn.disabled = true;
    btn.textContent = 'Comprobando…';
    try {
      await call('setHoldedKey', { key });
      toast('Holded conectado', 'ok');
    } catch (err) { toast(err.message, 'error'); }
    renderAdminSettings($el);
  };

  const rowData = (tr) => Object.fromEntries([...tr.querySelectorAll('input,select')].map((i) => [i.name, i.type === 'checkbox' ? i.checked : i.value.trim()]));
  $el.querySelectorAll('[data-save-worker]').forEach((b) => {
    b.onclick = async () => {
      const tr = b.closest('tr');
      const d = rowData(tr);
      try {
        await call('saveWorker', { worker: { id: tr.dataset.id || undefined, nombre: d.nombre, rol: d.rol, activo: d.activo, pin: d.pin || undefined } });
        toast('Trabajador guardado', 'ok');
        fetchWorkers().catch(() => {});
        renderAdminSettings($el);
      } catch (err) { toast(err.message, 'error'); }
    };
  });
}

// ---------------------------------------------------------------- facturación

const IVA = [['s_iva_21', '21 %', 21], ['s_iva_10', '10 %', 10], ['s_iva_4', '4 %', 4], ['s_iva_0', '0 %', 0]];
const billing = { key: '', precio: '', desplazamiento: '', iva: 's_iva_21', agrupar: false, precios: {}, unchecked: new Set() };
const eur = (n) => Number(n).toLocaleString('es-ES', { style: 'currency', currency: 'EUR' });
const dEs = (iso) => String(iso).split('-').reverse().join('/');

// Misma redacción que las líneas que el servidor envía a Holded (backend/Code.gs, invoiceItems_).
function billingLines(entries) {
  const lines = hourLines(entries);
  const travel = Number(billing.desplazamiento);
  if (entries.length && billing.desplazamiento !== '' && travel > 0) {
    lines.push({ name: 'Desplazamiento', description: entries.map((e) => dEs(e.fecha)).join(', '), units: entries.length, price: travel });
  }
  return lines;
}

function hourLines(entries) {
  const priceOf = (e) => Number(billing.precios[e.id] !== undefined && billing.precios[e.id] !== '' ? billing.precios[e.id] : billing.precio);
  if (billing.agrupar && entries.length) {
    const desde = dEs(entries[0].fecha);
    const hasta = dEs(entries[entries.length - 1].fecha);
    const units = Math.round(entries.reduce((s, e) => s + Number(e.horas), 0) * 100) / 100;
    return [{
      name: `Horas de mantenimiento (${entries.length} visitas, ${desde === hasta ? desde : desde + ' a ' + hasta})`,
      description: entries.map((e) => `${dEs(e.fecha)} · ${e.trabajador} · ${e.horas} h${e.descripcion ? ' · ' + e.descripcion : ''}`).join('\n'),
      units, price: Number(billing.precio)
    }];
  }
  return entries.map((e) => ({
    name: `${e.tipo || 'Mantenimiento'} ${dEs(e.fecha)} · ${e.trabajador}${e.inicio && e.fin ? ` (${e.inicio}-${e.fin})` : ''}`,
    description: [e.descripcion, e.materiales ? 'Materiales: ' + e.materiales : '', e.direccion].filter(Boolean).join('\n'),
    units: Number(e.horas),
    price: priceOf(e)
  }));
}

function downloadCsv(filename, lines, ivaPct) {
  const num = (n) => String(Math.round(n * 100) / 100).replace('.', ',');
  const q = (s) => '"' + String(s).replace(/"/g, '""') + '"';
  const rows = [['Concepto', 'Descripción', 'Unidades', 'Precio', 'IVA %', 'Subtotal']]
    .concat(lines.map((l) => [q(l.name), q(l.description), num(l.units), num(l.price), ivaPct, num(l.units * l.price)]));
  const blob = new Blob(['﻿' + rows.map((r) => r.join(';')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export async function viewBilling() {
  const $v = $view();
  $v.innerHTML = '<section class="card"><h1>Facturación</h1><p class="muted">Cargando…</p></section>';
  let approved;
  try {
    [approved] = await Promise.all([call('listEntries', { filter: { estado: 'aprobada' } }), fetchConfig().catch(() => {})]);
  } catch (err) {
    $v.innerHTML = `<section class="card"><h1>Facturación</h1><p class="error">${esc(err.message)}</p></section>`;
    return;
  }
  if (!isCurrent('facturacion')) return;
  approved.forEach((e) => entryCache.set(e.id, e));
  const jobs = store.config().jobs;
  // Grupos: un trabajo, o un cliente escrito a mano (visitas sin trabajo).
  const groups = new Map();
  for (const e of approved.slice().sort((a, b) => (a.fecha + a.inicio).localeCompare(b.fecha + b.inicio))) {
    const key = e.trabajoId ? 'j:' + e.trabajoId : 'c:' + (e.cliente || '');
    if (!groups.has(key)) {
      const job = jobs.find((j) => j.id === e.trabajoId);
      groups.set(key, { key, trabajoId: e.trabajoId, label: (job ? job.cliente || job.nombre : e.cliente) || 'Sin cliente', presupuesto: job?.presupuesto, entries: [] });
    }
    groups.get(key).entries.push(e);
  }
  if (!groups.has(billing.key)) billing.key = groups.size ? groups.keys().next().value : '';
  const g = groups.get(billing.key);

  $v.innerHTML = `
    <section class="card">
      <h1>Facturación</h1>
      ${groups.size ? `
      <label>Trabajo con horas aprobadas sin facturar
        <select id="group">
          ${[...groups.values()].map((x) => `<option value="${esc(x.key)}" ${x.key === billing.key ? 'selected' : ''}>${esc(x.label)}${x.presupuesto ? ' · ' + esc(x.presupuesto) : ''} — ${x.entries.length} visitas, ${fmtHours(x.entries.reduce((s, e) => s + Number(e.horas), 0))}</option>`).join('')}
        </select>
      </label>` : '<p class="muted">No hay horas aprobadas pendientes de facturar. Apruébalas primero en <a href="#/revision">Revisión</a>.</p>'}
    </section>
    <div id="bill"></div>`;
  if (!g) return;
  $v.querySelector('#group').onchange = (ev) => { billing.key = ev.target.value; billing.precios = {}; billing.unchecked.clear(); billing.precio = ''; billing.desplazamiento = ''; viewBilling(); };

  let info = { holded: false, lastPrice: null, invoice: null };
  if (g.trabajoId) {
    try { info = await call('billingInfo', { trabajoId: g.trabajoId }); } catch (err) { toast(err.message, 'error'); }
  }
  if (!isCurrent('facturacion')) return;
  if (billing.precio === '' && info.lastPrice != null) billing.precio = info.lastPrice;
  if (billing.desplazamiento === '' && info.lastTravel != null) billing.desplazamiento = info.lastTravel;
  renderBill($v.querySelector('#bill'), g, info);
}

function renderBill($el, g, info) {
  const selected = () => g.entries.filter((e) => !billing.unchecked.has(e.id));
  const ivaPct = (IVA.find((x) => x[0] === billing.iva) || IVA[0])[2];
  const inv = info.invoice;
  let target;
  if (!info.holded) target = '<p class="muted">Este trabajo no está ligado a un presupuesto de Holded (o falta la clave). Exporta las líneas y cópialas en la factura.</p>';
  else if (!inv) target = `<p>Se creará en Holded la <strong>factura en borrador desde el presupuesto ${esc(g.presupuesto || '')}</strong> y se le añadirán estas horas.</p>`;
  else if (inv.draft) target = `<p>Las horas se añadirán a la <strong>factura en borrador ${esc(inv.numero || '')}</strong> que ya salió del presupuesto (total actual ${eur(inv.total || 0)}).</p>`;
  else target = `<p class="error">La factura ${esc(inv.numero)} de este presupuesto ya está aprobada y no se puede cambiar. Puedes crear una factura nueva solo con las horas.</p>`;
  if (info.invoiceError) target += `<p class="error">${esc(info.invoiceError)}</p>`;

  const draw = () => {
    const sel = selected();
    const lines = billingLines(sel);
    const base = lines.reduce((s, l) => s + (Number(l.units) * Number(l.price) || 0), 0);
    $el.querySelector('#lines').innerHTML = lines.length ? lines.map((l) => `
      <tr><td><strong>${esc(l.name)}</strong><div class="muted pre">${esc(l.description)}</div></td>
      <td>${String(l.units).replace('.', ',')}</td><td>${Number.isFinite(l.price) ? eur(l.price) : '—'}</td><td>${Number.isFinite(l.price) ? eur(l.units * l.price) : '—'}</td></tr>`).join('')
      : '<tr><td colspan="4" class="muted">Ninguna visita seleccionada</td></tr>';
    $el.querySelector('#totals').innerHTML = `Base ${eur(base)} · IVA ${ivaPct} % ${eur(base * ivaPct / 100)} · <strong>Total ${eur(base * (1 + ivaPct / 100))}</strong>`;
  };

  $el.innerHTML = `
    <section class="card">
      <h2>Visitas</h2>
      <table class="table data">
        <thead><tr><th></th><th>Fecha</th><th>Técnico</th><th>Horas</th><th>Trabajo realizado</th><th>Precio/h (si es distinto)</th></tr></thead>
        <tbody>
          ${g.entries.map((e) => `
            <tr>
              <td><input type="checkbox" data-sel="${esc(e.id)}" ${billing.unchecked.has(e.id) ? '' : 'checked'}></td>
              <td>${esc(fmtDate(e.fecha))}</td><td>${esc(e.trabajador)}</td><td>${fmtHours(e.horas)}</td>
              <td class="clip">${esc(e.descripcion)}</td>
              <td><input class="price" type="number" min="0" step="0.5" inputmode="decimal" data-price="${esc(e.id)}" value="${esc(billing.precios[e.id] ?? '')}"></td>
            </tr>`).join('')}
        </tbody>
      </table>
      <div class="grid three">
        <label>Precio por hora (€, sin IVA)<input id="precio" type="number" min="0" step="0.5" inputmode="decimal" value="${esc(billing.precio)}"></label>
        <label>Desplazamiento (€ por visita, 0 = sin cargo)<input id="desplazamiento" type="number" min="0" step="0.5" inputmode="decimal" value="${esc(billing.desplazamiento)}"></label>
        <label>IVA<select id="iva">${IVA.map(([k, l]) => `<option value="${k}" ${k === billing.iva ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        <label>Líneas en la factura<select id="agrupar"><option value="">Una línea por visita</option><option value="1" ${billing.agrupar ? 'selected' : ''}>Una sola línea con todas las horas</option></select></label>
      </div>
    </section>
    <section class="card">
      <h2>Así quedará en la factura</h2>
      ${target}
      <table class="table data"><thead><tr><th>Concepto</th><th>Uds.</th><th>Precio</th><th>Subtotal</th></tr></thead><tbody id="lines"></tbody></table>
      <p id="totals" class="total-line"></p>
      <div class="actions wrap">
        <button id="export">Exportar CSV</button>
        <button id="mark">Marcar como facturadas…</button>
        ${info.holded && (!inv || inv.draft) ? '<button id="send" class="primary">Añadir a la factura en Holded</button>' : ''}
        ${info.holded && inv && !inv.draft ? '<button id="send-new" class="primary">Nueva factura en Holded</button>' : ''}
      </div>
    </section>`;
  draw();

  $el.querySelectorAll('[data-sel]').forEach((c) => {
    c.onchange = () => { if (c.checked) billing.unchecked.delete(c.dataset.sel); else billing.unchecked.add(c.dataset.sel); draw(); };
  });
  $el.querySelectorAll('[data-price]').forEach((i) => { i.oninput = () => { billing.precios[i.dataset.price] = i.value; draw(); }; });
  $el.querySelector('#precio').oninput = (ev) => { billing.precio = ev.target.value; draw(); };
  $el.querySelector('#desplazamiento').oninput = (ev) => { billing.desplazamiento = ev.target.value; draw(); };
  $el.querySelector('#iva').onchange = (ev) => { billing.iva = ev.target.value; draw(); };
  $el.querySelector('#agrupar').onchange = (ev) => { billing.agrupar = !!ev.target.value; draw(); };

  const check = () => {
    const sel = selected();
    if (!sel.length) { toast('Selecciona alguna visita', 'error'); return null; }
    if (billingLines(sel).some((l) => !(l.price >= 0) || !Number.isFinite(l.price))) { toast('Pon el precio por hora', 'error'); return null; }
    return sel;
  };
  const params = (sel) => ({
    trabajoId: g.trabajoId, entryIds: sel.map((e) => e.id), precio: billing.precio === '' ? null : Number(billing.precio),
    desplazamiento: billing.desplazamiento === '' ? null : Number(billing.desplazamiento),
    precios: Object.fromEntries(Object.entries(billing.precios).filter(([, v]) => v !== '')), iva: billing.iva, agrupar: billing.agrupar
  });
  const done = () => { billing.precios = {}; billing.unchecked.clear(); viewBilling(); };

  $el.querySelector('#export').onclick = () => {
    const sel = check();
    if (!sel) return;
    downloadCsv(`partio-${g.label.replace(/[^\w-]+/g, '_').slice(0, 40)}-${today()}.csv`, billingLines(sel), ivaPct);
  };
  $el.querySelector('#mark').onclick = async () => {
    const sel = check();
    if (!sel) return;
    const factura = prompt('Número de la factura de Holded donde has puesto estas horas:');
    if (!factura) return;
    try {
      const r = await call('markBilled', { ...params(sel), factura });
      toast(`${r.changed} visitas marcadas como facturadas`, 'ok');
      done();
    } catch (err) { toast(err.message, 'error'); }
  };
  const send = async (btn, target) => {
    const sel = check();
    if (!sel) return;
    const total = billingLines(sel).reduce((s, l) => s + l.units * l.price, 0);
    if (!confirm(`¿Enviar ${sel.length} visitas (${eur(total)} + IVA) a Holded?`)) return;
    btn.disabled = true;
    btn.textContent = 'Enviando a Holded…';
    try {
      const r = await call('billToHolded', { ...params(sel), target });
      toast(`Añadidas ${r.lines} líneas a la factura ${r.numero || 'en borrador'} de Holded`, 'ok');
      if (r.warning) alert(r.warning);
      done();
    } catch (err) {
      btn.disabled = false;
      btn.textContent = 'Reintentar';
      toast(err.message, 'error');
      if (err.code === 'invoice_approved') viewBilling();
    }
  };
  const $send = $el.querySelector('#send');
  if ($send) $send.onclick = () => send($send, 'auto');
  const $new = $el.querySelector('#send-new');
  if ($new) $new.onclick = () => send($new, 'new');
}
