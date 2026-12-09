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
