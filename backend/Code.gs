/**
 * Partio: backend en Google Apps Script.
 *
 * Guarda los datos en una hoja de Google Sheets del Drive de la empresa y
 * (a partir del hito 3) habla con Holded. La web de GitHub Pages le envía
 * peticiones POST con un cuerpo JSON: { action, token?, ...datos }.
 *
 * Instalación: ver backend/README.md.
 */

var SHEETS = {
  workers: { name: 'Trabajadores', cols: ['id', 'nombre', 'rol', 'pinHash', 'salt', 'activo', 'creado'] },
  jobs: {
    name: 'Trabajos',
    cols: ['id', 'nombre', 'cliente', 'direccion', 'holdedContactId', 'holdedEstimateId', 'estado', 'creado',
      'presupuesto', 'holdedInvoiceId', 'factura']
  },
  entries: {
    name: 'Visitas',
    cols: ['id', 'trabajadorId', 'trabajador', 'trabajoId', 'trabajo', 'cliente', 'fecha', 'inicio', 'fin',
      'horas', 'tipo', 'direccion', 'lat', 'lng', 'descripcion', 'materiales', 'notas', 'estado',
      'facturaHolded', 'creado', 'modificado']
  }
};

var TOKEN_DAYS = 120;
var MAX_PIN_FAILS = 5;
var LOCK_MINUTES = 15;
var WORK_TYPES = ['Mantenimiento', 'Reparación', 'Revisión', 'Instalación', 'Otro'];

/* ------------------------------------------------------------------ */
/* Instalación                                                         */
/* ------------------------------------------------------------------ */

/**
 * Ejecutar UNA vez desde el editor de Apps Script.
 * Crea la hoja "Partio datos" con sus pestañas, el secreto para firmar
 * sesiones y el primer usuario administrador.
 */
function setup() {
  var props = PropertiesService.getScriptProperties();
  var ss;
  var id = props.getProperty('SPREADSHEET_ID');
  if (id) {
    ss = SpreadsheetApp.openById(id);
  } else {
    ss = SpreadsheetApp.create('Partio datos');
    props.setProperty('SPREADSHEET_ID', ss.getId());
  }
  Object.keys(SHEETS).forEach(function (k) {
    var def = SHEETS[k];
    var sh = ss.getSheetByName(def.name) || ss.insertSheet(def.name);
    sh.getRange(1, 1, 1, def.cols.length).setValues([def.cols]).setFontWeight('bold');
    sh.setFrozenRows(1);
  });
  var blank = ss.getSheetByName('Hoja 1') || ss.getSheetByName('Sheet1');
  if (blank && ss.getSheets().length > 1) ss.deleteSheet(blank);

  if (!props.getProperty('TOKEN_SECRET')) {
    props.setProperty('TOKEN_SECRET', Utilities.getUuid() + Utilities.getUuid());
  }
  if (readAll_('workers').length === 0) {
    addWorker_('Administrador', 'admin', '1234');
    Logger.log('Creado el usuario "Administrador" con PIN 1234. Cámbialo al entrar.');
  }
  Logger.log('Hoja de datos: ' + ss.getUrl());
}

/* ------------------------------------------------------------------ */
/* Entrada HTTP                                                        */
/* ------------------------------------------------------------------ */

function doGet() {
  return json_({ ok: true, app: 'partio' });
}

