// Partes de trabajo: formulario, documento para firmar y lista del técnico.
import { call, store, queueEntry, flushQueue, fetchMyEntries, deleteEntry } from './api.js';
import { esc, today, uuid, fmtHours, fmtDate, toast, weekStart, entryCache, eur, ESTADO_TAG, partTotals } from './ui.js';

const $view = () => document.getElementById('view');
let afterSync = () => {};
export function onSynced(fn) { afterSync = fn; }

export function findEntry(id) {
  return store.queue().find((e) => e.id === id) || entryCache.get(id) || store.entries().find((e) => e.id === id);
}

async function saveLocal(entry) {
  queueEntry(entry);
  entryCache.set(entry.id, { ...(entryCache.get(entry.id) || {}), ...entry, materialesLista: entry.materiales });
  await flushQueue();
  afterSync();
  const pending = store.queue().find((q) => q.id === entry.id);
  if (!pending) {
    const saved = store.entries().find((e) => e.id === entry.id);
    if (saved) entryCache.set(saved.id, { ...saved, firma: entry.firma || '' });
    return { ok: true };
  }
  if (pending._error) return { ok: false, error: pending._error };
  return { ok: true, offline: true };
}

// ---------------------------------------------------------------- formulario

export function viewPartForm(editId) {
  const $v = $view();
  const editing = editId ? findEntry(editId) : null;
  if (editId && !editing) { location.hash = '#/partes'; return; }
  const isAdmin = store.session().user.rol === 'admin';
  if (editing && (editing.estado === 'facturado' || (editing.estado === 'hecho' && !isAdmin))) {
    location.hash = '#/parte/' + encodeURIComponent(editId);
    return;
  }
  const cfg = store.config();
  const e = editing || { id: uuid(), fecha: today(), tipo: cfg.workTypes[0], trabajoId: '', materiales: [] };
  const otherClient = editing && !editing.trabajoId;
  let materiales = (editing ? (editing.materialesLista || editing.materiales || []) : []).map((m) => ({ ...m }));
  if (!Array.isArray(materiales)) materiales = [];

  $v.innerHTML = `
    <form class="card" id="entry-form" novalidate>
      <div class="row between">
        <h1>${editing ? 'Editar parte' : 'Nuevo parte'}</h1>
        ${editing && editing.numero ? `<strong class="muted">Nº ${esc(editing.numero)}</strong>` : ''}
      </div>
      ${editing && editing.trabajador && editing.trabajadorId !== store.session().user.id ? `<p class="muted">Parte de <strong>${esc(editing.trabajador)}</strong></p>` : ''}
      ${editing && editing.estado === 'hecho' ? '<p class="error">Este parte ya está firmado. Si lo cambias, el cliente tendrá que volver a firmarlo.</p>' : ''}
      <div class="grid">
        <label class="span2">Cliente
          <select name="trabajoId">
            <option value="">— Elige un cliente —</option>
            ${cfg.jobs.map((j) => {
              const dup = cfg.jobs.filter((x) => x.cliente === j.cliente).length > 1;
              return `<option value="${esc(j.id)}">${esc((j.cliente || j.nombre) + (dup ? ` (${j.presupuesto || j.nombre})` : ''))}</option>`;
            }).join('')}
            <option value="__otro">Otro cliente (escribir)</option>
          </select>
        </label>
        <label class="span2" id="cliente-wrap" hidden>Nombre del cliente <input name="cliente" autocomplete="off"></label>
        <label class="span2">Dirección
          <span class="row"><input name="direccion" autocomplete="off"><button type="button" class="small" id="gps"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-7-6.1-7-11.5A7 7 0 0 1 19 9.5C19 14.9 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/></svg>Mi ubicación</button></span>
          <small id="gps-status" class="muted"></small>
        </label>
        <label>Fecha <input type="date" name="fecha" required></label>
        <label>Tipo de trabajo
          <select name="tipo">${cfg.workTypes.map((t) => `<option>${esc(t)}</option>`).join('')}</select>
        </label>
        <label class="span2">Descripción del trabajo
          <textarea name="descripcion" rows="3" placeholder="Qué se ha hecho"></textarea>
        </label>
      </div>
      <h2>Materiales utilizados</h2>
      <table class="table mat">
        <thead><tr><th>Material</th><th>Sitio de compra</th><th>Precio (€)</th><th></th></tr></thead>
        <tbody id="mat-rows"></tbody>
      </table>
      <button type="button" class="small" id="add-mat">+ Añadir material</button>
      <div class="grid top">
        <label>Horas trabajadas <input type="number" name="horas" min="0.25" max="24" step="0.25" inputmode="decimal"></label>
        <label>Desplazamiento
          <select name="desplazamiento">
            <option value="">Sin desplazamiento</option>
            ${Object.entries(cfg.desplazamientos).map(([k, d]) => `<option value="${k}">${esc(d.label)} (${eur(d.precio)})</option>`).join('')}
          </select>
        </label>
        <label class="span2">Notas <textarea name="notas" rows="2"></textarea></label>
      </div>
      <div class="totals" id="totals"></div>
      <p class="error" id="form-error" hidden></p>
      <div class="actions wrap">
        ${editing ? '<button type="button" id="cancel">Cancelar</button>' : ''}
        ${editing && editing.estado !== 'hecho' ? '<button type="button" class="danger" id="delete">Borrar</button>' : ''}
        <button type="button" id="draft">Guardar borrador</button>
        <button type="submit" class="primary">Guardar parte</button>
      </div>
    </form>`;

  const f = $v.querySelector('#entry-form');
  const fields = f.elements;
  fields.trabajoId.value = otherClient ? '__otro' : (e.trabajoId || '');
  for (const k of ['cliente', 'fecha', 'horas', 'tipo', 'direccion', 'descripcion', 'notas', 'desplazamiento']) {
    if (e[k] != null && e[k] !== '' && !(k === 'horas' && !Number(e[k]))) fields[k].value = e[k];
  }
  let autoAddr = false;
  let coords = editing && editing.lat != null && editing.lat !== '' ? { lat: editing.lat, lng: editing.lng } : null;

  const $rows = f.querySelector('#mat-rows');
  const renderMats = () => {
    $rows.innerHTML = materiales.map((m, i) => `
      <tr data-i="${i}">
        <td><input data-k="nombre" value="${esc(m.nombre)}" placeholder="Ej.: Gas R32"></td>
        <td><input data-k="sitio" value="${esc(m.sitio)}" placeholder="Ej.: Salvador Escoda"></td>
        <td><input data-k="precio" type="number" min="0" step="0.01" inputmode="decimal" value="${esc(m.precio ?? '')}"></td>
        <td><button type="button" class="small" data-del title="Quitar">✕</button></td>
      </tr>`).join('') || '<tr><td colspan="4" class="muted">Sin materiales</td></tr>';
    $rows.querySelectorAll('input').forEach((inp) => {
      inp.oninput = () => { materiales[inp.closest('tr').dataset.i][inp.dataset.k] = inp.value; drawTotals(); };
    });
    $rows.querySelectorAll('[data-del]').forEach((b) => {
      b.onclick = () => { materiales.splice(Number(b.closest('tr').dataset.i), 1); renderMats(); drawTotals(); };
    });
  };
  f.querySelector('#add-mat').onclick = () => {
    materiales.push({ nombre: '', sitio: '', precio: '' });
    renderMats();
    $rows.querySelector('tr:last-child input').focus();
  };

  const collect = () => ({
    horas: Number(String(fields.horas.value).replace(',', '.')) || 0,
    desplazamiento: fields.desplazamiento.value,
    materiales: materiales.filter((m) => String(m.nombre).trim() || Number(m.precio)).map((m) => ({
      nombre: String(m.nombre || '').trim(), sitio: String(m.sitio || '').trim(), precio: Number(String(m.precio).replace(',', '.')) || 0
    }))
  });
  const drawTotals = () => {
    const c = collect();
    const t = partTotals({ ...c, materialesLista: c.materiales }, cfg);
    f.querySelector('#totals').innerHTML = `
      <div><span>Materiales</span><strong>${eur(t.importeMateriales)}</strong></div>
      <div><span>Horas (${String(c.horas).replace('.', ',')} × ${eur(t.precioHora)})</span><strong>${eur(t.importeHoras)}</strong></div>
      <div><span>Desplazamiento</span><strong>${eur(t.importeDesplazamiento)}</strong></div>
      <div class="grand"><span>Total</span><strong>${eur(t.total)}</strong></div>`;
  };
  fields.horas.oninput = drawTotals;
  fields.desplazamiento.onchange = drawTotals;
  renderMats();
  drawTotals();

  const $clienteWrap = f.querySelector('#cliente-wrap');
  const onJob = () => {
    $clienteWrap.hidden = fields.trabajoId.value !== '__otro';
    const job = cfg.jobs.find((j) => j.id === fields.trabajoId.value);
    if (job && job.direccion && (!fields.direccion.value || autoAddr)) { fields.direccion.value = job.direccion; autoAddr = false; }
  };
  fields.trabajoId.onchange = onJob;
  onJob();

  const $gpsStatus = f.querySelector('#gps-status');
  const locate = () => {
    if (!navigator.geolocation) { $gpsStatus.textContent = 'Este dispositivo no tiene GPS'; return; }
    $gpsStatus.textContent = 'Buscando ubicación…';
    navigator.geolocation.getCurrentPosition(async (pos) => {
      coords = { lat: +pos.coords.latitude.toFixed(6), lng: +pos.coords.longitude.toFixed(6) };
      $gpsStatus.textContent = `Ubicación guardada (±${Math.round(pos.coords.accuracy)} m)`;
      const addr = await reverseGeocode(coords).catch(() => '');
      if (!fields.direccion.value) { fields.direccion.value = addr || `${coords.lat}, ${coords.lng}`; autoAddr = true; }
    }, (err) => {
      $gpsStatus.textContent = err.code === 1 ? 'Permiso de ubicación denegado' : 'No se pudo obtener la ubicación';
    }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
  };
  f.querySelector('#gps').onclick = () => { fields.direccion.value = ''; locate(); };
  if (!editing) locate();

  if (editing) f.querySelector('#cancel').onclick = () => history.back();
  const $del = f.querySelector('#delete');
  if ($del) {
    $del.onclick = async () => {
      if (!confirm('¿Borrar este parte?')) return;
      try { await deleteEntry(e.id); entryCache.delete(e.id); afterSync(); toast('Parte borrado'); location.hash = '#/partes'; } catch (err) { toast(err.message, 'error'); }
    };
  }

  const save = async (estado) => {
    const $err = f.querySelector('#form-error');
    const jobId = fields.trabajoId.value;
    const c = collect();
    const problems = [];
    if (!jobId) problems.push('elige el cliente');
    if (jobId === '__otro' && !fields.cliente.value.trim()) problems.push('escribe el cliente');
    if (!fields.fecha.value) problems.push('pon la fecha');
    if (estado === 'por_firmar' && !(c.horas > 0 && c.horas <= 24)) problems.push('pon las horas trabajadas');
    if (problems.length) { $err.textContent = 'Falta: ' + problems.join(', ') + '.'; $err.hidden = false; return; }
    const job = cfg.jobs.find((j) => j.id === jobId);
    const entry = {
      id: e.id, estado,
      trabajoId: jobId === '__otro' ? '' : jobId,
      cliente: jobId === '__otro' ? fields.cliente.value.trim() : (job ? job.cliente : ''),
      fecha: fields.fecha.value, horas: c.horas, tipo: fields.tipo.value,
      direccion: fields.direccion.value.trim(), lat: coords ? coords.lat : null, lng: coords ? coords.lng : null,
      descripcion: fields.descripcion.value.trim(), materiales: c.materiales, desplazamiento: c.desplazamiento,
      notas: fields.notas.value.trim(),
      numero: editing ? editing.numero : '', trabajador: editing ? editing.trabajador : store.session().user.nombre,
      trabajadorId: editing ? editing.trabajadorId : store.session().user.id
    };
    f.querySelectorAll('.actions button').forEach((b) => { b.disabled = true; });
    const r = await saveLocal(entry);
    if (!r.ok) {
      toast(r.error, 'error');
      f.querySelectorAll('.actions button').forEach((b) => { b.disabled = false; });
      return;
    }
    if (r.offline) toast('Guardado en la tablet. Se enviará al volver la conexión.');
    else toast(estado === 'por_hacer' ? 'Borrador guardado' : 'Parte guardado', 'ok');
    location.hash = estado === 'por_firmar' ? '#/parte/' + encodeURIComponent(e.id) : '#/partes';
  };
  f.querySelector('#draft').onclick = () => save('por_hacer');
  f.onsubmit = (ev) => { ev.preventDefault(); save('por_firmar'); };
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

// ---------------------------------------------------------------- documento del parte y firma

export async function viewPart(id) {
  const $v = $view();
  let e = findEntry(id);
  if (!e) {
    try { e = await call('getEntry', { id }); entryCache.set(id, e); } catch (err) { toast(err.message, 'error'); location.hash = '#/partes'; return; }
  }
  const cfg = store.config();
  const isAdmin = store.session().user.rol === 'admin';
  const t = partTotals(e, cfg);
  const queued = store.queue().some((q) => q.id === id);
  const signed = e.estado === 'hecho' || e.estado === 'facturado';
  const desp = e.desplazamiento && cfg.desplazamientos[e.desplazamiento];

  $v.innerHTML = `
    <article class="card parte">
      <header class="parte-head">
        <div><span class="lbl">Fecha</span><strong>${esc(fmtDate(e.fecha))}</strong></div>
        <div><span class="lbl">Hecho por</span><strong>${esc(e.trabajador || store.session().user.nombre)}</strong></div>
        <div><span class="lbl">Nº</span><strong class="num">${esc(e.numero || '—')}</strong></div>
      </header>
      <div class="row between"><span></span>${ESTADO_TAG[e.estado] || ''}</div>
      <section>
        <div><span class="lbl">Cliente</span> ${esc(e.cliente || '')}</div>
        <div><span class="lbl">Dirección</span> ${esc(e.direccion || '')}</div>
      </section>
      <section><span class="lbl">Tipo de trabajo</span> ${(cfg.workTypes).map((tp) => `<span class="chk ${tp === e.tipo ? 'on' : ''}">${tp === e.tipo ? '☑' : '☐'} ${esc(tp)}</span>`).join(' ')}</section>
      <section><span class="lbl">Descripción del trabajo</span><div class="box">${esc(e.descripcion || '') || '&nbsp;'}</div></section>
      <section class="line">
        <div class="grow"><span class="lbl">Materiales utilizados</span>
          ${t.materiales.length ? `<table class="table data"><tbody>${t.materiales.map((m) => `<tr><td>${esc(m.nombre)}</td><td class="muted">${esc(m.sitio || '')}</td><td class="num">${eur(m.precio)}</td></tr>`).join('')}</tbody></table>` : '<div class="box muted">Sin materiales</div>'}
        </div>
        <div class="sub">${eur(t.importeMateriales)}</div>
      </section>
      <section class="line">
        <div class="grow"><span class="lbl">Horas trabajadas</span> <strong>${String(e.horas || 0).replace('.', ',')}</strong> h × ${eur(t.precioHora)}/h</div>
        <div class="sub">${eur(t.importeHoras)}</div>
      </section>
      <section class="line">
        <div class="grow"><span class="lbl">Desplazamiento</span> ${desp ? esc(desp.label) : 'Sin desplazamiento'}</div>
        <div class="sub">${eur(t.importeDesplazamiento)}</div>
      </section>
      <section class="line total"><div class="grow">Total <small class="muted">(IVA no incluido)</small></div><div class="sub">${eur(t.total)}</div></section>
      <section class="line sign-row">
        <div class="grow"><span class="lbl">Notas</span><div class="box">${esc(e.notas || '') || '&nbsp;'}</div></div>
        <div class="firma">
          <span class="lbl">Firma del cliente</span>
          ${signed ? `<div id="firma-img" class="box sig">Cargando firma…</div><small class="muted">${esc(e.firmante || '')} ${e.firmadoEn ? '· ' + esc(new Date(e.firmadoEn).toLocaleString('es-ES')) : ''}</small>`
            : `<canvas id="pad" class="pad"></canvas>
               <div class="row between"><input id="firmante" placeholder="Nombre de quien firma (opcional)"><button type="button" class="small" id="clear">Borrar firma</button></div>`}
        </div>
      </section>
      ${queued ? '<p class="muted">Este parte aún no se ha enviado al servidor (sin conexión).</p>' : ''}
      <div class="actions wrap">
        <button type="button" id="back">Volver</button>
        ${!signed ? '<button type="button" id="edit">Editar parte</button><button type="button" class="primary" id="sign">Firmar parte</button>' : ''}
        ${signed && isAdmin && e.estado === 'hecho' ? '<button type="button" id="reopen">Reabrir (quitar firma)</button>' : ''}
      </div>
    </article>`;

  $v.querySelector('#back').onclick = () => { if (history.length > 1) history.back(); else location.hash = '#/partes'; };
  if (signed) {
    const $img = $v.querySelector('#firma-img');
    let firma = e.firma;
    if (!firma) { try { firma = (await call('getEntry', { id })).firma; } catch { firma = ''; } }
    $img.innerHTML = firma ? `<img src="${esc(firma)}" alt="Firma del cliente">` : '<span class="muted">Firma no disponible sin conexión</span>';
    const $reopen = $v.querySelector('#reopen');
    if ($reopen) {
      $reopen.onclick = async () => {
        if (!confirm('¿Reabrir este parte? Se borrará la firma y el cliente tendrá que volver a firmar.')) return;
        try { await call('reopenEntries', { ids: [id] }); entryCache.set(id, { ...e, estado: 'por_firmar', firma: '' }); toast('Parte reabierto', 'ok'); viewPart(id); } catch (err) { toast(err.message, 'error'); }
      };
    }
    return;
  }
  const pad = signaturePad($v.querySelector('#pad'));
  $v.querySelector('#clear').onclick = () => pad.clear();
  $v.querySelector('#edit').onclick = () => { location.hash = '#/editar/' + encodeURIComponent(id); };
  $v.querySelector('#sign').onclick = async () => {
    if (pad.isEmpty()) return toast('Falta la firma del cliente', 'error');
    const firma = pad.toDataURL();
    const entry = { ...stripLocal(e), estado: 'hecho', firma, firmante: $v.querySelector('#firmante').value.trim(), materiales: t.materiales };
    $v.querySelector('#sign').disabled = true;
    const r = await saveLocal(entry);
    if (!r.ok) { $v.querySelector('#sign').disabled = false; return toast(r.error, 'error'); }
    entryCache.set(id, { ...entryCache.get(id), ...entry, estado: 'hecho', materialesLista: t.materiales });
    toast(r.offline ? 'Firmado. Se enviará al volver la conexión.' : 'Parte firmado', 'ok');
    viewPart(id);
  };
}

function stripLocal(e) {
  const { _queuedAt, _error, _local, materialesLista, firmado, ...rest } = e;
  return rest;
}

function signaturePad(canvas) {
  const ctx = canvas.getContext('2d');
  let drawing = false;
  let empty = true;
  const resize = () => {
    const r = canvas.getBoundingClientRect();
    canvas.width = Math.round(r.width);
    canvas.height = Math.round(r.height);
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#0b2a4a';
    empty = true;
  };
  resize();
  const pos = (ev) => { const r = canvas.getBoundingClientRect(); return [ev.clientX - r.left, ev.clientY - r.top]; };
  canvas.addEventListener('pointerdown', (ev) => { drawing = true; canvas.setPointerCapture(ev.pointerId); ctx.beginPath(); ctx.moveTo(...pos(ev)); ev.preventDefault(); });
  canvas.addEventListener('pointermove', (ev) => { if (!drawing) return; ctx.lineTo(...pos(ev)); ctx.stroke(); empty = false; ev.preventDefault(); });
  const end = () => { drawing = false; };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
  return {
    clear: () => ctx.clearRect(0, 0, canvas.width, canvas.height) || (empty = true),
    isEmpty: () => empty,
    toDataURL: () => {
      // Fondo blanco y tamaño reducido para que quepa en una celda de la hoja.
      const out = document.createElement('canvas');
      const scale = Math.min(1, 600 / canvas.width);
      out.width = Math.round(canvas.width * scale);
      out.height = Math.round(canvas.height * scale);
      const o = out.getContext('2d');
      o.fillStyle = '#fff';
      o.fillRect(0, 0, out.width, out.height);
      o.drawImage(canvas, 0, 0, out.width, out.height);
      let url = out.toDataURL('image/png');
      if (url.length > 45000) url = out.toDataURL('image/jpeg', 0.6);
      return url;
    }
  };
}

// ---------------------------------------------------------------- mis partes

let myFilter = 'por_firmar';

export async function viewMyParts() {
  const $v = $view();
  const since = (() => { const d = new Date(); d.setDate(d.getDate() - 60); return d.toLocaleDateString('sv-SE'); })();
  const render = (loading) => {
    const queued = store.queue();
    const queuedIds = new Set(queued.map((q) => q.id));
    const all = [
      ...queued.map((q) => ({ ...q, materialesLista: q.materiales, _local: true })),
      ...store.entries().filter((e) => !queuedIds.has(e.id))
    ].sort((a, b) => (b.fecha + (b.numero || '')).localeCompare(a.fecha + (a.numero || '')));
    all.forEach((e) => entryCache.set(e.id, { ...(entryCache.get(e.id) || {}), ...e }));
    const groupOf = (e) => (e.estado === 'facturado' ? 'hecho' : e.estado || 'por_firmar');
    const counts = { por_hacer: 0, por_firmar: 0, hecho: 0 };
    all.forEach((e) => { counts[groupOf(e)] = (counts[groupOf(e)] || 0) + 1; });
    const list = all.filter((e) => groupOf(e) === myFilter);
    const ws = weekStart();
    const weekTotal = all.filter((e) => e.fecha >= ws && e.estado !== 'por_hacer').reduce((s, e) => s + Number(e.horas || 0), 0);
    const cfg = store.config();
    $v.innerHTML = `
      <section class="card">
        <div class="row between">
          <h1>Mis partes</h1>
          <strong class="total">Esta semana: ${fmtHours(weekTotal)}</strong>
        </div>
        <div class="seg">
          ${[['por_hacer', 'Por hacer'], ['por_firmar', 'Por firmar'], ['hecho', 'Hechos']].map(([k, l]) => `<button type="button" data-f="${k}" class="${k === myFilter ? 'on' : ''}">${l} <span class="count">${counts[k] || 0}</span></button>`).join('')}
        </div>
        ${loading ? '<p class="muted">Actualizando…</p>' : ''}
        ${list.length ? '' : '<p class="muted">No hay partes aquí.</p>'}
        <ul class="entries">
          ${list.map((e) => `
            <li>
              <a href="#/${e.estado === 'por_hacer' ? 'editar' : 'parte'}/${encodeURIComponent(e.id)}">
                <div class="row between">
                  <strong>${e.numero ? 'Nº ' + esc(e.numero) + ' · ' : ''}${esc(fmtDate(e.fecha))} · ${fmtHours(e.horas || 0)}</strong>
                  ${e._error ? `<span class="tag error">Error: ${esc(e._error)}</span>` : e._local ? '<span class="tag warn">Sin enviar</span>' : (ESTADO_TAG[e.estado] || '')}
                </div>
                <div>${esc(e.cliente || '')} <span class="muted">(${esc(e.tipo || '')})</span> · <strong>${eur(partTotals(e, cfg).total)}</strong></div>
                <div class="muted">${esc(e.direccion || '')}</div>
              </a>
            </li>`).join('')}
        </ul>
      </section>`;
    $v.querySelectorAll('[data-f]').forEach((b) => { b.onclick = () => { myFilter = b.dataset.f; render(false); }; });
  };
  render(true);
  await flushQueue();
  afterSync();
  try { await fetchMyEntries(since); } catch (err) { if (err.code !== 'offline') toast(err.message, 'error'); }
  if (location.hash.startsWith('#/partes')) render(false);
}
