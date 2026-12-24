// Gastos (oficina): lo que gasta la empresa, con gráficos por mes y categoría, histórico y tabla del año.
// Suma los gastos apuntados a mano y el material de los partes, que llega solo con el origen «parte».
import { call } from './api.js';
import { esc, today, fmtDate, toast, eur, num2, uuid } from './ui.js';

const $view = () => document.getElementById('view');
const isCurrent = (route) => new RegExp(`^#/${route}(/|$)`).test(location.hash);
const errorBox = (msg) => `<section class="card"><div class="error"><span>${esc(msg)}</span><button type="button" class="small" data-retry>Reintentar</button></div></section>`;
const skel = '<section class="card"><div class="skel" aria-label="Cargando"><i></i><i></i><i></i></div></section>';
const dmy = (iso) => String(iso || '').split('-').reverse().join('/');
const sum = (list, k = 'base') => Math.round(list.reduce((s, x) => s + Number(x[k] || 0), 0) * 100) / 100;
const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
const corto = (m) => MESES[m].slice(0, 3);
const mesDe = (x) => Number(x.fecha.slice(5, 7)) - 1;
const eur0 = (n) => num2(Math.round(n)).slice(0, -3);

export const CATEGORIAS = ['Material', 'Vehículos y gasolina', 'Herramienta', 'Local y suministros', 'Personal', 'Seguros y gestoría', 'Otros'];
const IVAS = [21, 10, 4, 0];

let year = Number(today().slice(0, 4));
let month = ''; // '' = todo el año, o de 0 a 11
let tab = 'resumen';
let search = '';
let cat = '';
let cache = null; // última carga: { year, gastos, facturas }, para no parpadear al cambiar de mes o pestaña

// ---------------------------------------------------------------- pantalla

export async function viewExpenses() {
  const $v = $view();
  if (!cache || cache.year !== year) $v.innerHTML = head() + skel;
  else draw();
  bindHead();
  const y = year;
  try {
    const filter = { desde: `${y - 1}-01-01`, hasta: `${y}-12-31` };
    const [gastos, facturas] = await Promise.all([call('listExpenses', { filter }), call('listInvoices', { filter })]);
    if (y !== year || !isCurrent('gastos')) return;
    const fresh = JSON.stringify([gastos, facturas]);
    if (cache?.year === y && cache.key === fresh) return;
    cache = { year: y, key: fresh, gastos, facturas };
    draw();
  } catch (err) {
    if (y !== year || !isCurrent('gastos')) return;
    $v.innerHTML = head() + errorBox(err.message);
    bindHead();
  }
}

function head() {
  const now = Number(today().slice(0, 4));
  return `
    <div class="page-head"><h1>Gastos</h1><button type="button" class="primary" id="add">Añadir gasto</button></div>
    <div class="gx-period">
      <div class="gx-year"><button type="button" class="small" id="prev" aria-label="Año anterior">‹</button><strong class="num">${year}</strong><button type="button" class="small" id="next" aria-label="Año siguiente" ${year >= now ? 'disabled' : ''}>›</button></div>
      <select id="mes" aria-label="Mes"><option value="">Todo el año</option>${MESES.map((m, i) => `<option value="${i}" ${month === i ? 'selected' : ''}>${m}</option>`).join('')}</select>
    </div>
    <div class="seg">${[['resumen', 'Resumen'], ['lista', 'Lista'], ['tabla', 'Tabla del año']].map(([k, l]) => `<button type="button" data-t="${k}" aria-pressed="${k === tab}" class="${k === tab ? 'on' : ''}">${l}</button>`).join('')}</div>`;
}

function bindHead() {
  const $v = $view();
  const $ = (s) => $v.querySelector(s);
  $('#add').onclick = () => { location.hash = '#/gasto/nuevo'; };
  $('#prev').onclick = () => { year--; viewExpenses(); };
  $('#next').onclick = () => { year++; viewExpenses(); };
  $('#mes').onchange = (ev) => setMonth(ev.target.value === '' ? '' : Number(ev.target.value));
  $v.querySelectorAll('[data-t]').forEach((b) => { b.onclick = () => { tab = b.dataset.t; redraw(); }; });
}

