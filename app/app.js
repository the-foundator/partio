import { call, store, login, logout, fetchWorkers, fetchConfig, flushQueue } from './api.js';
import { viewAllParts, viewSummary, viewJobs, viewBilling, renderAdminSettings } from './admin.js';
import { viewBudgets, viewBudget, viewPrint } from './presupuestos.js';
import { viewInvoices, viewInvoice, viewInvoicePrint } from './facturas.js';
import { viewHome } from './inicio.js';
import { viewExpenses, viewExpense } from './gastos.js';
import { viewMyJobs, viewPlan, viewCalendar, viewAssign, viewClients, viewClient } from './oficina.js';
import { viewPartForm, viewPart, viewMyParts, onSynced } from './parte.js';
import { esc, toast } from './ui.js';

const $view = document.getElementById('view');
const $tabs = document.getElementById('tabs');
const $user = document.getElementById('user-name');
const $sync = document.getElementById('sync-status');

// Cloudflare Access (servidor propio): al caducar su sesión hay que recargar para volver a entrar.
let accessExpired = false;

function updateSyncBadge() {
  const n = store.queue().length;
  const offline = navigator.onLine === false;
  const pend = n === 1 ? '1 parte por enviar' : `${n} partes por enviar`;
  $sync.hidden = n === 0 && !offline && !accessExpired;
  $sync.textContent = accessExpired ? (n ? `Volver a entrar · ${pend}` : 'Volver a entrar')
    : offline ? (n ? `Sin conexión · ${pend}` : 'Sin conexión') : pend;
  $sync.classList.toggle('sync-action', accessExpired);
}
window.addEventListener('partio:access', () => {
  if (accessExpired) return;
  accessExpired = true;
  updateSyncBadge();
  toast('Tu acceso a Partio ha caducado. Los partes siguen guardados en este dispositivo.', 'error', { label: 'Volver a entrar', run: () => location.reload() });
});
$sync.addEventListener('click', () => { if (accessExpired) location.reload(); });
window.addEventListener('online', () => { updateSyncBadge(); sync({ quiet: false }); });
window.addEventListener('offline', updateSyncBadge);
// Botón «Reintentar» de los mensajes de error: vuelve a cargar la pantalla actual.
document.addEventListener('click', (ev) => { if (ev.target.closest('[data-retry]')) route(); });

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
  ajustes: viewSettings, todos: viewAllParts, resumen: viewSummary, trabajos: viewJobs, facturacion: viewBilling,
  hoy: viewMyJobs, inicio: viewHome, presupuestos: viewBudgets, presupuesto: viewBudget, imprimir: (kind, a2, a3) => (kind === 'factura' ? viewInvoicePrint(decodeURIComponent(a2 || '')) : viewPrint(kind, a2, a3)), facturas: viewInvoices, factura: viewInvoice, planificar: () => viewPlan(), calendario: viewCalendar, asignar: viewAssign, clientes: viewClients, cliente: viewClient,
  gastos: viewExpenses, gasto: viewExpense
};
const ADMIN_ROUTES = ['inicio', 'todos', 'resumen', 'trabajos', 'facturacion', 'planificar', 'asignar', 'clientes', 'cliente', 'presupuestos', 'presupuesto', 'imprimir', 'facturas', 'factura', 'gastos', 'gasto'];
// App Android de la tablet (android/): solo lo del día a día. Calendario de trabajos como primera
// pantalla, partes y ajustes; el jefe además Clientes y asignar trabajos desde el calendario.
// Lo de oficina (inicio, facturar, presupuestos, resumen...) queda para el ordenador.
const TABLET = !!window.PartioTablet;
const TABLET_ROUTES = ['calendario', 'nuevo', 'editar', 'parte', 'partes', 'ajustes'];
const TABLET_ADMIN_ROUTES = ['asignar', 'clientes', 'cliente'];
if (TABLET) document.body.classList.add('tablet-app');
const TAB_OF = { asignar: TABLET ? 'calendario' : 'planificar', editar: 'nuevo', parte: 'partes', cliente: 'clientes', presupuesto: 'presupuestos', imprimir: 'presupuestos', factura: 'facturas', gasto: 'gastos' };

