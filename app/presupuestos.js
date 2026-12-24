// Fase 2: presupuestos, su PDF con la plantilla de la empresa y el avance de sus órdenes.
import { call } from './api.js';
import { esc, today, uuid, fmtDate, fmtHours, toast, eur, num2, entryCache, ESTADO_TAG } from './ui.js';
import { EMPRESA } from './empresa.js';
import { downloadSheetPdf, fitOnePage, MAX_SHRINK, pdfName } from './pdf.js';

const $view = () => document.getElementById('view');
const isCurrent = (route) => location.hash.startsWith('#/' + route);
const errorBox = (msg) => `<section class="card"><div class="error"><span>${esc(msg)}</span><button type="button" class="small" data-retry>Reintentar</button></div></section>`;
const skel = '<section class="card"><div class="skel" aria-label="Cargando"><i></i><i></i><i></i></div></section>';
const num = num2;
const parseNum = (v) => Number(String(v ?? '').replace(/\./g, (m, i, s) => (s.includes(',') ? '' : m)).replace(',', '.')) || 0;

export const PPTO_TAG = {
  borrador: '<span class="tag gray">Borrador</span>',
  aceptado: '<span class="tag ok">Aceptado</span>',
  cerrado: '<span class="tag">Cerrado</span>',
  rechazado: '<span class="tag error">Rechazado</span>'
};

let budgetsCache = null;
export async function acceptedBudgets() {
  if (!budgetsCache) budgetsCache = await call('listBudgets');
  return budgetsCache.filter((b) => b.estado === 'aceptado');
}

// ---------------------------------------------------------------- lista

let filter = 'abiertos';
const FILTERS = [
  ['abiertos', 'Abiertos', (b) => b.estado === 'borrador' || b.estado === 'aceptado'],
  ['cerrado', 'Cerrados', (b) => b.estado === 'cerrado'],
  ['todos', 'Todos', () => true]
];

function progress(b) {
  if (b.estado === 'borrador' || b.estado === 'rechazado') return '';
  const pct = b.horasPrevistas ? Math.min(100, Math.round((b.horasReales / b.horasPrevistas) * 100)) : 0;
  const over = b.horasPrevistas && b.horasReales > b.horasPrevistas;
  return `<span class="muted num">${b.ordenesHechas}/${b.ordenesTotal} órdenes · ${fmtHours(b.horasReales)}${b.horasPrevistas ? ` de ${fmtHours(b.horasPrevistas)}` : ''}</span>
    ${b.horasPrevistas ? `<span class="bar${over ? ' over' : ''}"><i style="width:${pct}%"></i></span>` : ''}`;
}

export async function viewBudgets() {
  const $v = $view();
  const head = `<div class="page-head"><h1>Presupuestos</h1><button type="button" class="primary small" id="new">Nuevo presupuesto</button></div>`;
  const bind = () => { $v.querySelector('#new').onclick = () => { location.hash = '#/presupuesto/nuevo'; }; };
  $v.innerHTML = head + skel;
  bind();
  let list;
  try {
    list = budgetsCache = await call('listBudgets');
  } catch (err) {
    $v.innerHTML = head + errorBox(err.message);
    bind();
    return;
  }
  if (!isCurrent('presupuestos')) return;
  const render = () => {
    const fn = FILTERS.find((f) => f[0] === filter)[2];
    const shown = list.filter(fn);
    $v.innerHTML = head + `
      <div class="seg">${FILTERS.map(([k, l, f]) => `<button type="button" data-f="${k}" class="${k === filter ? 'on' : ''}">${l}<span class="count">${list.filter(f).length}</span></button>`).join('')}</div>
      <div class="g">${shown.length ? `<ul class="entries">${shown.map((b) => `
        <li><a href="#/presupuesto/${encodeURIComponent(b.id)}">
          <div class="l1"><strong class="num">${esc(b.ref)}</strong><span class="clip">${esc(b.cliente)}</span><span class="amt">${eur(b.base)}</span></div>
          <div class="l2"><span class="clip">${esc(fmtDate(b.fecha))}${b.asunto ? ' · ' + esc(b.asunto) : ''}</span>${PPTO_TAG[b.estado] || ''}</div>
          ${progress(b) ? `<div class="l2">${progress(b)}</div>` : ''}
        </a></li>`).join('')}</ul>`
        : `<div class="empty"><p>${list.length ? 'No hay presupuestos en esta lista.' : 'Aún no hay presupuestos.'}</p></div>`}</div>`;
    bind();
    $v.querySelectorAll('[data-f]').forEach((b) => { b.onclick = () => { filter = b.dataset.f; render(); }; });
  };
  render();
}

