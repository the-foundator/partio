import {
  call, store, login, logout, fetchWorkers, fetchConfig, queueEntry, flushQueue,
  fetchMyEntries, deleteEntry
} from './api.js';

const $view = document.getElementById('view');
const $tabs = document.getElementById('tabs');
const $user = document.getElementById('user-name');
const $sync = document.getElementById('sync-status');
const $toast = document.getElementById('toast');

// ---------------------------------------------------------------- utilidades

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const today = () => new Date().toLocaleDateString('sv-SE'); // AAAA-MM-DD en hora local
const nowTime = () => new Date().toTimeString().slice(0, 5);
const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'id-' + Date.now() + '-' + Math.random().toString(16).slice(2));
const fmtHours = (h) => Number(h).toLocaleString('es-ES', { maximumFractionDigits: 2 }) + ' h';
const fmtDate = (d) => {
  const [y, m, day] = String(d).split('-').map(Number);
  if (!y) return d;
  return new Date(y, m - 1, day).toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric', month: 'short' });
};

function hoursBetween(a, b) {
  if (!a || !b) return '';
  const [h1, m1] = a.split(':').map(Number);
  const [h2, m2] = b.split(':').map(Number);
  let mins = h2 * 60 + m2 - (h1 * 60 + m1);
  if (mins < 0) mins += 24 * 60;
  return Math.round((mins / 60) * 100) / 100;
}

let toastTimer;
function toast(msg, kind = '') {
  $toast.textContent = msg;
  $toast.className = 'toast ' + kind;
  $toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $toast.hidden = true; }, 3500);
}

function updateSyncBadge() {
  const n = store.queue().length;
  $sync.hidden = n === 0;
  $sync.textContent = n === 1 ? '1 visita sin enviar' : `${n} visitas sin enviar`;
}

async function sync({ quiet = true } = {}) {
  if (!store.session() || store.queue().length === 0) return updateSyncBadge();
  const r = await flushQueue();
  updateSyncBadge();
  if (r.sent && !quiet) toast(r.sent === 1 ? 'Visita enviada' : `${r.sent} visitas enviadas`, 'ok');
  if (r.failed.length) toast('Hay visitas con errores: revísalas en "Mis horas"', 'error');
  if (!store.session()) route();
}

// ---------------------------------------------------------------- rutas

const routes = { login: viewLogin, nueva: viewEntryForm, editar: viewEntryForm, horas: viewMyEntries, ajustes: viewSettings };

