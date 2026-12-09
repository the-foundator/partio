# Partio

Software para integrar partes de trabajo a Holded.

Los técnicos registran cada visita de mantenimiento desde la tablet (trabajo, horas, dirección con GPS, trabajo realizado y materiales). El administrador revisa las horas y las añade a la factura del presupuesto en Holded.

**Web de la app:** https://the-foundator.github.io/partio/ (cuando esté publicada)

## Cómo está hecho

| Parte | Dónde vive | Qué hace |
|---|---|---|
| `app/` | GitHub Pages | La web que usan los técnicos. Funciona sin conexión y se instala en la tablet. |
| `backend/` | Google Apps Script, en la cuenta de Google de la empresa | Guarda los datos en la hoja de Google "Partio datos" y, más adelante, habla con Holded. Aquí se guardará la clave de Holded, nunca en la web. |
| `tests/` | — | Pruebas del backend con Node (`npm test`). |

## Estado

- [x] **Hito 1: registro de horas.** Entrar con PIN, nueva visita con GPS, mis horas, modo sin conexión, gestión de trabajadores y trabajos.
- [x] **Hito 2: revisión y clientes.** Trabajos desde los presupuestos de Holded, pantalla de revisión (aprobar visitas) y resumen de horas.
- [x] **Hito 3: facturación.** Añadir las horas aprobadas a la factura en borrador que sale del presupuesto en Holded, con exportación CSV como alternativa.
- [ ] **Prueba real** con la cuenta de Holded de la empresa antes del 1 de enero.

## Cómo se factura

1. El trabajo se abre desde un presupuesto de Holded (*Trabajos*).
2. Los técnicos registran sus visitas en ese trabajo.
3. El administrador aprueba las visitas (*Revisión*).
4. En *Facturación* elige el trabajo, pone el precio por hora (la app recuerda el último de cada cliente) y pulsa **Añadir a la factura en Holded**:
   - la primera vez, la app convierte el presupuesto en una **factura en borrador** y le añade las horas;
   - las siguientes, añade las horas a esa misma factura mientras siga en borrador;
   - si la factura ya está aprobada, no la toca y ofrece crear una factura nueva solo con las horas.
5. El administrador revisa la factura en Holded y la aprueba. Las visitas quedan marcadas como *facturadas* y no se pueden cobrar dos veces.

Sin clave de Holded, **Exportar CSV** descarga las mismas líneas y **Marcar como facturadas** apunta el número de factura.

## Puesta en marcha (una sola vez)

1. **Backend:** sigue los pasos de [backend/README.md](backend/README.md). Al final tendrás una dirección que termina en `/exec`.
2. **Dirección del backend en GitHub:** en este repositorio, ve a *Settings → Secrets and variables → Actions → pestaña Variables → New repository variable*. Nombre: `PARTIO_API_URL`. Valor: la dirección `/exec`.
3. **Activar GitHub Pages:** *Settings → Pages → Build and deployment → Source:* **GitHub Actions**.
4. Cada vez que se fusiona algo en `main`, la app se prueba y se publica sola. Para publicar a mano: *Actions → Publicar en GitHub Pages → Run workflow*.
5. Abre la web, entra como **Administrador** con el PIN **1234** y cámbialo enseguida en *Ajustes*. Después añade a los técnicos (con su PIN) y los trabajos abiertos.

## Instalar en la tablet

Abre la web en Chrome (Android) o Safari (iPad) y elige **Añadir a pantalla de inicio**. La app se abrirá como una aplicación normal y funcionará sin cobertura: las visitas se guardan en la tablet y se envían solas al volver la conexión.

## Desarrollo

```bash
npm test                     # pruebas del backend
npx serve app                # ver la web en local (pon una dirección de prueba en app/config.js)
```
