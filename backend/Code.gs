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
  workers: { name: 'Trabajadores', cols: ['id', 'nombre', 'rol', 'pinHash', 'salt', 'activo', 'creado', 'precioHora'] },
  jobs: {
    name: 'Trabajos',
    cols: ['id', 'nombre', 'cliente', 'direccion', 'holdedContactId', 'holdedEstimateId', 'estado', 'creado',
      'presupuesto', 'holdedInvoiceId', 'factura']
  },
  entries: {
    name: 'Partes',
    oldName: 'Visitas',
    cols: ['id', 'trabajadorId', 'trabajador', 'trabajoId', 'trabajo', 'cliente', 'fecha', 'inicio', 'fin',
      'horas', 'tipo', 'direccion', 'lat', 'lng', 'descripcion', 'materiales', 'notas', 'estado',
      'facturaHolded', 'creado', 'modificado',
      'numero', 'desplazamiento', 'precioHora', 'importeHoras', 'importeDesplazamiento', 'importeMateriales',
      'total', 'firma', 'firmante', 'firmadoEn',
      'clienteId', 'clase', 'telefono', 'asignadoPor', 'presupuestoId', 'presupuestoNumero', 'desplazamientos', 'firmanteDni']
  },
  budgets: {
    name: 'Presupuestos',
    cols: ['id', 'serie', 'numero', 'fecha', 'clienteId', 'cliente', 'clienteNif', 'clienteDireccion', 'asunto',
      'lineas', 'horasPrevistas', 'base', 'anticipoPct', 'validez', 'estado', 'notas', 'creado', 'modificado',
      'aceptadoEn', 'cerradoEn']
  },
  invoices: {
    name: 'Facturas',
    cols: ['id', 'serie', 'numero', 'fecha', 'tipo', 'clienteId', 'cliente', 'clienteNif', 'clienteDireccion',
      'referencia', 'lineas', 'base', 'ivaPct', 'iva', 'total', 'presupuestoId', 'entryIds', 'rectificaA',
      'rectificadaPor', 'motivo', 'formaPago', 'vencimiento', 'estado', 'cobradaEn', 'creado', 'creadoPor']
  },
  expenses: {
    name: 'Gastos',
    // serie: id del primer gasto de los que se repiten; mes: el mes de la serie al que corresponde (AAAA-MM).
    cols: ['id', 'fecha', 'proveedor', 'concepto', 'categoria', 'ivaPct', 'base', 'iva', 'total', 'repite', 'serie',
      'mes', 'borrado', 'creado', 'modificado', 'creadoPor']
  },
  clients: {
    name: 'Clientes',
    cols: ['id', 'nombre', 'nif', 'direccion', 'telefono', 'email', 'notas', 'activo', 'creado', 'modificado']
  }
};

/** Clase de parte: un parte normal o una orden SAT (las órdenes de presupuesto llegan en la fase 2). */
var CLASES = ['parte', 'sat', 'orden'];
/** Presupuestos: borrador -> aceptado (se generan órdenes) -> cerrado (listo para facturar). También rechazado. */
var ESTADOS_PPTO = ['borrador', 'aceptado', 'cerrado', 'rechazado', 'facturado'];
/** Facturas: serie 1 las normales y serie R las rectificativas, cada una con su numeración correlativa. */
var SERIE_FACTURA = '1';
var SERIE_RECTIFICATIVA = 'R';
var TIPOS_FACTURA = ['partes', 'presupuesto', 'anticipo'];
var SERIE_PPTO = '2';
var IVA_PCT = 21;
/** Gastos: mismas categorías que app/gastos.js. El material de los partes cuenta como «Material». */
var CATEGORIAS_GASTO = ['Material', 'Vehículos y gasolina', 'Herramienta', 'Local y suministros', 'Personal', 'Seguros y gestoría', 'Otros'];
var IVAS_GASTO = [21, 10, 4, 0];

/** Precio por hora (sin IVA) de los trabajadores que no tienen uno propio en su ficha. */
var PRECIO_HORA = 40;
/** Opciones de desplazamiento que elige el técnico (precio sin IVA). */
var DESPLAZAMIENTOS = {
  menos50: { label: 'Menos de 50 km', precio: 20 },
  mas50: { label: 'Más de 50 km', precio: 30 }
};
/** Estados del parte: por_hacer (borrador), por_firmar (guardado), hecho (firmado), facturado. */
var ESTADOS = ['por_hacer', 'por_firmar', 'hecho', 'facturado'];
/** Máximo de desplazamientos en un parte (cada uno se cobra al precio elegido). */
var MAX_DESPLAZAMIENTOS = 99;
var LEGACY_ESTADOS = { pendiente: 'por_firmar', aprobada: 'hecho', facturada: 'facturado' };
var MAX_FIRMA = 48000;

