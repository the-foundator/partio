# Partio para tablet (Android)

App pequeña que abre `https://partio.es` y presenta a Cloudflare Access la **llave de servicio de esta tablet**, así no pide el código por correo. Partio sigue pidiendo el PIN. La web se carga del servidor, así que la app se actualiza sola con cada cambio de Partio: solo hay que reinstalar el APK si cambia la propia app.

## Seguridad en una frase

La llave es como la llave del taller: una por tablet, se borra en Cloudflare si la tablet se pierde y queda fuera al momento. Detrás sigue el PIN de Partio, que se bloquea 15 minutos tras 5 fallos (también si el servidor se reinicia).

## 1. Firma del APK (una vez)

Siempre hay que firmar con la misma clave: si cambia, la tablet no deja actualizar sin desinstalar, y desinstalar borra los partes pendientes.

En GitHub > Settings > Secrets and variables > Actions > **New repository secret**, crea `ANDROID_KEYSTORE_B64` y `ANDROID_KEYSTORE_PASSWORD` con los valores de `secretos-github.txt` (carpeta del proyecto `android-firma/`). Guarda también `partio.jks` en un sitio seguro.

Con los secretos puestos, cada cambio en `android/` que llega a main publica el APK en Releases:
`https://github.com/the-foundator/partio/releases/latest/download/Partio-tablet.apk`

## 2. Cloudflare: llave de la tablet (una por tablet)

1. Cloudflare Zero Trust > Access controls > Service credentials > **Service Tokens** > **Create Service Token**.
   Nombre: `Tablet taller 1`. Duración: 1 año (Cloudflare avisa antes de que caduque).
2. Copia el **Client ID** y el **Client Secret** (el secreto solo se ve esta vez).
3. Access controls > Applications > `partio.es` > **Policies** > **Add a policy**:
   - Nombre `Tablets`, acción **Service Auth**.
   - Include > **Service Token** > `Tablet taller 1` (o «Any Access Service Token» para todas).
   - Guarda. La política de correos de los ordenadores no se toca.
4. Recomendado: Security > WAF > **Rate limiting rules**: si la ruta empieza por `/api`, más de 30 peticiones en 10 segundos desde la misma IP, bloquear 10 segundos.

## 3. QR de la llave

Abre `android/llave-qr.html` en el ordenador (doble clic: funciona sin internet). Pega Client ID y Client Secret, pulsa **Crear QR** y deja la ventana abierta para el paso siguiente. Al acabar, ciérrala.

## 4. Instalar en la tablet

1. En la tablet, abre el enlace del APK de Releases y descárgalo.
2. Android pedirá permiso para instalar apps de esa fuente (Chrome o Archivos): actívalo solo para esta instalación.
3. Abre **Partio** > **Escanear QR** > apunta al QR. La app prueba la llave y, si vale, abre Partio.
4. Entra con el PIN del trabajador.
5. Ajustes de la tablet: bloqueo de pantalla con PIN y «Encontrar mi dispositivo» activado.

Si la tablet tenía Partio instalada desde el navegador, envía antes los partes pendientes: la app nueva tiene su propio almacenamiento.

## Si se pierde una tablet

1. Cloudflare > Service Tokens > la llave de esa tablet > **Delete**. Desde ese momento no llega al servidor.
2. En Partio (ordenador): Ajustes > Trabajadores > cambia el PIN de quien la usaba.

## Tablets sin tareas de oficina (opcional)

Con `TABLET_SIN_OFICINA=1` en `/opt/partio/server/.env` (y `install.sh` otra vez), una petición que llega con la llave de una tablet no puede hacer acciones de administrador (facturas, presupuestos, ajustes, trabajadores), aunque alguien entre con el PIN del administrador. El servidor anota en su registro qué llave hace cada petición (`tablet:xxxxxxxx`).

## Desarrollo

- `app/src/main/java/es/partio/tablet/`: `MainActivity` (WebView y puente `window.PartioTablet`), `Red` (cargas con la llave), `Llave` (cifrado con Android Keystore), `ConfigurarActivity` (QR).
- Compilar: `gradle assembleRelease` en `android/` (Android SDK 35, JDK 17). GitHub Actions lo hace en `.github/workflows/android.yml`.