function route() {
  const session = store.session();
  const [name, arg] = location.hash.replace(/^#\/?/, '').split('/');
  if (!session) {
    $tabs.hidden = true;
    $user.textContent = '';
    return viewLogin();
  }
  $tabs.hidden = false;
  $user.textContent = session.user.nombre;
  const key = routes[name] && name !== 'login' ? name : 'nueva';
  $tabs.querySelectorAll('a').forEach((a) => a.classList.toggle('active', a.dataset.tab === key || (key === 'editar' && a.dataset.tab === 'horas')));
  routes[key](arg);
}

function navigate(hash) {
  if (location.hash === hash) route();
  else location.hash = hash;
}

window.addEventListener('hashchange', route);
window.addEventListener('online', () => sync({ quiet: false }));

// ---------------------------------------------------------------- entrar

async function viewLogin() {
  let workers = store.workers();
  const render = (error = '') => {
    $view.innerHTML = `
      <section class="card narrow">
        <h1>Entrar</h1>
        <label>¿Quién eres?
          <select id="worker">
            ${workers.length ? '' : '<option value="">Cargando…</option>'}
            ${workers.map((w) => `<option value="${esc(w.id)}">${esc(w.nombre)}</option>`).join('')}
          </select>
        </label>
        <label>PIN
          <input id="pin" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="6" autocomplete="current-password">
        </label>
        <p class="error" ${error ? '' : 'hidden'}>${esc(error)}</p>
        <button id="go" class="primary big">Entrar</button>
      </section>`;
    const last = localStorage.getItem('partio.lastWorker');
    if (last && workers.some((w) => w.id === last)) $view.querySelector('#worker').value = last;
    const $pin = $view.querySelector('#pin');
    const go = async () => {
      const workerId = $view.querySelector('#worker').value;
      const btn = $view.querySelector('#go');
      if (!workerId) return;
      btn.disabled = true;
      btn.textContent = 'Entrando…';
      try {
        await login(workerId, $pin.value);
        localStorage.setItem('partio.lastWorker', workerId);
        navigate('#/nueva');
        fetchConfig().catch(() => {});
        sync();
      } catch (err) {
        render(err.message);
      }
    };
    $view.querySelector('#go').onclick = go;
    $pin.onkeydown = (e) => { if (e.key === 'Enter') go(); };
    $pin.focus();
  };
  render();
  try {
    workers = await fetchWorkers();
    render();
  } catch (err) {
    if (!workers.length) render(err.message);
  }
}

// ---------------------------------------------------------------- nueva / editar visita

function findEntry(id) {
  return store.queue().find((e) => e.id === id) || store.entries().find((e) => e.id === id);
}

async function viewEntryForm(editId) {
  const editing = editId ? findEntry(editId) : null;
  if (editId && !editing) { location.hash = '#/horas'; return; }
  if (editing && editing.estado && editing.estado !== 'pendiente') {
    toast('Esta visita ya está aprobada', 'error');
    location.hash = '#/horas';
    return;
  }
  const cfg = store.config();
  const e = editing || { id: uuid(), fecha: today(), inicio: '', fin: '', tipo: 'Mantenimiento', trabajoId: '' };
  const otherClient = editing && !editing.trabajoId;

  $view.innerHTML = `
    <form class="card" id="entry-form" novalidate>
      <h1>${editing ? 'Editar visita' : 'Nueva visita'}</h1>
      <div class="grid">
        <label class="span2">Trabajo / cliente
          <select name="trabajoId">
            <option value="">— Elige un trabajo —</option>
            ${cfg.jobs.map((j) => `<option value="${esc(j.id)}">${esc(j.nombre)}${j.cliente ? ' · ' + esc(j.cliente) : ''}</option>`).join('')}
            <option value="__otro">Otro cliente (escribir)</option>
          </select>
        </label>
        <label class="span2" id="cliente-wrap" hidden>Cliente
          <input name="cliente" autocomplete="off">
        </label>
        <label>Fecha <input type="date" name="fecha" required></label>
        <label>Tipo de trabajo
          <select name="tipo">${cfg.workTypes.map((t) => `<option>${esc(t)}</option>`).join('')}</select>
        </label>
        <label>Hora de inicio
          <span class="row"><input type="time" name="inicio"><button type="button" class="small" data-now="inicio">Ahora</button></span>
        </label>
        <label>Hora de fin
          <span class="row"><input type="time" name="fin"><button type="button" class="small" data-now="fin">Ahora</button></span>
        </label>
        <label>Horas trabajadas <input type="number" name="horas" min="0.25" max="24" step="0.25" inputmode="decimal" required></label>
        <span></span>
        <label class="span2">Dirección
          <span class="row"><input name="direccion" autocomplete="off"><button type="button" class="small" id="gps">📍 Mi ubicación</button></span>
          <small id="gps-status" class="muted"></small>
        </label>
        <label class="span2">Trabajo realizado
          <textarea name="descripcion" rows="3" placeholder="Qué se ha hecho"></textarea>
        </label>
        <label class="span2">Materiales usados
          <textarea name="materiales" rows="2" placeholder="Ej.: 2 m tubo cobre 1/4, gas R32 0,5 kg"></textarea>
        </label>
        <label class="span2">Notas
          <textarea name="notas" rows="2"></textarea>
        </label>
      </div>
      <p class="error" id="form-error" hidden></p>
      <div class="actions">
        ${editing ? '<button type="button" class="danger" id="delete">Borrar</button>' : ''}
        <button type="submit" class="primary big">Guardar visita</button>
      </div>
    </form>`;

  const f = $view.querySelector('#entry-form');
  const fields = f.elements;
  const $clienteWrap = f.querySelector('#cliente-wrap');
  fields.trabajoId.value = otherClient ? '__otro' : (e.trabajoId || '');
  for (const k of ['cliente', 'fecha', 'inicio', 'fin', 'horas', 'tipo', 'direccion', 'descripcion', 'materiales', 'notas']) {
    if (e[k] != null && e[k] !== '') fields[k].value = e[k];
  }
  let autoAddr = false;
  let coords = editing && editing.lat != null && editing.lat !== '' ? { lat: editing.lat, lng: editing.lng } : null;

  const onJob = () => {
    const isOther = fields.trabajoId.value === '__otro';
    $clienteWrap.hidden = !isOther;
    const job = cfg.jobs.find((j) => j.id === fields.trabajoId.value);
    // La dirección del trabajo tiene prioridad sobre la que adivina el GPS.
    if (job && job.direccion && (!fields.direccion.value || autoAddr)) {
      fields.direccion.value = job.direccion;
      autoAddr = false;
    }
  };
  fields.trabajoId.onchange = onJob;
  onJob();

  const recalc = () => {
    const h = hoursBetween(fields.inicio.value, fields.fin.value);
    if (h !== '') fields.horas.value = h;
  };
  fields.inicio.onchange = recalc;
  fields.fin.onchange = recalc;
  f.querySelectorAll('[data-now]').forEach((b) => {
    b.onclick = () => { fields[b.dataset.now].value = nowTime(); recalc(); };
  });

  const $gpsStatus = f.querySelector('#gps-status');
  const locate = () => {
    if (!navigator.geolocation) { $gpsStatus.textContent = 'Este dispositivo no tiene GPS'; return; }
    $gpsStatus.textContent = 'Buscando ubicación…';
    navigator.geolocation.getCurrentPosition(async (pos) => {
      coords = { lat: +pos.coords.latitude.toFixed(6), lng: +pos.coords.longitude.toFixed(6) };
      $gpsStatus.textContent = `Ubicación guardada (±${Math.round(pos.coords.accuracy)} m)`;
      const addr = await reverseGeocode(coords).catch(() => '');
      if (!fields.direccion.value) {
        fields.direccion.value = addr || `${coords.lat}, ${coords.lng}`;
        autoAddr = true;
      }
    }, (err) => {
      $gpsStatus.textContent = err.code === 1 ? 'Permiso de ubicación denegado' : 'No se pudo obtener la ubicación';
    }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
  };
  f.querySelector('#gps').onclick = () => { fields.direccion.value = ''; locate(); };
  if (!editing) locate();

  if (editing) {
    f.querySelector('#delete').onclick = async () => {
      if (!confirm('¿Borrar esta visita?')) return;
      try {
        await deleteEntry(e.id);
        toast('Visita borrada');
        location.hash = '#/horas';
      } catch (err) { toast(err.message, 'error'); }
    };
  }

  f.onsubmit = async (ev) => {
    ev.preventDefault();
    const $err = f.querySelector('#form-error');
    const jobId = fields.trabajoId.value;
    const horas = Number(String(fields.horas.value).replace(',', '.'));
    const problems = [];
    if (!jobId) problems.push('elige un trabajo');
    if (jobId === '__otro' && !fields.cliente.value.trim()) problems.push('escribe el cliente');
    if (!fields.fecha.value) problems.push('pon la fecha');
    if (!(horas > 0 && horas <= 24)) problems.push('pon las horas trabajadas');
    if (problems.length) {
      $err.textContent = 'Falta: ' + problems.join(', ') + '.';
      $err.hidden = false;
      return;
    }
    const entry = {
      id: e.id,
      trabajoId: jobId === '__otro' ? '' : jobId,
      cliente: jobId === '__otro' ? fields.cliente.value.trim() : '',
      fecha: fields.fecha.value,
      inicio: fields.inicio.value,
      fin: fields.fin.value,
      horas,
      tipo: fields.tipo.value,
      direccion: fields.direccion.value.trim(),
      lat: coords ? coords.lat : null,
      lng: coords ? coords.lng : null,
      descripcion: fields.descripcion.value.trim(),
      materiales: fields.materiales.value.trim(),
      notas: fields.notas.value.trim()
    };
    queueEntry(entry);
    updateSyncBadge();
    f.querySelector('[type=submit]').disabled = true;
    await sync();
    const pending = store.queue().find((q) => q.id === entry.id);
    if (!pending) toast('Visita guardada', 'ok');
    else if (pending._error) toast(pending._error, 'error');
    else toast('Guardada en la tablet. Se enviará al volver la conexión.');
    location.hash = '#/horas';
  };
}

async function reverseGeocode({ lat, lng }) {
  const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&accept-language=es&zoom=18`;
  const r = await fetch(url);
  if (!r.ok) return '';
  const d = await r.json();
  const a = d.address || {};
  const street = [a.road, a.house_number].filter(Boolean).join(' ');
  const town = a.city || a.town || a.village || a.municipality || '';
  return [street, a.postcode, town].filter(Boolean).join(', ') || d.display_name || '';
}

// ---------------------------------------------------------------- mis horas

function weekStart(d = new Date()) {
  const x = new Date(d);
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
  return x.toLocaleDateString('sv-SE');
}

async function viewMyEntries() {
  const since = (() => { const d = new Date(); d.setDate(d.getDate() - 45); return d.toLocaleDateString('sv-SE'); })();
  const render = (loading) => {
    const queued = store.queue();
    const queuedIds = new Set(queued.map((q) => q.id));
    const list = [
      ...queued.map((q) => ({ ...q, _local: true })),
      ...store.entries().filter((e) => !queuedIds.has(e.id))
    ].sort((a, b) => (b.fecha + (b.inicio || '')).localeCompare(a.fecha + (a.inicio || '')));
    const ws = weekStart();
    const weekTotal = list.filter((e) => e.fecha >= ws).reduce((s, e) => s + Number(e.horas || 0), 0);
    const statusLabel = (e) => e._error ? `<span class="tag error">Error: ${esc(e._error)}</span>`
      : e._local ? '<span class="tag warn">Sin enviar</span>'
      : e.estado === 'aprobada' ? '<span class="tag ok">Aprobada</span>'
      : e.estado === 'facturada' ? '<span class="tag ok">Facturada</span>'
      : '<span class="tag">Pendiente</span>';
    const jobName = (e) => {
      const j = store.config().jobs.find((x) => x.id === e.trabajoId) || {};
      return [e.trabajo || j.nombre, e.cliente || j.cliente].filter(Boolean).join(' · ');
    };

    $view.innerHTML = `
      <section class="card">
        <div class="row between">
          <h1>Mis horas</h1>
          <strong class="total">Esta semana: ${fmtHours(weekTotal)}</strong>
        </div>
        ${loading ? '<p class="muted">Actualizando…</p>' : ''}
        ${list.length ? '' : '<p class="muted">Aún no hay visitas registradas.</p>'}
        <ul class="entries">
          ${list.map((e) => `
            <li>
              <a href="#/editar/${encodeURIComponent(e.id)}" class="${e.estado && e.estado !== 'pendiente' ? 'locked' : ''}">
                <div class="row between">
                  <strong>${esc(fmtDate(e.fecha))} · ${fmtHours(e.horas)}</strong>
                  ${statusLabel(e)}
                </div>
                <div>${esc(jobName(e))}${e.tipo ? ` <span class="muted">(${esc(e.tipo)})</span>` : ''}</div>
                <div class="muted">${esc(e.direccion || '')}</div>
                ${e.descripcion ? `<div class="muted clip">${esc(e.descripcion)}</div>` : ''}
              </a>
            </li>`).join('')}
        </ul>
      </section>`;
  };
  render(true);
  await sync();
  try { await fetchMyEntries(since); } catch (err) { if (err.code !== 'offline') toast(err.message, 'error'); }
  if (location.hash.startsWith('#/horas')) render(false);
}

// ---------------------------------------------------------------- ajustes

async function viewSettings() {
  const { user } = store.session();
  const isAdmin = user.rol === 'admin';
  $view.innerHTML = `
    <section class="card narrow">
      <h1>Ajustes</h1>
      <p>Has entrado como <strong>${esc(user.nombre)}</strong>${isAdmin ? ' (administrador)' : ''}.</p>
      <h2>Cambiar PIN</h2>
      <form id="pin-form" class="grid">
        <label>PIN actual <input name="oldPin" type="password" inputmode="numeric" maxlength="6"></label>
        <label>PIN nuevo (4 a 6 cifras) <input name="newPin" type="password" inputmode="numeric" maxlength="6"></label>
        <button class="primary">Cambiar PIN</button>
      </form>
      <h2>Datos</h2>
      <button id="refresh">Actualizar trabajos</button>
      <button id="logout" class="danger">Salir</button>
    </section>
    ${isAdmin ? '<div id="admin"></div>' : ''}`;

  $view.querySelector('#pin-form').onsubmit = async (ev) => {
    ev.preventDefault();
    const fd = new FormData(ev.target);
    try {
      await call('changePin', { oldPin: fd.get('oldPin'), newPin: fd.get('newPin') });
      toast('PIN cambiado. Vuelve a entrar.', 'ok');
      logout();
      route();
    } catch (err) { toast(err.message, 'error'); }
  };
  $view.querySelector('#refresh').onclick = async () => {
    try { await fetchConfig(); toast('Trabajos actualizados', 'ok'); } catch (err) { toast(err.message, 'error'); }
  };
  $view.querySelector('#logout').onclick = () => {
    if (store.queue().length && !confirm('Hay visitas sin enviar. Si sales, se quedarán en esta tablet hasta que vuelvas a entrar. ¿Salir?')) return;
    logout();
    route();
  };
  if (isAdmin) renderAdmin($view.querySelector('#admin'));
}

async function renderAdmin($el) {
  $el.innerHTML = '<section class="card"><p class="muted">Cargando administración…</p></section>';
  let workers, sheet;
  try {
    [workers, sheet] = await Promise.all([call('listWorkers'), call('sheetUrl'), fetchConfig()]);
  } catch (err) {
    $el.innerHTML = `<section class="card"><p class="error">${esc(err.message)}</p></section>`;
    return;
  }
  const jobs = store.config().jobs;
  $el.innerHTML = `
    <section class="card">
      <h2>Trabajadores</h2>
      <table class="table">
        <thead><tr><th>Nombre</th><th>Rol</th><th>Activo</th><th>Nuevo PIN</th><th></th></tr></thead>
        <tbody>
          ${workers.map((w) => `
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
      <h2>Trabajos abiertos</h2>
      <p class="muted">En el hito 2 se cargarán solos desde los presupuestos de Holded. Mientras, se pueden crear aquí.</p>
      <table class="table">
        <thead><tr><th>Trabajo</th><th>Cliente</th><th>Dirección</th><th></th></tr></thead>
        <tbody>
          ${jobs.map((j) => `
            <tr data-id="${esc(j.id)}">
              <td><input name="nombre" value="${esc(j.nombre)}"></td>
              <td><input name="cliente" value="${esc(j.cliente)}"></td>
              <td><input name="direccion" value="${esc(j.direccion)}"></td>
              <td class="row"><button class="small" data-save-job>Guardar</button><button class="small" data-close-job>Cerrar</button></td>
            </tr>`).join('')}
          <tr data-id="">
            <td><input name="nombre" placeholder="Ej.: Mantenimiento 2027"></td>
            <td><input name="cliente" placeholder="Cliente"></td>
            <td><input name="direccion" placeholder="Dirección"></td>
            <td><button class="small primary" data-save-job>Añadir</button></td>
          </tr>
        </tbody>
      </table>
    </section>
    <section class="card">
      <h2>Hoja de datos</h2>
      <p>Todas las visitas están en <a href="${esc(sheet.url)}" target="_blank" rel="noopener">la hoja de Google “Partio datos”</a>.</p>
    </section>`;

  const rowData = (tr) => Object.fromEntries([...tr.querySelectorAll('input,select')].map((i) => [i.name, i.type === 'checkbox' ? i.checked : i.value.trim()]));

  $el.querySelectorAll('[data-save-worker]').forEach((b) => {
    b.onclick = async () => {
      const tr = b.closest('tr');
      const d = rowData(tr);
      try {
        await call('saveWorker', { worker: { id: tr.dataset.id || undefined, nombre: d.nombre, rol: d.rol, activo: d.activo, pin: d.pin || undefined } });
        toast('Trabajador guardado', 'ok');
        fetchWorkers().catch(() => {});
        renderAdmin($el);
      } catch (err) { toast(err.message, 'error'); }
    };
  });
  const saveJob = async (tr, extra = {}) => {
    const d = rowData(tr);
    try {
      await call('saveJob', { job: { id: tr.dataset.id || undefined, ...d, ...extra } });
      toast(extra.estado === 'cerrado' ? 'Trabajo cerrado' : 'Trabajo guardado', 'ok');
      renderAdmin($el);
    } catch (err) { toast(err.message, 'error'); }
  };
  $el.querySelectorAll('[data-save-job]').forEach((b) => { b.onclick = () => saveJob(b.closest('tr')); });
  $el.querySelectorAll('[data-close-job]').forEach((b) => {
    b.onclick = () => { if (confirm('¿Cerrar este trabajo? Ya no aparecerá en la lista.')) saveJob(b.closest('tr'), { estado: 'cerrado' }); };
  });
}

// ---------------------------------------------------------------- arranque

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
updateSyncBadge();
route();
if (store.session()) {
  fetchConfig().catch(() => {});
  sync();
}