function doPost(e) {
  var req;
  try {
    req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (err) {
    return json_({ ok: false, error: 'Petición no válida' });
  }
  try {
    var handler = ACTIONS[req.action];
    if (!handler) throw new AppError('Acción desconocida');
    var user = null;
    if (!handler.public) {
      user = verifyToken_(req.token);
      if (handler.admin && user.rol !== 'admin') throw new AppError('Solo para administradores');
    }
    return json_({ ok: true, data: handler.fn(req, user) });
  } catch (err) {
    if (err instanceof AppError) return json_({ ok: false, error: err.message, code: err.code });
    console.error(err && err.stack || err);
    return json_({ ok: false, error: 'Error del servidor' });
  }
}

function AppError(message, code) {
  this.message = message;
  this.code = code || 'error';
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/* ------------------------------------------------------------------ */
/* Acciones                                                            */
/* ------------------------------------------------------------------ */

var ACTIONS = {
  workers: { public: true, fn: function () {
    return readAll_('workers')
      .filter(function (w) { return isTrue_(w.activo); })
      .map(function (w) { return { id: w.id, nombre: w.nombre }; });
  } },

  login: { public: true, fn: function (req) {
    var w = findById_('workers', req.workerId);
    if (!w || !isTrue_(w.activo)) throw new AppError('Usuario no encontrado');
    var cache = CacheService.getScriptCache();
    var key = 'fails_' + w.id;
    var fails = Number(cache.get(key) || 0);
    if (fails >= MAX_PIN_FAILS) {
      throw new AppError('Demasiados intentos. Espera ' + LOCK_MINUTES + ' minutos.', 'locked');
    }
    if (hashPin_(String(req.pin || ''), w.salt) !== w.pinHash) {
      cache.put(key, String(fails + 1), LOCK_MINUTES * 60);
      throw new AppError('PIN incorrecto', 'bad_pin');
    }
    cache.remove(key);
    return { token: makeToken_(w), user: { id: w.id, nombre: w.nombre, rol: w.rol } };
  } },

  me: { fn: function (req, user) { return user; } },

  config: { fn: function () {
    return { jobs: activeJobs_(), workTypes: WORK_TYPES };
  } },

  saveEntry: { fn: function (req, user) {
    var e = req.entry || {};
    if (!e.id) throw new AppError('Falta el identificador de la visita');
    if (!e.fecha) throw new AppError('Falta la fecha');
    var horas = Number(e.horas);
    if (!(horas > 0 && horas <= 24)) throw new AppError('Horas no válidas');

    return withLock_(function () {
      var existing = findRow_('entries', e.id);
      if (existing) {
        var old = existing.obj;
        if (old.trabajadorId !== user.id && user.rol !== 'admin') throw new AppError('No es tu visita');
        if (old.estado !== 'pendiente' && user.rol !== 'admin') {
          throw new AppError('Esta visita ya está aprobada y no se puede cambiar');
        }
      }
      var job = e.trabajoId ? findById_('jobs', e.trabajoId) : null;
      var now = new Date().toISOString();
      var row = {
        id: e.id,
        trabajadorId: existing ? existing.obj.trabajadorId : user.id,
        trabajador: existing ? existing.obj.trabajador : user.nombre,
        trabajoId: job ? job.id : '',
        trabajo: job ? job.nombre : '',
        cliente: job ? job.cliente : String(e.cliente || ''),
        fecha: String(e.fecha),
        inicio: String(e.inicio || ''),
        fin: String(e.fin || ''),
        horas: Math.round(horas * 100) / 100,
        tipo: String(e.tipo || ''),
        direccion: String(e.direccion || ''),
        lat: e.lat == null ? '' : e.lat,
        lng: e.lng == null ? '' : e.lng,
        descripcion: String(e.descripcion || ''),
        materiales: String(e.materiales || ''),
        notas: String(e.notas || ''),
        estado: existing ? existing.obj.estado : 'pendiente',
        facturaHolded: existing ? existing.obj.facturaHolded : '',
        creado: existing ? existing.obj.creado : now,
        modificado: now
      };
      if (existing) writeRow_('entries', existing.row, row);
      else appendRow_('entries', row);
      return cleanEntry_(row);
    });
  } },

  deleteEntry: { fn: function (req, user) {
    return withLock_(function () {
      var found = findRow_('entries', req.id);
      if (!found) return { deleted: false };
      var e = found.obj;
      if (e.trabajadorId !== user.id && user.rol !== 'admin') throw new AppError('No es tu visita');
      if (e.estado !== 'pendiente') throw new AppError('Solo se pueden borrar visitas pendientes');
      sheet_('entries').deleteRow(found.row);
      return { deleted: true };
    });
  } },

  myEntries: { fn: function (req, user) {
    var since = req.since || '';
    return readAll_('entries')
      .filter(function (e) { return e.trabajadorId === user.id && (!since || dateStr_(e.fecha) >= since); })
      .map(cleanEntry_)
      .sort(function (a, b) { return (b.fecha + b.inicio).localeCompare(a.fecha + a.inicio); });
  } },

  changePin: { fn: function (req, user) {
    var pin = String(req.newPin || '');
    if (!/^\d{4,6}$/.test(pin)) throw new AppError('El PIN debe tener de 4 a 6 cifras');
    return withLock_(function () {
      var found = findRow_('workers', user.id);
      var w = found.obj;
      if (hashPin_(String(req.oldPin || ''), w.salt) !== w.pinHash) throw new AppError('PIN actual incorrecto');
      w.salt = Utilities.getUuid();
      w.pinHash = hashPin_(pin, w.salt);
      writeRow_('workers', found.row, w);
      return { changed: true };
    });
  } },

  /* --- Administración ---------------------------------------------- */

  listWorkers: { admin: true, fn: function () {
    return readAll_('workers').map(function (w) {
      return { id: w.id, nombre: w.nombre, rol: w.rol, activo: isTrue_(w.activo) };
    });
  } },

  saveWorker: { admin: true, fn: function (req) {
    var w = req.worker || {};
    var nombre = String(w.nombre || '').trim();
    if (!nombre) throw new AppError('Falta el nombre');
    var rol = w.rol === 'admin' ? 'admin' : 'trabajador';
    if (w.pin && !/^\d{4,6}$/.test(String(w.pin))) throw new AppError('El PIN debe tener de 4 a 6 cifras');
    return withLock_(function () {
      if (!w.id) {
        if (!w.pin) throw new AppError('Falta el PIN');
        return addWorker_(nombre, rol, String(w.pin));
      }
      var found = findRow_('workers', w.id);
      if (!found) throw new AppError('Usuario no encontrado');
      var o = found.obj;
      o.nombre = nombre;
      o.rol = rol;
      o.activo = w.activo === false ? 'FALSE' : 'TRUE';
      if (w.pin) {
        o.salt = Utilities.getUuid();
        o.pinHash = hashPin_(String(w.pin), o.salt);
      }
      writeRow_('workers', found.row, o);
      return { id: o.id, nombre: o.nombre, rol: o.rol, activo: isTrue_(o.activo) };
    });
  } },

  saveJob: { admin: true, fn: function (req) {
    var j = req.job || {};
    var nombre = String(j.nombre || '').trim();
    if (!nombre) throw new AppError('Falta el nombre del trabajo');
    return withLock_(function () {
      var found = j.id ? findRow_('jobs', j.id) : null;
      var row = {
        id: found ? found.obj.id : Utilities.getUuid(),
        nombre: nombre,
        cliente: String(j.cliente || ''),
        direccion: String(j.direccion || ''),
        holdedContactId: String(j.holdedContactId || (found ? found.obj.holdedContactId : '')),
        holdedEstimateId: String(j.holdedEstimateId || (found ? found.obj.holdedEstimateId : '')),
        estado: j.estado === 'cerrado' ? 'cerrado' : 'abierto',
        creado: found ? found.obj.creado : new Date().toISOString(),
        presupuesto: String(j.presupuesto || (found ? found.obj.presupuesto : '')),
        holdedInvoiceId: found ? found.obj.holdedInvoiceId : '',
        factura: found ? found.obj.factura : ''
      };
      if (found) writeRow_('jobs', found.row, row);
      else appendRow_('jobs', row);
      return row;
    });
  } },

  sheetUrl: { admin: true, fn: function () { return { url: spreadsheet_().getUrl() }; } },

  /* --- Revisión ------------------------------------------------------ */

  listEntries: { admin: true, fn: function (req) {
    var f = req.filter || {};
    return readAll_('entries')
      .map(cleanEntry_)
      .filter(function (e) {
        return (!f.estado || e.estado === f.estado) &&
          (!f.trabajadorId || e.trabajadorId === f.trabajadorId) &&
          (!f.trabajoId || e.trabajoId === f.trabajoId) &&
          (!f.desde || e.fecha >= f.desde) &&
          (!f.hasta || e.fecha <= f.hasta);
      })
      .sort(function (a, b) { return (b.fecha + b.inicio).localeCompare(a.fecha + a.inicio); });
  } },

  setEntriesStatus: { admin: true, fn: function (req) {
    var estado = req.estado;
    if (estado !== 'aprobada' && estado !== 'pendiente') throw new AppError('Estado no válido');
    var ids = {};
    (req.ids || []).forEach(function (id) { ids[id] = true; });
    return withLock_(function () {
      var sh = sheet_('entries');
      var cols = SHEETS.entries.cols;
      var last = sh.getLastRow();
      if (last < 2) return { changed: 0 };
      var range = sh.getRange(2, 1, last - 1, cols.length);
      var values = range.getValues();
      var iEstado = cols.indexOf('estado');
      var iMod = cols.indexOf('modificado');
      var now = new Date().toISOString();
      var changed = 0;
      values.forEach(function (r) {
        if (ids[r[0]] && r[iEstado] !== 'facturada' && r[iEstado] !== estado) {
          r[iEstado] = estado;
          r[iMod] = now;
          changed++;
        }
      });
      if (changed) range.setNumberFormat('@').setValues(values);
      return { changed: changed };
    });
  } },

  /* --- Holded -------------------------------------------------------- */

  holdedStatus: { admin: true, fn: function () {
    var key = holdedKey_();
    if (!key) return { configured: false };
    try {
      holded_('get', '/estimates', { limit: 1 });
      return { configured: true, ok: true };
    } catch (err) {
      return { configured: true, ok: false, error: err.message };
    }
  } },

  setHoldedKey: { admin: true, fn: function (req) {
    var key = String(req.key || '').trim();
    var props = PropertiesService.getScriptProperties();
    if (!key) {
      props.deleteProperty('HOLDED_API_KEY');
      return { configured: false };
    }
    props.setProperty('HOLDED_API_KEY', key);
    try {
      holded_('get', '/estimates', { limit: 1 });
    } catch (err) {
      props.deleteProperty('HOLDED_API_KEY');
      throw new AppError('Holded no acepta esta clave: ' + err.message);
    }
    return { configured: true, ok: true };
  } },

  holdedEstimates: { admin: true, fn: function (req) {
    var params = { limit: 50, sort: '-date' };
    if (req.status) params.status = req.status;
    var res = holded_('get', '/estimates', params);
    var used = {};
    readAll_('jobs').forEach(function (j) { if (j.holdedEstimateId) used[j.holdedEstimateId] = j.id; });
    return (res.items || []).map(function (e) {
      return {
        id: e.id, numero: e.document_number, cliente: e.contact_name, contactId: e.contact_id,
        descripcion: e.description || '', fecha: e.date, total: e.total, estado: e.status,
        trabajoId: used[e.id] || ''
      };
    });
  } },

  jobFromEstimate: { admin: true, fn: function (req) {
    var est = holded_('get', '/estimates/' + encodeURIComponent(req.estimateId));
    est = est.data || est;
    var direccion = '';
    try {
      var c = holded_('get', '/contacts/' + encodeURIComponent(est.contact_id));
      direccion = formatAddress_(c.data || c);
    } catch (err) {
      // La dirección es opcional.
    }
    return withLock_(function () {
      var existing = readAll_('jobs').filter(function (j) { return j.holdedEstimateId === est.id; })[0];
      if (existing) return existing;
      var row = {
        id: Utilities.getUuid(),
        nombre: est.description ? String(est.description).slice(0, 80) : 'Presupuesto ' + (est.document_number || ''),
        cliente: est.contact_name || '',
        direccion: direccion,
        holdedContactId: est.contact_id || '',
        holdedEstimateId: est.id,
        estado: 'abierto',
        creado: new Date().toISOString(),
        presupuesto: est.document_number || '',
        holdedInvoiceId: '',
        factura: ''
      };
      appendRow_('jobs', row);
      return row;
    });
  } },

  /* --- Facturación --------------------------------------------------- */

  billingInfo: { admin: true, fn: function (req) {
    var job = findById_('jobs', req.trabajoId);
    if (!job) throw new AppError('Trabajo no encontrado');
    var info = {
      job: job,
      lastPrice: lastPrice_(job),
      lastTravel: lastTravel_(job),
      holded: !!holdedKey_() && !!(job.holdedContactId || job.holdedEstimateId),
      invoice: null
    };
    if (info.holded && job.holdedInvoiceId) {
      try {
        var inv = getInvoice_(job.holdedInvoiceId);
        info.invoice = { id: inv.id, numero: inv.document_number || '', draft: inv.draft !== false, total: inv.total };
      } catch (err) {
        info.invoiceError = err.message;
      }
    }
    return info;
  } },

  billToHolded: { admin: true, fn: function (req) {
    var job = findById_('jobs', req.trabajoId);
    if (!job) throw new AppError('Trabajo no encontrado');
    if (!job.holdedContactId && !job.holdedEstimateId) {
      throw new AppError('Este trabajo no está ligado a un presupuesto de Holded. Usa "Exportar".');
    }
    var entries = billableEntries_(job, req.entryIds);
    var items = invoiceItems_(entries, req);
    var target = req.target === 'new' ? 'new' : 'auto';
    var invoiceId = target === 'new' ? '' : job.holdedInvoiceId;
    var inv = null;
    var created = false;

    if (invoiceId) {
      inv = getInvoice_(invoiceId);
      if (inv.draft === false) {
        throw new AppError('La factura ' + (inv.document_number || '') + ' ya está aprobada en Holded y no se puede cambiar. ' +
          'Puedes poner las horas en una factura nueva.', 'invoice_approved');
      }
    } else if (target === 'auto' && job.holdedEstimateId) {
      var conv = holded_('post', '/documents/convert', null, {
        source_type: 'estimate', source_id: job.holdedEstimateId, target_type: 'invoice', draft: true
      });
      invoiceId = (conv.data && conv.data.id) || conv.id;
      if (!invoiceId) throw new AppError('Holded no devolvió la factura creada desde el presupuesto');
      inv = getInvoice_(invoiceId);
      created = true;
    }

    var warning = '';
    if (!inv) {
      // Factura nueva solo con las horas.
      var contactId = job.holdedContactId;
      if (!contactId && job.holdedEstimateId) {
        var est = holded_('get', '/estimates/' + encodeURIComponent(job.holdedEstimateId));
        contactId = (est.data || est).contact_id;
      }
      var res = holded_('post', '/invoices', null, {
        contact_id: contactId,
        date: Utilities.formatDate(new Date(), 'Europe/Madrid', 'yyyy-MM-dd'),
        description: job.nombre,
        items: items
      });
      invoiceId = (res.data && res.data.id) || res.id;
      inv = getInvoice_(invoiceId);
      created = true;
    } else {
      // Añadir las líneas a la factura existente: Holded exige enviar la factura entera.
      var before = (inv.lines || []).length;
      var body = invoiceBody_(inv);
      body.items = body.items.concat(items);
      holded_('put', '/invoices/' + encodeURIComponent(invoiceId), null, body);
      inv = getInvoice_(invoiceId);
      if ((inv.lines || []).length !== before + items.length) {
        warning = 'Holded no muestra todas las líneas esperadas. Revisa la factura antes de aprobarla.';
      }
    }

    var label = inv.document_number || ('Borrador ' + String(invoiceId).slice(-6));
    withLock_(function () {
      markEntries_(entries.map(function (e) { return e.id; }), label);
      var found = findRow_('jobs', job.id);
      if (found && target === 'auto') {
        found.obj.holdedInvoiceId = invoiceId;
        found.obj.factura = label;
        writeRow_('jobs', found.row, found.obj);
      }
    });
    saveLastPrice_(job, req.precio, req.desplazamiento);
    return {
      invoiceId: invoiceId, numero: inv.document_number || '', created: created,
      lines: items.length, horas: sumHours_(entries), total: inv.total, warning: warning
    };
  } },

  markBilled: { admin: true, fn: function (req) {
    var factura = String(req.factura || '').trim();
    if (!factura) throw new AppError('Escribe el número de factura');
    var job = req.trabajoId ? findById_('jobs', req.trabajoId) : null;
    var entries = billableEntries_(job, req.entryIds);
    withLock_(function () { markEntries_(entries.map(function (e) { return e.id; }), factura); });
    if (job) saveLastPrice_(job, req.precio, req.desplazamiento);
    return { changed: entries.length };
  } }
};

/* ------------------------------------------------------------------ */
/* Facturación                                                         */
/* ------------------------------------------------------------------ */

function billableEntries_(job, ids) {
  var wanted = {};
  (ids || []).forEach(function (id) { wanted[id] = true; });
  var list = readAll_('entries').map(cleanEntry_).filter(function (e) { return wanted[e.id]; });
  if (!list.length) throw new AppError('No hay visitas seleccionadas');
  list.forEach(function (e) {
    if (e.estado !== 'aprobada') throw new AppError('Solo se facturan visitas aprobadas (' + e.fecha + ', ' + e.trabajador + ')');
    if (job && e.trabajoId !== job.id) throw new AppError('Hay visitas de otro trabajo en la selección');
  });
  return list.sort(function (a, b) { return (a.fecha + a.inicio).localeCompare(b.fecha + b.inicio); });
}

function fmtDateEs_(iso) {
  var p = String(iso).split('-');
  return p.length === 3 ? p[2] + '/' + p[1] + '/' + p[0] : iso;
}

function sumHours_(entries) {
  return Math.round(entries.reduce(function (s, e) { return s + Number(e.horas || 0); }, 0) * 100) / 100;
}

/** Líneas de factura a partir de las visitas. Exportado también como CSV desde la web con el mismo formato. */
function invoiceItems_(entries, req) {
  var precio = Number(req.precio);
  var prices = req.precios || {};
  var taxes = req.iva ? [String(req.iva)] : ['s_iva_21'];
  var priceOf = function (e) {
    var p = prices[e.id] != null && prices[e.id] !== '' ? Number(prices[e.id]) : precio;
    if (!(p >= 0)) throw new AppError('Falta el precio por hora');
    return p;
  };
  var lines = req.agrupar ? groupedItems_(entries, priceOf, taxes) : entries.map(function (e) {
    var desc = [e.descripcion, e.materiales ? 'Materiales: ' + e.materiales : '', e.direccion].filter(String).join('\n');
    return {
      name: (e.tipo || 'Mantenimiento') + ' ' + fmtDateEs_(e.fecha) + ' · ' + e.trabajador +
        (e.inicio && e.fin ? ' (' + e.inicio + '-' + e.fin + ')' : ''),
      type: 'service',
      description: desc,
      units: Number(e.horas),
      price: priceOf(e),
      taxes: taxes
    };
  });
  var travel = Number(req.desplazamiento);
  if (req.desplazamiento !== '' && req.desplazamiento != null && travel > 0) {
    lines.push({
      name: 'Desplazamiento',
      type: 'service',
      description: entries.map(function (e) { return fmtDateEs_(e.fecha); }).join(', '),
      units: entries.length,
      price: travel,
      taxes: taxes
    });
  }
  return lines;
}

function groupedItems_(entries, priceOf, taxes) {
  var desde = fmtDateEs_(entries[0].fecha);
  var hasta = fmtDateEs_(entries[entries.length - 1].fecha);
  return [{
    name: 'Horas de mantenimiento (' + entries.length + ' visitas, ' + (desde === hasta ? desde : desde + ' a ' + hasta) + ')',
    type: 'service',
    description: entries.map(function (e) {
      return fmtDateEs_(e.fecha) + ' · ' + e.trabajador + ' · ' + e.horas + ' h' + (e.descripcion ? ' · ' + e.descripcion : '');
    }).join('\n'),
    units: sumHours_(entries),
    price: priceOf(entries[0]),
    taxes: taxes
  }];
}

function getInvoice_(id) {
  var r = holded_('get', '/invoices/' + encodeURIComponent(id));
  return r.data && r.data.id ? r.data : r;
}

var LINE_FIELDS = ['name', 'description', 'units', 'price', 'discount', 'tags', 'product_id', 'variant_id',
  'service_id', 'sku', 'weight', 'cost_price', 'account', 'project_id', 'unit_type', 'supplied', 'retention'];
var INVOICE_FIELDS = ['contact_id', 'contact_name', 'description', 'date', 'due_date', 'notes', 'body', 'language',
  'currency', 'currency_change', 'tags', 'custom_fields', 'warehouse_id', 'discount', 'payment_method_id',
  'shipping_address'];

/** Convierte una factura leída de Holded en el cuerpo para actualizarla sin perder nada. */
function invoiceBody_(inv) {
  var body = {};
  INVOICE_FIELDS.forEach(function (k) { if (inv[k] !== undefined && inv[k] !== null) body[k] = inv[k]; });
  if (typeof body.date === 'string') body.date = body.date.slice(0, 10);
  if (typeof body.due_date === 'string') body.due_date = body.due_date.slice(0, 10);
  body.items = (inv.lines || []).map(function (l) {
    var it = {};
    LINE_FIELDS.forEach(function (k) { if (l[k] !== undefined && l[k] !== null) it[k] = l[k]; });
    if (Array.isArray(l.taxes) && l.taxes.length && typeof l.taxes[0] === 'string') it.taxes = l.taxes;
    else if (Array.isArray(l.taxes) && l.taxes.length && l.taxes[0] && l.taxes[0].key) it.taxes = l.taxes.map(function (t) { return t.key; });
    else if (l.tax != null) it.taxes = ['s_iva_' + Number(l.tax)];
    return it;
  });
  return body;
}

function markEntries_(ids, factura) {
  var want = {};
  ids.forEach(function (id) { want[id] = true; });
  var sh = sheet_('entries');
  var cols = SHEETS.entries.cols;
  var last = sh.getLastRow();
  if (last < 2) return;
  var range = sh.getRange(2, 1, last - 1, cols.length);
  var values = range.getValues();
  var iE = cols.indexOf('estado');
  var iF = cols.indexOf('facturaHolded');
  var iM = cols.indexOf('modificado');
  var now = new Date().toISOString();
  values.forEach(function (r) {
    if (want[r[0]]) { r[iE] = 'facturada'; r[iF] = factura; r[iM] = now; }
  });
  range.setNumberFormat('@').setValues(values);
}

function priceKey_(job) {
  return 'PRICE_' + (job.holdedContactId || String(job.cliente || job.id).toLowerCase()).slice(0, 200);
}

function lastPrice_(job) {
  var v = PropertiesService.getScriptProperties().getProperty(priceKey_(job));
  return v === null ? null : Number(v);
}

function saveLastPrice_(job, precio, desplazamiento) {
  var props = PropertiesService.getScriptProperties();
  if (Number(precio) >= 0 && precio !== '' && precio != null) props.setProperty(priceKey_(job), String(Number(precio)));
  if (Number(desplazamiento) >= 0 && desplazamiento !== '' && desplazamiento != null) {
    props.setProperty('TRAVEL_' + priceKey_(job).slice(6), String(Number(desplazamiento)));
  }
}

function lastTravel_(job) {
  var v = PropertiesService.getScriptProperties().getProperty('TRAVEL_' + priceKey_(job).slice(6));
  return v === null ? null : Number(v);
}

/* ------------------------------------------------------------------ */
/* Holded                                                              */
/* ------------------------------------------------------------------ */

var HOLDED_BASE = 'https://api.holded.com/api/v2';

function holdedKey_() {
  return PropertiesService.getScriptProperties().getProperty('HOLDED_API_KEY');
}

function holded_(method, path, params, body) {
  var key = holdedKey_();
  if (!key) throw new AppError('Falta la clave de la API de Holded (Ajustes)', 'holded_key');
  var qs = params ? Object.keys(params).map(function (k) {
    return encodeURIComponent(k) + '=' + encodeURIComponent(params[k]);
  }).join('&') : '';
  var opts = {
    method: method,
    headers: { Authorization: 'Bearer ' + key, Accept: 'application/json' },
    muteHttpExceptions: true
  };
  if (body) {
    opts.contentType = 'application/json';
    opts.payload = JSON.stringify(body);
  }
  var res = UrlFetchApp.fetch(HOLDED_BASE + path + (qs ? '?' + qs : ''), opts);
  var code = res.getResponseCode();
  var text = res.getContentText();
  var data = null;
  try { data = text ? JSON.parse(text) : null; } catch (err) { data = null; }
  if (code >= 400) {
    var msg = (data && (data.message || data.error || data.detail)) || ('HTTP ' + code);
    if (code === 401 || code === 403) msg = 'clave no válida o sin permiso (' + msg + ')';
    if (code === 429) msg = 'demasiadas peticiones a Holded, espera un momento';
    throw new AppError('Holded: ' + msg, 'holded');
  }
  return data || {};
}

function formatAddress_(c) {
  var a = c.billing_address || c.billAddress || c.address || {};
  if (typeof a === 'string') return a;
  return [a.address || a.street, a.postal_code || a.postalCode, a.city].filter(Boolean).join(', ');
}

/* ------------------------------------------------------------------ */
/* Sesiones y PIN                                                      */
/* ------------------------------------------------------------------ */

function hashPin_(pin, salt) {
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, salt + ':' + pin, Utilities.Charset.UTF_8);
  return Utilities.base64Encode(bytes);
}

function secret_() {
  var s = PropertiesService.getScriptProperties().getProperty('TOKEN_SECRET');
  if (!s) throw new AppError('Backend sin configurar: ejecuta setup()');
  return s;
}

function sign_(text) {
  return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(text, secret_()));
}