const redraw = () => (cache?.year === year ? draw() : viewExpenses());
function setMonth(m) { month = m; redraw(); }

function draw() {
  const ofYear = (list, y) => list.filter((x) => x.fecha.startsWith(y + '-'));
  const inMonth = (list) => (month === '' ? list : list.filter((x) => mesDe(x) === month));
  const now = ofYear(cache.gastos, year);
  const before = ofYear(cache.gastos, year - 1);
  $view().innerHTML = head() + '<div id="gx"></div>';
  bindHead();
  if (tab === 'lista') drawList(inMonth(now));
  else if (tab === 'tabla') drawTable(now, before);
  else drawSummary(now, before, inMonth(now), inMonth(before), inMonth(ofYear(cache.facturas, year)));
}

const empty = () => '<div class="g"><div class="empty"><p>No hay gastos en estas fechas.</p><a href="#/gasto/nuevo">Añadir gasto</a></div></div>';

// ---------------------------------------------------------------- resumen

function drawSummary(nowAll, beforeAll, now, before, facturas) {
  const $g = document.getElementById('gx');
  const t = today();
  // Un año o un mes a medias se compara con los mismos días del año anterior.
  const partial = t.startsWith(year + '-') && (month === '' || month === Number(t.slice(5, 7)) - 1);
  const prev = partial ? before.filter((x) => x.fecha.slice(5) <= t.slice(5)) : before;
  const total = sum(now);
  const ref = sum(prev);
  const pct = ref ? Math.round(((total - ref) / ref) * 100) : null;
  const vs = partial ? `a ${Number(t.slice(8))} ${corto(Number(t.slice(5, 7)) - 1).toLowerCase()} ${year - 1}` : month === '' ? `en ${year - 1}` : `en ${corto(month).toLowerCase()} ${year - 1}`;
  const change = pct === null ? `Sin gastos en ${year - 1}` : pct === 0 ? `Igual que ${vs}` : `${Math.abs(pct)} % ${pct > 0 ? 'más' : 'menos'} que ${vs}`;
  const facturado = sum(facturas);
  const conIva = now.filter((x) => x.origen !== 'parte');

  $g.innerHTML = `
    <div class="stats gx-stats">
      <div class="stat"><span>Gastos</span><strong>${eur(total)}</strong><small>${change}</small></div>
      <div class="stat"><span>IVA pagado</span><strong>${eur(sum(conIva, 'iva'))}</strong><small>Sin contar los partes</small></div>
      <div class="stat"><span>Facturado</span><strong>${eur(facturado)}</strong><small>De Facturas</small></div>
      <div class="stat"><span>Facturado − gastos</span><strong>${eur(facturado - total)}</strong><small>Todo sin IVA</small></div>
    </div>
    <div class="gt"><span>Gastos por mes</span><span class="gx-legend"><span><i class="now"></i>${year}</span><span><i></i>${year - 1}</span></span></div>
    <div class="g gx-chart"><div class="gx-plot"></div><div class="gx-tip" hidden></div></div>
    ${now.length ? `<div class="gx-cols">
      <section><div class="gt"><span>Por categoría</span></div><div class="g">${bars(now, 'categoria')}</div></section>
      <section><div class="gt"><span>Dónde se gasta más</span></div><div class="g">${bars(now, 'proveedor', 6)}</div></section>
    </div>` : empty()}`;

  $g.querySelectorAll('[data-categoria]').forEach((b) => { b.onclick = () => { cat = b.dataset.categoria; search = ''; tab = 'lista'; draw(); }; });
  $g.querySelectorAll('[data-proveedor]').forEach((b) => { b.onclick = () => { search = b.dataset.proveedor; cat = ''; tab = 'lista'; draw(); }; });
  const plot = $g.querySelector('.gx-plot');
  const paint = () => { if (plot.isConnected) drawChart(plot, nowAll, beforeAll); else ro.disconnect(); };
  const ro = new ResizeObserver(paint);
  ro.observe(plot);
}

