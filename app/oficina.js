// Fase 1 de Partio sin Holded: clientes, planificación (trabajos asignados) y «Mis trabajos».
import { call, store, flushQueue, fetchMyEntries } from './api.js';
import { acceptedBudgets } from './presupuestos.js';
import { esc, today, uuid, fmtDate, fmtHours, toast, weekStart, addDays, entryCache, ESTADO_TAG } from './ui.js';

const $view = () => document.getElementById('view');
const isCurrent = (route) => location.hash.startsWith('#/' + route);
const CLASE_TAG = { sat: '<span class="tag">SAT</span>', parte: '' };
const errorBox = (msg) => `<section class="card"><div class="error"><span>${esc(msg)}</span><button type="button" class="small" data-retry>Reintentar</button></div></section>`;
const skel = '<section class="card"><div class="skel" aria-label="Cargando"><i></i><i></i><i></i></div></section>';

let clientsCache = null;
async function clients(force = false) {
  if (!clientsCache || force) clientsCache = await call('listClients');
  return clientsCache;
}
let workersCache = null;
async function activeWorkers() {
  if (!workersCache) workersCache = (await call('listWorkers')).filter((w) => w.activo);
  return workersCache;
}

export function jobItem(e, { showWorker = false, dot = '' } = {}) {
  // En la planificación, un trabajo por hacer se abre para cambiarlo (día, trabajador…).
  const href = `#/${e.estado === 'por_hacer' ? (showWorker ? 'asignar' : 'editar') : 'parte'}/${encodeURIComponent(e.id)}`;
  const sub = [e.tipo, showWorker ? e.trabajador : '', e.direccion].filter(Boolean).map(esc).join(' · ');
  return `
    <li>
      <a href="${href}">
        <div class="l1">${dot ? `<i class="wdot" style="background:${dot}"></i>` : ''}<strong class="num">${esc(e.numero || '—')}</strong><span class="clip">${esc(e.cliente || 'Sin cliente')}</span>${e.presupuestoNumero ? `<span class="tag">REF ${esc(e.presupuestoNumero)}</span>` : (CLASE_TAG[e.clase] || '')}</div>
        <div class="l2"><span class="clip">${sub}</span>${ESTADO_TAG[e.estado] || ''}</div>
        ${e.descripcion ? `<div class="l2"><span class="clip">${esc(e.descripcion)}</span></div>` : ''}
      </a>
    </li>`;
}

// ---------------------------------------------------------------- Mis trabajos (tablet)

export async function viewMyJobs() {
  const $v = $view();
  const render = (loading) => {
    const queued = new Set(store.queue().map((q) => q.id));
    const t = today();
    const list = store.entries()
      .filter((e) => e.estado === 'por_hacer' && e.asignadoPor && !queued.has(e.id))
      .sort((a, b) => (a.fecha + (a.numero || '')).localeCompare(b.fecha + (b.numero || '')));
    list.forEach((e) => entryCache.set(e.id, { ...(entryCache.get(e.id) || {}), ...e }));
    const groups = [
      ['Atrasados', list.filter((e) => e.fecha < t)],
      ['Hoy', list.filter((e) => e.fecha === t)],
      ['Próximos días', list.filter((e) => e.fecha > t)]
    ].filter(([, l]) => l.length);
    // Presupuestos en los que trabaja, con su avance (sin importes).
    const byRef = new Map();
    store.entries().filter((e) => e.presupuestoNumero).forEach((e) => {
      const p = byRef.get(e.presupuestoNumero) || { ref: e.presupuestoNumero, cliente: e.cliente, total: 0, hechas: 0, horas: 0 };
      p.total++;
      if (e.estado === 'hecho' || e.estado === 'facturado') p.hechas++;
      if (e.estado !== 'por_hacer') p.horas += Number(e.horas || 0);
      byRef.set(e.presupuestoNumero, p);
    });
    const projects = [...byRef.values()].filter((p) => p.hechas < p.total);
    $v.innerHTML = `
      <div class="page-head"><h1>Mis trabajos</h1><span class="muted">${esc(fmtDate(t))}</span></div>
      ${groups.length ? groups.map(([title, l]) => `
        <div class="gt"><span>${title}</span><span class="num">${l.length}</span></div>
        <div class="g"><ul class="entries">${l.map((e) => jobItem({ ...e, tipo: title === 'Hoy' ? e.tipo : `${fmtDate(e.fecha)} · ${e.tipo || ''}` })).join('')}</ul></div>`).join('')
        : loading ? skel
        : '<div class="g"><div class="empty"><p>No tienes trabajos asignados.</p><a href="#/nuevo">Hacer un parte nuevo</a></div></div>'}
      ${projects.length ? `<div class="gt"><span>Proyectos abiertos</span><span class="num">${projects.length}</span></div>
        <div class="g"><ul class="entries">${projects.map((p) => `<li><div class="item">
          <div class="l1"><span class="tag">REF ${esc(p.ref)}</span><span class="clip">${esc(p.cliente)}</span><span class="muted num">${fmtHours(p.horas)}</span></div>
          <div class="l2"><span>${p.hechas} de ${p.total} órdenes hechas</span></div>
        </div></li>`).join('')}</ul></div>` : ''}`;
  };
  render(true);
  await flushQueue();
  try {
    const since = addDays(today(), -60);
    await fetchMyEntries(since);
  } catch (err) {
    if (err.code !== 'offline') toast(err.message, 'error');
  }
  if (isCurrent('hoy')) render(false);
}