function makeToken_(w) {
  // La firma cubre el hash del PIN: cambiar el PIN invalida las sesiones abiertas.
  var payload = { id: w.id, exp: Date.now() + TOKEN_DAYS * 864e5, v: w.pinHash.slice(0, 8) };
  var body = Utilities.base64EncodeWebSafe(JSON.stringify(payload));
  return body + '.' + sign_(body);
}

function verifyToken_(token) {
  var parts = String(token || '').split('.');
  if (parts.length !== 2 || sign_(parts[0]) !== parts[1]) throw new AppError('Sesión no válida', 'auth');
  var p = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(parts[0])).getDataAsString());
  if (p.exp < Date.now()) throw new AppError('Sesión caducada', 'auth');
  var w = findById_('workers', p.id);
  if (!w || !isTrue_(w.activo) || w.pinHash.slice(0, 8) !== p.v) throw new AppError('Sesión no válida', 'auth');
  return { id: w.id, nombre: w.nombre, rol: w.rol };
}

function addWorker_(nombre, rol, pin) {
  var salt = Utilities.getUuid();
  var w = {
    id: Utilities.getUuid(), nombre: nombre, rol: rol, pinHash: hashPin_(pin, salt), salt: salt,
    activo: 'TRUE', creado: new Date().toISOString()
  };
  appendRow_('workers', w);
  return { id: w.id, nombre: w.nombre, rol: w.rol, activo: true };
}