/** Barras horizontales de mayor a menor; al pulsar una se abre la lista con ese filtro. */
function bars(list, key, max = 99) {
  const groups = new Map();
  list.forEach((x) => { const k = x[key] || 'Sin indicar'; groups.set(k, (groups.get(k) || 0) + x.base); });
  const rows = [...groups].sort((a, b) => b[1] - a[1]).slice(0, max);
  const top = rows[0][1] || 1;
  return rows.map(([k, v]) => `
    <button type="button" class="gx-bar" data-${key}="${esc(k)}">
      <span class="clip">${esc(k)}</span><b class="num">${eur(v)}</b>
      <i><u style="width:${Math.max(0, (v / top) * 100).toFixed(1)}%"></u></i>
    </button>`).join('');
}

const niceMax = (v) => {
  const p = 10 ** Math.floor(Math.log10(v || 1));
  return [1, 1.5, 2, 3, 4, 5, 6, 8, 10].map((k) => k * p).find((k) => k >= v);
};

function drawChart($p, now, before) {
  const W = $p.clientWidth;
  if (!W) return;
  const H = 240, L = 52, R = 8, T = 12, B = 28;
  const byMonth = (list) => MESES.map((_, m) => sum(list.filter((x) => mesDe(x) === m)));
  const a = byMonth(now), b = byMonth(before);
  const max = niceMax(Math.max(...a, ...b, 1));
  const y = (v) => H - B - (Math.max(0, v) / max) * (H - B - T);
  const slot = (W - L - R) / 12;
  const w = Math.min(20, (slot - 10) / 2);
  const col = (x, v, cls) => {
    const h = H - B - y(v);
    if (h < 1) return '';
    const r = Math.min(4, h, w / 2);
    return `<path class="${cls}" d="M${x} ${H - B}v${-(h - r)}q0 ${-r} ${r} ${-r}h${w - 2 * r}q${r} 0 ${r} ${r}v${h - r}z"/>`;
  };
  const ticks = [0, max / 2, max];
  $p.innerHTML = `<svg width="${W}" height="${H}" role="group" aria-label="Gastos de cada mes en ${year} y ${year - 1}">
    ${ticks.map((v) => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text x="${L - 8}" y="${y(v) + 4}" text-anchor="end">${eur0(v)}</text>`).join('')}
    ${MESES.map((m, i) => {
      const x = L + slot * i;
      const c = x + slot / 2;
      return `<g data-m="${i}" class="${month === i ? 'sel' : ''}" tabindex="0" role="button" aria-pressed="${month === i}" aria-label="${m}: ${eur(a[i])} en ${year}, ${eur(b[i])} en ${year - 1}">
        <rect x="${x + 1}" y="${T - 8}" width="${slot - 2}" height="${H - T + 6}" rx="6"/>
        ${col(c - w - 1, b[i], 'old')}${col(c + 1, a[i], 'now')}
        <text x="${c}" y="${H - 9}" text-anchor="middle">${slot < 32 ? m[0] : corto(i)}</text></g>`;
    }).join('')}</svg>`;

  const $tip = $p.parentElement.querySelector('.gx-tip');
  $p.querySelectorAll('g[data-m]').forEach((g) => {
    const i = Number(g.dataset.m);
    const show = () => {
      $tip.innerHTML = `<span>${MESES[i]}</span><div><i class="now"></i><b class="num">${eur(a[i])}</b> ${year}</div><div><i></i><b class="num">${eur(b[i])}</b> ${year - 1}</div>`;
      $tip.hidden = false;
      const x = L + slot * i;
      const right = x + slot + 4 + $tip.offsetWidth <= W;
      $tip.style.left = `${right ? x + slot + 4 : x - $tip.offsetWidth - 4}px`;
    };
    g.onpointerenter = show;
    g.onfocus = show;
    g.onpointerleave = g.onblur = () => { $tip.hidden = true; };
    const pick = () => setMonth(month === i ? '' : i);
    g.onclick = pick;
    g.onkeydown = (ev) => {
      if (ev.key !== 'Enter' && ev.key !== ' ') return;
      ev.preventDefault();
      pick();
    };
  });
}

// ---------------------------------------------------------------- lista

function drawList(list) {
  const $g = document.getElementById('gx');
  $g.innerHTML = `
    <div class="gx-filters">
      <input id="q" type="search" aria-label="Buscar proveedor o concepto" placeholder="Buscar proveedor o concepto" value="${esc(search)}">
      <select id="cat" aria-label="Categoría"><option value="">Todas las categorías</option>${CATEGORIAS.map((c) => `<option ${c === cat ? 'selected' : ''}>${c}</option>`).join('')}</select>
    </div>
    <div id="rows"></div>`;
  const rows = () => {
    const q = search.trim().toLowerCase();
    const l = list
      .filter((x) => (!cat || x.categoria === cat) && (!q || `${x.proveedor} ${x.concepto}`.toLowerCase().includes(q)))
      .sort((a, b) => b.fecha.localeCompare(a.fecha));
    const $r = document.getElementById('rows');
    if (!l.length) {
      $r.innerHTML = list.length ? '<div class="g"><div class="empty"><p>Ningún gasto coincide con la búsqueda.</p><button type="button" class="link" id="clear">Quitar filtros</button></div></div>' : empty();
      const $c = $r.querySelector('#clear');
      if ($c) $c.onclick = () => { search = ''; cat = ''; draw(); };
      return;
    }
    $r.innerHTML = `
      <div class="gt"><span>${l.length === 1 ? '1 gasto' : `${l.length} gastos`}</span><span class="num">${eur(sum(l))} sin IVA</span></div>
      <div class="g gx-scroll"><table class="table data gx-list">
        <thead><tr><th>Fecha</th><th>Gasto</th><th>Categoría</th><th class="num">Sin IVA</th><th class="num">Total</th></tr></thead>
        <tbody>${l.map((x) => {
          const href = x.origen === 'parte' ? `#/parte/${encodeURIComponent(x.entryId)}` : `#/gasto/${encodeURIComponent(x.id)}`;
          return `<tr>
            <td class="nw">${esc(fmtDate(x.fecha))}</td>
            <td class="clip"><a href="${href}">${esc(x.proveedor || 'Sin indicar')}</a><small>${esc(x.concepto)}</small></td>
            <td>${esc(x.categoria)}${x.origen === 'parte' ? ` <span class="tag">Parte ${esc(x.parteNumero)}</span>` : x.repite ? ' <span class="tag gray">Cada mes</span>' : ''}</td>
            <td class="num">${eur(x.base)}</td><td class="num">${x.origen === 'parte' ? '—' : eur(x.total)}</td></tr>`;
        }).join('')}</tbody></table>
        <button type="button" class="rowbtn" id="csv">Exportar esta lista para la gestoría (Excel)</button></div>`;
    $r.querySelector('#csv').onclick = () => exportCsv(l);
  };
  $g.querySelector('#q').oninput = (ev) => { search = ev.target.value; rows(); };
  $g.querySelector('#cat').onchange = (ev) => { cat = ev.target.value; rows(); };
  rows();
}

function saveCsv(rows, name) {
  const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['\ufeff' + rows.map((r) => r.map(q).join(';')).join('\r\n')], { type: 'text/csv;charset=utf-8' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
const n = (v) => num2(v).replace(/\./g, '');

function exportCsv(l) {
  saveCsv([['Fecha', 'Proveedor', 'Concepto', 'Categoría', 'Base', 'IVA %', 'Cuota IVA', 'Total', 'Parte']]
    .concat(l.map((x) => [dmy(x.fecha), x.proveedor, x.concepto, x.categoria, n(x.base), ...(x.origen === 'parte' ? ['', '', '', x.parteNumero] : [x.ivaPct, n(x.iva), n(x.total), ''])])),
  `gastos-${year}${month === '' ? '' : '-' + String(month + 1).padStart(2, '0')}.csv`);
}

// ---------------------------------------------------------------- tabla del año

function drawTable(now, before) {
  const $g = document.getElementById('gx');
  if (!now.length && !before.length) { $g.innerHTML = empty(); return; }
  const line = (list) => MESES.map((_, m) => sum(list.filter((x) => mesDe(x) === m)));
  const rows = CATEGORIAS.map((c) => [c, line(now.filter((x) => x.categoria === c))]);
  const total = line(now), old = line(before);
  const add = (l) => l.reduce((s, v) => s + v, 0);
  const tr = ([name, l], cls = '') => `<tr class="${cls}"><th scope="row">${name}</th>${l.map((v, i) => `<td class="num ${month === i ? 'sel' : ''}">${Math.round(v) ? eur0(v) : '·'}</td>`).join('')}<td class="num"><b>${eur0(add(l))}</b></td></tr>`;
  $g.innerHTML = `
    <div class="gt"><span>Euros sin IVA</span></div>
    <div class="g gx-scroll"><table class="gx-year-table">
      <thead><tr><th></th>${MESES.map((_, i) => `<th class="num ${month === i ? 'sel' : ''}">${corto(i)}</th>`).join('')}<th class="num">Total</th></tr></thead>
      <tbody>${rows.map((r) => tr(r)).join('')}${tr(['Total ' + year, total], 'sum')}${tr(['Total ' + (year - 1), old], 'old')}</tbody></table>
      <button type="button" class="rowbtn" id="csv">Exportar la tabla (Excel)</button></div>`;
  $g.querySelector('#csv').onclick = () => saveCsv([['Categoría', ...MESES, 'Total']]
    .concat([...rows, ['Total ' + year, total], ['Total ' + (year - 1), old]].map(([name, l]) => [name, ...l.map(n), n(add(l))])), `gastos-tabla-${year}.csv`);
}

// ---------------------------------------------------------------- añadir o corregir

const parseEur = (s) => {
  const t = String(s).replace(/[€\s]/g, '');
  // «1.210» son mil doscientos diez; «12.50», doce con cincuenta.
  return Number(t.includes(',') || /^-?\d{1,3}(\.\d{3})+$/.test(t) ? t.replace(/\./g, '').replace(',', '.') : t);
};
const split = (total, pct) => {
  const base = Math.round((total / (1 + pct / 100)) * 100) / 100;
  return { base, iva: Math.round((total - base) * 100) / 100 };
};

export async function viewExpense(arg) {
  const $v = $view();
  const id = decodeURIComponent(arg || 'nuevo');
  const isNew = id === 'nuevo';
  $v.innerHTML = `<h1>${isNew ? 'Añadir gasto' : 'Gasto'}</h1>` + skel;
  let known;
  try {
    known = (cache?.gastos || await call('listExpenses')).filter((x) => x.origen !== 'parte');
  } catch (err) {
    $v.innerHTML = `<h1>${isNew ? 'Añadir gasto' : 'Gasto'}</h1>` + errorBox(err.message);
    return;
  }
  if (!isCurrent('gasto')) return;
  const g = isNew ? { id: uuid(), fecha: today(), proveedor: '', concepto: '', categoria: '', ivaPct: 21, total: '' } : known.find((x) => x.id === id);
  if (!g) { $v.innerHTML = '<h1>Gasto</h1><div class="g"><div class="empty"><p>Este gasto ya no existe.</p><a href="#/gastos">Volver a Gastos</a></div></div>'; return; }
  const last = new Map([...known].sort((a, b) => a.fecha.localeCompare(b.fecha)).map((x) => [x.proveedor, x]));

  $v.innerHTML = `
    <h1>${isNew ? 'Añadir gasto' : 'Gasto'}</h1>
    <form class="gx-form" novalidate>
      <div class="g">
        <label class="r"><span class="rl">Fecha</span><input name="fecha" class="rc" type="date" value="${esc(g.fecha)}"></label>
        <label class="r"><span class="rl">Proveedor</span><input name="proveedor" class="rc" list="provs" autocomplete="off" maxlength="200" value="${esc(g.proveedor)}" placeholder="Dónde se ha pagado"></label>
        <label class="r"><span class="rl">Concepto</span><input name="concepto" class="rc" autocomplete="off" maxlength="200" value="${esc(g.concepto)}" placeholder="Qué se ha comprado"></label>
        <label class="r"><span class="rl">Categoría</span><select name="categoria" class="rc"><option value="">Elige una</option>${CATEGORIAS.map((c) => `<option ${c === g.categoria ? 'selected' : ''}>${c}</option>`).join('')}</select></label>
      </div>
      <datalist id="provs">${[...last.keys()].map((p) => `<option value="${esc(p)}"></option>`).join('')}</datalist>
      <div class="g">
        <label class="r"><span class="rl">Total pagado, con IVA</span><input name="total" class="rc" inputmode="decimal" autocomplete="off" value="${g.total === '' ? '' : esc(num2(g.total))}" placeholder="0,00"></label>
        <label class="r"><span class="rl">IVA</span><select name="ivaPct" class="rc">${IVAS.map((p) => `<option value="${p}" ${p === Number(g.ivaPct) ? 'selected' : ''}>${p ? p + ' %' : 'Sin IVA'}</option>`).join('')}</select></label>
        <div class="r total"><span class="rl">Sin IVA</span><span class="amt" id="base"></span></div>
      </div>
      <div class="g"><label class="r"><span class="rl">Se repite cada mes<span class="sub2">Se apunta solo cada mes desde esta fecha. Quita la marca para que pare</span></span><input name="repite" type="checkbox" ${g.repite ? 'checked' : ''}></label></div>
      <p class="error" role="alert" hidden></p>
      <div class="actions wrap">
        ${isNew ? '' : '<button type="button" class="danger" id="del">Borrar gasto</button>'}
        <button type="button" id="cancel">Cancelar</button>
        <button class="primary">Guardar gasto</button>
      </div>
    </form>`;
  const $f = $v.querySelector('form');
  const f = $f.elements;
  const $err = $v.querySelector('.error');
  const drawBase = () => { $v.querySelector('#base').textContent = eur(split(parseEur(f.total.value) || 0, Number(f.ivaPct.value)).base); };
  f.total.oninput = f.ivaPct.onchange = drawBase;
  drawBase();
  // Un proveedor conocido trae la categoría y el IVA de su último gasto.
  f.proveedor.onchange = () => {
    const p = last.get(f.proveedor.value.trim());
    if (!p || f.categoria.value) return;
    f.categoria.value = p.categoria;
    f.ivaPct.value = p.ivaPct;
    drawBase();
  };
  $f.oninput = () => { $err.hidden = true; };
  $v.querySelector('#cancel').onclick = () => { location.hash = '#/gastos'; };
  const done = () => { cache = null; location.hash = '#/gastos'; };

  $f.onsubmit = async (ev) => {
    ev.preventDefault();
    const total = Math.round(parseEur(f.total.value) * 100) / 100;
    const bad = [[!f.fecha.value, f.fecha, 'Pon la fecha del gasto.'], [!f.proveedor.value.trim(), f.proveedor, 'Escribe el proveedor.'],
      [!f.categoria.value, f.categoria, 'Elige una categoría.'], [!total, f.total, 'Escribe el total pagado, por ejemplo 45,90.']].find((x) => x[0]);
    if (bad) { $err.textContent = bad[2]; $err.hidden = false; bad[1].focus(); return; }
    const btn = $f.querySelector('.primary');
    btn.disabled = true;
    btn.textContent = 'Guardando…';
    const expense = { id: g.id, fecha: f.fecha.value, proveedor: f.proveedor.value.trim(), concepto: f.concepto.value.trim(), categoria: f.categoria.value, ivaPct: Number(f.ivaPct.value), total, repite: f.repite.checked };
    try {
      await call('saveExpense', { expense });
      toast('Gasto guardado', 'ok');
      year = Number(expense.fecha.slice(0, 4));
      if (month !== '') month = mesDe(expense);
      done();
    } catch (err) {
      btn.disabled = false;
      btn.textContent = 'Guardar gasto';
      toast(err.message, 'error');
    }
  };
  if (!isNew) {
    $v.querySelector('#del').onclick = async (ev) => {
      const btn = ev.currentTarget;
      btn.disabled = true;
      try {
        await call('deleteExpense', { id: g.id });
        toast('Gasto borrado', 'ok', {
          label: 'Deshacer',
          run: async () => {
            try { await call('saveExpense', { expense: g }); cache = null; if (isCurrent('gastos')) viewExpenses(); } catch (err) { toast(err.message, 'error'); }
          }
        });
        done();
      } catch (err) { btn.disabled = false; toast(err.message, 'error'); }
    };
  }
}
