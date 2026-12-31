// Partes de trabajo: formulario, documento para firmar y lista del técnico.
import { call, store, queueEntry, flushQueue, fetchMyEntries, deleteEntry, fetchConfig } from './api.js';
import { esc, today, uuid, fmtHours, fmtDate, toast, weekStart, entryCache, eur, ESTADO_TAG, partTotals } from './ui.js';
import { downloadPartPdf } from './parte-pdf.js';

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
  let materiales = (editing ? (editing.materialesLista || editing.materiales || []) : []).map((m) => ({ ...m }));
  if (!Array.isArray(materiales)) materiales = [];

  const tipos = !e.tipo || cfg.workTypes.includes(e.tipo) ? cfg.workTypes : [...cfg.workTypes, e.tipo];
  const despOpts = [['', 'No'], ...Object.entries(cfg.desplazamientos).map(([k, d]) => [k, `${d.label.replace(/^Menos de /i, '< ').replace(/^Más de /i, '> ')} · ${Number(d.precio)} €`])];
  const seg = (name, opts) => `<div class="segc" role="radiogroup">${opts.map(([v, l]) => `<label><input type="radio" name="${name}" value="${esc(v)}"><span>${esc(l)}</span></label>`).join('')}</div>`;
  $v.innerHTML = `
    <form id="entry-form" novalidate>
      <div class="page-head">
        <h1>${editing ? (editing.asignadoPor && editing.estado === 'por_hacer' ? 'Rellenar trabajo' : 'Editar parte') : 'Nuevo parte'}</h1>
        ${editing && editing.numero ? `<span class="muted num">Nº ${esc(editing.numero)}</span>` : ''}
      </div>
      ${editing && editing.trabajador && editing.trabajadorId !== store.session().user.id ? `<p class="muted">Parte de <strong>${esc(editing.trabajador)}</strong></p>` : ''}
      ${editing && editing.asignadoPor ? `<div class="g">
        <div class="r"><span class="rl">${editing.presupuestoNumero ? `Orden · <strong>REF PPTO ${esc(editing.presupuestoNumero)}</strong>` : editing.clase === 'sat' ? 'Orden SAT' : 'Trabajo asignado'}</span><span class="muted">${esc(fmtDate(editing.fecha))}</span></div>
        ${editing.telefono ? `<a class="r" href="tel:${esc(String(editing.telefono).replace(/[^\d+]/g, ''))}"><span class="rl">Llamar al cliente</span><span class="num">${esc(editing.telefono)}</span></a>` : ''}
      </div>` : ''}
      ${editing && editing.estado === 'hecho' ? '<p class="error">Este parte ya está firmado. Si lo cambias, el cliente tendrá que volver a firmarlo.</p>' : ''}

      <div class="gt">Cliente</div>
      <div class="g">
        <div class="r combo"><span class="rl">Cliente</span>
          <input name="cliente" class="rc" autocomplete="off" autocapitalize="words" spellcheck="false" placeholder="Buscar o escribir" aria-label="Cliente" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="cli-list">
          <button type="button" class="clear" id="cli-clear" aria-label="Quitar cliente" hidden>×</button>
        </div>
        <ul class="picklist" id="cli-list" role="listbox" hidden></ul>
        <div class="r help"><small id="cli-hint" class="muted"></small></div>
        <div class="r"><input name="direccion" class="grow-in" autocomplete="off" placeholder="Dirección" aria-label="Dirección"><button type="button" class="link" id="gps"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-7-6.1-7-11.5A7 7 0 0 1 19 9.5C19 14.9 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/></svg>Ubicación</button></div>
        <div class="r help"><small id="gps-status" class="muted"></small></div>
        <label class="r"><span class="rl">Fecha</span><input type="date" name="fecha" class="rc" required></label>
      </div>

      <div class="gt">Trabajo</div>
      <div class="g">
        <div class="r">${seg('tipo', tipos.map((t) => [t, t]))}</div>
        <div class="r full"><textarea name="descripcion" rows="3" placeholder="Descripción: qué se ha hecho" aria-label="Descripción del trabajo"></textarea></div>
      </div>

      <div class="gt">Tiempo y desplazamiento</div>
      <div class="g">
        <div class="r"><span class="rl">Horas <span class="muted">· ${eur(partTotals(e, cfg).precioHora)}/h</span></span>
          <span class="stepper"><button type="button" data-step="-0.25" aria-label="Menos">−</button><input type="number" name="horas" min="0" max="24" step="0.25" inputmode="decimal" placeholder="0" aria-label="Horas trabajadas"><button type="button" data-step="0.25" aria-label="Más">+</button></span>
        </div>
        <div class="r"><span class="rl">Desplazamiento</span></div>
        <div class="r help">${seg('desplazamiento', despOpts)}</div>
        <div class="r" id="ndesp-row" hidden><span class="rl">Nº de desplazamientos</span>
          <span class="stepper"><button type="button" data-dstep="-1" aria-label="Menos">−</button><input type="number" name="desplazamientos" min="1" max="99" step="1" inputmode="numeric" value="1" aria-label="Número de desplazamientos"><button type="button" data-dstep="1" aria-label="Más">+</button></span>
        </div>
      </div>

      <div class="gt"><span>Materiales</span><span class="num" id="mat-sum"></span></div>
      <div class="g">
        <table class="table mat"><tbody id="mat-rows"></tbody></table>
        <button type="button" class="rowbtn" id="add-mat">+ Añadir material</button>
      </div>

      <div class="gt">Notas</div>
      <div class="g"><div class="r full"><textarea name="notas" rows="2" placeholder="Notas para el cliente (opcional)" aria-label="Notas"></textarea></div></div>

      <div class="gt">Importe</div>
      <div class="g" id="totals"></div>

      <p class="error" id="form-error" hidden></p>
      <div class="g">
        <button type="button" class="rowbtn" id="draft">Guardar como borrador</button>
        ${editing ? '<button type="button" class="rowbtn" id="cancel">Cancelar cambios</button>' : ''}
        ${editing && editing.estado !== 'hecho' && (!editing.asignadoPor || isAdmin) ? '<button type="button" class="rowbtn danger" id="delete">Borrar parte</button>' : ''}
      </div>

      <div class="actionbar">
        <div class="tot">Total sin IVA<b id="grand"></b></div>
        <button type="submit" class="primary">Guardar parte</button>
      </div>
    </form>`;

  const f = $v.querySelector('#entry-form');
  const fields = f.elements;
  fields.tipo.value = e.tipo || cfg.workTypes[0];
  fields.desplazamiento.value = e.desplazamiento || '';
  fields.desplazamientos.value = Number(e.desplazamientos) > 0 ? Number(e.desplazamientos) : 1;
  for (const k of ['fecha', 'horas', 'tipo', 'direccion', 'descripcion', 'notas', 'desplazamiento']) {
    if (e[k] != null && e[k] !== '' && !(k === 'horas' && !Number(e[k]))) fields[k].value = e[k];
  }
  let autoAddr = false;
  let coords = editing && editing.lat != null && editing.lat !== '' ? { lat: editing.lat, lng: editing.lng } : null;

  const $rows = f.querySelector('#mat-rows');
  const renderMats = () => {
    $rows.innerHTML = materiales.map((m, i) => `
      <tr data-i="${i}">
        <td><input data-k="nombre" value="${esc(m.nombre)}" placeholder="Material" aria-label="Material"></td>
        <td><input data-k="sitio" value="${esc(m.sitio)}" placeholder="Sitio de compra" aria-label="Sitio de compra"></td>
        <td><input data-k="precio" type="number" min="0" step="0.01" inputmode="decimal" value="${esc(m.precio ?? '')}" placeholder="€" aria-label="Precio en euros"></td>
        <td><button type="button" class="small" data-del aria-label="Quitar material">✕</button></td>
      </tr>`).join('') || '<tr><td colspan="4">Sin materiales</td></tr>';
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
    desplazamientos: fields.desplazamiento.value ? Math.min(99, Math.max(1, Math.round(Number(fields.desplazamientos.value) || 1))) : 0,
    materiales: materiales.filter((m) => String(m.nombre).trim() || Number(m.precio)).map((m) => ({
      nombre: String(m.nombre || '').trim(), sitio: String(m.sitio || '').trim(), precio: Number(String(m.precio).replace(',', '.')) || 0
    }))
  });
  const drawTotals = () => {
    const c = collect();
    const t = partTotals({ ...c, precioHora: e.precioHora, materialesLista: c.materiales }, cfg);
    f.querySelector('#totals').innerHTML = `
      <div class="r"><span class="rl">Materiales</span><span class="amt">${eur(t.importeMateriales)}</span></div>
      <div class="r"><span class="rl">Horas <span class="muted">${String(c.horas).replace('.', ',')} × ${eur(t.precioHora)}</span></span><span class="amt">${eur(t.importeHoras)}</span></div>
      <div class="r"><span class="rl">Desplazamiento${t.numDesplazamientos ? ` <span class="muted">${t.numDesplazamientos} × ${eur(t.precioDesplazamiento)}</span>` : ''}</span><span class="amt">${eur(t.importeDesplazamiento)}</span></div>
      <div class="r total"><span class="rl">Total <span class="muted">sin IVA</span></span><span class="amt">${eur(t.total)}</span></div>`;
    f.querySelector('#grand').textContent = eur(t.total);
    f.querySelector('#ndesp-row').hidden = !c.desplazamiento;
    f.querySelector('#mat-sum').textContent = t.importeMateriales ? eur(t.importeMateriales) : '';
  };
  fields.horas.oninput = drawTotals;
  f.addEventListener('change', drawTotals);
  f.querySelectorAll('[data-step]').forEach((b) => {
    b.onclick = () => {
      const cur = Number(String(fields.horas.value).replace(',', '.')) || 0;
      fields.horas.value = Math.min(24, Math.max(0, cur + Number(b.dataset.step)));
      drawTotals();
    };
  });
  f.querySelectorAll('[data-dstep]').forEach((b) => {
    b.onclick = () => {
      const cur = Math.round(Number(fields.desplazamientos.value) || 1);
      fields.desplazamientos.value = Math.min(99, Math.max(1, cur + Number(b.dataset.dstep)));
      drawTotals();
    };
  });
  fields.desplazamientos.oninput = drawTotals;
  renderMats();
  drawTotals();

  // Cliente: buscador sobre las fichas de clientes (y los trabajos antiguos).
  // Si no se elige ninguno de la lista, se guarda el nombre escrito como cliente nuevo.
  const norm = (x) => String(x || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  const options = () => {
    const c = store.config();
    return [
      ...(c.clients || []).map((x) => ({ kind: 'cliente', id: x.id, nombre: x.nombre, sub: x.direccion || x.telefono || '', direccion: x.direccion })),
      ...(c.jobs || []).map((j) => ({ kind: 'trabajo', id: j.id, nombre: j.cliente || j.nombre, sub: [j.nombre, j.direccion].filter(Boolean).join(' · '), direccion: j.direccion }))
    ];
  };
  let picked = e.trabajoId ? { kind: 'trabajo', id: e.trabajoId } : e.clienteId ? { kind: 'cliente', id: e.clienteId } : null;
  const $cli = fields.cliente;
  const $list = f.querySelector('#cli-list');
  const $hint = f.querySelector('#cli-hint');
  const $clear = f.querySelector('#cli-clear');
  $cli.value = e.cliente || (picked ? (options().find((o) => o.kind === picked.kind && o.id === picked.id) || {}).nombre || '' : '');
  const showHint = () => {
    const name = $cli.value.trim();
    $clear.hidden = !name;
    $hint.textContent = picked ? '' : name ? 'Cliente nuevo: al guardar el parte se añade a la lista de clientes.' : '';
  };
  const closeList = () => { $list.hidden = true; $cli.setAttribute('aria-expanded', 'false'); };
  const choose = (o) => {
    picked = { kind: o.kind, id: o.id };
    $cli.value = o.nombre;
    if (o.direccion && (!fields.direccion.value || autoAddr)) { fields.direccion.value = o.direccion; autoAddr = false; }
    closeList();
    showHint();
  };
  let shown = [];
  const renderList = () => {
    const q = norm($cli.value);
    const all = options();
    shown = (q ? all.filter((o) => norm(o.nombre + ' ' + o.sub).includes(q)) : all).slice(0, 8);
    $list.innerHTML = shown.length
      ? shown.map((o, i) => `<li role="option" data-i="${i}"><span class="clip">${esc(o.nombre)}</span>${o.sub ? `<small class="muted clip">${esc(o.sub)}</small>` : ''}</li>`).join('')
      : `<li class="none muted">${all.length ? 'Ningún cliente coincide. Al guardar el parte se crea como cliente nuevo.' : 'Aún no hay clientes en la lista. Escribe el nombre y se creará al guardar.'}</li>`;
    $list.hidden = false;
    $cli.setAttribute('aria-expanded', 'true');
  };
  $list.onmousedown = (ev) => ev.preventDefault(); // que el campo no pierda el foco antes del clic
  $list.onclick = (ev) => {
    const li = ev.target.closest('li[data-i]');
    if (li) choose(shown[Number(li.dataset.i)]);
  };
  $cli.onfocus = renderList;
  $cli.oninput = () => { picked = null; renderList(); showHint(); };
  $cli.onkeydown = (ev) => {
    if (ev.key === 'Escape') closeList();
    if (ev.key === 'Enter') { ev.preventDefault(); if (!$list.hidden && shown.length && $cli.value.trim()) choose(shown[0]); else closeList(); }
  };
  $cli.onblur = () => {
    closeList();
    // Si lo escrito es exactamente el nombre de un cliente de la lista, se enlaza con él.
    if (!picked && $cli.value.trim()) {
      const same = options().filter((o) => norm(o.nombre) === norm($cli.value));
      if (same.length === 1) choose(same[0]);
    }
    showHint();
  };
  $clear.onclick = () => { picked = null; $cli.value = ''; showHint(); $cli.focus(); };
  showHint();
  // Trae la lista de clientes al día por si la oficina ha añadido alguno.
  fetchConfig().then(() => { if (document.activeElement === $cli) renderList(); }).catch(() => {});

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
    const c = collect();
    const problems = [];
    const nombreCliente = fields.cliente.value.trim();
    if (!nombreCliente) problems.push('elige o escribe el cliente');
    if (!fields.fecha.value) problems.push('pon la fecha');
    if (estado === 'por_firmar' && !(c.horas > 0 && c.horas <= 24)) problems.push('pon las horas trabajadas');
    if (problems.length) { $err.textContent = 'Falta: ' + problems.join(', ') + '.'; $err.hidden = false; return; }
    const entry = {
      id: e.id, estado,
      trabajoId: picked && picked.kind === 'trabajo' ? picked.id : '',
      clienteId: picked && picked.kind === 'cliente' ? picked.id : '',
      cliente: nombreCliente,
      fecha: fields.fecha.value, horas: c.horas, tipo: fields.tipo.value,
      direccion: fields.direccion.value.trim(), lat: coords ? coords.lat : null, lng: coords ? coords.lng : null,
      descripcion: fields.descripcion.value.trim(), materiales: c.materiales, desplazamiento: c.desplazamiento, desplazamientos: c.desplazamientos,
      notas: fields.notas.value.trim(),
      numero: editing ? editing.numero : '', trabajador: editing ? editing.trabajador : store.session().user.nombre,
      trabajadorId: editing ? editing.trabajadorId : store.session().user.id
    };
    f.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    const r = await saveLocal(entry);
    if (!r.ok) {
      toast(r.error, 'error');
      f.querySelectorAll('button').forEach((b) => { b.disabled = false; });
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

  const tipos = cfg.workTypes.includes(e.tipo) || !e.tipo ? cfg.workTypes : [...cfg.workTypes, e.tipo];
  $v.innerHTML = `
    <article class="parte">
      <div class="page-head"><h1>Parte Nº ${esc(e.numero || '—')}</h1>${queued ? '<span class="tag warn">Sin enviar</span>' : (ESTADO_TAG[e.estado] || '')}</div>
      <div class="g">
        <div class="r"><span class="rl">Fecha</span><span>${esc(fmtDate(e.fecha))}</span></div>
        <div class="r"><span class="rl">Hecho por</span><span>${esc(e.trabajador || store.session().user.nombre)}</span></div>
        <div class="r"><span class="rl">Cliente</span><strong>${esc(e.cliente || '')}</strong></div>
        <div class="r"><span class="rl">Dirección</span><span class="muted" style="text-align:right">${esc(e.direccion || '—')}</span></div>
        <div class="r"><span class="rl">Tipo</span><span class="chks">${tipos.map((tp) => `<span class="chk ${tp === e.tipo ? 'on' : ''}">${tp === e.tipo ? '☑' : '☐'} ${esc(tp)}</span>`).join('')}</span></div>
      </div>

      <div class="gt">Descripción del trabajo</div>
      <div class="g"><div class="r full pre">${esc(e.descripcion || '') || '<span class="muted">Sin descripción</span>'}</div></div>

      <div class="gt">Importe</div>
      <div class="g">
        ${t.materiales.map((m) => `<div class="r"><span class="rl">${esc(m.nombre)}${m.sitio ? `<span class="sub2">${esc(m.sitio)}</span>` : ''}</span><span class="amt">${eur(m.precio)}</span></div>`).join('') || '<div class="r"><span class="rl muted">Sin materiales</span><span class="amt">0,00 €</span></div>'}
        <div class="r"><span class="rl">Horas trabajadas <span class="muted">${String(e.horas || 0).replace('.', ',')} h × ${eur(t.precioHora)}</span></span><span class="amt">${eur(t.importeHoras)}</span></div>
        <div class="r"><span class="rl">Desplazamiento <span class="muted">${desp ? esc(desp.label.toLowerCase()) + (t.numDesplazamientos > 1 ? ` · ${t.numDesplazamientos} × ${eur(t.precioDesplazamiento)}` : '') : 'no'}</span></span><span class="amt">${eur(t.importeDesplazamiento)}</span></div>
        <div class="r total"><span class="rl">Total <span class="muted">sin IVA</span></span><span class="amt">${eur(t.total)}</span></div>
      </div>

      ${e.notas ? `<div class="gt">Notas</div><div class="g"><div class="r full pre">${esc(e.notas)}</div></div>` : ''}

      <div class="gt">Firma del cliente</div>
      <div class="g">
        ${signed ? `<div id="firma-img" class="sig"><div class="skel" style="width:60%"><i></i></div></div><div class="r"><span class="rl muted">${esc(e.firmante || 'Firmado')}${e.firmanteDni ? ` · DNI ${esc(e.firmanteDni)}` : ''}</span><span class="muted">${e.firmadoEn ? esc(new Date(e.firmadoEn).toLocaleString('es-ES', { dateStyle: 'short', timeStyle: 'short' })) : ''}</span></div>`
          : `<canvas id="pad" class="pad" aria-label="Firma aquí con el dedo"></canvas>
             <div class="r"><input id="firmante" class="grow-in" autocomplete="off" placeholder="Nombre de quien firma (opcional)" aria-label="Nombre de quien firma"><button type="button" class="link" id="clear">Borrar firma</button></div>
             <div class="r"><input id="firmante-dni" class="grow-in" autocomplete="off" autocapitalize="characters" maxlength="20" placeholder="DNI de quien firma (opcional)" aria-label="DNI de quien firma"></div>`}
      </div>

      <div class="g">
        ${!signed ? '<button type="button" class="rowbtn" id="edit">Editar parte</button>' : ''}
        ${isAdmin && !queued && (e.estado === 'hecho' || e.estado === 'por_firmar') ? (e.presupuestoId
          ? `<a class="rowbtn" href="#/presupuesto/${encodeURIComponent(e.presupuestoId)}">Se factura con el presupuesto ${esc(e.presupuestoNumero || '')} ›</a>`
          : `<a class="rowbtn" href="#/factura/nueva/partes/${encodeURIComponent(e.id)}">Facturar este parte${signed ? '' : ' (sin firma)'} ›</a>`) : ''}
        ${signed && isAdmin && e.estado === 'hecho' ? '<button type="button" class="rowbtn danger" id="reopen">Reabrir y quitar la firma</button>' : ''}
        <button type="button" class="rowbtn" id="pdf">Descargar PDF${signed ? '' : ' (sin firma)'}</button>
        <button type="button" class="rowbtn" id="back">Volver</button>
      </div>

      ${!signed ? `<div class="actionbar"><div class="tot">Total sin IVA<b>${eur(t.total)}</b></div><button type="button" class="primary" id="sign">Firmar parte</button></div>` : ''}
    </article>`;

  $v.querySelector('#back').onclick = () => { if (history.length > 1) history.back(); else location.hash = '#/partes'; };
  $v.querySelector('#pdf').onclick = async (ev) => {
    const btn = ev.currentTarget;
    const label = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Generando…';
    try { await downloadPartPdf(findEntry(id) || e); } catch (err) { toast(err.message, 'error'); }
    btn.disabled = false;
    btn.textContent = label;
  };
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
    const entry = { ...stripLocal(e), estado: 'hecho', firma, firmante: $v.querySelector('#firmante').value.trim(), firmanteDni: $v.querySelector('#firmante-dni').value.trim().toUpperCase(), materiales: t.materiales };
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
      <div class="page-head"><h1>Mis partes</h1><span class="muted">Esta semana · <strong class="num" style="color:var(--text)">${fmtHours(weekTotal)}</strong></span></div>
      <div class="seg">
        ${[['por_hacer', 'Por hacer'], ['por_firmar', 'Por firmar'], ['hecho', 'Hechos']].map(([k, l]) => `<button type="button" data-f="${k}" class="${k === myFilter ? 'on' : ''}">${l}<span class="count">${counts[k] || 0}</span></button>`).join('')}
      </div>
      <div class="g">
        ${list.length ? `<ul class="entries">
          ${list.map((e) => `
            <li>
              <a href="#/${e.estado === 'por_hacer' ? 'editar' : 'parte'}/${encodeURIComponent(e.id)}">
                <div class="l1"><strong class="num">${e.numero ? esc(e.numero) : '—'}</strong><span class="clip">${esc(e.cliente || 'Sin cliente')}</span><span class="amt">${eur(partTotals(e, cfg).total)}</span></div>
                <div class="l2"><span>${esc(fmtDate(e.fecha))} · ${fmtHours(e.horas || 0)} · ${esc(e.tipo || '')}</span>
                  ${e._error ? `<span class="tag error">Error: ${esc(e._error)}</span>` : e._local ? '<span class="tag warn">Sin enviar</span>' : (ESTADO_TAG[e.estado] || '')}</div>
              </a>
            </li>`).join('')}
        </ul>` : loading ? '<div class="skel"><i></i><i></i><i></i></div>'
          : `<div class="empty"><p>${{ por_hacer: 'No tienes borradores.', por_firmar: 'No hay partes esperando firma.', hecho: 'Aún no hay partes firmados.' }[myFilter]}</p><a href="#/nuevo">Nuevo parte</a></div>`}
      </div>`;
    $v.querySelectorAll('[data-f]').forEach((b) => { b.onclick = () => { myFilter = b.dataset.f; render(false); }; });
  };
  render(true);
  await flushQueue();
  afterSync();
  try { await fetchMyEntries(since); } catch (err) { if (err.code !== 'offline') toast(err.message, 'error'); }
  if (location.hash.startsWith('#/partes')) render(false);
}