/* ------------------------------------------------------------------ */
/* Hoja de cálculo                                                     */
/* ------------------------------------------------------------------ */

function spreadsheet_() {
  var id = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
  if (!id) throw new AppError('Backend sin configurar: ejecuta setup()');
  return SpreadsheetApp.openById(id);
}

var headersChecked_ = {};
function sheet_(key) {
  var sh = spreadsheet_().getSheetByName(SHEETS[key].name);
  if (!headersChecked_[key]) {
    // Añade las columnas nuevas al final si la hoja se creó con una versión anterior.
    var cols = SHEETS[key].cols;
    if (sh.getLastColumn() < cols.length) sh.getRange(1, 1, 1, cols.length).setValues([cols]).setFontWeight('bold');
    headersChecked_[key] = true;
  }
  return sh;
}

function readAll_(key) {
  var sh = sheet_(key);
  var last = sh.getLastRow();
  if (last < 2) return [];
  var cols = SHEETS[key].cols;
  return sh.getRange(2, 1, last - 1, cols.length).getValues().map(function (r) { return toObj_(cols, r); });
}

function toObj_(cols, r) {
  var o = {};
  cols.forEach(function (c, i) { o[c] = r[i] instanceof Date ? r[i] : (r[i] === null ? '' : r[i]); });
  return o;
}