// ---------------------------------------------------------------- Planificación (jefe)

const monthOf = (iso) => iso.slice(0, 8) + '01';
let planMonth = monthOf(today());
let planDay = today();
// Un color por trabajador (en el orden de la lista de trabajadores).
const WORKER_COLORS = ['#1F5FA0', '#1E7A3C', '#C2410C', '#7C3AED', '#0E7490', '#BE185D', '#A16207', '#475569'];

function addMonths(iso, n) {
  const [y, m] = iso.split('-').map(Number);
  return new Date(y, m - 1 + n, 1).toLocaleDateString('sv-SE');
}

/** Calendario de la app de tablet: el jefe ve la planificación de todos; el técnico, la suya. */
export function viewCalendar() {
  return viewPlan({ route: 'calendario', mine: store.session()?.user.rol !== 'admin' });
}

export async function viewPlan({ route = 'planificar', mine = false } = {}) {
  const $v = $view();
  const first = planMonth;
  const gridStart = weekStart(new Date(first + 'T12:00'));
  const days = Array.from({ length: 42 }, (_, i) => addDays(gridStart, i));
  const monthName = new Date(first + 'T12:00').toLocaleDateString('es-ES', { month: 'long', year: 'numeric' });
  const head = `
    <div class="page-head">
      <h1>${route === 'calendario' ? 'Calendario' : 'Planificación'}</h1>
      <button type="button" class="primary small" id="new-job">${mine ? 'Nuevo parte' : 'Nuevo trabajo'}</button>
    </div>`;
  const bindHead = () => { $v.querySelector('#new-job').onclick = () => { location.hash = mine ? '#/nuevo' : '#/asignar/nuevo/' + planDay; }; };
  $v.innerHTML = head + skel;
  bindHead();
  let list;
  let ws;
  if (mine) {
    // Técnico: sus partes y trabajos asignados (también sin conexión, con lo guardado en la tablet).
    await flushQueue();
    try {
      await fetchMyEntries(days[0] < addDays(today(), -60) ? days[0] : addDays(today(), -60));
    } catch (err) {
      if (err.code !== 'offline') toast(err.message, 'error');
    }
    const queued = store.queue().map(({ _queuedAt, _error, ...e }) => ({ estado: 'por_firmar', ...e }));
    const ids = new Set(queued.map((e) => e.id));
    list = [...queued, ...store.entries().filter((e) => !ids.has(e.id))].filter((e) => e.fecha >= days[0] && e.fecha <= days[41]);
    ws = [];
  } else {
    try {
      [ws, list] = await Promise.all([activeWorkers(), call('listEntries', { filter: { desde: days[0], hasta: days[41] } })]);
    } catch (err) {
      $v.innerHTML = head + errorBox(err.message);
      bindHead();
      return;
    }
  }
  if (!isCurrent(route)) return;
  list.forEach((e) => entryCache.set(e.id, e));
  const color = new Map(ws.map((w, i) => [w.id, WORKER_COLORS[i % WORKER_COLORS.length]]));
  const colorOf = (e) => (mine ? '#1F5FA0' : color.get(e.trabajadorId) || '#8A929C');
  const byDay = new Map();
  list.forEach((e) => { if (!byDay.has(e.fecha)) byDay.set(e.fecha, []); byDay.get(e.fecha).push(e); });
  byDay.forEach((l) => l.sort((a, b) => (a.trabajador + a.numero).localeCompare(b.trabajador + b.numero, 'es')));
  const t = today();

  const dots = (l) => {
    if (!l || !l.length) return '<span class="dots"></span>';
    const shown = l.length > 3 ? l.slice(0, 2) : l;
    return `<span class="dots">${shown.map((e) => `<i style="background:${colorOf(e)}"></i>`).join('')}${l.length > 3 ? '<i class="more">+</i>' : ''}</span>`;
  };

  const render = () => {
    const dayList = byDay.get(planDay) || [];
    $v.innerHTML = head + `
      <div class="plan">
        <section class="cal card">
          <div class="cal-head">
            <button type="button" class="small" data-m="-1" aria-label="Mes anterior">‹</button>
            <strong>${esc(monthName.charAt(0).toUpperCase() + monthName.slice(1))}</strong>
            <button type="button" class="small" data-m="1" aria-label="Mes siguiente">›</button>
            ${first !== monthOf(t) ? '<button type="button" class="small link" data-m="0">Hoy</button>' : ''}
          </div>
          <div class="cal-grid" role="grid">
            ${['L', 'M', 'X', 'J', 'V', 'S', 'D'].map((d) => `<span class="cal-dow">${d}</span>`).join('')}
            ${days.map((d) => {
              const l = byDay.get(d);
              const cls = [d.slice(0, 7) !== first.slice(0, 7) ? 'out' : '', d === t ? 'today' : '', d === planDay ? 'sel' : ''].filter(Boolean).join(' ');
              return `<button type="button" class="cal-day ${cls}" data-day="${d}" aria-label="${esc(fmtDate(d))}, ${l ? l.length : 0} trabajos"><span class="n">${Number(d.slice(8))}</span>${dots(l)}</button>`;
            }).join('')}
          </div>
          ${ws.length > 1 ? `<div class="cal-legend">${ws.map((w) => `<span><i style="background:${color.get(w.id)}"></i>${esc(w.nombre)}</span>`).join('')}</div>` : ''}
        </section>
        <section class="day">
          <div class="gt"><span>${esc(fmtDate(planDay))}${planDay === t ? ' · hoy' : ''}</span><span class="num">${dayList.length || ''}</span></div>
          <div class="g">
            ${dayList.length ? `<ul class="entries">${dayList.map((e) => jobItem(e, { showWorker: !mine, dot: mine ? '' : colorOf(e) })).join('')}</ul>`
              : '<div class="empty"><p>No hay trabajos este día.</p></div>'}
            ${mine ? '' : '<button type="button" class="rowbtn" id="add-day">+ Añadir trabajo este día</button>'}
          </div>
        </section>
      </div>`;
    bindHead();
    $v.querySelectorAll('[data-day]').forEach((b) => {
      b.onclick = () => {
        planDay = b.dataset.day;
        if (monthOf(planDay) !== planMonth) { planMonth = monthOf(planDay); viewPlan({ route, mine }); } else render();
      };
    });
    $v.querySelectorAll('[data-m]').forEach((b) => {
      b.onclick = () => {
        if (b.dataset.m === '0') { planMonth = monthOf(t); planDay = t; } else { planMonth = addMonths(planMonth, Number(b.dataset.m)); planDay = planMonth; }
        viewPlan({ route, mine });
      };
    });
    const $add = $v.querySelector('#add-day');
    if ($add) $add.onclick = () => { location.hash = '#/asignar/nuevo/' + planDay; };
  };
  render();
}

