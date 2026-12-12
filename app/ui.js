const $toast = document.getElementById('toast');

// ---------------------------------------------------------------- utilidades

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const today = () => new Date().toLocaleDateString('sv-SE'); // AAAA-MM-DD en hora local
export const nowTime = () => new Date().toTimeString().slice(0, 5);
export const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'id-' + Date.now() + '-' + Math.random().toString(16).slice(2));
export const fmtHours = (h) => Number(h).toLocaleString('es-ES', { maximumFractionDigits: 2 }) + ' h';
export const fmtDate = (d) => {
  const [y, m, day] = String(d).split('-').map(Number);
  if (!y) return d;
  return new Date(y, m - 1, day).toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric', month: 'short' });
};

export function hoursBetween(a, b) {
  if (!a || !b) return '';
  const [h1, m1] = a.split(':').map(Number);
  const [h2, m2] = b.split(':').map(Number);
  let mins = h2 * 60 + m2 - (h1 * 60 + m1);
  if (mins < 0) mins += 24 * 60;
  return Math.round((mins / 60) * 100) / 100;
}

let toastTimer;
/** Aviso abajo. Con `action` ({ label, run(button) }) lleva un botón y se queda más tiempo. */
export function toast(msg, kind = '', action = null) {
  $toast.textContent = msg;
  $toast.className = 'toast ' + kind;
  if (action) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'toast-btn';
    btn.textContent = action.label;
    btn.onclick = async () => {
      clearTimeout(toastTimer);
      await action.run(btn);
      toastTimer = setTimeout(() => { $toast.hidden = true; }, 3500);
    };
    $toast.appendChild(btn);
  }
  $toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $toast.hidden = true; }, action ? 15000 : 3500);
}

export function weekStart(d = new Date()) {
  const x = new Date(d);
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
  return x.toLocaleDateString('sv-SE');
}


export const monthStart = (d = new Date()) => new Date(d.getFullYear(), d.getMonth(), 1).toLocaleDateString('sv-SE');
export const addDays = (iso, n) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d + n).toLocaleDateString('sv-SE');
};

// Visitas vistas en pantalla (propias o, para el administrador, de todos), para poder editarlas.
export const entryCache = new Map();

/** 1234.5 -> "1.234,50" (el formato de España no agrupa los miles en números de 4 cifras; aquí sí). */
export const num2 = (n) => {
  const v = Math.round(Number(n || 0) * 100) / 100;
  const [i, d] = Math.abs(v).toFixed(2).split('.');
  return (v < 0 ? '-' : '') + i.replace(/\B(?=(\d{3})+(?!\d))/g, '.') + ',' + d;
};
export const eur = (n) => num2(n) + ' €';
export const ESTADO_LABEL = { por_hacer: 'Por hacer', por_firmar: 'Por firmar', hecho: 'Hecho', facturado: 'Facturado' };
export const ESTADO_TAG = {
  por_hacer: '<span class="tag warn">Por hacer</span>',
  por_firmar: '<span class="tag">Por firmar</span>',
  hecho: '<span class="tag ok">Hecho</span>',
  facturado: '<span class="tag gray">Facturado</span>'
};

const r2 = (n) => Math.round(Number(n) * 100) / 100;
/** Importes de un parte (los mismos que calcula el servidor en saveEntry). */
export function partTotals(e, cfg) {
  const precioHora = Number(e.precioHora) || cfg.precioHora || 40;
  const materiales = (e.materialesLista || e.materiales || []).filter?.((m) => m && (m.nombre || Number(m.precio))) || [];
  const importeHoras = r2(Number(e.horas || 0) * precioHora);
  const desp = e.desplazamiento && cfg.desplazamientos[e.desplazamiento];
  const numDesplazamientos = desp ? Math.max(1, Math.round(Number(e.desplazamientos) || 1)) : 0;
  const importeDesplazamiento = desp ? r2(desp.precio * numDesplazamientos) : 0;
  const importeMateriales = r2(materiales.reduce((s, m) => s + (Number(String(m.precio).replace(',', '.')) || 0), 0));
  return { precioHora, materiales, importeHoras, numDesplazamientos, precioDesplazamiento: desp ? desp.precio : 0, importeDesplazamiento, importeMateriales, total: r2(importeHoras + importeDesplazamiento + importeMateriales) };
}
