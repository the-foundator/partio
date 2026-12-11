# Servidor propio de Partio

Sustituye a Google Apps Script + Sheets por un servidor propio. Sirve la app en `https://partio.es` y la API en `https://partio.es/api`, las dos detrás de Cloudflare Access (solo entran los correos de la lista). GitHub Pages sigue publicando la versión con Apps Script hasta el cambio.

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
2. Copia el token (lo que va después de `--token`) en `TUNNEL_TOKEN` de `/opt/partio/server/.env` y vuelve a ejecutar `install.sh`.
3. En **Public hostnames**: dominio `partio.es` (sin subdominio), servicio `HTTP`, URL `api:8080`.
4. Prueba: `https://partio.es/api/health` devuelve `{"ok":true,"app":"partio"}`.

## Cloudflare Access (pantalla de entrada)

Solo los correos de la lista llegan a la app y a la API: el resto ve la pantalla de Cloudflare y nunca llega al servidor.

1. Zero Trust > Settings > Authentication: deja **One-time PIN** (código por correo).
2. Zero Trust > Access > Applications > **Add an application** > Self-hosted. Dominio `partio.es` (ruta vacía: cubre la app y `/api`). Duración de la sesión: **1 month**.
3. Política **Allow**, regla **Emails**: los correos autorizados.
4. Prueba en una ventana privada: `https://partio.es` pide el correo y el código.

Cuando la sesión de Access caduca, la app no pierde nada: los partes se quedan en la cola del dispositivo, aparece «Volver a entrar», y al recargar se pide el código otra vez. El PIN de la app sigue siendo la segunda llave: cambia el PIN 1234 del Administrador al entrar por primera vez.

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

## Cambiar al servidor nuevo

1. Comprueba que `https://partio.es` pide la entrada de Access y luego abre Partio.
2. En cada tablet y ordenador: envía los partes pendientes en la app antigua, abre `https://partio.es`, instálala (Añadir a pantalla de inicio) y entra con el PIN.
3. Cuando nadie use la dirección antigua, GitHub Pages puede redirigir a partio.es.

Para volver atrás basta con seguir usando la dirección antigua (Apps Script), que no cambia.