function findRow_(key, id) {
  if (!id) return null;
  var sh = sheet_(key);
  var last = sh.getLastRow();
  if (last < 2) return null;
  var ids = sh.getRange(2, 1, last - 1, 1).getValues();
  for (var i = 0; i < ids.length; i++) {
    if (String(ids[i][0]) === String(id)) {
      var cols = SHEETS[key].cols;
      var vals = sh.getRange(i + 2, 1, 1, cols.length).getValues()[0];
      return { row: i + 2, obj: toObj_(cols, vals) };
    }
  }
  return null;
}

function findById_(key, id) {
  var f = findRow_(key, id);
  return f ? f.obj : null;
}

function rowValues_(key, obj) {
  return [SHEETS[key].cols.map(function (c) { return obj[c] === undefined ? '' : obj[c]; })];
}

function appendRow_(key, obj) {
  var sh = sheet_(key);
  var vals = rowValues_(key, obj);
  sh.getRange(sh.getLastRow() + 1, 1, 1, vals[0].length).setNumberFormat('@').setValues(vals);
}

function writeRow_(key, row, obj) {
  var vals = rowValues_(key, obj);
  sheet_(key).getRange(row, 1, 1, vals[0].length).setNumberFormat('@').setValues(vals);
}

function withLock_(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw new AppError('El servidor está ocupado, inténtalo otra vez');
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

function activeJobs_() {
  return readAll_('jobs')
    .filter(function (j) { return j.estado !== 'cerrado'; })
    .map(function (j) {
      return { id: j.id, nombre: j.nombre, cliente: j.cliente, direccion: j.direccion, presupuesto: j.presupuesto };
    });
}

function cleanEntry_(e) {
  var out = {};
  SHEETS.entries.cols.forEach(function (c) { out[c] = e[c]; });
  out.fecha = dateStr_(e.fecha);
  out.horas = Number(e.horas);
  return out;
}

function dateStr_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  return String(v || '');
}

function isTrue_(v) {
  return v === true || String(v).toUpperCase() === 'TRUE';
}
