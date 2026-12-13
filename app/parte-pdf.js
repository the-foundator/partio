// Hoja A4 del parte de trabajo (misma plantilla que presupuestos y facturas) y su descarga en PDF.
import { call, store } from './api.js';
import { esc, num2, partTotals } from './ui.js';
import { EMPRESA } from './empresa.js';
import { downloadSheetPdf, pdfName } from './pdf.js';

const dmy = (iso) => String(iso || '').split('-').reverse().join('/');
const qty = (n) => String(Math.round(Number(n || 0) * 100) / 100).replace('.', ',');

function firmadoTxt(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d)) return '';
  return `${d.toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric' })} a las ${d.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}`;
}

export function partSheet(e, cfg) {
  const t = partTotals(e, cfg);
  const desp = e.desplazamiento && cfg.desplazamientos[e.desplazamiento];
  const signed = e.estado === 'hecho' || e.estado === 'facturado';
  const lines = [];
  if (Number(e.horas)) lines.push([qty(e.horas), `Mano de obra${e.tipo ? ` (${esc(e.tipo)})` : ''}`, t.precioHora, t.importeHoras]);
  if (desp) lines.push([t.numDesplazamientos, `${t.numDesplazamientos > 1 ? 'Desplazamientos' : 'Desplazamiento'} (${esc(desp.label.toLowerCase())})`, t.precioDesplazamiento, t.importeDesplazamiento]);
  t.materiales.forEach((m) => lines.push([1, esc(m.nombre) + (m.sitio ? `<div class="sh-sub">Comprado en: ${esc(m.sitio)}</div>` : ''), Number(String(m.precio).replace(',', '.')) || 0, Number(String(m.precio).replace(',', '.')) || 0]));
  const rows = lines.map(([c, d, p, i]) => `<tr><td class="c">${c}</td><td class="d">${d}</td><td class="n">${num2(p)}</td><td class="n">${num2(i)}</td></tr>`).join('');
  return `
  <article class="sheet sh-parte">
    <header class="sh-head">
      <div class="sh-co">
        <img src="img/logo.jpg" alt="${esc(EMPRESA.nombre)}">
        ${EMPRESA.lineas.map((l) => `<div>${esc(l)}</div>`).join('')}
      </div>
      <div class="sh-right">
        <div class="sh-title">PARTE DE TRABAJO</div>
        <div class="sh-box">
          <strong>${esc(e.cliente || '')}</strong>
          ${e.clienteNif ? `<div>N.I.F. ${esc(e.clienteNif)}</div>` : ''}
          <div class="pre">${esc(e.clienteDireccion || e.direccion || '')}</div>
        </div>
        <table class="sh-num"><tr><th>Nº PARTE</th><th>FECHA</th></tr><tr><td>P &nbsp; ${esc(e.numero || '—')}</td><td>${esc(dmy(e.fecha))}</td></tr></table>
      </div>
    </header>
    <table class="sh-info">
      <tr><th>TIPO DE TRABAJO</th><th>TÉCNICO</th><th>HORAS</th><th>REF. PRESUPUESTO</th></tr>
      <tr><td>${esc(e.tipo || '—')}</td><td>${esc(e.trabajador || '')}</td><td>${qty(e.horas)} h</td><td>${esc(e.presupuestoNumero || '—')}</td></tr>
    </table>
    ${e.clienteDireccion && e.direccion && e.direccion !== e.clienteDireccion ? `<p class="sh-lugar"><strong>Lugar del trabajo:</strong> ${esc(e.direccion)}</p>` : ''}
    <div class="sh-concepto plain c">TRABAJO REALIZADO</div>
    <div class="sh-desc pre">${esc(e.descripcion || '')}</div>
    ${e.notas ? `<p class="sh-lugar"><strong>Notas:</strong> ${esc(e.notas)}</p>` : ''}
    <table class="sh-lines">
      <thead><tr><th>CANTIDAD</th><th>DESCRIPCIÓN</th><th>PRECIO UNID</th><th>TOTAL</th></tr></thead>
      <tbody>${rows}<tr class="fill"><td style="height:${Math.max(8, 40 - lines.length * 6)}mm"></td><td></td><td></td><td></td></tr></tbody>
    </table>
    <div class="sh-tot"><div class="sh-iva">IVA NO INCLUIDO</div><div class="sh-total"><span>TOTAL:</span><span>${num2(t.total)} €</span></div></div>
    <p class="sh-decl">El cliente declara que los trabajos descritos se han realizado a su conformidad.</p>
    <div class="sh-firmas">
      <div><div class="sh-fh">EL TÉCNICO</div><div class="sh-fb"><strong>${esc(e.trabajador || '')}</strong><div class="sh-sub">KLIMABROS, S.L.</div></div></div>
      <div><div class="sh-fh">CONFORMIDAD DEL CLIENTE</div><div class="sh-fb">
        <div class="sh-sig">${signed && e.firma ? `<img src="${esc(e.firma)}" alt="Firma del cliente">` : ''}</div>
        <div>Nombre: ${esc(signed ? e.firmante || '' : '')}</div>
        <div>DNI: ${esc(signed ? e.firmanteDni || '' : '')}</div>
        <div class="sh-sub">${signed ? `Firmado el ${esc(firmadoTxt(e.firmadoEn))}` : 'Pendiente de firma'}</div>
      </div></div>
    </div>
    <footer class="sh-foot">${esc(EMPRESA.registro)}</footer>
  </article>`;
}

/** Descarga el parte en PDF. Pide al servidor la versión completa (firma y ficha del cliente); sin conexión usa la de la tablet. */
export async function downloadPartPdf(e) {
  let full = e;
  if (!store.queue().some((q) => q.id === e.id)) {
    try { full = { ...e, ...(await call('getEntry', { id: e.id })) }; } catch { /* sin conexión: lo que hay en la tablet */ }
  }
  const tmp = document.createElement('div');
  tmp.innerHTML = partSheet(full, store.config());
  await downloadSheetPdf(tmp.firstElementChild, pdfName('Parte', full.numero || '', full.cliente));
}
