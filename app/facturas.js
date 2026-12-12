// Fase 3: facturas (desde partes, presupuestos cerrados y anticipos), rectificativas, PDF y listado para la gestoría.
import { call } from './api.js';
import { esc, today, fmtDate, toast, eur, num2, entryCache, fmtHours } from './ui.js';
import { EMPRESA } from './empresa.js';
import { downloadSheetPdf, pdfName } from './pdf.js';

const $view = () => document.getElementById('view');
const isCurrent = (route) => location.hash.startsWith('#/' + route);
const errorBox = (msg) => `<section class="card"><div class="error"><span>${esc(msg)}</span><button type="button" class="small" data-retry>Reintentar</button></div></section>`;
const skel = '<section class="card"><div class="skel" aria-label="Cargando"><i></i><i></i><i></i></div></section>';
const dmy = (iso) => String(iso || '').split('-').reverse().join('/');
const FORMAS_PAGO = ['TRANSFERENCIA BANCARIA', 'EFECTIVO', 'TARJETA', 'DOMICILIACIÓN BANCARIA'];
const TIPO_LABEL = { partes: 'Partes', presupuesto: 'Presupuesto', anticipo: 'Anticipo' };

export const FACTURA_TAG = {
  emitida: '<span class="tag warn">Pendiente de cobro</span>',
  cobrada: '<span class="tag ok">Cobrada</span>',
  rectificada: '<span class="tag gray">Rectificada</span>'
};
const tagOf = (f) => (f.serie === 'R' ? '<span class="tag error">Rectificativa</span>' : FACTURA_TAG[f.estado] || '');

// ---------------------------------------------------------------- lista

let tab = 'pendiente';
let month = today().slice(0, 7);

export async function viewInvoices() {
  const $v = $view();
  const head = '<div class="page-head"><h1>Facturas</h1></div>';
  const segs = (counts = {}) => `<div class="seg">${[['pendiente', 'Por facturar'], ['emitidas', 'Emitidas']].map(([k, l]) => `<button type="button" data-t="${k}" class="${k === tab ? 'on' : ''}">${l}${counts[k] != null ? `<span class="count">${counts[k]}</span>` : ''}</button>`).join('')}</div>`;
  const bindSeg = () => $v.querySelectorAll('[data-t]').forEach((b) => { b.onclick = () => { tab = b.dataset.t; viewInvoices(); }; });
  $v.innerHTML = head + segs() + skel;
  bindSeg();
  try {
    if (tab === 'pendiente') {
      const p = await call('billingPending');
      if (!isCurrent('facturas')) return;
      const n = p.partes.length + p.presupuestos.length + p.anticipos.length;
      $v.innerHTML = head + segs({ pendiente: n }) + renderPending(p);
    } else {
      const [y, m] = month.split('-').map(Number);
      const desde = `${month}-01`;
      const hasta = new Date(y, m, 0).toLocaleDateString('sv-SE');
      const list = await call('listInvoices', { filter: { desde, hasta } });
      if (!isCurrent('facturas')) return;
      $v.innerHTML = head + segs() + renderIssued(list);
      $v.querySelector('#month').onchange = (ev) => { if (ev.target.value) { month = ev.target.value; viewInvoices(); } };
      $v.querySelector('#csv').onclick = () => exportCsv(list);
    }
  } catch (err) {
    $v.innerHTML = head + segs() + errorBox(err.message);
  }
  bindSeg();
}

