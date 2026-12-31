# Partio

Software para integrar partes de trabajo a Holded.

Los técnicos rellenan el **parte de trabajo** en la tablet (cliente, dirección con GPS, tipo de trabajo, descripción, materiales, horas y desplazamiento). El cliente lo lee y lo **firma en la misma tablet**. El administrador añade los partes firmados a la factura del presupuesto en Holded.

**Web de la app:** https://the-foundator.github.io/partio/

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
- [x] **Partes con firma.** Tres estados (por hacer, por firmar, hecho), precio por hora de cada trabajador (40 € si no se cambia), desplazamiento de 20 € o 30 €, tabla de materiales y firma del cliente en la tablet.
- [ ] **Prueba real** con la cuenta de Holded de la empresa antes del 1 de enero.

## Estados del parte

| Estado | Cuándo |
|---|---|
| **Por hacer** | El técnico ha pulsado *Guardar borrador*: el parte está a medias. |
| **Por firmar** | El técnico ha pulsado *Guardar parte*. Sale el parte con los importes para que el cliente lo lea. Si no está de acuerdo, *Editar parte* y volver a guardar. |
| **Hecho** | El cliente ha firmado con el dedo. Ya no se puede cambiar (el administrador puede *Reabrir*, que borra la firma). |
| **Facturado** | El administrador lo ha pasado a Holded. |

Importes: horas × **el precio del trabajador** (Ajustes → Trabajadores; 40 € si no se cambia), desplazamiento **menos de 50 km = 20 €**, **más de 50 km = 30 €**, más la suma de los materiales. Todo sin IVA. Se cambian en `backend/Code.gs` (`PRECIO_HORA` y `DESPLAZAMIENTOS`).

## Cómo se factura

1. El trabajo se abre desde un presupuesto de Holded (*Trabajos*).
2. Los técnicos hacen los partes de ese cliente y el cliente los firma.
3. En *Facturación* el administrador elige el cliente, marca los partes firmados y pulsa **Añadir a la factura en Holded**. Cada parte añade una línea de horas, una de desplazamiento y una por material:
   - la primera vez, la app convierte el presupuesto en una **factura en borrador** y le añade las líneas;
   - las siguientes, las añade a esa misma factura mientras siga en borrador;
   - si la factura ya está aprobada, no la toca y ofrece crear una factura nueva solo con los partes.
4. El administrador revisa la factura en Holded y la aprueba. Los partes quedan *facturados* y no se pueden cobrar dos veces.

Sin clave de Holded, **Exportar CSV** descarga las mismas líneas y **Marcar como facturados** apunta el número de factura.

## Puesta en marcha (una sola vez)

1. **Backend:** sigue los pasos de [backend/README.md](backend/README.md). Al final tendrás una dirección que termina en `/exec`.
2. **Dirección del backend en GitHub:** en este repositorio, ve a *Settings → Secrets and variables → Actions → pestaña Variables → New repository variable*. Nombre: `PARTIO_API_URL`. Valor: la dirección `/exec`.
3. **Activar GitHub Pages:** *Settings → Pages → Build and deployment → Source:* **GitHub Actions**.
4. Cada vez que se fusiona algo en `main`, la app se prueba y se publica sola. Para publicar a mano: *Actions → Publicar en GitHub Pages → Run workflow*.
5. Abre la web, entra como **Administrador** con el PIN **1234** y cámbialo enseguida en *Ajustes*. Después añade a los técnicos (con su PIN) y los trabajos abiertos.

## Instalar en la tablet o el móvil

- **iPhone / iPad:** abre la web en **Safari**, pulsa el botón de compartir y elige **Añadir a pantalla de inicio**. Se abre a pantalla completa, sin barras de Safari.
- **Android:** abre la web en Chrome, menú ⋮ y **Instalar aplicación** (o *Añadir a pantalla de inicio*).

Funciona sin cobertura: los partes (y las firmas) se guardan en el aparato y se envían solos al volver la conexión.

## Desarrollo

```bash
npm test                     # pruebas del backend
npx serve app                # ver la web en local (pon una dirección de prueba en app/config.js)
```