var TOKEN_DAYS = 120;
var MAX_PIN_FAILS = 5;
var LOCK_MINUTES = 15;
var WORK_TYPES = ['Mantenimiento', 'Reparación', 'Instalación'];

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
    var sh = ss.getSheetByName(def.name) || (def.oldName && ss.getSheetByName(def.oldName)) || ss.insertSheet(def.name);
    if (sh.getName() !== def.name) sh.setName(def.name);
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

  config: { fn: function (req, user) {
    return {
      jobs: activeJobs_(), clients: pickableClients_(),
      workTypes: WORK_TYPES, precioHora: precioHoraDe_(findById_('workers', user.id)), desplazamientos: DESPLAZAMIENTOS
    };
  } },

  saveEntry: { fn: function (req, user) {
    var e = req.entry || {};
    if (!e.id) throw new AppError('Falta el identificador del parte');
    if (!e.fecha) throw new AppError('Falta la fecha');
    var estado = e.estado || 'por_firmar';
    if (['por_hacer', 'por_firmar', 'hecho'].indexOf(estado) < 0) throw new AppError('Estado no válido');
    var horas = Number(e.horas || 0);
    if (!(horas >= 0 && horas <= 24)) throw new AppError('Horas no válidas');
    if (estado !== 'por_hacer' && !(horas > 0)) throw new AppError('Faltan las horas trabajadas');
    var desplazamiento = String(e.desplazamiento || '');
    if (desplazamiento && !DESPLAZAMIENTOS[desplazamiento]) throw new AppError('Desplazamiento no válido');
    var numDesp = desplazamiento ? numDesplazamientos_(e.desplazamientos) : 0;
    if (numDesp < 0) throw new AppError('Número de desplazamientos no válido (de 1 a ' + MAX_DESPLAZAMIENTOS + ')');
    var materiales = parseMaterials_(e.materiales);
    var firma = '';
    if (estado === 'hecho') {
      firma = String(e.firma || '');
      if (firma.indexOf('data:image/') !== 0) throw new AppError('Falta la firma del cliente');
      if (firma.length > MAX_FIRMA) throw new AppError('La firma es demasiado grande, bórrala y firma otra vez');
    }

    return withLock_(function () {
      var existing = findRow_('entries', e.id);
      var old = null;
      if (existing) {
        old = cleanEntry_(existing.obj);
        if (old.trabajadorId !== user.id && user.rol !== 'admin') throw new AppError('No es tu parte');
        if (old.estado === 'facturado') throw new AppError('Este parte ya está facturado y no se puede cambiar');
        if (old.estado === 'hecho' && estado === 'hecho' && existing.obj.firma === firma) return old; // reenvío
        if (old.estado === 'hecho' && user.rol !== 'admin') {
          throw new AppError('Este parte ya está firmado y no se puede cambiar');
        }
        // Si el cliente ya firmó y el administrador lo corrige, vuelve a necesitar firma.
      }
      var job = e.trabajoId ? findById_('jobs', e.trabajoId) : null;
      // Cliente de la lista: si el parte lo trae, manda; si no (versiones antiguas
      // de la app o partes de un trabajo), se queda el que ya tenía.
      var client = null;
      var clienteId = existing ? String(existing.obj.clienteId || '') : '';
      if (!job && e.clienteId !== undefined) {
        clienteId = String(e.clienteId || '');
        if (clienteId) {
          client = findById_('clients', clienteId);
          if (!client) throw new AppError('Cliente no encontrado');
        }
      } else if (job) {
        clienteId = '';
      }
      // Cliente escrito a mano en el parte (no elegido de la lista): el técnico lo da de alta
      // desde aquí. Se enlaza con la ficha que tenga el mismo nombre o se crea una nueva con la
      // dirección del parte; la oficina completa luego el NIF y el resto en Clientes.
      var nombreCliente = String(e.cliente || '').trim();
      if (!job && !clienteId && e.clienteId !== undefined && nombreCliente) {
        client = clientByName_(nombreCliente) || newClientFromEntry_(nombreCliente, e);
        clienteId = String(client.id);
      }
      var now = new Date().toISOString();
      // El parte conserva el precio con el que se creó; uno nuevo toma el de su trabajador.
      var precioHora = old ? old.precioHora : precioHoraDe_(findById_('workers', user.id));
      var importeHoras = round2_(horas * precioHora);
      var importeDesp = desplazamiento ? round2_(DESPLAZAMIENTOS[desplazamiento].precio * numDesp) : 0;
      var importeMat = round2_(materiales.reduce(function (s, m) { return s + m.precio; }, 0));
      var row = {
        id: e.id,
        trabajadorId: existing ? existing.obj.trabajadorId : user.id,
        trabajador: existing ? existing.obj.trabajador : user.nombre,
        trabajoId: job ? job.id : '',
        trabajo: job ? job.nombre : '',
        cliente: job ? job.cliente : client ? String(client.nombre) : String(e.cliente || ''),
        fecha: String(e.fecha),
        inicio: existing ? existing.obj.inicio : '',
        fin: existing ? existing.obj.fin : '',
        horas: round2_(horas),
        tipo: String(e.tipo || ''),
        direccion: String(e.direccion || ''),
        lat: e.lat == null ? '' : e.lat,
        lng: e.lng == null ? '' : e.lng,
        descripcion: String(e.descripcion || ''),
        materiales: JSON.stringify(materiales),
        notas: String(e.notas || ''),
        estado: estado,
        facturaHolded: existing ? existing.obj.facturaHolded : '',
        creado: existing ? existing.obj.creado : now,
        modificado: now,
        numero: existing && existing.obj.numero ? existing.obj.numero : nextNumero_(),
        desplazamiento: desplazamiento,
        desplazamientos: numDesp,
        precioHora: precioHora,
        importeHoras: importeHoras,
        importeDesplazamiento: importeDesp,
        importeMateriales: importeMat,
        total: round2_(importeHoras + importeDesp + importeMat),
        firma: firma,
        firmante: estado === 'hecho' ? String(e.firmante || '').slice(0, 100) : '',
        firmanteDni: estado === 'hecho' ? String(e.firmanteDni || '').trim().toUpperCase().slice(0, 20) : '',
        firmadoEn: estado === 'hecho' ? (existing && existing.obj.firma === firma && existing.obj.firmadoEn ? existing.obj.firmadoEn : now) : '',
        clienteId: clienteId,
        clase: existing && existing.obj.clase ? existing.obj.clase : 'parte',
        telefono: client && clienteId !== (existing ? String(existing.obj.clienteId || '') : '') ? String(client.telefono || '') : (existing ? existing.obj.telefono : ''),
        asignadoPor: existing ? existing.obj.asignadoPor : '',
        presupuestoId: existing ? existing.obj.presupuestoId : '',
        presupuestoNumero: existing ? existing.obj.presupuestoNumero : ''
      };
      if (existing) writeRow_('entries', existing.row, row);
      else appendRow_('entries', row);
      return cleanEntry_(row);
    });
  } },

  getEntry: { fn: function (req, user) {
    var f = findRow_('entries', req.id);
    if (!f) throw new AppError('Parte no encontrado');
    if (f.obj.trabajadorId !== user.id && user.rol !== 'admin') throw new AppError('No es tu parte');
    var out = cleanEntry_(f.obj, true);
    // Datos de la ficha del cliente para la cabecera del PDF del parte.
    var client = out.clienteId ? findById_('clients', out.clienteId) : null;
    out.clienteNif = client ? String(client.nif || '') : '';
    out.clienteDireccion = client ? String(client.direccion || '') : '';
    return out;
  } },

  deleteEntry: { fn: function (req, user) {
    return withLock_(function () {
      var found = findRow_('entries', req.id);
      if (!found) return { deleted: false };
      var e = found.obj;
      var estado = cleanEntry_(e).estado;
      if (e.trabajadorId !== user.id && user.rol !== 'admin') throw new AppError('No es tu parte');
      if (estado === 'hecho' || estado === 'facturado') throw new AppError('No se puede borrar un parte firmado');
      if (e.asignadoPor && user.rol !== 'admin') throw new AppError('Este trabajo te lo ha asignado la oficina y no se puede borrar');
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
      return { id: w.id, nombre: w.nombre, rol: w.rol, activo: isTrue_(w.activo), precioHora: precioHoraDe_(w) };
    });
  } },

  saveWorker: { admin: true, fn: function (req) {
    var w = req.worker || {};
    var nombre = String(w.nombre || '').trim();
    if (!nombre) throw new AppError('Falta el nombre');
    var rol = w.rol === 'admin' ? 'admin' : 'trabajador';
    if (w.pin && !/^\d{4,6}$/.test(String(w.pin))) throw new AppError('El PIN debe tener de 4 a 6 cifras');
    // Las versiones antiguas de la app no lo mandan: entonces se queda como estaba.
    var precioHora = null;
    if (w.precioHora != null && w.precioHora !== '') {
      precioHora = round2_(Number(String(w.precioHora).replace(',', '.')));
      if (!(precioHora > 0 && precioHora <= 500)) throw new AppError('El precio por hora no es válido');
    }
    return withLock_(function () {
      if (!w.id) {
        if (!w.pin) throw new AppError('Falta el PIN');
        return addWorker_(nombre, rol, String(w.pin), precioHora);
      }
      var found = findRow_('workers', w.id);
      if (!found) throw new AppError('Usuario no encontrado');
      var o = found.obj;
      o.nombre = nombre;
      o.rol = rol;
      if (precioHora != null) o.precioHora = precioHora;
      o.activo = w.activo === false ? 'FALSE' : 'TRUE';
      if (w.pin) {
        o.salt = Utilities.getUuid();
        o.pinHash = hashPin_(String(w.pin), o.salt);
      }
      writeRow_('workers', found.row, o);
      return { id: o.id, nombre: o.nombre, rol: o.rol, activo: isTrue_(o.activo), precioHora: precioHoraDe_(o) };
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

  /* --- Clientes ---------------------------------------------------- */

  listClients: { admin: true, fn: function () {
    return readAll_('clients').map(cleanClient_)
      .sort(function (a, b) { return a.nombre.localeCompare(b.nombre, 'es'); });
  } },

  saveClient: { admin: true, fn: function (req) {
    var c = req.client || {};
    var nombre = String(c.nombre || '').trim();
    if (!nombre) throw new AppError('Falta el nombre del cliente');
    return withLock_(function () {
      var found = c.id ? findRow_('clients', c.id) : null;
      if (c.id && !found) throw new AppError('Cliente no encontrado');
      var now = new Date().toISOString();
      var row = {
        id: found ? found.obj.id : Utilities.getUuid(),
        nombre: nombre.slice(0, 120),
        nif: String(c.nif || '').trim().toUpperCase().slice(0, 20),
        direccion: String(c.direccion || '').trim().slice(0, 200),
        telefono: String(c.telefono || '').trim().slice(0, 40),
        email: String(c.email || '').trim().slice(0, 120),
        notas: String(c.notas || '').slice(0, 1000),
        activo: c.activo === false ? 'FALSE' : 'TRUE',
        creado: found ? found.obj.creado : now,
        modificado: now
      };
      if (found) writeRow_('clients', found.row, row);
      else appendRow_('clients', row);
      return cleanClient_(row);
    });
  } },

  /* --- Planificación ------------------------------------------------- */

  /**
   * El jefe crea (o cambia) un trabajo previsto: un parte o una orden SAT
   * "por hacer", asignado a un trabajador y un día. El trabajador lo ve en
   * «Mis trabajos» y lo rellena en la tablet.
   */
  assignEntry: { admin: true, fn: function (req, user) {
    var a = req.entry || {};
    if (!a.trabajadorId) throw new AppError('Elige el trabajador');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(a.fecha || ''))) throw new AppError('Falta la fecha');
    var clase = CLASES.indexOf(a.clase) >= 0 ? a.clase : 'parte';
    var w = findById_('workers', a.trabajadorId);
    if (!w || !isTrue_(w.activo)) throw new AppError('Trabajador no encontrado');
    var budget = null;
    if (clase === 'orden') {
      budget = a.presupuestoId ? findById_('budgets', a.presupuestoId) : null;
      if (!budget) throw new AppError('Elige el presupuesto de la orden');
      if (budget.estado !== 'aceptado') throw new AppError('Solo se crean órdenes de un presupuesto aceptado');
      a.clienteId = budget.clienteId;
    }
    var client = a.clienteId ? findById_('clients', a.clienteId) : null;
    if (a.clienteId && !client) throw new AppError('Cliente no encontrado');
    var nombreCliente = client ? client.nombre : String(a.cliente || '').trim();
    if (!nombreCliente) throw new AppError('Elige el cliente');
    return withLock_(function () {
      var found = a.id ? findRow_('entries', a.id) : null;
      var old = found ? cleanEntry_(found.obj) : null;
      if (old && old.estado !== 'por_hacer') {
        throw new AppError('Este trabajo ya está empezado por el trabajador y no se puede cambiar desde aquí');
      }
      var now = new Date().toISOString();
      var row = found ? found.obj : {
        id: a.id || Utilities.getUuid(), horas: 0, materiales: '[]', estado: 'por_hacer', creado: now,
        numero: nextNumero_(), importeHoras: 0, importeDesplazamiento: 0,
        importeMateriales: 0, total: 0
      };
      row.trabajadorId = w.id;
      row.trabajador = w.nombre;
      row.precioHora = precioHoraDe_(w);
      row.trabajoId = '';
      row.trabajo = '';
      row.clienteId = client ? client.id : '';
      row.cliente = nombreCliente;
      row.direccion = String(a.direccion != null && a.direccion !== '' ? a.direccion : (client ? client.direccion : '')).slice(0, 200);
      row.telefono = String(a.telefono != null && a.telefono !== '' ? a.telefono : (client ? client.telefono : '')).slice(0, 40);
      row.fecha = String(a.fecha);
      row.tipo = WORK_TYPES.indexOf(a.tipo) >= 0 ? a.tipo : (clase === 'sat' ? 'Reparación' : clase === 'orden' ? 'Instalación' : WORK_TYPES[0]);
      row.descripcion = String(a.descripcion || '').slice(0, 2000);
      row.clase = clase;
      row.asignadoPor = user.nombre;
      row.presupuestoId = budget ? budget.id : '';
      row.presupuestoNumero = budget ? budgetRef_(budget) : '';
      row.modificado = now;
      if (found) writeRow_('entries', found.row, row);
      else appendRow_('entries', row);
      return cleanEntry_(row);
    });
  } },

  /* --- Presupuestos ------------------------------------------------ */

  listBudgets: { admin: true, fn: function () {
    var orders = ordersByBudget_();
    return readAll_('budgets').map(function (b) { return budgetSummary_(cleanBudget_(b), orders[b.id] || []); })
      .sort(function (a, b) { return String(b.numero).localeCompare(String(a.numero)); });
  } },

  getBudget: { admin: true, fn: function (req) {
    var b = findById_('budgets', req.id);
    if (!b) throw new AppError('Presupuesto no encontrado');
    var orders = (ordersByBudget_()[b.id] || []);
    var out = budgetSummary_(cleanBudget_(b), orders);
    out.ordenes = orders.sort(function (x, y) { return (x.fecha + x.numero).localeCompare(y.fecha + y.numero); });
    return out;
  } },

  saveBudget: { admin: true, fn: function (req) {
    var b = req.budget || {};
    var client = findById_('clients', b.clienteId);
    if (!client) throw new AppError('Elige el cliente');
    var lineas = parseLines_(b.lineas);
    if (!lineas.length) throw new AppError('Añade al menos una línea al presupuesto');
    var anticipo = Number(b.anticipoPct || 0);
    if (!(anticipo >= 0 && anticipo <= 100)) throw new AppError('El anticipo debe estar entre 0 y 100 %');
    var horas = Number(b.horasPrevistas || 0);
    if (!(horas >= 0 && horas <= 10000)) throw new AppError('Horas previstas no válidas');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(b.fecha || ''))) throw new AppError('Falta la fecha');
    return withLock_(function () {
      var found = b.id ? findRow_('budgets', b.id) : null;
      if (found && found.obj.estado !== 'borrador') {
        throw new AppError('Este presupuesto ya está ' + found.obj.estado + ' y no se puede cambiar');
      }
      var now = new Date().toISOString();
      var row = {
        id: found ? found.obj.id : (b.id || Utilities.getUuid()),
        serie: found ? found.obj.serie : SERIE_PPTO,
        numero: found ? found.obj.numero : nextCounter_('NEXT_PPTO', 6),
        fecha: String(b.fecha),
        clienteId: client.id,
        cliente: client.nombre,
        clienteNif: client.nif,
        clienteDireccion: client.direccion,
        asunto: String(b.asunto || '').slice(0, 500),
        lineas: JSON.stringify(lineas),
        horasPrevistas: round2_(horas),
        base: round2_(lineas.reduce(function (s, l) { return s + l.importe; }, 0)),
        anticipoPct: round2_(anticipo),
        validez: Math.max(1, Math.min(365, Number(b.validez || 15))),
        estado: 'borrador',
        notas: String(b.notas || '').slice(0, 2000),
        creado: found ? found.obj.creado : now,
        modificado: now,
        aceptadoEn: '',
        cerradoEn: ''
      };
      if (found) writeRow_('budgets', found.row, row);
      else appendRow_('budgets', row);
      return budgetSummary_(cleanBudget_(row), []);
    });
  } },

  /** Cambia el estado: aceptar, rechazar, volver a borrador, cerrar o reabrir. */
  setBudgetState: { admin: true, fn: function (req) {
    var to = String(req.estado || '');
    if (ESTADOS_PPTO.indexOf(to) < 0) throw new AppError('Estado no válido');
    return withLock_(function () {
      var found = findRow_('budgets', req.id);
      if (!found) throw new AppError('Presupuesto no encontrado');
      var b = found.obj;
      var orders = ordersByBudget_()[b.id] || [];
      var allowed = {
        borrador: ['aceptado', 'rechazado'],
        aceptado: ['cerrado', 'borrador'],
        rechazado: ['borrador'],
        cerrado: ['aceptado']
      }[b.estado] || [];
      if (allowed.indexOf(to) < 0) throw new AppError('No se puede pasar de ' + b.estado + ' a ' + to);
      if (b.estado === 'aceptado' && to === 'borrador' && orders.length) {
        throw new AppError('Este presupuesto ya tiene órdenes de trabajo. Bórralas antes de volver a borrador.');
      }
      if (to === 'cerrado') {
        var pending = orders.filter(function (o) { return o.estado === 'por_hacer' || o.estado === 'por_firmar'; });
        if (pending.length && !req.force) {
          throw new AppError('Quedan ' + pending.length + ' órdenes sin terminar', 'pending_orders');
        }
      }
      var now = new Date().toISOString();
      if (to === 'aceptado' && !b.aceptadoEn) b.aceptadoEn = now;
      b.cerradoEn = to === 'cerrado' ? now : '';
      b.estado = to;
      b.modificado = now;
      writeRow_('budgets', found.row, b);
      return budgetSummary_(cleanBudget_(b), orders);
    });
  } },

  deleteBudget: { admin: true, fn: function (req) {
    return withLock_(function () {
      var found = findRow_('budgets', req.id);
      if (!found) return { deleted: false };
      if (found.obj.estado !== 'borrador' && found.obj.estado !== 'rechazado') {
        throw new AppError('Solo se borran presupuestos en borrador o rechazados');
      }
      if ((ordersByBudget_()[found.obj.id] || []).length) throw new AppError('Este presupuesto tiene órdenes de trabajo');
      sheet_('budgets').deleteRow(found.row);
      return { deleted: true };
    });
  } },

  /* --- Facturas ----------------------------------------------------- */

  /** Lo que queda por facturar: partes terminados, presupuestos cerrados y anticipos sin facturar. */
  billingPending: { admin: true, fn: function () {
    var entries = readAll_('entries').map(cleanEntry_)
      .filter(function (e) { return (e.estado === 'hecho' || e.estado === 'por_firmar') && !e.presupuestoId; })
      .sort(function (a, b) { return (a.fecha + a.numero).localeCompare(b.fecha + b.numero); });
    var invoices = readAll_('invoices').map(cleanInvoice_);
    var orders = ordersByBudget_();
    var budgets = readAll_('budgets').map(function (b) { return budgetSummary_(cleanBudget_(b), orders[b.id] || []); });
    var anticipoDe = {};
    invoices.forEach(function (f) { if (f.tipo === 'anticipo' && f.estado !== 'rectificada') anticipoDe[f.presupuestoId] = f; });
    return {
      partes: entries,
      presupuestos: budgets.filter(function (b) { return b.estado === 'cerrado'; }),
      anticipos: budgets.filter(function (b) { return b.estado === 'aceptado' && b.anticipoPct > 0 && !anticipoDe[b.id]; })
    };
  } },

  /** Calcula la factura sin emitirla (vista previa) o la emite con el número siguiente. */
  createInvoice: { admin: true, fn: function (req, user) {
    var build = function () { return buildInvoice_(req); };
    if (req.dryRun) return build();
    return withLock_(function () {
      var inv = build();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(req.fecha || ''))) throw new AppError('Falta la fecha de la factura');
      var now = new Date().toISOString();
      var row = {
        id: Utilities.getUuid(), serie: SERIE_FACTURA, numero: nextCounter_('NEXT_FACTURA', 6), fecha: String(req.fecha),
        tipo: inv.tipo, clienteId: inv.clienteId, cliente: inv.cliente, clienteNif: inv.clienteNif,
        clienteDireccion: inv.clienteDireccion, referencia: inv.referencia, lineas: JSON.stringify(inv.lineas),
        base: inv.base, ivaPct: IVA_PCT, iva: inv.iva, total: inv.total, presupuestoId: inv.presupuestoId || '',
        entryIds: JSON.stringify(inv.entryIds || []), rectificaA: '', rectificadaPor: '', motivo: '',
        formaPago: String(req.formaPago || 'TRANSFERENCIA BANCARIA').slice(0, 100),
        vencimiento: /^\d{4}-\d{2}-\d{2}$/.test(String(req.vencimiento || '')) ? String(req.vencimiento) : String(req.fecha),
        estado: 'emitida', cobradaEn: '', creado: now, creadoPor: user.nombre
      };
      appendRow_('invoices', row);
      var ref = invoiceRef_(row);
      if (inv.entryIds && inv.entryIds.length) markEntries_(inv.entryIds, ref);
      if (inv.tipo === 'presupuesto') setBudgetEstado_(inv.presupuestoId, 'facturado');
      return cleanInvoice_(row);
    });
  } },

  /** Gastos apuntados a mano y, como gasto de «Material», cada material de los partes ya guardados. */
  listExpenses: { admin: true, fn: function (req) {
    var f = req.filter || {};
    var manual = repeatExpenses_().filter(function (g) { return !isTrue_(g.borrado); }).map(cleanExpense_);
    var partes = [];
    readAll_('entries').map(function (e) { return cleanEntry_(e); }).forEach(function (e) {
      if (e.estado === 'por_hacer') return;
      e.materialesLista.forEach(function (m, i) {
        if (!m.precio) return;
        partes.push({
          id: e.id + ':' + i, fecha: e.fecha, proveedor: m.sitio, concepto: m.nombre, categoria: 'Material',
          base: m.precio, origen: 'parte', entryId: e.id, parteNumero: String(e.numero || '')
        });
      });
    });
    return manual.concat(partes)
      .filter(function (x) { return (!f.desde || x.fecha >= f.desde) && (!f.hasta || x.fecha <= f.hasta); })
      .sort(function (a, b) { return b.fecha.localeCompare(a.fecha); });
  } },

  saveExpense: { admin: true, fn: function (req, user) {
    var g = req.expense || {};
    if (!g.id) throw new AppError('Falta el identificador del gasto');
    var fecha = String(g.fecha || '');
    if (!/^20\d{2}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(fecha)) throw new AppError('Falta la fecha del gasto');
    var proveedor = String(g.proveedor || '').trim().slice(0, 200);
    if (!proveedor) throw new AppError('Falta el proveedor');
    if (CATEGORIAS_GASTO.indexOf(g.categoria) < 0) throw new AppError('Elige una categoría');
    var pct = Number(g.ivaPct);
    if (IVAS_GASTO.indexOf(pct) < 0) throw new AppError('IVA no válido');
    var total = round2_(Number(g.total));
    if (!isFinite(total) || !total) throw new AppError('Falta el total del gasto');
    var base = round2_(total / (1 + pct / 100));
    var repite = g.repite === true;
    return withLock_(function () {
      var found = findRow_('expenses', g.id);
      var old = found ? found.obj : null;
      var serie = old && old.serie ? String(old.serie) : String(g.id);
      var others = readAll_('expenses').filter(function (x) { return String(x.serie) === serie && String(x.id) !== String(g.id); });
      var now = new Date().toISOString();
      var row = {
        id: String(g.id), fecha: fecha, proveedor: proveedor, concepto: String(g.concepto || '').trim().slice(0, 200),
        categoria: g.categoria, ivaPct: pct, base: base, iva: round2_(total - base), total: total,
        repite: repite ? 'TRUE' : 'FALSE', serie: serie,
        // Si la serie ya tiene más meses, cambiar la fecha no cambia el mes que ocupa este gasto.
        mes: old && others.length ? monthStr_(old.mes) : fecha.slice(0, 7), borrado: 'FALSE',
        creado: old ? old.creado : now, modificado: now, creadoPor: old ? old.creadoPor : user.nombre
      };
      if (found) writeRow_('expenses', found.row, row);
      else appendRow_('expenses', row);
      // «Se repite cada mes» es de toda la serie: quitarlo en un mes cualquiera la detiene.
      others.forEach(function (x) {
        if (isTrue_(x.repite) === repite) return;
        x.repite = row.repite;
        writeRow_('expenses', findRow_('expenses', x.id).row, x);
      });
      return cleanExpense_(row);
    });
  } },

  /** Se marca como borrado (no se quita la fila) para que un gasto que se repite no vuelva a apuntarse ese mes. */
  deleteExpense: { admin: true, fn: function (req) {
    return withLock_(function () {
      var found = findRow_('expenses', req.id);
      if (!found) return { deleted: false };
      found.obj.borrado = 'TRUE';
      found.obj.modificado = new Date().toISOString();
      writeRow_('expenses', found.row, found.obj);
      return { deleted: true };
    });
  } },

  listInvoices: { admin: true, fn: function (req) {
    var f = req.filter || {};
    return readAll_('invoices').map(cleanInvoice_)
      .filter(function (x) { return (!f.desde || x.fecha >= f.desde) && (!f.hasta || x.fecha <= f.hasta); })
      .sort(function (a, b) { return (b.fecha + b.ref).localeCompare(a.fecha + a.ref); });
  } },

  getInvoice: { admin: true, fn: function (req) {
    var f = findById_('invoices', req.id);
    if (!f) throw new AppError('Factura no encontrada');
    return cleanInvoice_(f);
  } },

  setInvoicePaid: { admin: true, fn: function (req) {
    return withLock_(function () {
      var found = findRow_('invoices', req.id);
      if (!found) throw new AppError('Factura no encontrada');
      if (found.obj.estado === 'rectificada' || found.obj.serie === SERIE_RECTIFICATIVA) {
        throw new AppError('Esta factura está rectificada');
      }
      found.obj.estado = req.paid ? 'cobrada' : 'emitida';
      found.obj.cobradaEn = req.paid ? new Date().toISOString() : '';
      writeRow_('invoices', found.row, found.obj);
      return cleanInvoice_(found.obj);
    });
  } },

  /**
   * Una factura emitida no se borra ni se cambia: se anula con una rectificativa (serie R)
   * con los mismos importes en negativo. Los partes y el presupuesto vuelven a quedar por facturar.
   */
  rectifyInvoice: { admin: true, fn: function (req, user) {
    var motivo = String(req.motivo || '').trim();
    if (!motivo) throw new AppError('Escribe el motivo de la rectificación');
    return withLock_(function () {
      var found = findRow_('invoices', req.id);
      if (!found) throw new AppError('Factura no encontrada');
      var o = cleanInvoice_(found.obj);
      if (o.serie === SERIE_RECTIFICATIVA) throw new AppError('No se puede rectificar una factura rectificativa');
      if (o.estado === 'rectificada') throw new AppError('Esta factura ya está rectificada');
      var now = new Date().toISOString();
      var fecha = Utilities.formatDate(new Date(), 'Europe/Madrid', 'yyyy-MM-dd');
      var lineas = o.lineas.map(function (l) {
        return { cantidad: -l.cantidad, descripcion: l.descripcion, precio: l.precio, importe: round2_(-l.importe) };
      });
      var row = {
        id: Utilities.getUuid(), serie: SERIE_RECTIFICATIVA, numero: nextCounter_('NEXT_RECTIFICATIVA', 6), fecha: fecha,
        tipo: o.tipo, clienteId: o.clienteId, cliente: o.cliente, clienteNif: o.clienteNif, clienteDireccion: o.clienteDireccion,
        referencia: 'Rectifica la factura ' + o.ref + ' del ' + o.fecha.split('-').reverse().join('/'),
        lineas: JSON.stringify(lineas), base: round2_(-o.base), ivaPct: o.ivaPct, iva: round2_(-o.iva), total: round2_(-o.total),
        presupuestoId: o.presupuestoId, entryIds: JSON.stringify(o.entryIds), rectificaA: o.id, rectificadaPor: '',
        motivo: motivo.slice(0, 500), formaPago: o.formaPago, vencimiento: fecha, estado: 'emitida', cobradaEn: '',
        creado: now, creadoPor: user.nombre
      };
      appendRow_('invoices', row);
      found.obj.estado = 'rectificada';
      found.obj.rectificadaPor = row.id;
      writeRow_('invoices', found.row, found.obj);
      if (o.entryIds.length) unmarkEntries_(o.entryIds);
      if (o.tipo === 'presupuesto') setBudgetEstado_(o.presupuestoId, 'cerrado');
      return cleanInvoice_(row);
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

  /** El administrador reabre partes firmados: vuelven a "por firmar" y se borra la firma. */
  reopenEntries: { admin: true, fn: function (req) {
    var ids = {};
    (req.ids || []).forEach(function (id) { ids[id] = true; });
    return withLock_(function () {
      var sh = sheet_('entries');
      var cols = SHEETS.entries.cols;
      var last = sh.getLastRow();
      if (last < 2) return { changed: 0 };
      var range = sh.getRange(2, 1, last - 1, cols.length);
      var values = range.getValues();
      var i = function (c) { return cols.indexOf(c); };
      var now = new Date().toISOString();
      var changed = 0;
      values.forEach(function (r) {
        var estado = LEGACY_ESTADOS[r[i('estado')]] || r[i('estado')];
        if (ids[r[0]] && estado === 'hecho') {
          r[i('estado')] = 'por_firmar';
          r[i('firma')] = '';
          r[i('firmante')] = '';
          r[i('firmanteDni')] = '';
          r[i('firmadoEn')] = '';
          r[i('modificado')] = now;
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

  // Todo dentro del bloqueo: dos envíos seguidos no pueden añadir las mismas líneas dos veces a Holded.
  billToHolded: { admin: true, fn: function (req) { return withLock_(function () {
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
    markEntries_(entries.map(function (e) { return e.id; }), label);
    var found = findRow_('jobs', job.id);
    if (found && target === 'auto') {
      found.obj.holdedInvoiceId = invoiceId;
      found.obj.factura = label;
      writeRow_('jobs', found.row, found.obj);
    }
    return {
      invoiceId: invoiceId, numero: inv.document_number || '', created: created,
      lines: items.length, horas: sumHours_(entries), total: inv.total, warning: warning
    };
  }); } },

  markBilled: { admin: true, fn: function (req) {
    var factura = String(req.factura || '').trim();
    if (!factura) throw new AppError('Escribe el número de factura');
    var job = req.trabajoId ? findById_('jobs', req.trabajoId) : null;
    var entries = billableEntries_(job, req.entryIds);
    withLock_(function () { markEntries_(entries.map(function (e) { return e.id; }), factura); });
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
  if (!list.length) throw new AppError('No hay partes seleccionados');
  list.forEach(function (e) {
    if (e.estado !== 'hecho') throw new AppError('Solo se facturan partes firmados (' + e.fecha + ', ' + e.trabajador + ')');
    if (job && e.trabajoId !== job.id) throw new AppError('Hay partes de otro trabajo en la selección');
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

/** Líneas de factura de cada parte: horas, desplazamiento y materiales. La web muestra lo mismo (admin.js). */
function invoiceItems_(entries, req) {
  var taxes = req.iva ? [String(req.iva)] : ['s_iva_21'];
  var lines = [];
  entries.forEach(function (e) {
    var ref = 'Parte Nº ' + e.numero + ' · ' + fmtDateEs_(e.fecha);
    lines.push({
      name: (e.tipo || 'Mantenimiento') + ' · ' + ref,
      type: 'service',
      description: [e.descripcion, e.direccion, 'Técnico: ' + e.trabajador].filter(String).join('\n'),
      units: Number(e.horas),
      price: Number(e.precioHora) || PRECIO_HORA,
      taxes: taxes
    });
    if (e.desplazamiento && DESPLAZAMIENTOS[e.desplazamiento]) {
      lines.push({
        name: 'Desplazamiento (' + DESPLAZAMIENTOS[e.desplazamiento].label.toLowerCase() + ') · ' + ref,
        type: 'service',
        units: e.desplazamientos,
        price: precioDesplazamiento_(e),
        taxes: taxes
      });
    }
    e.materialesLista.forEach(function (m) {
      lines.push({
        name: m.nombre + ' · ' + ref,
        type: 'product',
        description: m.sitio ? 'Comprado en ' + m.sitio : '',
        units: 1,
        price: m.precio,
        taxes: taxes
      });
    });
  });
  return lines;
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
    if (want[r[0]]) { r[iE] = 'facturado'; r[iF] = factura; r[iM] = now; }
  });
  range.setNumberFormat('@').setValues(values);
}

/** Número de desplazamientos pedido: vacío = 1; -1 si no es válido. */
function numDesplazamientos_(v) {
  if (v === undefined || v === null || v === '') return 1;
  var n = Number(v);
  return n === Math.floor(n) && n >= 1 && n <= MAX_DESPLAZAMIENTOS ? n : -1;
}

/** Precio de un desplazamiento del parte (el guardado, por si las tarifas cambian después). */
function precioDesplazamiento_(e) {
  var n = Number(e.desplazamientos) || 1;
  if (Number(e.importeDesplazamiento)) return round2_(Number(e.importeDesplazamiento) / n);
  return DESPLAZAMIENTOS[e.desplazamiento] ? DESPLAZAMIENTOS[e.desplazamiento].precio : 0;
}

function round2_(n) {
  return Math.round(Number(n) * 100) / 100;
}

function nextNumero_() {
  var props = PropertiesService.getScriptProperties();
  var n = Number(props.getProperty('NEXT_NUMERO') || 1);
  props.setProperty('NEXT_NUMERO', String(n + 1));
  return ('0000' + n).slice(-4);
}

/** Materiales: [{nombre, sitio, precio}]. Acepta el texto libre de versiones anteriores. */
function parseMaterials_(v) {
  var list = v;
  if (typeof v === 'string') {
    try { list = v ? JSON.parse(v) : []; } catch (err) { list = [{ nombre: v, sitio: '', precio: 0 }]; }
  }
  if (!Array.isArray(list)) list = [];
  return list
    .map(function (m) {
      return {
        nombre: String((m && m.nombre) || '').trim().slice(0, 200),
        sitio: String((m && m.sitio) || '').trim().slice(0, 200),
        precio: round2_(Number(String((m && m.precio) || 0).replace(',', '.')) || 0)
      };
    })
    .filter(function (m) { return m.nombre || m.precio; })
    .slice(0, 50);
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

/** Precio por hora de un trabajador: el de su ficha o, si no tiene, el general. */
function precioHoraDe_(w) {
  return Number(w && w.precioHora) || PRECIO_HORA;
}

function addWorker_(nombre, rol, pin, precioHora) {
  var salt = Utilities.getUuid();
  var w = {
    id: Utilities.getUuid(), nombre: nombre, rol: rol, pinHash: hashPin_(pin, salt), salt: salt,
    activo: 'TRUE', creado: new Date().toISOString(), precioHora: precioHora || ''
  };
  appendRow_('workers', w);
  return { id: w.id, nombre: w.nombre, rol: w.rol, activo: true, precioHora: precioHoraDe_(w) };
}

/* ------------------------------------------------------------------ */
/* Hoja de cálculo                                                     */
/* ------------------------------------------------------------------ */

var ss_ = null;
function spreadsheet_() {
  // openById es lento y antes se llamaba varias veces en cada petición.
  if (ss_) return ss_;
  var id = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
  if (!id) throw new AppError('Backend sin configurar: ejecuta setup()');
  return (ss_ = SpreadsheetApp.openById(id));
}

var headersChecked_ = {};
function sheet_(key) {
  var ss = spreadsheet_();
  var sh = ss.getSheetByName(SHEETS[key].name);
  if (!sh && SHEETS[key].oldName) {
    sh = ss.getSheetByName(SHEETS[key].oldName);
    if (sh) sh.setName(SHEETS[key].name);
  }
  if (!sh) {
    // Pestaña nueva en una hoja creada con una versión anterior.
    sh = ss.insertSheet(SHEETS[key].name);
    sh.getRange(1, 1, 1, SHEETS[key].cols.length).setValues([SHEETS[key].cols]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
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
  // Las firmas (hasta 48 KB cada una) no se leen en los listados: solo getEntry las necesita y usa findRow_.
  var k = key === 'entries' ? cols.indexOf('firma') : -1;
  if (k < 0) return sh.getRange(2, 1, last - 1, cols.length).getValues().map(function (r) { return toObj_(cols, r); });
  var after = sh.getRange(2, k + 2, last - 1, cols.length - k - 1).getValues();
  return sh.getRange(2, 1, last - 1, k).getValues().map(function (r, i) { return toObj_(cols, r.concat([''], after[i])); });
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

/** Ficha de cliente con ese nombre (sin distinguir mayúsculas ni espacios de más), o null. */
function clientByName_(nombre) {
  var key = String(nombre).trim().replace(/\s+/g, ' ').toLowerCase();
  var found = readAll_('clients').filter(function (c) {
    return String(c.nombre).trim().replace(/\s+/g, ' ').toLowerCase() === key;
  });
  return found.filter(function (c) { return isTrue_(c.activo); })[0] || found[0] || null;
}

/** Alta de un cliente desde un parte (ya dentro del bloqueo de saveEntry). */
function newClientFromEntry_(nombre, e) {
  var now = new Date().toISOString();
  var row = {
    id: Utilities.getUuid(), nombre: String(nombre).slice(0, 120), nif: '',
    direccion: String(e.direccion || '').trim().slice(0, 200), telefono: '', email: '',
    notas: 'Creado desde un parte', activo: 'TRUE', creado: now, modificado: now
  };
  appendRow_('clients', row);
  return row;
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

/** Clientes activos que el técnico puede elegir en el parte (solo lo necesario). */
function pickableClients_() {
  return readAll_('clients').map(cleanClient_)
    .filter(function (c) { return c.activo; })
    .map(function (c) { return { id: c.id, nombre: c.nombre, direccion: c.direccion, telefono: c.telefono }; })
    .sort(function (a, b) { return a.nombre.localeCompare(b.nombre, 'es'); });
}

function cleanEntry_(e, withFirma) {
  var out = {};
  SHEETS.entries.cols.forEach(function (c) { out[c] = e[c] === undefined ? '' : e[c]; });
  out.fecha = dateStr_(e.fecha);
  out.horas = Number(e.horas);
  out.estado = LEGACY_ESTADOS[e.estado] || e.estado;
  out.materialesLista = parseMaterials_(e.materiales);
  ['precioHora', 'importeHoras', 'importeDesplazamiento', 'importeMateriales', 'total'].forEach(function (k) {
    out[k] = out[k] === '' ? null : Number(out[k]);
  });
  if (out.precioHora == null) {
    // Partes antiguos sin importes: se calculan con las tarifas actuales.
    out.precioHora = PRECIO_HORA;
    out.importeHoras = round2_(out.horas * PRECIO_HORA);
    out.importeDesplazamiento = out.desplazamiento && DESPLAZAMIENTOS[out.desplazamiento] ? DESPLAZAMIENTOS[out.desplazamiento].precio * (Number(out.desplazamientos) || 1) : 0;
    out.importeMateriales = round2_(out.materialesLista.reduce(function (s, m) { return s + m.precio; }, 0));
    out.total = round2_(out.importeHoras + out.importeDesplazamiento + out.importeMateriales);
  }
  // Partes anteriores al número de desplazamientos: uno si había desplazamiento.
  out.desplazamientos = out.desplazamiento ? (Number(out.desplazamientos) > 0 ? Number(out.desplazamientos) : 1) : 0;
  out.clase = out.clase || 'parte';
  out.firmado = !!(e.firma || e.firmadoEn);
  if (!withFirma) delete out.firma;
  return out;
}

function cleanBudget_(b) {
  return {
    id: b.id, serie: String(b.serie || SERIE_PPTO), numero: String(b.numero || ''), ref: budgetRef_(b),
    fecha: dateStr_(b.fecha), clienteId: b.clienteId, cliente: String(b.cliente || ''),
    clienteNif: String(b.clienteNif || ''), clienteDireccion: String(b.clienteDireccion || ''),
    asunto: String(b.asunto || ''), lineas: parseLines_(b.lineas), horasPrevistas: Number(b.horasPrevistas || 0),
    base: Number(b.base || 0), anticipoPct: Number(b.anticipoPct || 0), validez: Number(b.validez || 15),
    ivaPct: IVA_PCT, estado: b.estado || 'borrador', notas: String(b.notas || ''),
    aceptadoEn: String(b.aceptadoEn || ''), cerradoEn: String(b.cerradoEn || '')
  };
}

function budgetRef_(b) {
  return String(b.serie || SERIE_PPTO) + '-' + String(b.numero || '');
}

/** Añade al presupuesto el avance de sus órdenes de trabajo. */
function budgetSummary_(b, orders) {
  var done = orders.filter(function (o) { return o.estado === 'hecho' || o.estado === 'facturado'; });
  b.ordenesTotal = orders.length;
  b.ordenesHechas = done.length;
  b.horasReales = round2_(orders.reduce(function (s, o) { return s + (o.estado === 'por_hacer' ? 0 : Number(o.horas || 0)); }, 0));
  b.materialesReales = round2_(orders.reduce(function (s, o) { return s + Number(o.importeMateriales || 0); }, 0));
  b.iva = round2_(b.base * IVA_PCT / 100);
  b.total = round2_(b.base + b.iva);
  b.anticipo = round2_(b.base * b.anticipoPct / 100);
  return b;
}

function ordersByBudget_() {
  var map = {};
  readAll_('entries').forEach(function (e) {
    if (!e.presupuestoId) return;
    (map[e.presupuestoId] = map[e.presupuestoId] || []).push(cleanEntry_(e));
  });
  return map;
}

/** Líneas de presupuesto: [{cantidad, descripcion, precio, importe}]. */
function parseLines_(v) {
  var list = v;
  if (typeof v === 'string') {
    try { list = v ? JSON.parse(v) : []; } catch (err) { list = []; }
  }
  if (!Array.isArray(list)) list = [];
  return list.map(function (l) {
    var cantidad = round2_(Number(String((l && l.cantidad) == null ? 1 : l.cantidad).replace(',', '.')) || 0);
    var precio = round2_(Number(String((l && l.precio) || 0).replace(',', '.')) || 0);
    return {
      cantidad: cantidad,
      descripcion: String((l && l.descripcion) || '').trim().slice(0, 2000),
      precio: precio,
      importe: round2_(cantidad * precio)
    };
  }).filter(function (l) { return l.descripcion || l.precio; }).slice(0, 100);
}

function nextCounter_(key, width) {
  var props = PropertiesService.getScriptProperties();
  var n = Number(props.getProperty(key) || 1);
  props.setProperty(key, String(n + 1));
  return (new Array(width + 1).join('0') + n).slice(-width);
}

function invoiceRef_(f) {
  return String(f.serie) + '-' + String(f.numero);
}

function cleanInvoice_(f) {
  var parse = function (v) { try { return v ? JSON.parse(v) : []; } catch (err) { return []; } };
  return {
    id: f.id, serie: String(f.serie), numero: String(f.numero), ref: invoiceRef_(f), fecha: dateStr_(f.fecha),
    tipo: String(f.tipo || ''), clienteId: String(f.clienteId || ''), cliente: String(f.cliente || ''),
    clienteNif: String(f.clienteNif || ''), clienteDireccion: String(f.clienteDireccion || ''),
    referencia: String(f.referencia || ''), lineas: parse(f.lineas), base: Number(f.base || 0),
    ivaPct: Number(f.ivaPct || IVA_PCT), iva: Number(f.iva || 0), total: Number(f.total || 0),
    presupuestoId: String(f.presupuestoId || ''), entryIds: parse(f.entryIds), rectificaA: String(f.rectificaA || ''),
    rectificadaPor: String(f.rectificadaPor || ''), motivo: String(f.motivo || ''), formaPago: String(f.formaPago || ''),
    vencimiento: dateStr_(f.vencimiento), estado: String(f.estado || 'emitida'), cobradaEn: String(f.cobradaEn || '')
  };
}

function line_(cantidad, descripcion, precio) {
  return { cantidad: round2_(cantidad), descripcion: descripcion, precio: round2_(precio), importe: round2_(cantidad * precio) };
}

/** Construye la factura (cliente, líneas e importes) a partir de partes, de un presupuesto cerrado o de su anticipo. */
function buildInvoice_(req) {
  var tipo = String(req.tipo || '');
  if (TIPOS_FACTURA.indexOf(tipo) < 0) throw new AppError('Tipo de factura no válido');
  var lineas = [];
  var out = { tipo: tipo, entryIds: [], presupuestoId: '' };
  var clientId = '';
  if (tipo === 'partes') {
    var ids = {};
    (req.entryIds || []).forEach(function (id) { ids[id] = true; });
    var entries = readAll_('entries').map(cleanEntry_).filter(function (e) { return ids[e.id]; })
      .sort(function (a, b) { return (a.fecha + a.numero).localeCompare(b.fecha + b.numero); });
    if (!entries.length) throw new AppError('Elige al menos un parte');
    entries.forEach(function (e) {
      if (e.estado === 'facturado') throw new AppError('El parte ' + e.numero + ' ya está facturado');
      // Se puede facturar firmado o guardado sin firma (el jefe decide); un borrador aún no tiene horas.
      if (e.estado !== 'hecho' && e.estado !== 'por_firmar') throw new AppError('El parte ' + e.numero + ' aún es un borrador: guárdalo antes de facturarlo');
      if (e.presupuestoId) throw new AppError('El parte ' + e.numero + ' es de un presupuesto: se factura con el presupuesto');
    });
    var clientIds = entries.map(function (e) { return e.clienteId; }).filter(String);
    clientId = req.clienteId || clientIds[0] || '';
    clientIds.forEach(function (c) { if (c !== clientId) throw new AppError('Los partes son de clientes distintos'); });
    entries.forEach(function (e) {
      var cuando = ' (parte ' + e.numero + ', ' + e.fecha.split('-').reverse().join('/') + ')';
      if (e.horas) lineas.push(line_(e.horas, 'Mano de obra' + (e.tipo ? ' · ' + e.tipo.toLowerCase() : '') + cuando + (e.descripcion ? ': ' + e.descripcion : ''), e.precioHora || PRECIO_HORA));
      if (e.importeDesplazamiento) {
        var label = DESPLAZAMIENTOS[e.desplazamiento] ? ' (' + DESPLAZAMIENTOS[e.desplazamiento].label.toLowerCase() + ')' : '';
        lineas.push(line_(e.desplazamientos || 1, (e.desplazamientos > 1 ? 'Desplazamientos' : 'Desplazamiento') + label + cuando, precioDesplazamiento_(e)));
      }
      e.materialesLista.forEach(function (m) { if (m.nombre || m.precio) lineas.push(line_(1, m.nombre || 'Material', m.precio)); });
    });
    out.entryIds = entries.map(function (e) { return e.id; });
    out.referencia = entries.length === 1 ? 'Parte ' + entries[0].numero : 'Partes ' + entries.map(function (e) { return e.numero; }).join(', ');
  } else {
    var b = findById_('budgets', req.presupuestoId);
    if (!b) throw new AppError('Presupuesto no encontrado');
    b = cleanBudget_(b);
    clientId = b.clienteId;
    out.presupuestoId = b.id;
    var anticipos = readAll_('invoices').map(cleanInvoice_).filter(function (f) {
      return f.presupuestoId === b.id && f.tipo === 'anticipo' && f.estado !== 'rectificada' && f.serie === SERIE_FACTURA;
    });
    if (tipo === 'anticipo') {
      if (b.estado !== 'aceptado') throw new AppError('El anticipo se factura cuando el presupuesto está aceptado');
      if (!(b.anticipoPct > 0)) throw new AppError('Este presupuesto no tiene anticipo');
      if (anticipos.length) throw new AppError('El anticipo de este presupuesto ya está facturado (' + anticipos[0].ref + ')');
      lineas.push(line_(1, 'Anticipo del ' + b.anticipoPct + ' % a la aceptación del presupuesto ' + budgetRef_(b) + (b.asunto ? ': ' + b.asunto : ''), b.base * b.anticipoPct / 100));
      out.referencia = 'Presupuesto ' + budgetRef_(b) + ' · anticipo';
    } else {
      if (b.estado !== 'cerrado') throw new AppError('Cierra el presupuesto antes de facturarlo');
      b.lineas.forEach(function (l) { lineas.push(line_(l.cantidad, l.descripcion, l.precio)); });
      anticipos.forEach(function (f) { lineas.push(line_(1, 'A deducir: anticipo facturado en ' + f.ref, -f.base)); });
      out.referencia = 'Presupuesto ' + budgetRef_(b);
    }
  }
  var client = clientId ? findById_('clients', clientId) : null;
  if (!client) throw new AppError('Elige el cliente de la factura', 'need_client');
  if (!lineas.length) throw new AppError('La factura no tiene importes');
  out.clienteId = client.id;
  out.cliente = client.nombre;
  out.clienteNif = client.nif;
  out.clienteDireccion = client.direccion;
  out.lineas = lineas;
  out.base = round2_(lineas.reduce(function (s, l) { return s + l.importe; }, 0));
  out.ivaPct = IVA_PCT;
  out.iva = round2_(out.base * IVA_PCT / 100);
  out.total = round2_(out.base + out.iva);
  if (!(out.base > 0)) throw new AppError(tipo === 'presupuesto' ? 'El anticipo ya cubre todo el presupuesto: no hace falta otra factura' : 'El importe de la factura debe ser mayor que cero');
  return out;
}

function unmarkEntries_(ids) {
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
  var iS = cols.indexOf('firma');
  var now = new Date().toISOString();
  values.forEach(function (r) {
    if (want[r[0]] && r[iE] === 'facturado') { r[iE] = r[iS] ? 'hecho' : 'por_firmar'; r[iF] = ''; r[iM] = now; }
  });
  range.setNumberFormat('@').setValues(values);
}

function setBudgetEstado_(id, estado) {
  var found = findRow_('budgets', id);
  if (!found) return;
  found.obj.estado = estado;
  found.obj.modificado = new Date().toISOString();
  writeRow_('budgets', found.row, found.obj);
}

function cleanExpense_(g) {
  return {
    id: String(g.id), fecha: dateStr_(g.fecha), proveedor: String(g.proveedor), concepto: String(g.concepto || ''),
    categoria: String(g.categoria), ivaPct: Number(g.ivaPct), base: Number(g.base), iva: Number(g.iva),
    total: Number(g.total), repite: isTrue_(g.repite), origen: 'manual'
  };
}

/** AAAA-MM, aunque la hoja lo haya convertido en fecha. */
function monthStr_(v) {
  return dateStr_(v).slice(0, 7);
}

/** Apunta los gastos que se repiten y ya tocan (hasta hoy), copiando el último de cada serie. Devuelve todos. */
function repeatExpenses_() {
  var hoy = dateStr_(new Date());
  var due = function (rows) {
    var series = {};
    rows.forEach(function (g) {
      var s = series[g.serie] || (series[g.serie] = { last: null, root: null });
      if (!s.last || monthStr_(g.mes) > monthStr_(s.last.mes)) s.last = g;
      if (String(g.id) === String(g.serie)) s.root = g;
    });
    var out = [];
    Object.keys(series).forEach(function (k) {
      var last = series[k].last;
      if (!isTrue_(last.repite)) return;
      var day = Number(dateStr_((series[k].root || last).fecha).slice(8, 10));
      var ym = monthStr_(last.mes).split('-').map(Number);
      while (true) {
        ym = ym[1] === 12 ? [ym[0] + 1, 1] : [ym[0], ym[1] + 1];
        // Un gasto del día 31 va al último día en los meses más cortos.
        var d = Math.min(day, new Date(ym[0], ym[1], 0).getDate());
        var mes = ym[0] + '-' + ('0' + ym[1]).slice(-2);
        var fecha = mes + '-' + ('0' + d).slice(-2);
        if (fecha > hoy) break;
        var row = {};
        SHEETS.expenses.cols.forEach(function (c) { row[c] = last[c]; });
        row.id = Utilities.getUuid();
        row.fecha = fecha;
        row.mes = mes;
        row.borrado = 'FALSE';
        row.creado = row.modificado = new Date().toISOString();
        out.push(row);
      }
    });
    return out;
  };
  var rows = readAll_('expenses');
  if (!due(rows).length) return rows;
  return withLock_(function () {
    // Se vuelve a leer dentro del bloqueo: otra petición puede haberlos apuntado ya.
    var fresh = readAll_('expenses');
    var add = due(fresh);
    add.forEach(function (r) { appendRow_('expenses', r); });
    return fresh.concat(add);
  });
}

function cleanClient_(c) {
  return {
    id: c.id, nombre: String(c.nombre || ''), nif: String(c.nif || ''), direccion: String(c.direccion || ''),
    telefono: String(c.telefono || ''), email: String(c.email || ''), notas: String(c.notas || ''),
    activo: c.activo === '' || isTrue_(c.activo)
  };
}

function dateStr_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  return String(v || '');
}

function isTrue_(v) {
  return v === true || String(v).toUpperCase() === 'TRUE';
}