// ---------------------------------------------------------------- ficha

export async function viewBudget(arg) {
  const $v = $view();
  const id = arg && arg !== 'nuevo' ? decodeURIComponent(arg) : '';
  $v.innerHTML = `<h1>${id ? 'Presupuesto' : 'Nuevo presupuesto'}</h1>` + skel;
  let b;
  let clients;
  try {
    [clients, b] = await Promise.all([call('listClients'), id ? call('getBudget', { id }) : null]);
  } catch (err) {
    $v.innerHTML = '<h1>Presupuesto</h1>' + errorBox(err.message);
    return;
  }
  if (!isCurrent('presupuesto')) return;
  if (!b || b.estado === 'borrador') return renderForm($v, b, clients);
  renderDetail($v, b);
}

function renderForm($v, b, clients) {
  const editing = !!b;
  b = b || { id: uuid(), fecha: today(), lineas: [{ cantidad: 1, descripcion: '', precio: '' }], horasPrevistas: '', anticipoPct: 50, validez: 15, clienteId: '' };
  let lineas = b.lineas.map((l) => ({ ...l }));
  const opt = (v, label, cur) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(label)}</option>`;
  $v.innerHTML = `
    <div class="page-head ppto-head"><h1>${editing ? 'Presupuesto ' + esc(b.ref) : 'Nuevo presupuesto'}</h1>${editing ? PPTO_TAG.borrador : ''}<span class="grow"></span>
      <button type="button" class="small" id="pv-toggle" aria-controls="pv"></button></div>
    <div class="ppto-split">
    <form id="ppto-form" novalidate>
      <div class="gt">Cliente</div>
      <div class="g">
        <label class="r"><span class="rl">Cliente</span>
          <select name="clienteId" class="rc">${opt('', 'Elegir', b.clienteId)}${clients.filter((c) => c.activo || c.id === b.clienteId).map((c) => opt(c.id, c.nombre, b.clienteId)).join('')}</select>
        </label>
        <button type="button" class="rowbtn" id="new-client">Cliente nuevo…</button>
        <label class="r"><span class="rl">Fecha</span><input type="date" name="fecha" class="rc" value="${esc(b.fecha)}"></label>
      </div>
      <div class="gt">Concepto</div>
      <div class="g"><div class="r full"><textarea name="asunto" rows="2" placeholder="Estudio orientativo para: …" aria-label="Concepto">${esc(b.asunto || '')}</textarea></div></div>
      <div class="gt"><span>Líneas</span><span class="num" id="base"></span></div>
      <div class="g">
        <table class="table mat lines"><tbody id="rows"></tbody></table>
        <button type="button" class="rowbtn" id="add">+ Añadir línea</button>
      </div>
      <div class="gt">Previsión y condiciones</div>
      <div class="g">
        <label class="r"><span class="rl">Horas previstas</span><input name="horasPrevistas" class="rc" type="number" min="0" step="0.5" inputmode="decimal" value="${esc(b.horasPrevistas || '')}" placeholder="0"></label>
        <label class="r"><span class="rl">Anticipo a la aceptación</span>
          <select name="anticipoPct" class="rc">${[0, 20, 30, 40, 50, 60, 100].concat([Number(b.anticipoPct)].filter((x) => ![0, 20, 30, 40, 50, 60, 100].includes(x))).map((p) => `<option value="${p}" ${Number(b.anticipoPct) === p ? 'selected' : ''}>${p ? p + ' %' : 'Sin anticipo'}</option>`).join('')}</select>
        </label>
        <label class="r"><span class="rl">Validez</span><select name="validez" class="rc">${[15, 30, 60, 90].map((d) => `<option value="${d}" ${Number(b.validez) === d ? 'selected' : ''}>${d} días</option>`).join('')}</select></label>
        <div class="r full"><textarea name="notas" rows="2" placeholder="Notas internas (no salen en el PDF)" aria-label="Notas">${esc(b.notas || '')}</textarea></div>
      </div>
      <div class="gt">Importe</div>
      <div class="g" id="totals"></div>
      ${editing ? `<div class="g">
        <button type="button" class="rowbtn" id="print">Ver PDF</button>
        <button type="button" class="rowbtn" data-state="aceptado">Marcar como aceptado</button>
        <button type="button" class="rowbtn" data-state="rechazado">Marcar como rechazado</button>
        <button type="button" class="rowbtn danger" id="delete">Borrar presupuesto</button>
      </div>` : ''}
      <div class="actionbar">
        <div class="tot">Total sin IVA<b id="grand"></b></div>
        <button class="primary" id="save">${editing ? 'Guardar cambios' : 'Crear presupuesto'}</button>
      </div>
    </form>
    <aside class="pv" id="pv" aria-label="Vista previa del presupuesto"></aside>
    </div>`;
  const $f = $v.querySelector('#ppto-form');
  const $rows = $v.querySelector('#rows');
  const draw = () => {
    const base = lineas.reduce((s, l) => s + lineTotal(l), 0);
    const iva = base * 0.21;
    $v.querySelector('#base').textContent = eur(base);
    $v.querySelector('#grand').textContent = eur(base);
    const ant = Number($f.elements.anticipoPct.value);
    $v.querySelector('#totals').innerHTML = `
      <div class="r"><span class="rl">Base imponible</span><span class="amt">${eur(base)}</span></div>
      <div class="r"><span class="rl">IVA 21 %</span><span class="amt">${eur(iva)}</span></div>
      <div class="r total"><span class="rl">Total con IVA</span><span class="amt">${eur(base + iva)}</span></div>
      ${ant ? `<div class="r"><span class="rl">Anticipo ${ant} % (sin IVA)</span><span class="amt">${eur(base * ant / 100)}</span></div>` : ''}`;
  };
  const renderRows = () => {
    $rows.innerHTML = lineas.map((l, i) => `
      <tr data-i="${i}">
        <td><textarea data-k="descripcion" rows="2" placeholder="Descripción" aria-label="Descripción">${esc(l.descripcion)}</textarea></td>
        <td><input data-k="cantidad" type="number" min="0" step="any" inputmode="decimal" value="${esc(l.cantidad)}" placeholder="Cant." aria-label="Cantidad"></td>
        <td><input data-k="precio" type="number" min="0" step="0.01" inputmode="decimal" value="${esc(l.precio)}" placeholder="Precio €" aria-label="Precio unidad en euros"></td>
        <td><button type="button" class="small" data-del aria-label="Quitar línea">✕</button></td>
      </tr>`).join('') || '<tr><td colspan="4">Sin líneas</td></tr>';
    $rows.querySelectorAll('[data-k]').forEach((inp) => {
      inp.oninput = () => { lineas[inp.closest('tr').dataset.i][inp.dataset.k] = inp.value; draw(); };
    });
    $rows.querySelectorAll('[data-del]').forEach((x) => {
      x.onclick = () => { lineas.splice(Number(x.closest('tr').dataset.i), 1); renderRows(); draw(); };
    });
  };
  renderRows();
  draw();
  $f.elements.anticipoPct.onchange = draw;
  livePreview($v, $f, () => {
    const fd = Object.fromEntries(new FormData($f).entries());
    const c = clients.find((x) => x.id === fd.clienteId);
    return { ...fd, serie: b.serie || '2', numero: b.numero || '', cliente: c?.nombre, clienteNif: c?.nif, clienteDireccion: c?.direccion, lineas };
  });
  $v.querySelector('#add').onclick = () => { lineas.push({ cantidad: 1, descripcion: '', precio: '' }); renderRows(); $rows.querySelector('tr:last-child textarea')?.focus(); };
  $v.querySelector('#new-client').onclick = () => { location.hash = '#/cliente/nuevo'; };

  const save = async () => {
    const fd = Object.fromEntries(new FormData($f).entries());
    if (!fd.clienteId) { toast('Elige el cliente', 'error'); return null; }
    const clean = lineas.map((l) => ({ cantidad: parseNum(l.cantidad), descripcion: l.descripcion, precio: parseNum(l.precio) })).filter((l) => l.descripcion.trim() || l.precio);
    if (!clean.length) { toast('Añade al menos una línea', 'error'); return null; }
    const btn = $v.querySelector('#save');
    btn.disabled = true;
    try {
      const saved = await call('saveBudget', { budget: { ...fd, id: b.id, lineas: clean } });
      budgetsCache = null;
      return saved;
    } catch (err) {
      toast(err.message, 'error');
      return null;
    } finally {
      btn.disabled = false;
    }
  };
  $f.onsubmit = async (ev) => {
    ev.preventDefault();
    const saved = await save();
    if (!saved) return;
    toast(editing ? 'Presupuesto guardado' : `Presupuesto ${saved.ref} creado`, 'ok');
    if (editing) viewBudget(saved.id);
    else location.hash = '#/presupuesto/' + encodeURIComponent(saved.id);
  };
  if (!editing) return;
  $v.querySelector('#print').onclick = async () => { if (await save()) location.hash = '#/imprimir/presupuesto/' + encodeURIComponent(b.id); };
  $v.querySelectorAll('[data-state]').forEach((x) => {
    x.onclick = async () => {
      if (!(await save())) return;
      await changeState(b.id, x.dataset.state);
    };
  });
  $v.querySelector('#delete').onclick = async () => {
    if (!confirm(`¿Borrar el presupuesto ${b.ref}?`)) return;
    try { await call('deleteBudget', { id: b.id }); budgetsCache = null; toast('Presupuesto borrado'); location.hash = '#/presupuestos'; } catch (err) { toast(err.message, 'error'); }
  };
}

// ---------------------------------------------------------------- vista previa en directo

const PV_KEY = 'partio.vistaPrevia';
const wide = window.matchMedia('(min-width: 1280px)');
const lineTotal = (l) => Math.round(parseNum(l.cantidad) * parseNum(l.precio) * 100) / 100;

/** Hoja A4 al lado del formulario, igual que saldrá el PDF. En pantallas estrechas se alterna con el botón. */
function livePreview($v, $f, read) {
  const $pv = $v.querySelector('#pv');
  const $split = $v.querySelector('.ppto-split');
  const $toggle = $v.querySelector('#pv-toggle');
  $pv.innerHTML = '<div class="gt"><span>Vista previa</span><span class="num" id="pv-pages"></span></div><div class="pv-scroll" tabindex="0"><div class="pv-page"></div></div>';
  const $scroll = $pv.querySelector('.pv-scroll');
  const $page = $pv.querySelector('.pv-page');
  const logo = new Image();
  let on = wide.matches && localStorage.getItem(PV_KEY) !== 'no';
  let focus = null;

  const setOn = (v) => {
    on = v;
    $split.classList.toggle('on', on);
    $toggle.textContent = !on ? 'Vista previa' : wide.matches ? 'Ocultar vista previa' : 'Volver al formulario';
    $toggle.setAttribute('aria-expanded', String(on));
    render();
  };

  /** Parte de la hoja que corresponde al campo en el que se está escribiendo. */
  const target = (sheet, kept) => {
    if (!focus?.isConnected) return null;
    const row = focus.closest('#rows tr');
    if (row) {
      const i = kept.indexOf(Number(row.dataset.i));
      return i < 0 ? null : sheet.querySelectorAll('.sh-lines tbody tr:not(.fill)')[i];
    }
    const sel = { clienteId: '.sh-box', fecha: '.sh-num', asunto: ':scope > p.pre', anticipoPct: '.sh-cond ul', validez: '.sh-cond p:last-child' }[focus.name];
    return sel ? sheet.querySelector(sel) : null;
  };

  const render = () => {
    if (!on || !$pv.isConnected) return;
    const d = read();
    // Las mismas líneas que se guardarán: sin las vacías.
    const kept = d.lineas.map((l, i) => i).filter((i) => d.lineas[i].descripcion.trim() || parseNum(d.lineas[i].precio));
    const lineas = kept.map((i) => ({ cantidad: parseNum(d.lineas[i].cantidad), descripcion: d.lineas[i].descripcion, precio: parseNum(d.lineas[i].precio), importe: lineTotal(d.lineas[i]) }));
    const holder = document.createElement('div');
    holder.className = 'pdf-render';
    holder.innerHTML = budgetSheet({ ...d, lineas, base: lineas.reduce((s, l) => s + l.importe, 0) });
    const sheet = holder.firstElementChild;
    sheet.querySelector('img').replaceWith(logo);
    const hint = (sel, text) => { const el = sheet.querySelector(sel); el.textContent = text; el.classList.add('pv-hint'); };
    if (!d.cliente) hint('.sh-box', 'Elige el cliente');
    if (!d.asunto.trim()) hint(':scope > p.pre', 'Escribe el concepto');
    if (!d.numero) hint('.sh-num td', 'Al guardar');
    document.body.appendChild(holder);
    fitOnePage(sheet);
    // Mismo reparto en hojas que downloadSheetPdf: si se pasa poco, se reduce para que quepa en una.
    const w = sheet.offsetWidth;
    const pageH = w * 297 / 210;
    const h = sheet.offsetHeight;
    const pages = h <= pageH * MAX_SHRINK ? 1 : Math.ceil(h / pageH);
    const k = pages === 1 ? Math.min(1, pageH / h) : 1;
    const top = $scroll.scrollTop;
    $page.replaceChildren(sheet);
    holder.remove();
    const scale = $scroll.clientWidth / w;
    $page.style.height = pages * pageH * scale + 'px';
    sheet.style.transform = `translateX(${w * scale * (1 - k) / 2}px) scale(${scale * k})`;
    for (let i = 1; i < pages; i++) {
      const cut = document.createElement('i');
      cut.className = 'pv-cut';
      cut.style.top = i * pageH * scale + 'px';
      $page.appendChild(cut);
    }
    $pv.querySelector('#pv-pages').textContent = pages === 1 ? '1 hoja' : pages + ' hojas';
    $scroll.scrollTop = top;
    const el = target(sheet, kept);
    if (!el) return;
    el.classList.add('pv-now');
    const a = el.getBoundingClientRect();
    const s = $scroll.getBoundingClientRect();
    if (a.top < s.top || a.bottom > s.bottom) $scroll.scrollTop += a.top - s.top - (s.height - a.height) / 2;
  };

  let frame = 0;
  const later = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(render); };
  logo.alt = EMPRESA.nombre;
  logo.onload = later;
  logo.src = 'img/logo.jpg';
  $f.addEventListener('input', later);
  $f.addEventListener('change', later);
  $f.addEventListener('click', later); // añadir o quitar líneas
  $f.addEventListener('focusin', (ev) => { focus = ev.target; later(); });
  $toggle.onclick = () => {
    if (wide.matches) localStorage.setItem(PV_KEY, on ? 'no' : 'si');
    setOn(!on);
  };
  const onWide = () => { if ($pv.isConnected) setOn(wide.matches && localStorage.getItem(PV_KEY) !== 'no'); else wide.removeEventListener('change', onWide); };
  wide.addEventListener('change', onWide);
  let lastW = 0;
  new ResizeObserver(() => { if ($scroll.clientWidth !== lastW) { lastW = $scroll.clientWidth; later(); } }).observe($scroll);
  setOn(on);
}

async function changeState(id, estado, force = false) {
  try {
    await call('setBudgetState', { id, estado, force });
    budgetsCache = null;
    toast({ aceptado: 'Presupuesto aceptado', rechazado: 'Presupuesto rechazado', cerrado: 'Presupuesto cerrado', borrador: 'Vuelve a borrador' }[estado], 'ok');
    viewBudget(id);
  } catch (err) {
    if (err.code === 'pending_orders' && confirm(err.message + '. ¿Cerrar el presupuesto igualmente?')) return changeState(id, estado, true);
    toast(err.message, 'error');
  }
}

function renderDetail($v, b) {
  b.ordenes.forEach((o) => entryCache.set(o.id, o));
  const over = b.horasPrevistas && b.horasReales > b.horasPrevistas;
  const primary = b.estado === 'aceptado'
    ? '<button class="primary" id="new-order">Nueva orden de trabajo</button>'
    : '<button class="primary" id="print2">Ver PDF</button>';
  $v.innerHTML = `
    <div class="page-head"><h1>Presupuesto ${esc(b.ref)}</h1>${PPTO_TAG[b.estado] || ''}</div>
    <div class="g">
      <a class="r" href="#/cliente/${encodeURIComponent(b.clienteId)}"><span class="rl">Cliente</span><span class="muted">${esc(b.cliente)}</span></a>
      <div class="r"><span class="rl">Fecha</span><span class="muted">${esc(fmtDate(b.fecha))}</span></div>
      ${b.asunto ? `<div class="r help"><span class="pre">${esc(b.asunto)}</span></div>` : ''}
    </div>
    <div class="gt">Avance</div>
    <div class="stats">
      <div class="stat"><span>Órdenes hechas</span><strong>${b.ordenesHechas} / ${b.ordenesTotal}</strong></div>
      <div class="stat"><span>Horas reales</span><strong${over ? ' style="color:var(--err)"' : ''}>${fmtHours(b.horasReales)}</strong></div>
      <div class="stat"><span>Horas previstas</span><strong>${fmtHours(b.horasPrevistas)}</strong></div>
      <div class="stat"><span>Material gastado</span><strong>${eur(b.materialesReales)}</strong></div>
    </div>
    <div class="gt"><span>Órdenes de trabajo</span><span class="num">${b.ordenes.length}</span></div>
    <div class="g">${b.ordenes.length ? `<ul class="entries">${b.ordenes.map((o) => `
      <li><a href="#/${o.estado === 'por_hacer' ? 'asignar' : 'parte'}/${encodeURIComponent(o.id)}">
        <div class="l1"><strong class="num">${esc(o.numero)}</strong><span class="clip">${esc(fmtDate(o.fecha))} · ${esc(o.trabajador)}</span><span class="muted num">${o.estado === 'por_hacer' ? '' : fmtHours(o.horas)}</span></div>
        <div class="l2"><span class="clip">${esc(o.descripcion || o.tipo || '')}</span>${ESTADO_TAG[o.estado] || ''}</div>
      </a></li>`).join('')}</ul>`
      : `<div class="empty"><p>${b.estado === 'aceptado' ? 'Aún no hay órdenes. Crea una por cada día de trabajo.' : 'Este presupuesto no tiene órdenes.'}</p></div>`}</div>
    <div class="gt"><span>Importe</span></div>
    <div class="g">
      ${b.lineas.map((l) => `<div class="r"><span class="rl">${esc(l.descripcion)} <span class="muted">· ${num(l.cantidad)} × ${eur(l.precio)}</span></span><span class="amt">${eur(l.importe)}</span></div>`).join('')}
      <div class="r"><span class="rl">IVA 21 %</span><span class="amt">${eur(b.iva)}</span></div>
      <div class="r total"><span class="rl">Total con IVA</span><span class="amt">${eur(b.total)}</span></div>
      ${b.anticipoPct ? `<div class="r"><span class="rl">Anticipo ${num(b.anticipoPct).replace(',00', '')} % (sin IVA)</span><span class="amt">${eur(b.anticipo)}</span></div>` : ''}
    </div>
    <div class="g">
      ${b.estado === 'aceptado' ? '<button type="button" class="rowbtn" id="print">Ver PDF</button>' : ''}
      ${b.estado === 'aceptado' ? '<button type="button" class="rowbtn" data-state="cerrado">Cerrar presupuesto (trabajo terminado)</button>' : ''}
      ${b.estado === 'aceptado' && !b.ordenes.length ? '<button type="button" class="rowbtn" data-state="borrador">Volver a borrador</button>' : ''}
      ${b.estado === 'cerrado' ? '<button type="button" class="rowbtn" data-state="aceptado">Reabrir presupuesto</button>' : ''}
      ${b.estado === 'rechazado' ? '<button type="button" class="rowbtn" data-state="borrador">Volver a borrador</button>' : ''}
    </div>
    <div class="actionbar">
      <div class="tot">Total sin IVA<b>${eur(b.base)}</b></div>
      ${primary}
    </div>`;
  const go = () => { location.hash = '#/imprimir/presupuesto/' + encodeURIComponent(b.id); };
  $v.querySelector('#print')?.addEventListener('click', go);
  $v.querySelector('#print2')?.addEventListener('click', go);
  $v.querySelector('#new-order')?.addEventListener('click', () => { location.hash = '#/asignar/nuevo/' + today() + '/' + encodeURIComponent(b.id); });
  $v.querySelectorAll('[data-state]').forEach((x) => { x.onclick = () => changeState(b.id, x.dataset.state); });
}

// ---------------------------------------------------------------- PDF (plantilla)

export async function viewPrint(kind, arg) {
  const $v = $view();
  const id = decodeURIComponent(arg || '');
  $v.innerHTML = skel;
  let b;
  try {
    b = await call('getBudget', { id });
  } catch (err) {
    $v.innerHTML = errorBox(err.message);
    return;
  }
  if (!isCurrent('imprimir')) return;
  document.title = `Presupuesto ${b.ref} ${b.cliente}`;
  $v.innerHTML = `
    <div class="page-head noprint">
      <button type="button" class="small" id="back">‹ Volver</button>
      <span class="grow"></span>
      <button type="button" class="small" id="print">Imprimir</button>
      <button type="button" class="primary small" id="dl">Descargar PDF</button>
    </div>
    ${budgetSheet(b)}`;
  $v.querySelector('#back').onclick = () => { document.title = 'Partio'; history.back(); };
  $v.querySelector('#print').onclick = () => window.print();
  $v.querySelector('#dl').onclick = async (ev) => {
    const btn = ev.currentTarget;
    btn.disabled = true;
    btn.textContent = 'Generando…';
    try { await downloadSheetPdf($v.querySelector('.sheet'), pdfName('Presupuesto', b.ref, b.cliente)); } catch (err) { toast(err.message, 'error'); }
    btn.disabled = false;
    btn.textContent = 'Descargar PDF';
  };
  window.addEventListener('hashchange', () => { document.title = 'Partio'; }, { once: true });
}

export function budgetSheet(b) {
  const lines = b.lineas.map((l) => `
    <tr><td class="c">${num(l.cantidad)}</td><td class="d">${esc(l.descripcion).replace(/\n/g, '<br>')}</td><td class="n">${num(l.precio)}</td><td class="n">${num(l.importe)}</td></tr>`).join('');
  const resto = Math.max(0, 100 - Number(b.anticipoPct || 0));
  return `
  <article class="sheet">
    <header class="sh-head">
      <div class="sh-co">
        <img src="img/logo.jpg" alt="${esc(EMPRESA.nombre)}">
        ${EMPRESA.lineas.map((l) => `<div>${esc(l)}</div>`).join('')}
      </div>
      <div class="sh-right">
        <div class="sh-title">PRESUPUESTO</div>
        <div class="sh-box">
          <strong>${esc(b.cliente)}</strong>
          <div>N.I.F. ${esc(b.clienteNif)}</div>
          <div class="pre">${esc(b.clienteDireccion)}</div>
        </div>
        <table class="sh-num"><tr><th>NÚMERO</th><th>FECHA</th></tr><tr><td>${esc(b.serie)} &nbsp; ${esc(b.numero)}</td><td>${esc(b.fecha.split('-').reverse().join('/'))}</td></tr></table>
      </div>
    </header>
    <div class="sh-concepto">CONCEPTO</div>
    <p>Estimado Sr./Sra.</p>
    <p>De acuerdo con su solicitud, me complace adjuntarle el estudio orientativo para:</p>
    <p class="pre">${esc(b.asunto)}</p>
    <table class="sh-lines">
      <thead><tr><th>CANTIDAD</th><th>DESCRIPCIÓN</th><th>PRECIO UNIDAD</th><th>TOTAL</th></tr></thead>
      <tbody>${lines}<tr class="fill"><td class="c" style="height:${Math.max(10, 110 - b.lineas.length * 9)}mm"></td><td></td><td class="n"></td><td class="n"></td></tr></tbody>
    </table>
    <div class="sh-tot"><div class="sh-iva">IVA NO INCLUIDO</div><div class="sh-total"><span>TOTAL:</span><span>${num(b.base)}</span></div></div>
    <div class="sh-cond">
      <p>La totalidad del proyecto incluye el suministro y el montaje de la maquinaria y materiales descritos, el embalaje y el transporte a pie de obra, dirección técnica, así como la puesta en marcha de la instalación. No se incluyen repasos de pintura, aumento de potencia eléctrica, ni permisos necesarios (comunitarios, municipales, etc.) en el caso de que fueran necesarios.</p>
      ${b.anticipoPct ? `<p>La forma de pago para los presupuestos será la siguiente:</p>
      <ul><li>${num(b.anticipoPct).replace(',00', '')}% a la aceptación del presupuesto.</li>${resto ? `<li>${num(resto).replace(',00', '')}% Certificación.</li>` : ''}</ul>` : ''}
      <p>Todo trabajo no especificado expresamente en este presupuesto se contará por separado.<br>Con la firme voluntad de complacerle, quedo a la espera de recibir prontas noticias sobre este particular y aprovecho la oportunidad para saludarle atentamente.</p>
      <p><strong>VALIDEZ DEL PRESUPUESTO: ${esc(b.validez)} DÍAS.</strong></p>
    </div>
    <footer class="sh-foot">${esc(EMPRESA.registro)}</footer>
  </article>`;
}