function renderPending(p) {
  // Partes agrupados por cliente: se facturan juntos en una sola factura.
  const groups = new Map();
  p.partes.forEach((e) => {
    entryCache.set(e.id, e);
    const k = e.clienteId || 'nombre:' + e.cliente;
    if (!groups.has(k)) groups.set(k, { cliente: e.cliente, list: [] });
    groups.get(k).list.push(e);
  });
  const section = (title, count, body) => `<div class="gt"><span>${title}</span><span class="num">${count}</span></div><div class="g">${body}</div>`;
  const out = [];
  if (p.anticipos.length) {
    out.push(section('Anticipos por facturar', p.anticipos.length, `<ul class="entries">${p.anticipos.map((b) => `
      <li><a href="#/factura/nueva/anticipo/${encodeURIComponent(b.id)}">
        <div class="l1"><strong class="num">${esc(b.ref)}</strong><span class="clip">${esc(b.cliente)}</span><span class="amt">${eur(b.anticipo)}</span></div>
        <div class="l2"><span class="clip">Anticipo ${esc(b.anticipoPct)} % · ${esc(b.asunto)}</span><span class="link-like">Facturar ›</span></div>
      </a></li>`).join('')}</ul>`));
  }
  if (p.presupuestos.length) {
    out.push(section('Presupuestos cerrados', p.presupuestos.length, `<ul class="entries">${p.presupuestos.map((b) => `
      <li><a href="#/factura/nueva/presupuesto/${encodeURIComponent(b.id)}">
        <div class="l1"><strong class="num">${esc(b.ref)}</strong><span class="clip">${esc(b.cliente)}</span><span class="amt">${eur(b.base)}</span></div>
        <div class="l2"><span class="clip">${b.ordenesHechas}/${b.ordenesTotal} órdenes · ${fmtHours(b.horasReales)} · ${esc(b.asunto)}</span><span class="link-like">Facturar ›</span></div>
      </a></li>`).join('')}</ul>`));
  }
  groups.forEach((g) => {
    const total = g.list.reduce((s, e) => s + Number(e.total || 0), 0);
    out.push(`<div class="gt"><span>${esc(g.cliente || 'Sin cliente')}</span><span class="num">${eur(total)}</span></div>
      <div class="g"><ul class="entries">${g.list.map((e) => `
        <li><a href="#/parte/${encodeURIComponent(e.id)}">
          <div class="l1"><strong class="num">${esc(e.numero)}</strong><span class="clip">${esc(fmtDate(e.fecha))} · ${esc(e.trabajador)}</span><span class="amt">${eur(e.total)}</span></div>
          <div class="l2"><span class="clip">${fmtHours(e.horas)} · ${esc(e.descripcion || e.tipo || '')}</span>${e.estado === 'por_firmar' ? '<span class="tag">Sin firmar</span>' : ''}</div>
        </a></li>`).join('')}</ul>
        <a class="rowbtn" href="#/factura/nueva/partes/${g.list.map((e) => encodeURIComponent(e.id)).join(',')}">Facturar ${g.list.length === 1 ? 'este parte' : `estos ${g.list.length} partes`} ›</a>
      </div>`);
  });
  return out.join('') || '<div class="g"><div class="empty"><p>No hay nada pendiente de facturar.</p></div></div>';
}

function renderIssued(list) {
  const valid = list;
  const base = valid.reduce((s, f) => s + f.base, 0);
  const iva = valid.reduce((s, f) => s + f.iva, 0);
  const pend = valid.filter((f) => f.estado === 'emitida' && f.serie !== 'R').reduce((s, f) => s + f.total, 0);
  return `
    <div class="g">
      <label class="r"><span class="rl">Mes</span><input id="month" type="month" class="rc" value="${esc(month)}"></label>
      <button type="button" class="rowbtn" id="csv">Exportar el mes para la gestoría (Excel)</button>
    </div>
    <div class="stats">
      <div class="stat"><span>Facturas</span><strong>${valid.length}</strong></div>
      <div class="stat"><span>Base</span><strong>${eur(base)}</strong></div>
      <div class="stat"><span>IVA</span><strong>${eur(iva)}</strong></div>
      <div class="stat"><span>Por cobrar</span><strong>${eur(pend)}</strong></div>
    </div>
    <div class="g">${list.length ? `<ul class="entries">${list.map((f) => `
      <li><a href="#/factura/${encodeURIComponent(f.id)}">
        <div class="l1"><strong class="num">${esc(f.ref)}</strong><span class="clip">${esc(f.cliente)}</span><span class="amt">${eur(f.total)}</span></div>
        <div class="l2"><span class="clip">${esc(fmtDate(f.fecha))} · ${esc(f.referencia)}</span>${tagOf(f)}</div>
      </a></li>`).join('')}</ul>` : '<div class="empty"><p>No hay facturas este mes.</p></div>'}</div>`;
}

