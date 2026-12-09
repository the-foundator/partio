import {
  call, store, login, logout, fetchWorkers, fetchConfig, queueEntry, flushQueue,
  fetchMyEntries, deleteEntry
} from './api.js';
import { viewReview, viewSummary, viewJobs, viewBilling, renderAdminSettings } from './admin.js';
import {
  esc, today, nowTime, uuid, fmtHours, fmtDate, hoursBetween, toast, weekStart, entryCache
} from './ui.js';

const $view = document.getElementById('view');
const $tabs = document.getElementById('tabs');
const $user = document.getElementById('user-name');
const $sync = document.getElementById('sync-status');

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

const routes = {
  login: viewLogin, nueva: viewEntryForm, editar: viewEntryForm, horas: viewMyEntries, ajustes: viewSettings,
  revision: viewReview, resumen: viewSummary, trabajos: viewJobs, facturacion: viewBilling
};
const ADMIN_ROUTES = ['revision', 'resumen', 'trabajos', 'facturacion'];

function route() {
  const session = store.session();
  const [name, arg] = location.hash.replace(/^#\/?/, '').split('/');
  if (!session) {
    $tabs.hidden = true;
    $user.textContent = '';
    return viewLogin();
  }
  const isAdmin = session.user.rol === 'admin';
  $tabs.hidden = false;
  $tabs.querySelectorAll('[data-admin]').forEach((a) => { a.hidden = !isAdmin; });
  $user.textContent = session.user.nombre;
  let key = routes[name] && name !== 'login' ? name : 'nueva';
  if (ADMIN_ROUTES.includes(key) && !isAdmin) key = 'nueva';
  $tabs.querySelectorAll('a').forEach((a) => a.classList.toggle('active', a.dataset.tab === key));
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
  return store.queue().find((e) => e.id === id) || entryCache.get(id) || store.entries().find((e) => e.id === id);
}

async function viewEntryForm(editId) {
  const editing = editId ? findEntry(editId) : null;
  if (editId && !editing) { location.hash = '#/horas'; return; }
  const isAdmin = store.session().user.rol === 'admin';
  if (editing && (editing.estado === 'facturada' || (editing.estado === 'aprobada' && !isAdmin))) {
    toast(editing.estado === 'facturada' ? 'Esta visita ya está facturada' : 'Esta visita ya está aprobada', 'error');
    history.back();
    return;
  }
  const cfg = store.config();
  const e = editing || { id: uuid(), fecha: today(), inicio: '', fin: '', tipo: 'Mantenimiento', trabajoId: '' };
  const otherClient = editing && !editing.trabajoId;

  $view.innerHTML = `
    <form class="card" id="entry-form" novalidate>
      <h1>${editing ? 'Editar visita' : 'Nueva visita'}</h1>
      ${editing && editing.trabajador && editing.trabajadorId !== store.session().user.id ? `<p class="muted">Visita de <strong>${esc(editing.trabajador)}</strong>${editing.estado === 'aprobada' ? ' · ya aprobada' : ''}</p>` : ''}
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
        ${editing ? '<button type="button" id="cancel">Cancelar</button>' : ''}
        ${editing && editing.estado !== 'aprobada' ? '<button type="button" class="danger" id="delete">Borrar</button>' : ''}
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

  if (editing) f.querySelector('#cancel').onclick = () => history.back();
  if (editing && f.querySelector('#delete')) {
    f.querySelector('#delete').onclick = async () => {
      if (!confirm('¿Borrar esta visita?')) return;
      try {
        await deleteEntry(e.id);
        entryCache.delete(e.id);
        toast('Visita borrada');
        history.back();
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
    if (editing) history.back();
    else location.hash = '#/horas';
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

async function viewMyEntries() {
  const since = (() => { const d = new Date(); d.setDate(d.getDate() - 45); return d.toLocaleDateString('sv-SE'); })();
  const render = (loading) => {
    const queued = store.queue();
    const queuedIds = new Set(queued.map((q) => q.id));
    const list = [
      ...queued.map((q) => ({ ...q, _local: true })),
      ...store.entries().filter((e) => !queuedIds.has(e.id))
    ].sort((a, b) => (b.fecha + (b.inicio || '')).localeCompare(a.fecha + (a.inicio || '')));
    list.forEach((e) => entryCache.set(e.id, e));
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
  if (isAdmin) renderAdminSettings($view.querySelector('#admin'));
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
