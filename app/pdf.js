// Descarga de PDF de verdad (archivo .pdf) a partir de la hoja A4 (.sheet) de presupuestos y facturas.
// Las librerías se cargan solo al pulsar el botón (y quedan en caché para usar sin conexión).
const loaded = {};
// Una hoja que se pasa hasta un 30 % se reduce para que quepa en una página; si es más larga, usa varias.
export const MAX_SHRINK = 1.3;
function loadScript(src) {
  if (!loaded[src]) {
    loaded[src] = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.onload = resolve;
      s.onerror = () => { delete loaded[src]; reject(new Error('No se pudo cargar el generador de PDF. Revisa la conexión.')); };
      document.head.appendChild(s);
    });
  }
  return loaded[src];
}

/** En la app Android de la tablet la descarga normal no funciona: el PDF se pasa a la app, que lo abre. */
function savePdf(pdf, filename) {
  if (window.PartioTablet?.saveFile) {
    window.PartioTablet.saveFile(filename, 'application/pdf', pdf.output('datauristring').split(',')[1]);
  } else {
    pdf.save(filename);
  }
}

/** Genera un PDF A4 de la hoja y lo descarga (o lo abre en iPad/iPhone). */
export async function downloadSheetPdf(sheet, filename) {
  await Promise.all([loadScript('vendor/html2canvas.min.js'), loadScript('vendor/jspdf.umd.min.js')]);
  // Copia de la hoja a tamaño real fuera de la pantalla (en móvil se ve reducida).
  const holder = document.createElement('div');
  holder.className = 'pdf-render';
  const clone = sheet.cloneNode(true);
  holder.appendChild(clone);
  document.body.appendChild(holder);
  try {
    await Promise.all([...clone.querySelectorAll('img')].map((img) => (img.complete ? null : new Promise((r) => { img.onload = img.onerror = r; }))));
    if (document.fonts?.ready) await document.fonts.ready;
    fitOnePage(clone);
    const canvas = await window.html2canvas(clone, { scale: 2.5, backgroundColor: '#ffffff', useCORS: true, logging: false });
    const { jsPDF } = window.jspdf;
    const pdf = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait', compress: true });
    const pageW = 210;
    const pageH = 297;
    const pxPerMm = canvas.width / pageW;
    const pagePx = Math.round(pageH * pxPerMm);
    // Si se pasa poco de una hoja, se reduce un poco para que quepa en una sola página.
    const pages = canvas.height <= pagePx * MAX_SHRINK ? 1 : Math.ceil(canvas.height / pagePx);
    if (pages === 1) {
      const k = Math.min(1, pagePx / canvas.height);
      const w = pageW * k;
      pdf.addImage(canvas.toDataURL('image/jpeg', 0.92), 'JPEG', (pageW - w) / 2, 0, w, (canvas.height / pxPerMm) * k);
      pdf.setProperties({ title: filename.replace(/\.pdf$/, ''), creator: 'Partio' });
      savePdf(pdf, filename);
      return;
    }
    for (let i = 0; i < pages; i++) {
      const part = document.createElement('canvas');
      part.width = canvas.width;
      part.height = Math.min(pagePx, canvas.height - i * pagePx);
      const ctx = part.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, part.width, part.height);
      ctx.drawImage(canvas, 0, -i * pagePx);
      if (i) pdf.addPage();
      pdf.addImage(part.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, pageW, part.height / pxPerMm);
    }
    pdf.setProperties({ title: filename.replace(/\.pdf$/, ''), creator: 'Partio' });
    savePdf(pdf, filename);
  } finally {
    holder.remove();
  }
}

/** Ajusta la hoja a una página A4: recorta el hueco en blanco de la tabla de conceptos si se pasa. */
export function fitOnePage(sheet) {
  const pagePx = sheet.offsetWidth * 297 / 210;
  const fill = sheet.querySelector('tr.fill td');
  sheet.style.minHeight = '0';
  const over = sheet.scrollHeight - pagePx;
  if (fill) {
    const cur = fill.getBoundingClientRect().height;
    if (over > 0) fill.style.height = Math.max(0, cur - over - 2) + 'px';
    else fill.style.height = cur + 'px';
  }
  // Altura exacta de un A4 cuando cabe (el pie queda abajo del todo).
  if (sheet.scrollHeight <= pagePx + 1) sheet.style.height = pagePx + 'px';
  else sheet.style.height = 'auto';
}

/** Imprimir (botón o Ctrl+P): mismo ajuste a una página que la descarga. Al terminar se deja la hoja como estaba. */
let undoPrint = null;
window.addEventListener('beforeprint', () => {
  const sheet = document.querySelector('.view > .sheet');
  if (!sheet || undoPrint) return;
  const fill = sheet.querySelector('tr.fill td');
  const before = [sheet.getAttribute('style'), fill?.getAttribute('style')];
  undoPrint = () => {
    [sheet, fill].forEach((el, i) => {
      if (!el) return;
      if (before[i] == null) el.removeAttribute('style'); else el.setAttribute('style', before[i]);
    });
  };
  sheet.style.zoom = '1'; // en pantallas estrechas se ve reducida: se mide a tamaño real
  fitOnePage(sheet);
  const pagePx = sheet.offsetWidth * 297 / 210;
  const ratio = sheet.scrollHeight / pagePx;
  if (ratio > MAX_SHRINK) return; // de verdad necesita varias páginas
  // Un pelo menos que el A4: con el alto exacto, el redondeo puede sacar una segunda hoja en blanco.
  if (ratio <= 1.001) sheet.style.height = (pagePx - 2) + 'px';
  else sheet.style.zoom = String(0.995 / ratio);
});
window.addEventListener('afterprint', () => { undoPrint?.(); undoPrint = null; });

export const pdfName = (kind, ref, cliente) =>
  `${kind} ${ref} ${String(cliente || '').replace(/[\\/:*?"<>|]+/g, ' ').trim()}`.replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '') + '.pdf';
