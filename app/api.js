// Comunicación con el backend (Apps Script o el servidor propio) y cola sin conexión.
import { API_URL } from './config.js';

const KEY = {
  session: 'partio.session',
  queue: 'partio.queue',
  workers: 'partio.workers',
  config: 'partio.config',
  entries: 'partio.entries'
};

export class ApiError extends Error {
  constructor(message, code) {
    super(message);
    this.code = code;
  }
}

const load = (k, def) => {
  try { return JSON.parse(localStorage.getItem(k)) ?? def; } catch { return def; }
};
const save = (k, v) => localStorage.setItem(k, JSON.stringify(v));

export const store = {
  session: () => load(KEY.session, null),
  setSession: (s) => (s ? save(KEY.session, s) : localStorage.removeItem(KEY.session)),
  queue: () => load(KEY.queue, []),
  setQueue: (q) => save(KEY.queue, q),
  workers: () => load(KEY.workers, []),
  config: () => ({
    jobs: [], workTypes: ['Mantenimiento', 'Reparación', 'Instalación'], precioHora: 40,
    desplazamientos: { menos50: { label: 'Menos de 50 km', precio: 20 }, mas50: { label: 'Más de 50 km', precio: 30 } },
    ...load(KEY.config, {})
  }),
  entries: () => load(KEY.entries, []),
  setEntries: (e) => save(KEY.entries, e)
};

export async function call(action, params = {}) {
  if (!API_URL) throw new ApiError('Falta configurar la dirección del servidor (config.js)', 'config');
  const session = store.session();
  // Servidor propio (misma web): Cloudflare Access protege la app y la API. Si su sesión caduca,
  // la respuesta es una redirección a su página de entrada en vez de JSON.
  const sameOrigin = new URL(API_URL, location.href).origin === location.origin;
  let res;
  try {
    // text/plain evita la petición previa de CORS, que Apps Script no admite.
    res = await fetch(API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8', ...tabletHeaders() },
      body: JSON.stringify({ action, token: session?.token, ...params }),
      credentials: 'same-origin',
      redirect: sameOrigin ? 'manual' : 'follow'
    });
  } catch {
    throw new ApiError('Sin conexión', 'offline');
  }
  if (sameOrigin && (res.type === 'opaqueredirect' || res.status === 401 || res.status === 403)) throw accessExpired();
  let body;
  try { body = await res.json(); } catch {
    if (sameOrigin && res.redirected) throw accessExpired();
    throw new ApiError('Respuesta no válida del servidor', 'server');
  }
  if (!body.ok) {
    if (body.code === 'auth') store.setSession(null);
    throw new ApiError(body.error || 'Error', body.code);
  }
  return body.data;
}

/**
 * App Android de la tablet (android/): pasa la llave de Cloudflare de esta tablet, que Access pide
 * en cada petición en lugar del código por correo. En el navegador no existe y no añade nada.
 */
function tabletHeaders() {
  try { return window.PartioTablet ? JSON.parse(window.PartioTablet.headers()) : {}; } catch { return {}; }
}

/** Avisa a la app (app.js muestra «Volver a entrar») y devuelve el error para la cola. */
function accessExpired() {
  // En la app Android, comprueba la llave y, si Cloudflare ya no la acepta, pide configurarla otra vez.
  try { window.PartioTablet?.keyRejected(); } catch { /* sin app Android */ }
  window.dispatchEvent(new CustomEvent('partio:access'));
  return new ApiError('Tu acceso a Partio ha caducado. Vuelve a entrar.', 'access');
}

export async function fetchWorkers() {
  const w = await call('workers');
  save(KEY.workers, w);
  return w;
}

export async function fetchConfig() {
  const c = await call('config');
  save(KEY.config, c);
  return c;
}

export async function login(workerId, pin) {
  const s = await call('login', { workerId, pin });
  store.setSession(s);
  return s;
}

export function logout() {
  store.setSession(null);
  store.setEntries([]);
}

// ---- Visitas: siempre se guardan primero en la cola local ----

export function queueEntry(entry) {
  const q = store.queue().filter((e) => e.id !== entry.id);
  // _by: quién lo guardó, para no enviarlo con la sesión de otro técnico en la misma tablet.
  q.push({ ...entry, _queuedAt: Date.now(), _by: store.session()?.user.id });
  store.setQueue(q);
}

export function unqueueEntry(id) {
  store.setQueue(store.queue().filter((e) => e.id !== id));
}

let flushing = null;
export function flushQueue() {
  if (!flushing) flushing = doFlush().finally(() => { flushing = null; });
  return flushing;
}

async function doFlush() {
  const result = { sent: 0, failed: [] };
  const me = store.session()?.user.id;
  for (const item of store.queue()) {
    const { _queuedAt, _error, _by, ...entry } = item;
    if (_by && _by !== me) continue;
    try {
      const saved = await call('saveEntry', { entry });
      unqueueEntry(entry.id);
      // Guarda la versión del servidor (con número de parte e importes) en la copia local.
      store.setEntries([saved, ...store.entries().filter((e) => e.id !== saved.id)]);
      result.sent++;
    } catch (err) {
      if (err.code === 'offline' || err.code === 'auth' || err.code === 'config' || err.code === 'access') break;
      // Error de validación: se queda en la cola marcado, para que el trabajador lo corrija.
      store.setQueue(store.queue().map((e) => (e.id === entry.id ? { ...e, _error: err.message } : e)));
      result.failed.push({ id: entry.id, error: err.message });
    }
  }
  return result;
}

export async function fetchMyEntries(since) {
  const list = await call('myEntries', { since });
  store.setEntries(list);
  return list;
}

export async function deleteEntry(id) {
  if (store.queue().some((e) => e.id === id)) {
    unqueueEntry(id);
    // Puede que ya estuviera en el servidor (edición pendiente de enviar).
    if (!store.entries().some((e) => e.id === id)) return;
  }
  await call('deleteEntry', { id });
  store.setEntries(store.entries().filter((e) => e.id !== id));
}
