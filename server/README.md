# Servidor propio de Partio

Sustituye a Google Apps Script + Sheets por un servidor en el taller. La app sigue en GitHub Pages; solo cambia la dirección de la API (`PARTIO_API_URL`).

- **Misma lógica:** `runtime.js` ejecuta `backend/Code.gs` sin cambios dentro de Node. Las llamadas a la hoja (`getRange`, `setValues`, `deleteRow`...) se guardan en SQLite: una tabla por pestaña, una columna por columna. Un arreglo en Code.gs vale para los dos backends.
- **Una transacción por petición:** si una acción falla, no queda nada a medias.
- **Sin dependencias:** Node 24 con `node:sqlite`. La imagen ocupa unos 250 MB.
- **Holded:** sus acciones responden "Holded no está conectado en este servidor".
- **Tests:** `npm test` (Apps Script simulado) y `npm run test:sqlite` (los mismos tests contra este servidor). GitHub Actions ejecuta los dos.

## Contenedores (`compose.yml`)

| Contenedor | Qué hace |
| --- | --- |
| `api` | La API en el puerto 8080. Datos en `server/data/partio.db`. |
| `cloudflared` | Cloudflare Tunnel: publica `api.partio.es` sin abrir puertos en el router. |
| `offsite` | Cada 15 min sube `server/backups/` a Cloudflare R2 y/o al servidor de casa (rclone). |

## Instalar o actualizar

En el servidor (Ubuntu o Debian):

```sh
curl -fsSL https://raw.githubusercontent.com/the-foundator/partio/main/server/install.sh | sudo bash
```

Instala Docker si falta, activa las actualizaciones de seguridad automáticas, descarga el código en `/opt/partio`, crea `server/.env` y arranca todo. Para actualizar, `sudo /opt/partio/server/install.sh`.

Al arrancar sin datos se crea el usuario **Administrador con PIN 1234**: cámbialo nada más entrar.

## Cloudflare Tunnel

1. Cloudflare > Zero Trust > Networks > Tunnels > **Create a tunnel** > Cloudflared. Nombre: `partio`.
2. Copia el token (lo que va después de `--token`) en `TUNNEL_TOKEN` de `/opt/partio/server/.env`.
3. En **Public hostnames**: subdominio `api`, dominio `partio.es`, servicio `HTTP` y URL `api:8080`.
4. `cd /opt/partio/server && sudo docker compose up -d`. Prueba: `https://api.partio.es/health` devuelve `{"ok":true,"app":"partio"}`.

## Copias de seguridad

- La API guarda una copia completa cada hora en `server/backups/hourly/` (últimas 48) y una diaria en `server/backups/daily/` (últimos 90 días).
- `offsite` las sube a R2 y al servidor de casa si están configurados en `.env` (ver `.env.example`).
- **Restaurar:** para la API, copia la copia elegida sobre `server/data/partio.db`, borra `partio.db-wal` y `partio.db-shm` si existen, y arranca.

```sh
cd /opt/partio/server
sudo docker compose stop api
sudo cp backups/hourly/partio-AAAA-MM-DD-HH.db data/partio.db && sudo rm -f data/partio.db-wal data/partio.db-shm
sudo docker compose start api
```

## Pasar datos desde Google Sheets (o volver)

- **Importar:** descarga cada pestaña de "Partio datos" como CSV (Archivo > Descargar > CSV) con el nombre de la pestaña (`Partes.csv`, `Facturas.csv`...). Añade un `props.json` con `TOKEN_SECRET` y los contadores `NEXT_FACTURA`, `NEXT_PPTO` y `NEXT_RECTIFICATIVA` de las propiedades del script. Después:
  `sudo docker compose run --rm -v /ruta/csv:/import api node server/tools.js import /import`
- **Exportar** (para volver a Sheets): `sudo docker compose run --rm --user root -v /ruta/salida:/export api node server/tools.js export /export`
- **Contadores:** `sudo docker compose run --rm api node server/tools.js counters`

Con el mismo `TOKEN_SECRET` y los mismos trabajadores, las sesiones abiertas siguen valiendo.

## Cambiar la app al servidor nuevo

1. Comprueba que `https://api.partio.es/health` responde.
2. En GitHub > Settings > Secrets and variables > Actions > Variables, cambia `PARTIO_API_URL` a `https://api.partio.es/`.
3. Lanza el workflow "Publicar en GitHub Pages". La versión del service worker cambia sola y las tablets cogen la dirección nueva al abrir la app.

Para volver atrás, se pone de nuevo la URL de Apps Script y se relanza el workflow.