function exportCsv(list) {
  const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const n = (v) => num2(v).replace(/\./g, '');
  const rows = [['Serie', 'Número', 'Fecha', 'Cliente', 'NIF', 'Concepto', 'Base imponible', 'IVA %', 'Cuota IVA', 'Total', 'Forma de pago', 'Vencimiento', 'Estado']]
    .concat([...list].sort((a, b) => (a.serie + a.numero).localeCompare(b.serie + b.numero)).map((f) => [
      f.serie, f.numero, dmy(f.fecha), f.cliente, f.clienteNif, f.referencia, n(f.base), f.ivaPct, n(f.iva), n(f.total),
      f.formaPago, dmy(f.vencimiento), f.serie === 'R' ? 'Rectificativa' : f.estado
    ]));
  const csv = '﻿' + rows.map((r) => r.map(q).join(';')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = `facturas-${month}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// ---------------------------------------------------------------- nueva factura (vista previa y emitir)

export async function viewNewInvoice(arg, kind, ids) {
  const $v = $view();
  const tipo = kind;
  const req = tipo === 'partes'
    ? { tipo, entryIds: String(ids || '').split(',').filter(Boolean).map(decodeURIComponent) }
    : { tipo, presupuestoId: decodeURIComponent(ids || '') };
  $v.innerHTML = '<h1>Nueva factura</h1>' + skel;
  let clients = null;
  const load = async (clienteId) => {
    try {
      return await call('createInvoice', { ...req, clienteId, dryRun: true });
    } catch (err) {
      if (err.code === 'need_client') return null;
      throw err;
    }
  };
  let prev;
  let clienteId = '';
  try {
    prev = await load();
    if (!prev) {
      clients = await call('listClients');
      // Parte con el cliente escrito a mano: si hay una ficha con ese nombre, se elige sola.
      const norm = (x) => String(x || '').trim().toLowerCase();
      const names = new Set((req.entryIds || []).map((id) => norm(entryCache.get(id)?.cliente)).filter(Boolean));
      const match = names.size === 1 ? clients.filter((c) => c.activo && names.has(norm(c.nombre))) : [];
      if (match.length === 1) { clienteId = match[0].id; prev = await load(clienteId); }
    }
  } catch (err) {
    $v.innerHTML = '<h1>Nueva factura</h1>' + errorBox(err.message);
    return;
  }
  if (!isCurrent('factura/nueva')) return;

  const render = () => {
    $v.innerHTML = `
      <form id="inv-form" novalidate>
        <div class="page-head"><h1>Nueva factura</h1><span class="muted">${esc(TIPO_LABEL[tipo] || '')}</span></div>
        <div class="gt">Cliente</div>
        <div class="g">
          ${prev ? `<div class="r"><span class="rl"><strong>${esc(prev.cliente)}</strong></span><span class="muted">${esc(prev.clienteNif || 'Sin NIF')}</span></div>
            ${prev.clienteNif ? '' : '<div class="r help"><small class="error-text">Este cliente no tiene NIF. Añádelo en su ficha antes de emitir la factura.</small></div>'}
            ${prev.clienteDireccion ? `<div class="r help"><span class="muted">${esc(prev.clienteDireccion)}</span></div>` : ''}`
          : `<div class="r help"><small>Este parte se hizo con un cliente escrito a mano. Elige su ficha para facturar (o créala en Clientes).</small></div>`}
          ${clients ? `<label class="r"><span class="rl">Ficha del cliente</span><select id="client" class="rc"><option value="">Elegir</option>${clients.filter((c) => c.activo).map((c) => `<option value="${esc(c.id)}" ${c.id === clienteId ? 'selected' : ''}>${esc(c.nombre)}</option>`).join('')}</select></label>` : ''}
        </div>
        <div class="gt">Datos de la factura</div>
        <div class="g">
          <label class="r"><span class="rl">Fecha</span><input type="date" name="fecha" class="rc" value="${today()}"></label>
          <label class="r"><span class="rl">Vencimiento</span><input type="date" name="vencimiento" class="rc" value="${today()}"></label>
          <label class="r"><span class="rl">Forma de pago</span><select name="formaPago" class="rc">${FORMAS_PAGO.map((f) => `<option>${f}</option>`).join('')}</select></label>
        </div>
        ${prev ? `
        <div class="gt"><span>Conceptos</span><span class="muted">${esc(prev.referencia)}</span></div>
        <div class="g">
          ${prev.lineas.map((l) => `<div class="r"><span class="rl">${esc(l.descripcion)} <span class="muted">· ${num2(l.cantidad)} × ${eur(l.precio)}</span></span><span class="amt">${eur(l.importe)}</span></div>`).join('')}
          <div class="r"><span class="rl">Base imponible</span><span class="amt">${eur(prev.base)}</span></div>
          <div class="r"><span class="rl">IVA ${esc(prev.ivaPct)} %</span><span class="amt">${eur(prev.iva)}</span></div>
          <div class="r total"><span class="rl">Total</span><span class="amt">${eur(prev.total)}</span></div>
        </div>
        <p class="muted small">Al emitirla se le da el número siguiente de la serie 1. Una factura emitida no se puede borrar ni cambiar: si hay un error se hace una rectificativa.</p>` : ''}
        <div class="actionbar">
          <div class="tot">Total con IVA<b>${prev ? eur(prev.total) : '—'}</b></div>
          <button class="primary" id="emit" ${prev ? '' : 'disabled'}>Emitir factura</button>
        </div>
      </form>`;
    const $c = $v.querySelector('#client');
    if ($c) {
      $c.onchange = async () => {
        clienteId = $c.value;
        try { prev = clienteId ? await load(clienteId) : null; } catch (err) { toast(err.message, 'error'); prev = null; }
        render();
      };
    }
    $v.querySelector('#inv-form').onsubmit = async (ev) => {
      ev.preventDefault();
      if (!prev) return;
      const fd = Object.fromEntries(new FormData(ev.target).entries());
      if (!confirm(`¿Emitir la factura a ${prev.cliente} por ${eur(prev.total)}? Después no se podrá borrar.`)) return;
      const btn = $v.querySelector('#emit');
      btn.disabled = true;
      try {
        const f = await call('createInvoice', { ...req, clienteId: clienteId || undefined, ...fd });
        toast(`Factura ${f.ref} emitida`, 'ok');
        location.hash = '#/factura/' + encodeURIComponent(f.id);
      } catch (err) {
        btn.disabled = false;
        toast(err.message, 'error');
      }
    };
  };
  render();
}

// ---------------------------------------------------------------- ficha

export async function viewInvoice(arg, a2, a3) {
  if (arg === 'nueva') return viewNewInvoice(arg, a2, a3);
  const $v = $view();
  const id = decodeURIComponent(arg || '');
  $v.innerHTML = '<h1>Factura</h1>' + skel;
  let f;
  try { f = await call('getInvoice', { id }); } catch (err) { $v.innerHTML = '<h1>Factura</h1>' + errorBox(err.message); return; }
  if (!isCurrent('factura')) return;
  const isR = f.serie === 'R';
  $v.innerHTML = `
    <div class="page-head"><h1>${isR ? 'Rectificativa' : 'Factura'} ${esc(f.ref)}</h1>${tagOf(f)}</div>
    <div class="g">
      <div class="r"><span class="rl">Cliente</span><span class="muted">${esc(f.cliente)}</span></div>
      <div class="r"><span class="rl">Fecha</span><span class="muted">${esc(fmtDate(f.fecha))}</span></div>
      <div class="r"><span class="rl">Referencia</span><span class="muted clip">${esc(f.referencia)}</span></div>
      ${f.motivo ? `<div class="r"><span class="rl">Motivo</span><span class="muted">${esc(f.motivo)}</span></div>` : ''}
      ${f.rectificaA ? `<a class="r" href="#/factura/${encodeURIComponent(f.rectificaA)}"><span class="rl">Factura rectificada</span><span>Ver ›</span></a>` : ''}
      ${f.rectificadaPor ? `<a class="r" href="#/factura/${encodeURIComponent(f.rectificadaPor)}"><span class="rl">Rectificada por</span><span>Ver ›</span></a>` : ''}
      <div class="r"><span class="rl">Forma de pago</span><span class="muted">${esc(f.formaPago)} · vence ${esc(dmy(f.vencimiento))}</span></div>
    </div>
    <div class="gt">Conceptos</div>
    <div class="g">
      ${f.lineas.map((l) => `<div class="r"><span class="rl">${esc(l.descripcion)} <span class="muted">· ${num2(l.cantidad)} × ${eur(l.precio)}</span></span><span class="amt">${eur(l.importe)}</span></div>`).join('')}
      <div class="r"><span class="rl">Base imponible</span><span class="amt">${eur(f.base)}</span></div>
      <div class="r"><span class="rl">IVA ${esc(f.ivaPct)} %</span><span class="amt">${eur(f.iva)}</span></div>
      <div class="r total"><span class="rl">Total</span><span class="amt">${eur(f.total)}</span></div>
    </div>
    ${!isR && f.estado !== 'rectificada' ? `<div class="g">
      <button type="button" class="rowbtn" id="paid">${f.estado === 'cobrada' ? 'Marcar como no cobrada' : 'Marcar como cobrada'}</button>
      <button type="button" class="rowbtn danger" id="rect">Rectificar (anular) esta factura…</button>
    </div>
    <form class="g" id="rect-form" hidden>
      <div class="r help"><small>Se emitirá una factura rectificativa (serie R) con los mismos importes en negativo, y lo facturado volverá a quedar por facturar.</small></div>
      <div class="r full"><textarea name="motivo" rows="2" placeholder="Motivo de la rectificación (obligatorio)" aria-label="Motivo"></textarea></div>
      <button class="rowbtn danger">Emitir rectificativa</button>
    </form>` : ''}
    <div class="actionbar">
      <div class="tot">Total<b>${eur(f.total)}</b></div>
      <button class="primary" id="pdf">Ver PDF</button>
    </div>`;
  $v.querySelector('#pdf').onclick = () => { location.hash = '#/imprimir/factura/' + encodeURIComponent(f.id); };
  const $paid = $v.querySelector('#paid');
  if ($paid) {
    $paid.onclick = async () => {
      try { await call('setInvoicePaid', { id: f.id, paid: f.estado !== 'cobrada' }); viewInvoice(arg); } catch (err) { toast(err.message, 'error'); }
    };
    $v.querySelector('#rect').onclick = () => { $v.querySelector('#rect-form').hidden = false; $v.querySelector('#rect-form textarea').focus(); };
    $v.querySelector('#rect-form').onsubmit = async (ev) => {
      ev.preventDefault();
      const motivo = ev.target.elements.motivo.value.trim();
      if (!motivo) return toast('Escribe el motivo', 'error');
      if (!confirm(`¿Emitir la rectificativa de la factura ${f.ref}?`)) return;
      try {
        const r = await call('rectifyInvoice', { id: f.id, motivo });
        toast(`Rectificativa ${r.ref} emitida`, 'ok');
        location.hash = '#/factura/' + encodeURIComponent(r.id);
      } catch (err) { toast(err.message, 'error'); }
    };
  }
}

// ---------------------------------------------------------------- PDF (plantilla de factura)

export async function viewInvoicePrint(id) {
  const $v = $view();
  $v.innerHTML = skel;
  let f;
  try { f = await call('getInvoice', { id }); } catch (err) { $v.innerHTML = errorBox(err.message); return; }
  if (!isCurrent('imprimir')) return;
  document.title = `Factura ${f.ref} ${f.cliente}`;
  $v.innerHTML = `
    <div class="page-head noprint">
      <button type="button" class="small" id="back">‹ Volver</button>
      <span class="grow"></span>
      <button type="button" class="small" id="print">Imprimir</button>
      <button type="button" class="primary small" id="dl">Descargar PDF</button>
    </div>
    ${invoiceSheet(f)}`;
  $v.querySelector('#back').onclick = () => { document.title = 'Partio'; history.back(); };
  $v.querySelector('#print').onclick = () => window.print();
  $v.querySelector('#dl').onclick = async (ev) => {
    const btn = ev.currentTarget;
    btn.disabled = true;
    btn.textContent = 'Generando…';
    try { await downloadSheetPdf($v.querySelector('.sheet'), pdfName((f.serie === 'R' ? 'Factura rectificativa' : 'Factura'), f.ref, f.cliente)); } catch (err) { toast(err.message, 'error'); }
    btn.disabled = false;
    btn.textContent = 'Descargar PDF';
  };
  window.addEventListener('hashchange', () => { document.title = 'Partio'; }, { once: true });
}

export function invoiceSheet(f) {
  const lines = f.lineas.map((l) => `
    <tr><td class="c">${num2(l.cantidad)}</td><td class="d">${esc(l.descripcion)}</td><td class="n">${num2(l.precio)}</td><td class="n">${num2(l.importe)}</td></tr>`).join('');
  return `
  <article class="sheet">
    <header class="sh-head">
      <div class="sh-co">
        <img src="img/logo.jpg" alt="${esc(EMPRESA.nombre)}">
        ${EMPRESA.lineas.map((l) => `<div>${esc(l)}</div>`).join('')}
      </div>
      <div class="sh-right">
        <div class="sh-title">${f.serie === 'R' ? 'FACTURA RECTIFICATIVA' : 'FACTURA'}</div>
        <div class="sh-box">
          <strong>${esc(f.cliente)}</strong>
          <div>N.I.F. ${esc(f.clienteNif)}</div>
          <div class="pre">${esc(f.clienteDireccion)}</div>
        </div>
        <table class="sh-num"><tr><th>Nº FACTURA</th><th>FECHA</th></tr><tr><td>${esc(f.serie)} &nbsp; ${esc(f.numero)}</td><td>${esc(dmy(f.fecha))}</td></tr></table>
      </div>
    </header>
    <div class="sh-concepto plain">CONCEPTO</div>
    <table class="sh-lines">
      <thead><tr><th>CANTIDAD</th><th>DESCRIPCIÓN</th><th>PRECIO UNID</th><th>TOTAL</th></tr></thead>
      <tbody>
        <tr><td></td><td class="d">REFERENCIA: ${esc(f.referencia)}${f.motivo ? `<br>MOTIVO: ${esc(f.motivo)}` : ''}</td><td></td><td></td></tr>
        ${lines}
        <tr class="fill"><td style="height:${Math.max(10, 125 - f.lineas.length * 8)}mm"></td><td></td><td></td><td></td></tr>
      </tbody>
    </table>
    <table class="sh-sum">
      <tr><th>BASE IMPONIBLE</th><th>I.V.A. ${esc(f.ivaPct)} %</th><th>TOTAL</th></tr>
      <tr><td>${num2(f.base)}</td><td>${num2(f.iva)}</td><td>${num2(f.total)}</td></tr>
    </table>
    <div class="sh-pay">
      <div><span>FORMA DE PAGO:</span> ${esc(f.formaPago)}</div><div><span>VENCIMIENTO:</span> ${esc(dmy(f.vencimiento))}</div>
    </div>
    <div class="sh-pay"><div><span>DATOS BANCARIOS:</span> ${esc(EMPRESA.iban)}</div></div>
    <footer class="sh-foot">${esc(EMPRESA.registro)}</footer>
  </article>`;
}