function route() {
  const session = store.session();
  const [name, arg, arg2, arg3] = location.hash.replace(/^#\/?/, '').split('/');
  if (!session) {
    $tabs.hidden = true;
    $user.textContent = '';
    return viewLogin();
  }
  const isAdmin = session.user.rol === 'admin';
  $tabs.hidden = false;
  $tabs.querySelectorAll('[data-admin]').forEach((a) => { a.hidden = !isAdmin; });
  $tabs.querySelectorAll('[data-tablet]').forEach((a) => { a.hidden = !TABLET; });
  if (TABLET) {
    $tabs.querySelectorAll('a[data-tab]').forEach((a) => {
      const t = a.dataset.tab;
      a.hidden = !(TABLET_ROUTES.includes(t) || (isAdmin && TABLET_ADMIN_ROUTES.includes(t)));
    });
  }
  $user.textContent = session.user.nombre;
  const home = homeRoute(session);
  let key = routes[name] && name !== 'login' ? name : home;
  if (ADMIN_ROUTES.includes(key) && !isAdmin) key = home;
  if (TABLET && !TABLET_ROUTES.includes(key) && !(isAdmin && TABLET_ADMIN_ROUTES.includes(key))) key = home;
  document.body.classList.toggle('admin', isAdmin);
  $tabs.querySelectorAll('a').forEach((a) => a.classList.toggle('active', a.dataset.tab === (TAB_OF[key] || key)));
  $tabs.querySelector('a.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  routes[key](arg, arg2, arg3);
}

function homeRoute(session) {
  if (TABLET) return 'calendario';
  return session?.user.rol === 'admin' ? 'inicio' : 'hoy';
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
      <section class="login">
        <p class="login-brand">PARTIO</p>
        <p class="login-sub">Partes de trabajo</p>
        <div class="g">
          <label class="r"><span class="rl">Técnico</span>
            <select id="worker" class="rc">
              ${workers.length ? '' : '<option value="">Cargando…</option>'}
              ${workers.map((w) => `<option value="${esc(w.id)}">${esc(w.nombre)}</option>`).join('')}
            </select>
          </label>
          <label class="r"><span class="rl">PIN</span>
            <input id="pin" class="rc" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="6" autocomplete="current-password" placeholder="••••">
          </label>
        </div>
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
        await fetchConfig().catch(() => {}); // antes de entrar: el precio por hora es el de este usuario
        navigate('#/' + homeRoute(store.session()));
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
    <h1>Ajustes</h1>
    <div class="gt">Cuenta</div>
    <div class="g"><div class="r"><span class="rl">Usuario</span><span class="muted">${esc(user.nombre)}</span></div></div>
    <div class="gt">Cambiar PIN</div>
    <form id="pin-form" class="g">
      <label class="r"><span class="rl">PIN actual</span><input name="oldPin" class="rc" type="password" inputmode="numeric" maxlength="6" placeholder="••••"></label>
      <label class="r"><span class="rl">PIN nuevo</span><input name="newPin" class="rc" type="password" inputmode="numeric" maxlength="6" placeholder="4 a 6 cifras"></label>
      <button class="rowbtn">Cambiar PIN</button>
    </form>
    <div class="gt">Datos</div>
    <div class="g">
      <button type="button" class="rowbtn" id="refresh">Actualizar trabajos</button>
      <button type="button" class="rowbtn danger" id="logout">Salir</button>
    </div>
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
    if (store.queue().length && !confirm('Hay partes sin enviar. Si sales, se quedarán en esta tablet hasta que vuelvas a entrar. ¿Salir?')) return;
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
