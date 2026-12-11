// Datos de prueba para ver Partio con vida (diciembre 2026).
//
// Cómo usarlo: entra en la app como Administrador, abre la consola del
// navegador (F12) y pega este archivo entero. Usa la API normal de la app,
// así que pasa por las mismas reglas que si lo hicieras a mano.
//
// Todo lo que crea lleva la marca DEMO: los clientes tienen "DATOS DE PRUEBA"
// en las notas y sus nombres acaban en "(demo)". Se borra con el reinicio
// completo de datos antes de empezar en 2027.
(async () => {
  const MARCA = 'DATOS DE PRUEBA';
  const { API_URL } = await import('./config.js');
  const token = JSON.parse(localStorage.getItem('partio.session') || 'null')?.token;
  if (!token) throw new Error('Entra primero como Administrador');
  const call = async (action, params = {}) => {
    const r = await fetch(API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ action, token, ...params }) });
    const b = await r.json();
    if (!b.ok) throw new Error(action + ': ' + b.error);
    return b.data;
  };
  const log = (...a) => console.log('[demo]', ...a);

  if ((await call('listClients')).some((c) => c.notas === MARCA)) throw new Error('Los datos de prueba ya están cargados');

  // Firma de mentira: un garabato en un canvas.
  const firma = (seed) => {
    const c = document.createElement('canvas'); c.width = 300; c.height = 100;
    const g = c.getContext('2d'); g.lineWidth = 2.5; g.strokeStyle = '#1a1a2e'; g.lineCap = 'round';
    g.beginPath(); g.moveTo(20, 60);
    for (let x = 20; x < 260; x += 8) g.lineTo(x, 50 + Math.sin(x / (9 + seed)) * 22 + Math.cos(x / 5) * 6);
    g.stroke();
    return c.toDataURL('image/png');
  };

  // Trabajador
  const workers = await call('listWorkers');
  const tec = workers.find((w) => w.rol !== 'admin' && w.activo !== false) || workers[0];
  log('Trabajador:', tec.nombre);

  // Clientes
  const C = {};
  for (const [k, c] of Object.entries({
    comunidad: { nombre: 'Comunidad de Propietarios Rambla 42 (demo)', nif: 'H08123456', direccion: 'Rambla de Sabadell 42, 08201 Sabadell (Barcelona)', telefono: '937 25 41 10', email: 'admin.rambla42@example.com' },
    restaurante: { nombre: 'Restaurante El Racó del Vallès S.L. (demo)', nif: 'B65874123', direccion: 'Carrer de Sant Jaume 18, 08210 Barberà del Vallès (Barcelona)', telefono: '937 18 22 64', email: 'reservas@example.com' },
    marta: { nombre: 'Marta Puig Ferrer (demo)', nif: '38145672K', direccion: 'Carrer del Pi 7, 3º 1ª, 08202 Sabadell (Barcelona)', telefono: '654 32 18 90', email: 'marta.puig@example.com' },
    clinica: { nombre: 'Clínica Dental Somriure S.L.P. (demo)', nif: 'B66321547', direccion: 'Avinguda de Catalunya 95, 08290 Cerdanyola del Vallès (Barcelona)', telefono: '935 80 47 12', email: 'info@example.com' },
    nexus: { nombre: 'Oficinas Nexus Terrassa S.L. (demo)', nif: 'B67012398', direccion: 'Carrer de la Rasa 120, 08221 Terrassa (Barcelona)', telefono: '937 83 90 55', email: 'mantenimiento@example.com' },
    jordi: { nombre: 'Jordi Casals Vidal (demo)', nif: '46789123P', direccion: 'Carrer de Montserrat 23, 08210 Barberà del Vallès (Barcelona)', telefono: '689 41 27 03', email: 'jcasals@example.com' }
  })) C[k] = await call('saveClient', { client: { ...c, notas: MARCA } });
  log('Clientes creados');

  // Presupuestos
  const ppto = (cliente, fecha, asunto, lineas, horasPrevistas, anticipoPct) =>
    call('saveBudget', { budget: { clienteId: C[cliente].id, fecha, asunto, lineas, horasPrevistas, anticipoPct, validez: 15, notas: '' } });
  const B = {};
  B.jordi = await ppto('jordi', '2026-10-15', 'Sustitución de split en dormitorio', [
    { cantidad: 1, descripcion: 'Split 1x1 inverter 2.500 frigorías, A++', precio: 690 },
    { cantidad: 5, descripcion: 'Mano de obra de instalación (horas)', precio: 40 },
    { cantidad: 1, descripcion: 'Tubería frigorífica, soportes y canaleta', precio: 95 },
    { cantidad: 1, descripcion: 'Desplazamiento', precio: 20 }], 5, 0);
  B.comunidad = await ppto('comunidad', '2026-10-28', 'Renovación de extractores del parking', [
    { cantidad: 2, descripcion: 'Extractor helicoidal trifásico', precio: 1180 },
    { cantidad: 12, descripcion: 'Mano de obra (horas)', precio: 40 },
    { cantidad: 1, descripcion: 'Desplazamiento', precio: 20 }], 12, 50);
  B.clinica = await ppto('clinica', '2026-11-03', 'Mantenimiento anual climatización (4 equipos)', [
    { cantidad: 4, descripcion: 'Revisión, limpieza de filtros y baterías por equipo', precio: 65 },
    { cantidad: 1, descripcion: 'Control de fugas y presiones', precio: 80 },
    { cantidad: 1, descripcion: 'Desplazamiento', precio: 20 }], 6, 0);
  B.restaurante = await ppto('restaurante', '2026-11-18', 'Climatización del comedor: 2 conductos', [
    { cantidad: 2, descripcion: 'Equipo de conductos 5.000 frigorías inverter', precio: 1850 },
    { cantidad: 24, descripcion: 'Mano de obra de instalación (horas)', precio: 40 },
    { cantidad: 1, descripcion: 'Rejillas, plenum y conducto de fibra', precio: 640 },
    { cantidad: 3, descripcion: 'Desplazamiento', precio: 20 }], 24, 50);
  B.marta = await ppto('marta', '2026-12-02', 'Aerotermia para ACS 200 L', [
    { cantidad: 1, descripcion: 'Bomba de calor para ACS 200 L', precio: 1590 },
    { cantidad: 8, descripcion: 'Mano de obra (horas)', precio: 40 },
    { cantidad: 1, descripcion: 'Material hidráulico y valvulería', precio: 210 },
    { cantidad: 1, descripcion: 'Desplazamiento', precio: 20 }], 8, 40);
  B.nexus = await ppto('nexus', '2026-12-09', 'Sistema VRV para planta 2 (6 unidades interiores)', [
    { cantidad: 1, descripcion: 'Unidad exterior VRV 22 kW', precio: 6900 },
    { cantidad: 6, descripcion: 'Unidad interior cassette', precio: 780 },
    { cantidad: 40, descripcion: 'Mano de obra (horas)', precio: 40 },
    { cantidad: 1, descripcion: 'Material frigorífico, desagües y control', precio: 1450 },
    { cantidad: 5, descripcion: 'Desplazamiento', precio: 30 }], 40, 30);
  log('Presupuestos creados');
  for (const k of ['jordi', 'clinica', 'restaurante', 'marta']) await call('setBudgetState', { id: B[k].id, estado: 'aceptado' });
  await call('setBudgetState', { id: B.comunidad.id, estado: 'rechazado' });

  // Trabajos en el calendario: assignEntry los deja "por hacer".
  const asignar = (cliente, fecha, clase, tipo, descripcion, presupuesto) =>
    call('assignEntry', { entry: { trabajadorId: tec.id, fecha, clase, tipo, descripcion, clienteId: C[cliente].id, presupuestoId: presupuesto ? B[presupuesto].id : '' } });
  // Rellenar el parte como si lo hubiera hecho el técnico (y firmar si toca).
  let n = 0;
  const rellenar = (e, estado, horas, desplazamiento, materiales = [], firmante = '') =>
    call('saveEntry', { entry: { id: e.id, fecha: e.fecha, cliente: e.cliente, tipo: e.tipo, direccion: e.direccion, descripcion: e.descripcion,
      horas, desplazamiento, materiales, notas: '', estado, firma: estado === 'hecho' ? firma(n++ % 5) : '', firmante } });

  // Órdenes de presupuesto
  const oJordi = await asignar('jordi', '2026-10-22', 'orden', 'Instalación', 'Montaje del split del dormitorio', 'jordi');
  await rellenar(oJordi, 'hecho', 5, 'menos50', [], 'Jordi Casals');
  const oClinica = await asignar('clinica', '2026-11-25', 'orden', 'Mantenimiento', 'Revisión anual de los 4 equipos', 'clinica');
  await rellenar(oClinica, 'hecho', 6, 'menos50', [{ nombre: 'Filtros de recambio (4 u.)', sitio: 'Salvador Escoda', precio: 48 }], 'Dra. Laura Soler');
  const oRest1 = await asignar('restaurante', '2026-12-10', 'orden', 'Instalación', 'Día 1: unidades exteriores en cubierta y líneas frigoríficas', 'restaurante');
  await rellenar(oRest1, 'hecho', 8, 'menos50', [], 'Pere (encargado)');
  await asignar('restaurante', '2026-12-11', 'orden', 'Instalación', 'Día 2: conductos, plenum y rejillas del comedor', 'restaurante');
  await asignar('restaurante', '2026-12-14', 'orden', 'Instalación', 'Día 3: puesta en marcha y prueba con el cliente', 'restaurante');
  await asignar('marta', '2026-12-16', 'orden', 'Instalación', 'Montaje de la bomba de calor ACS', 'marta');
  await call('setBudgetState', { id: B.jordi.id, estado: 'cerrado' });
  await call('setBudgetState', { id: B.clinica.id, estado: 'cerrado' });
  log('Órdenes creadas');

  // Partes y SAT sueltos
  const p1 = await asignar('comunidad', '2026-11-12', 'sat', 'Reparación', 'El extractor del parking no arranca');
  await rellenar(p1, 'hecho', 2.5, 'menos50', [{ nombre: 'Condensador de arranque 20 µF', sitio: 'Salvador Escoda', precio: 18.5 }], 'Presidente comunidad');
  const p2 = await asignar('marta', '2026-11-27', 'parte', 'Mantenimiento', 'Limpieza y revisión del split del salón');
  await rellenar(p2, 'hecho', 1.5, 'menos50', [], 'Marta Puig');
  const p3 = await asignar('comunidad', '2026-12-04', 'sat', 'Reparación', 'Fuga de agua en la máquina de la portería');
  await rellenar(p3, 'hecho', 2, 'menos50', [{ nombre: 'Bomba de condensados', sitio: 'Salvador Escoda', precio: 62 }, { nombre: 'Tubo de desagüe 16 mm', sitio: 'Leroy Merlin', precio: 7.9 }], 'Conserje');
  const p4 = await asignar('jordi', '2026-12-09', 'sat', 'Reparación', 'El split no enfría: recarga de gas');
  await rellenar(p4, 'hecho', 1.5, 'menos50', [{ nombre: 'Gas R32 (1 kg)', sitio: 'Salvador Escoda', precio: 45 }], 'Jordi Casals');
  const p5 = await asignar('nexus', '2026-12-10', 'parte', 'Mantenimiento', 'Revisión trimestral de los cassettes de planta 1');
  await rellenar(p5, 'por_firmar', 3, 'mas50', [{ nombre: 'Spray limpiador de baterías', sitio: 'Leroy Merlin', precio: 12.5 }]);
  await asignar('nexus', '2026-12-11', 'sat', 'Reparación', 'Termostato de la sala de reuniones no responde');
  await asignar('comunidad', '2026-12-12', 'sat', 'Reparación', 'Urgente: alarma en el extractor del parking');
  await asignar('clinica', '2026-12-15', 'parte', 'Mantenimiento', 'Revisar ruido en el equipo del gabinete 2');
  await asignar('jordi', '2026-12-17', 'parte', 'Mantenimiento', 'Revisión de la instalación del split nuevo');
  await asignar('nexus', '2026-12-18', 'parte', 'Mantenimiento', 'Visita para medir la planta 2 (presupuesto VRV)');
  await asignar('restaurante', '2026-12-21', 'parte', 'Mantenimiento', 'Limpieza de la campana y revisión de la cámara');
  log('Partes creados');

  // Facturas, en orden de fecha para que la numeración sea correlativa.
  const f1 = await call('createInvoice', { tipo: 'presupuesto', presupuestoId: B.jordi.id, fecha: '2026-10-30', vencimiento: '2026-11-29', formaPago: 'TRANSFERENCIA BANCARIA' });
  const f2 = await call('createInvoice', { tipo: 'partes', entryIds: [p1.id], fecha: '2026-11-15', vencimiento: '2026-12-15', formaPago: 'TRANSFERENCIA BANCARIA' });
  const f3 = await call('createInvoice', { tipo: 'anticipo', presupuestoId: B.restaurante.id, fecha: '2026-11-20', vencimiento: '2026-11-20', formaPago: 'TRANSFERENCIA BANCARIA' });
  await call('createInvoice', { tipo: 'partes', entryIds: [p2.id], fecha: '2026-11-30', vencimiento: '2026-12-30', formaPago: 'TRANSFERENCIA BANCARIA' });
  for (const f of [f1, f2, f3]) await call('setInvoicePaid', { id: f.id, paid: true });
  log('Facturas creadas. Listo: recarga la página.');
})().catch((e) => console.error('[demo]', e.message));
