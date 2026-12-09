import { call, store, login, logout, fetchWorkers, fetchConfig, flushQueue } from './api.js';
import { viewAllParts, viewSummary, viewJobs, viewBilling, renderAdminSettings } from './admin.js';
import { viewPartForm, viewPart, viewMyParts, onSynced } from './parte.js';
import { esc, toast } from './ui.js';

const $view = document.getElementById('view');
const $tabs = document.getElementById('tabs');
const $user = document.getElementById('user-name');
const $sync = document.getElementById('sync-status');

function updateSyncBadge() {
  const n = store.queue().length;
  $sync.hidden = n === 0;
  $sync.textContent = n === 1 ? '1 parte sin enviar' : `${n} partes sin enviar`;
}

async function sync({ quiet = true } = {}) {
  if (!store.session() || store.queue().length === 0) return updateSyncBadge();
  const r = await flushQueue();
  updateSyncBadge();
  if (r.sent && !quiet) toast(r.sent === 1 ? 'Parte enviado' : `${r.sent} partes enviados`, 'ok');
  if (r.failed.length) toast('Hay partes con errores: revísalos en "Mis partes"', 'error');
  if (!store.session()) route();
}

// ---------------------------------------------------------------- rutas

const routes = {
  login: viewLogin, nuevo: () => viewPartForm(), editar: viewPartForm, parte: viewPart, partes: viewMyParts,
  ajustes: viewSettings, todos: viewAllParts, resumen: viewSummary, trabajos: viewJobs, facturacion: viewBilling
};
const ADMIN_ROUTES = ['todos', 'resumen', 'trabajos', 'facturacion'];
const TAB_OF = { editar: 'nuevo', parte: 'partes' };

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
  let key = routes[name] && name !== 'login' ? name : 'nuevo';
  if (ADMIN_ROUTES.includes(key) && !isAdmin) key = 'nuevo';
  $tabs.querySelectorAll('a').forEach((a) => a.classList.toggle('active', a.dataset.tab === (TAB_OF[key] || key)));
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
        <p class="login-brand">PARTIO</p>
        <p class="login-sub">Partes de trabajo</p>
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
        navigate('#/nuevo');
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
onSynced(updateSyncBadge);
route();
if (store.session()) {
  fetchConfig().catch(() => {});
  sync();
}