// ---------------------------------------------------------------- Nuevo trabajo / editar asignación

export async function viewAssign(arg, arg2, arg3) {
  const $v = $view();
  const editId = arg && arg !== 'nuevo' ? decodeURIComponent(arg) : '';
  $v.innerHTML = `<h1>${editId ? 'Cambiar trabajo' : 'Nuevo trabajo'}</h1>` + skel;
  let cs;
  let ws;
  let bs;
  try {
    [cs, ws, bs] = await Promise.all([clients(true), activeWorkers(), acceptedBudgets().catch(() => [])]);
  } catch (err) {
    $v.innerHTML = `<h1>${editId ? 'Cambiar trabajo' : 'Nuevo trabajo'}</h1>` + errorBox(err.message);
    return;
  }
  if (!isCurrent('asignar')) return;
  const cfg = store.config();
  const e = editId ? entryCache.get(editId) : null;
  if (editId && !e) { location.hash = '#/planificar'; return; }
  const pptoId = arg3 ? decodeURIComponent(arg3) : '';
  const a = e || { id: uuid(), clase: pptoId ? 'orden' : 'parte', presupuestoId: pptoId, fecha: /^\d{4}-\d{2}-\d{2}$/.test(arg2 || '') ? arg2 : today(), tipo: pptoId ? 'Instalación' : cfg.workTypes[0], trabajadorId: ws.length === 1 ? ws[0].id : '' };
  const opt = (v, label, cur) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(label)}</option>`;
  const seg = (name, opts, cur) => `<div class="segc" role="radiogroup">${opts.map(([v, l]) => `<label><input type="radio" name="${name}" value="${esc(v)}" ${v === cur ? 'checked' : ''}><span>${esc(l)}</span></label>`).join('')}</div>`;

  $v.innerHTML = `
    <form id="assign-form" novalidate>
      <div class="page-head"><h1>${editId ? 'Cambiar trabajo' : 'Nuevo trabajo'}</h1>${e && e.numero ? `<span class="muted num">Nº ${esc(e.numero)}</span>` : ''}</div>
      <div class="gt">Qué</div>
      <div class="g">
        <div class="r">${seg('clase', [['parte', 'Parte de trabajo'], ['sat', 'Orden SAT'], ['orden', 'Orden de presupuesto']], a.clase || 'parte')}</div>
        <label class="r" id="ppto-row"><span class="rl">Presupuesto</span>
          <select name="presupuestoId" class="rc">${opt('', bs.length ? 'Elegir' : 'No hay presupuestos aceptados', a.presupuestoId || '')}${bs.map((b) => opt(b.id, `${b.ref} · ${b.cliente}`, a.presupuestoId || '')).join('')}${a.presupuestoId && !bs.some((b) => b.id === a.presupuestoId) ? opt(a.presupuestoId, a.presupuestoNumero || 'Presupuesto', a.presupuestoId) : ''}</select>
        </label>
        <div class="r">${seg('tipo', cfg.workTypes.map((t) => [t, t]), a.tipo)}</div>
        <div class="r full"><textarea name="descripcion" rows="3" placeholder="Qué hay que hacer" aria-label="Qué hay que hacer">${esc(a.descripcion || '')}</textarea></div>
      </div>
      <div class="gt cliente-grp">Cliente</div>
      <div class="g cliente-grp">
        <label class="r"><span class="rl">Cliente</span>
          <select name="clienteId" class="rc">
            ${opt('', 'Elegir', a.clienteId || '')}
            ${cs.filter((c) => c.activo || c.id === a.clienteId).map((c) => opt(c.id, c.nombre, a.clienteId || '')).join('')}
          </select>
        </label>
        <label class="r"><span class="rl">Dirección</span><input name="direccion" class="rc" autocomplete="off" value="${esc(a.direccion || '')}" placeholder="La del cliente"></label>
        <label class="r"><span class="rl">Teléfono</span><input name="telefono" class="rc" type="tel" autocomplete="off" value="${esc(a.telefono || '')}" placeholder="El del cliente"></label>
        <button type="button" class="rowbtn" id="new-client">Cliente nuevo…</button>
      </div>
      <div class="gt">Quién y cuándo</div>
      <div class="g">
        <label class="r"><span class="rl">Trabajador</span>
          <select name="trabajadorId" class="rc">${opt('', 'Elegir', a.trabajadorId || '')}${ws.map((w) => opt(w.id, w.nombre, a.trabajadorId || '')).join('')}</select>
        </label>
        <label class="r"><span class="rl">Día</span><input type="date" name="fecha" class="rc" value="${esc(a.fecha)}"></label>
      </div>
      <div class="actionbar">
        <button type="button" class="small" id="cancel">Cancelar</button>
        <button class="primary" id="save">${editId ? 'Guardar cambios' : 'Asignar'}</button>
      </div>
    </form>`;

  const $f = $v.querySelector('#assign-form');
  // Una orden SAT suele ser una reparación: se propone si aún no se ha tocado el tipo.
  let tipoTouched = !!e;
  $f.querySelectorAll('input[name=tipo]').forEach((r) => { r.onchange = () => { tipoTouched = true; }; });
  $f.querySelectorAll('input[name=clase]').forEach((r) => {
    r.onchange = () => { if (!tipoTouched) $f.elements.tipo.value = { sat: 'Reparación', orden: 'Instalación' }[r.value] || cfg.workTypes[0]; };
  });
  // Una orden de presupuesto toma el cliente del presupuesto.
  const syncClase = () => {
    const orden = $f.elements.clase.value === 'orden';
    $v.querySelector('#ppto-row').hidden = !orden;
    $v.querySelectorAll('.cliente-grp').forEach((x) => { x.hidden = orden; });
  };
  $f.querySelectorAll('input[name=clase]').forEach((r) => r.addEventListener('change', syncClase));
  syncClase();
  const $client = $f.elements.clienteId;
  // Al elegir cliente, propone su dirección y teléfono.
  $client.onchange = () => {
    const c = cs.find((x) => x.id === $client.value);
    if (!c) return;
    $f.elements.direccion.value = c.direccion;
    $f.elements.telefono.value = c.telefono;
  };
  $v.querySelector('#new-client').onclick = () => { location.hash = '#/cliente/nuevo'; };
  $v.querySelector('#cancel').onclick = () => history.back();
  $f.onsubmit = async (ev) => {
    ev.preventDefault();
    const fd = new FormData($f);
    const entry = Object.fromEntries(fd.entries());
    entry.id = a.id;
    if (entry.clase === 'orden' && !entry.presupuestoId) return toast('Elige el presupuesto', 'error');
    if (entry.clase !== 'orden' && !entry.clienteId) return toast('Elige el cliente', 'error');
    if (entry.clase === 'orden') { delete entry.clienteId; delete entry.direccion; delete entry.telefono; }
    if (!entry.trabajadorId) return toast('Elige el trabajador', 'error');
    if (!entry.fecha) return toast('Elige el día', 'error');
    const btn = $v.querySelector('#save');
    btn.disabled = true;
    try {
      const saved = await call('assignEntry', { entry });
      entryCache.set(saved.id, saved);
      toast(editId ? 'Trabajo cambiado' : `Asignado a ${saved.trabajador}`, 'ok');
      planDay = saved.fecha;
      planMonth = monthOf(saved.fecha);
      location.hash = pptoId ? '#/presupuesto/' + encodeURIComponent(pptoId) : '#/planificar';
    } catch (err) {
      btn.disabled = false;
      toast(err.message, 'error');
    }
  };
}

// ---------------------------------------------------------------- Clientes

let clientQuery = '';

export async function viewClients() {
  const $v = $view();
  const head = `
    <div class="page-head">
      <h1>Clientes</h1>
      <button type="button" class="primary small" id="new-client">Nuevo cliente</button>
    </div>`;
  $v.innerHTML = head + skel;
  $v.querySelector('#new-client').onclick = () => { location.hash = '#/cliente/nuevo'; };
  let cs;
  try {
    cs = await clients(true);
  } catch (err) {
    $v.innerHTML = head + errorBox(err.message);
    $v.querySelector('#new-client').onclick = () => { location.hash = '#/cliente/nuevo'; };
    return;
  }
  if (!isCurrent('clientes')) return;
  const render = () => {
    const q = clientQuery.trim().toLowerCase();
    const list = cs.filter((c) => !q || [c.nombre, c.nif, c.direccion, c.telefono].join(' ').toLowerCase().includes(q));
    $v.querySelector('#client-list').innerHTML = list.length
      ? `<ul class="entries">${list.map((c) => `
          <li><a href="#/cliente/${encodeURIComponent(c.id)}">
            <div class="l1"><span class="clip"><strong>${esc(c.nombre)}</strong></span>${c.activo ? '' : '<span class="tag gray">Archivado</span>'}<span class="muted num">${esc(c.nif)}</span></div>
            <div class="l2"><span class="clip">${esc([c.direccion, c.telefono].filter(Boolean).join(' · ') || 'Sin datos de contacto')}</span></div>
          </a></li>`).join('')}</ul>`
      : `<div class="empty"><p>${cs.length ? 'Ningún cliente coincide con la búsqueda.' : 'Aún no hay clientes.'}</p></div>`;
  };
  $v.innerHTML = head + `
    <div class="g"><label class="r"><input id="q" class="grow-in" type="search" placeholder="Buscar por nombre, NIF, dirección o teléfono" aria-label="Buscar cliente" value="${esc(clientQuery)}"></label></div>
    <div class="gt"><span>${cs.length} ${cs.length === 1 ? 'cliente' : 'clientes'}</span></div>
    <div class="g" id="client-list"></div>`;
  $v.querySelector('#new-client').onclick = () => { location.hash = '#/cliente/nuevo'; };
  $v.querySelector('#q').oninput = (ev) => { clientQuery = ev.target.value; render(); };
  render();
}

export async function viewClient(arg) {
  const $v = $view();
  const id = arg && arg !== 'nuevo' ? decodeURIComponent(arg) : '';
  let c = { nombre: '', nif: '', direccion: '', telefono: '', email: '', notas: '', activo: true };
  if (id) {
    $v.innerHTML = '<h1>Cliente</h1>' + skel;
    try {
      c = (await clients()).find((x) => x.id === id) || (await clients(true)).find((x) => x.id === id);
    } catch (err) {
      $v.innerHTML = '<h1>Cliente</h1>' + errorBox(err.message);
      return;
    }
    if (!c) { location.hash = '#/clientes'; return; }
  }
  if (!isCurrent('cliente')) return;
  const field = (name, label, type = 'text', ph = '') => `<label class="r"><span class="rl">${label}</span><input name="${name}" class="rc" type="${type}" autocomplete="off" value="${esc(c[name])}" placeholder="${ph}"></label>`;
  $v.innerHTML = `
    <form id="client-form" novalidate>
      <h1>${id ? esc(c.nombre) : 'Nuevo cliente'}</h1>
      <div class="gt">Datos fiscales</div>
      <div class="g">
        ${field('nombre', 'Nombre o razón social', 'text', 'Obligatorio')}
        ${field('nif', 'NIF / CIF', 'text', 'Para facturar')}
        ${field('direccion', 'Dirección', 'text', 'Calle, número, población')}
      </div>
      <div class="gt">Contacto</div>
      <div class="g">
        ${field('telefono', 'Teléfono', 'tel')}
        ${field('email', 'Correo', 'email')}
        <div class="r full"><textarea name="notas" rows="2" placeholder="Notas (equipos instalados, cómo llegar…)" aria-label="Notas">${esc(c.notas)}</textarea></div>
      </div>
      ${id ? `<div class="g"><button type="button" class="rowbtn ${c.activo ? 'danger' : ''}" id="toggle">${c.activo ? 'Archivar cliente' : 'Recuperar cliente'}</button></div>` : ''}
      <div class="actionbar">
        <button type="button" class="small" id="cancel">Cancelar</button>
        <button class="primary" id="save">${id ? 'Guardar cambios' : 'Crear cliente'}</button>
      </div>
    </form>`;
  const $f = $v.querySelector('#client-form');
  const save = async (extra = {}) => {
    const client = { ...Object.fromEntries(new FormData($f).entries()), id: id || undefined, activo: c.activo, ...extra };
    if (!client.nombre.trim()) return toast('Falta el nombre del cliente', 'error');
    const btn = $v.querySelector('#save');
    btn.disabled = true;
    try {
      await call('saveClient', { client });
      clientsCache = null;
      toast(id ? 'Cliente guardado' : 'Cliente creado', 'ok');
      history.length > 1 ? history.back() : (location.hash = '#/clientes');
    } catch (err) {
      btn.disabled = false;
      toast(err.message, 'error');
    }
  };
  $f.onsubmit = (ev) => { ev.preventDefault(); save(); };
  $v.querySelector('#cancel').onclick = () => history.back();
  const $t = $v.querySelector('#toggle');
  if ($t) $t.onclick = () => save({ activo: !c.activo });
}
