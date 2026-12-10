// Descarga de PDF de verdad (archivo .pdf) a partir de la hoja A4 (.sheet) de presupuestos y facturas.
// Las librerías se cargan solo al pulsar el botón (y quedan en caché para usar sin conexión).
const loaded = {};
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
    const canvas = await window.html2canvas(clone, { scale: 2.5, backgroundColor: '#ffffff', useCORS: true, logging: false });
    const { jsPDF } = window.jspdf;
    const pdf = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait', compress: true });
    const pageW = 210;
    const pageH = 297;
    const pxPerMm = canvas.width / pageW;
    const pagePx = Math.round(pageH * pxPerMm);
    const pages = Math.max(1, Math.ceil((canvas.height - 2) / pagePx));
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
    pdf.save(filename);
  } finally {
    holder.remove();
  }
}

export const pdfName = (kind, ref, cliente) =>
  `${kind} ${ref} ${String(cliente || '').replace(/[\\/:*?"<>|]+/g, ' ').trim()}`.replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '') + '.pdf';
