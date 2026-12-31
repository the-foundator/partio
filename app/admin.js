// Pantallas del administrador: revisión, resumen, trabajos y ajustes de administración.
import { call, store, fetchConfig, fetchWorkers } from './api.js';
import { esc, fmtHours, fmtDate, toast, weekStart, monthStart, addDays, today, entryCache, eur, ESTADO_TAG, partTotals } from './ui.js';

const $view = () => document.getElementById('view');
const isCurrent = (route) => location.hash.startsWith('#/' + route);

let workersCache = null;
async function workers() {
  if (!workersCache) workersCache = await call('listWorkers');
  return workersCache;
}

// ---------------------------------------------------------------- todos los partes

const partsFilter = { estado: '', trabajadorId: '', trabajoId: '', desde: '', hasta: '' };

export async function viewAllParts() {
  const $v = $view();
  $v.innerHTML = '<h1>Todos los partes</h1><section class="card"><div class="skel" aria-label="Cargando"><i></i><i></i><i></i></div></section>';
  let list;
  let ws;
  try {
    [ws, list] = await Promise.all([workers(), call('listEntries', { filter: partsFilter }), fetchConfig().catch(() => {})]);
  } catch (err) {
    $v.innerHTML = `<h1>Todos los partes</h1><section class="card"><div class="error"><span>${esc(err.message)}</span><button type="button" class="small" data-retry>Reintentar</button></div></section>`;
    return;
  }
  if (!isCurrent('todos')) return;
  list.forEach((e) => entryCache.set(e.id, e));
  const cfg = store.config();
  const jobs = cfg.jobs;
  const horas = list.reduce((s, e) => s + Number(e.horas || 0), 0);
  const total = list.reduce((s, e) => s + partTotals(e, cfg).total, 0);
  const opt = (v, label, cur) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(label)}</option>`;

  $v.innerHTML = `
    <h1>Todos los partes</h1>
    <section class="card">
      <div class="filters">
        <label>Estado
          <select data-f="estado">
            ${opt('', 'Todos', partsFilter.estado)}${opt('por_hacer', 'Por hacer', partsFilter.estado)}${opt('por_firmar', 'Por firmar', partsFilter.estado)}
            ${opt('hecho', 'Hechos (sin facturar)', partsFilter.estado)}${opt('facturado', 'Facturados', partsFilter.estado)}
          </select>
        </label>
        <label>Técnico
          <select data-f="trabajadorId">${opt('', 'Todos', partsFilter.trabajadorId)}${ws.map((w) => opt(w.id, w.nombre, partsFilter.trabajadorId)).join('')}</select>
        </label>
        <label>Cliente
          <select data-f="trabajoId">${opt('', 'Todos', partsFilter.trabajoId)}${jobs.map((j) => opt(j.id, j.cliente || j.nombre, partsFilter.trabajoId)).join('')}</select>
        </label>
        <label>Desde <input type="date" data-f="desde" value="${esc(partsFilter.desde)}"></label>
        <label>Hasta <input type="date" data-f="hasta" value="${esc(partsFilter.hasta)}"></label>
      </div>
    </section>
    <div class="gt"><span>${list.length} partes · ${fmtHours(horas)}</span><span class="num">${eur(total)}</span></div>
    <div class="g">
      ${list.length ? `<ul class="entries">
        ${list.map((e) => `
          <li>
            <a href="#/${e.estado === 'por_hacer' ? 'editar' : 'parte'}/${encodeURIComponent(e.id)}">
              <div class="l1"><strong class="num">${esc(e.numero || '—')}</strong><span class="clip">${esc(e.cliente)}</span><span class="amt">${eur(partTotals(e, cfg).total)}</span></div>
              <div class="l2"><span>${esc(fmtDate(e.fecha))} · ${fmtHours(e.horas || 0)} · ${esc(e.trabajador)}${e.facturaHolded ? ` · Factura ${esc(e.facturaHolded)}` : ''}</span>${ESTADO_TAG[e.estado] || ''}</div>
            </a>
          </li>`).join('')}
      </ul>` : '<div class="empty"><p>No hay partes con estos filtros.</p></div>'}
    </div>`;
  $v.querySelectorAll('[data-f]').forEach((el) => {
    el.onchange = () => { partsFilter[el.dataset.f] = el.value; viewAllParts(); };
  });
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

function groupTable(title, list, keyFn, cfg) {
  const groups = new Map();
  for (const e of list) {
    const k = keyFn(e);
    const g = groups.get(k) || { horas: 0, euros: 0, partes: 0, por_firmar: 0, hecho: 0, facturado: 0 };
    g.horas += Number(e.horas || 0);
    g.euros += partTotals(e, cfg).total;
    g.partes++;
    if (g[e.estado] !== undefined) g[e.estado]++;
    groups.set(k, g);
  }
  const rows = [...groups.entries()].sort((a, b) => b[1].euros - a[1].euros);
  return `
    <section class="card">
      <h2>${esc(title)}</h2>
      ${rows.length ? `
      <table class="table data">
        <thead><tr><th></th><th>Partes</th><th>Horas</th><th>Importe</th><th>Por firmar</th><th>Hechos</th><th>Facturados</th></tr></thead>
        <tbody>
          ${rows.map(([k, g]) => `<tr><td>${esc(k)}</td><td>${g.partes}</td><td>${fmtHours(g.horas)}</td><td><strong>${eur(g.euros)}</strong></td><td>${g.por_firmar}</td><td>${g.hecho}</td><td>${g.facturado}</td></tr>`).join('')}
        </tbody>
      </table>` : '<p class="muted">Sin partes en este periodo.</p>'}
    </section>`;
}

export async function viewSummary() {
  const $v = $view();
  const [desde, hasta] = periodRange(summaryPeriod);
  $v.innerHTML = '<h1>Resumen</h1><section class="card"><div class="skel" aria-label="Cargando"><i></i><i></i><i></i></div></section>';
  let list;
  try { list = await call('listEntries', { filter: { desde, hasta } }); } catch (err) {
    $v.innerHTML = `<h1>Resumen</h1><section class="card"><div class="error"><span>${esc(err.message)}</span><button type="button" class="small" data-retry>Reintentar</button></div></section>`;
    return;
  }
  if (!isCurrent('resumen')) return;
  const cfg = store.config();
  list = list.filter((e) => e.estado !== 'por_hacer');
  const sum = (f) => list.filter(f).reduce((s, e) => s + partTotals(e, cfg).total, 0);
  const hours = list.reduce((s, e) => s + Number(e.horas || 0), 0);
  const periods = [['semana', 'Esta semana'], ['semana-ant', 'Semana pasada'], ['mes', 'Este mes'], ['mes-ant', 'Mes pasado'], ['anio', 'Este año']];
  $v.innerHTML = `
    <div class="page-head"><h1>Resumen</h1><select id="period">${periods.map(([k, l]) => `<option value="${k}" ${k === summaryPeriod ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
    <section class="card">
      <p class="muted">Del ${esc(fmtDate(desde))} al ${esc(fmtDate(hasta))}. Importes sin IVA.</p>
      <div class="stats">
        <div class="stat"><span>Horas trabajadas</span><strong>${fmtHours(hours)}</strong></div>
        <div class="stat"><span>Por firmar</span><strong>${eur(sum((e) => e.estado === 'por_firmar'))}</strong></div>
        <div class="stat"><span>Firmado sin facturar</span><strong>${eur(sum((e) => e.estado === 'hecho'))}</strong></div>
        <div class="stat"><span>Facturado</span><strong>${eur(sum((e) => e.estado === 'facturado'))}</strong></div>
      </div>
    </section>
    ${groupTable('Por técnico', list, (e) => e.trabajador || '—', cfg)}
    ${groupTable('Por cliente', list, (e) => e.cliente || '—', cfg)}`;
  $v.querySelector('#period').onchange = (ev) => { summaryPeriod = ev.target.value; viewSummary(); };
}

// ---------------------------------------------------------------- trabajos

export async function viewJobs() {
  const $v = $view();
  $v.innerHTML = `
    <h1>Trabajos</h1><section class="card" id="jobs-card"><h2>Trabajos abiertos</h2><div class="skel" aria-label="Cargando"><i></i><i></i><i></i></div></section>
    <section class="card" id="holded-card"><h2>Abrir trabajo desde un presupuesto de Holded</h2><div class="skel" aria-label="Cargando"><i></i><i></i></div></section>`;
  try { await fetchConfig(); } catch (err) { toast(err.message, 'error'); }
  if (!isCurrent('trabajos')) return;
  renderJobs($v.querySelector('#jobs-card'));
  renderEstimates($v.querySelector('#holded-card'));
}

function renderJobs($el) {
  const jobs = store.config().jobs;
  $el.innerHTML = `
    <h2>Trabajos abiertos</h2>
    <p class="muted">Los técnicos eligen el trabajo de esta lista al hacer un parte.</p>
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
            <td>${e.trabajoId ? '<span class="tag ok">Abierto</span>' : `<button class="small" data-est="${esc(e.id)}">Abrir trabajo</button>`}</td>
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
  $el.innerHTML = '<section class="card"><div class="skel" aria-label="Cargando"><i></i><i></i><i></i></div></section>';
  let ws, sheet, holded;
  try {
    workersCache = null;
    [ws, sheet, holded] = await Promise.all([workers(), call('sheetUrl'), call('holdedStatus')]);
  } catch (err) {
    $el.innerHTML = `<section class="card"><div class="error"><span>${esc(err.message)}</span><button type="button" class="small" data-retry>Reintentar</button></div></section>`;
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
        <thead><tr><th>Nombre</th><th>Rol</th><th>€/hora</th><th>Activo</th><th>Nuevo PIN</th><th></th></tr></thead>
        <tbody>
          ${ws.map((w) => `
            <tr data-id="${esc(w.id)}">
              <td><input name="nombre" value="${esc(w.nombre)}"></td>
              <td><select name="rol"><option value="trabajador">Trabajador</option><option value="admin" ${w.rol === 'admin' ? 'selected' : ''}>Administrador</option></select></td>
              <td data-l="Precio por hora (€)"><input name="precioHora" inputmode="decimal" maxlength="6" aria-label="Precio por hora" value="${esc(String(w.precioHora ?? 40).replace('.', ','))}"></td>
              <td data-l="Activo"><input type="checkbox" name="activo" ${w.activo ? 'checked' : ''}></td>
              <td data-l="PIN"><input name="pin" inputmode="numeric" maxlength="6" placeholder="sin cambios"></td>
              <td><button class="small" data-save-worker>Guardar</button></td>
            </tr>`).join('')}
          <tr data-id="">
            <td><input name="nombre" placeholder="Nombre"></td>
            <td><select name="rol"><option value="trabajador">Trabajador</option><option value="admin">Administrador</option></select></td>
            <td data-l="Precio por hora (€)"><input name="precioHora" inputmode="decimal" maxlength="6" aria-label="Precio por hora" value="40"></td>
            <td data-l="Activo"><input type="checkbox" name="activo" checked disabled></td>
            <td data-l="PIN"><input name="pin" inputmode="numeric" maxlength="6" placeholder="PIN"></td>
            <td><button class="small primary" data-save-worker>Añadir</button></td>
          </tr>
        </tbody>
      </table>
      <p class="muted">El precio por hora es lo que se cobra al cliente, sin IVA. Si lo cambias, solo afecta a los partes nuevos.</p>
    </section>
    <section class="card">
      <h2>Hoja de datos</h2>
      <p>Todos los partes están en <a href="${esc(sheet.url)}" target="_blank" rel="noopener">la hoja de Google “Partio datos”</a>.</p>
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
        await call('saveWorker', { worker: { id: tr.dataset.id || undefined, nombre: d.nombre, rol: d.rol, activo: d.activo, precioHora: d.precioHora, pin: d.pin || undefined } });
        toast('Trabajador guardado', 'ok');
        fetchWorkers().catch(() => {});
        renderAdminSettings($el);
      } catch (err) { toast(err.message, 'error'); }
    };
  });
}

// ---------------------------------------------------------------- facturación

const IVA = [['s_iva_21', '21 %', 21], ['s_iva_10', '10 %', 10], ['s_iva_4', '4 %', 4], ['s_iva_0', '0 %', 0]];
const billing = { key: '', iva: 's_iva_21', unchecked: new Set() };
const dEs = (iso) => String(iso).split('-').reverse().join('/');

// Mismas líneas que el servidor envía a Holded (backend/Code.gs, invoiceItems_).
function billingLines(entries, cfg) {
  const lines = [];
  for (const e of entries) {
    const t = partTotals(e, cfg);
    const ref = `Parte Nº ${e.numero} · ${dEs(e.fecha)}`;
    lines.push({ name: `${e.tipo || 'Mantenimiento'} · ${ref}`, description: [e.descripcion, e.direccion, 'Técnico: ' + e.trabajador].filter(Boolean).join('\n'), units: Number(e.horas), price: t.precioHora });
    const d = e.desplazamiento && cfg.desplazamientos[e.desplazamiento];
    if (d) lines.push({ name: `Desplazamiento (${d.label.toLowerCase()}) · ${ref}`, description: '', units: t.numDesplazamientos, price: t.precioDesplazamiento });
    for (const m of t.materiales) lines.push({ name: `${m.nombre} · ${ref}`, description: m.sitio ? 'Comprado en ' + m.sitio : '', units: 1, price: Number(m.precio) });
  }
  return lines;
}

function downloadCsv(filename, lines, ivaPct) {
  const num = (n) => String(Math.round(n * 100) / 100).replace('.', ',');
  const q = (s) => '"' + String(s).replace(/"/g, '""') + '"';
  const rows = [['Concepto', 'Descripción', 'Unidades', 'Precio', 'IVA %', 'Subtotal']]
    .concat(lines.map((l) => [q(l.name), q(l.description), num(l.units), num(l.price), ivaPct, num(l.units * l.price)]));
  const blob = new Blob(['\ufeff' + rows.map((r) => r.join(';')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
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
  $v.innerHTML = '<h1>Facturación</h1><section class="card"><div class="skel" aria-label="Cargando"><i></i><i></i><i></i></div></section>';
  let done;
  try {
    [done] = await Promise.all([call('listEntries', { filter: { estado: 'hecho' } }), fetchConfig().catch(() => {})]);
  } catch (err) {
    $v.innerHTML = `<h1>Facturación</h1><section class="card"><div class="error"><span>${esc(err.message)}</span><button type="button" class="small" data-retry>Reintentar</button></div></section>`;
    return;
  }
  if (!isCurrent('facturacion')) return;
  done.forEach((e) => entryCache.set(e.id, e));
  const cfg = store.config();
  const groups = new Map();
  for (const e of done.slice().sort((a, b) => (a.fecha + a.numero).localeCompare(b.fecha + b.numero))) {
    const key = e.trabajoId ? 'j:' + e.trabajoId : 'c:' + (e.cliente || '');
    if (!groups.has(key)) {
      const job = cfg.jobs.find((j) => j.id === e.trabajoId);
      groups.set(key, { key, trabajoId: e.trabajoId, label: (job ? job.cliente || job.nombre : e.cliente) || 'Sin cliente', presupuesto: job?.presupuesto, entries: [] });
    }
    groups.get(key).entries.push(e);
  }
  if (!groups.has(billing.key)) billing.key = groups.size ? groups.keys().next().value : '';
  const g = groups.get(billing.key);

  $v.innerHTML = `
    <h1>Facturación</h1>
    <section class="card">
      ${groups.size ? `
      <label>Cliente con partes firmados sin facturar
        <select id="group">
          ${[...groups.values()].map((x) => `<option value="${esc(x.key)}" ${x.key === billing.key ? 'selected' : ''}>${esc(x.label)}${x.presupuesto ? ' · ' + esc(x.presupuesto) : ''} — ${x.entries.length} partes, ${eur(x.entries.reduce((s, e) => s + partTotals(e, cfg).total, 0))}</option>`).join('')}
        </select>
      </label>` : '<p class="muted">No hay partes firmados pendientes de facturar.</p>'}
    </section>
    <div id="bill"></div>`;
  if (!g) return;
  $v.querySelector('#group').onchange = (ev) => { billing.key = ev.target.value; billing.unchecked.clear(); viewBilling(); };

  let info = { holded: false, invoice: null };
  if (g.trabajoId) {
    try { info = await call('billingInfo', { trabajoId: g.trabajoId }); } catch (err) { toast(err.message, 'error'); }
  }
  if (!isCurrent('facturacion')) return;
  renderBill($v.querySelector('#bill'), g, info, cfg);
}

function renderBill($el, g, info, cfg) {
  const selected = () => g.entries.filter((e) => !billing.unchecked.has(e.id));
  const ivaPct = (IVA.find((x) => x[0] === billing.iva) || IVA[0])[2];
  const inv = info.invoice;
  let target;
  if (!info.holded) target = '<p class="muted">Este cliente no está ligado a un presupuesto de Holded (o falta la clave). Exporta las líneas y cópialas en la factura.</p>';
  else if (!inv) target = `<p>Se creará en Holded la <strong>factura en borrador desde el presupuesto ${esc(g.presupuesto || '')}</strong> y se le añadirán estos partes.</p>`;
  else if (inv.draft) target = `<p>Los partes se añadirán a la <strong>factura en borrador ${esc(inv.numero || '')}</strong> que ya salió del presupuesto (total actual ${eur(inv.total || 0)}).</p>`;
  else target = `<p class="error">La factura ${esc(inv.numero)} de este presupuesto ya está aprobada y no se puede cambiar. Puedes crear una factura nueva solo con estos partes.</p>`;
  if (info.invoiceError) target += `<p class="error">${esc(info.invoiceError)}</p>`;

  const draw = () => {
    const lines = billingLines(selected(), cfg);
    const base = lines.reduce((s, l) => s + l.units * l.price, 0);
    $el.querySelector('#lines').innerHTML = lines.length ? lines.map((l) => `
      <tr><td><strong>${esc(l.name)}</strong>${l.description ? `<div class="muted pre">${esc(l.description)}</div>` : ''}</td>
      <td>${String(l.units).replace('.', ',')}</td><td>${eur(l.price)}</td><td>${eur(l.units * l.price)}</td></tr>`).join('')
      : '<tr><td colspan="4" class="muted">Ningún parte seleccionado</td></tr>';
    $el.querySelector('#totals').innerHTML = `Base ${eur(base)} · IVA ${ivaPct} % ${eur(base * ivaPct / 100)} · <strong>Total ${eur(base * (1 + ivaPct / 100))}</strong>`;
  };

  $el.innerHTML = `
    <section class="card">
      <h2>Partes firmados</h2>
      <table class="table data">
        <thead><tr><th></th><th>Nº</th><th>Fecha</th><th>Técnico</th><th>Horas</th><th>Trabajo</th><th>Importe</th></tr></thead>
        <tbody>
          ${g.entries.map((e) => `
            <tr>
              <td><input type="checkbox" data-sel="${esc(e.id)}" ${billing.unchecked.has(e.id) ? '' : 'checked'}></td>
              <td><a href="#/parte/${encodeURIComponent(e.id)}">${esc(e.numero)}</a></td>
              <td>${esc(fmtDate(e.fecha))}</td><td>${esc(e.trabajador)}</td><td>${fmtHours(e.horas)}</td>
              <td class="clip">${esc(e.descripcion)}</td><td>${eur(partTotals(e, cfg).total)}</td>
            </tr>`).join('')}
        </tbody>
      </table>
      <div class="grid top">
        <label>IVA<select id="iva">${IVA.map(([k, l]) => `<option value="${k}" ${k === billing.iva ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      </div>
    </section>
    <section class="card">
      <h2>Así quedará en la factura</h2>
      ${target}
      <table class="table data"><thead><tr><th>Concepto</th><th>Uds.</th><th>Precio</th><th>Subtotal</th></tr></thead><tbody id="lines"></tbody></table>
      <p id="totals" class="total-line"></p>
      <div class="actions wrap">
        <button id="export">Exportar CSV</button>
        <button id="mark">Marcar como facturados…</button>
        ${info.holded && (!inv || inv.draft) ? '<button id="send" class="primary">Añadir a la factura en Holded</button>' : ''}
        ${info.holded && inv && !inv.draft ? '<button id="send-new" class="primary">Nueva factura en Holded</button>' : ''}
      </div>
    </section>`;
  draw();

  $el.querySelectorAll('[data-sel]').forEach((c) => {
    c.onchange = () => { if (c.checked) billing.unchecked.delete(c.dataset.sel); else billing.unchecked.add(c.dataset.sel); draw(); };
  });
  $el.querySelector('#iva').onchange = (ev) => { billing.iva = ev.target.value; draw(); };

  const check = () => {
    const sel = selected();
    if (!sel.length) { toast('Selecciona algún parte', 'error'); return null; }
    return sel;
  };
  const params = (sel) => ({ trabajoId: g.trabajoId, entryIds: sel.map((e) => e.id), iva: billing.iva });
  const done = () => { billing.unchecked.clear(); viewBilling(); };

  $el.querySelector('#export').onclick = () => {
    const sel = check();
    if (!sel) return;
    downloadCsv(`partio-${g.label.replace(/[^\w-]+/g, '_').slice(0, 40)}-${today()}.csv`, billingLines(sel, cfg), ivaPct);
  };
  $el.querySelector('#mark').onclick = async () => {
    const sel = check();
    if (!sel) return;
    const factura = prompt('Número de la factura de Holded donde has puesto estos partes:');
    if (!factura) return;
    try {
      const r = await call('markBilled', { ...params(sel), factura });
      toast(`${r.changed} partes marcados como facturados`, 'ok');
      done();
    } catch (err) { toast(err.message, 'error'); }
  };
  const send = async (btn, target) => {
    const sel = check();
    if (!sel) return;
    const total = billingLines(sel, cfg).reduce((s, l) => s + l.units * l.price, 0);
    if (!confirm(`¿Enviar ${sel.length} partes (${eur(total)} + IVA) a Holded?`)) return;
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
