# Backend de Partio (Google Apps Script)

Hazlo con la **cuenta de Google de la empresa**, que será la dueña de los datos.

## Instalar

1. Entra en https://script.google.com y pulsa **Nuevo proyecto**. Llámalo `Partio backend`.
2. Borra el contenido de `Código.gs` y pega todo el archivo [`Code.gs`](Code.gs).
3. Ve a **Configuración del proyecto** (rueda dentada) y marca **Mostrar el archivo de manifiesto "appsscript.json" en el editor**. Vuelve al editor, abre `appsscript.json` y pega el contenido de [`appsscript.json`](appsscript.json).
4. Guarda. Arriba, elige la función **`setup`** y pulsa **Ejecutar**. Google pedirá permisos: acepta. Si sale "Google no ha verificado esta aplicación", pulsa *Configuración avanzada → Ir a Partio backend*. Es normal: la app es tuya y solo la usa tu empresa.
5. En el registro de ejecución aparece la dirección de la hoja **"Partio datos"**, que se ha creado en tu Drive. Ahí se guardarán todos los partes.
6. Pulsa **Implementar → Nueva implementación**. Tipo: **Aplicación web**.
   - Ejecutar como: **Yo**
   - Quién tiene acceso: **Cualquier usuario**
7. Pulsa **Implementar** y copia la **URL de la aplicación web** (termina en `/exec`). Esa es la dirección que va en la variable `PARTIO_API_URL` de GitHub.

"Cualquier usuario" solo significa que la web puede llamar al backend. Para leer o escribir datos hay que entrar con un PIN, y cada sesión va firmada con una clave secreta que solo conoce el script.

## Actualizar el código

Pega el nuevo `Code.gs` y después **Implementar → Gestionar implementaciones → lápiz → Versión: Nueva versión → Implementar**. Así la dirección `/exec` no cambia.

## Datos

La hoja "Partio datos" tiene tres pestañas: **Trabajadores**, **Trabajos** y **Partes** (antes se llamaba *Visitas*; la app la renombra sola). Los materiales se guardan en la columna `materiales` y la firma como imagen en la columna `firma`. Se puede mirar y filtrar sin problema. Es mejor no cambiar el orden de las columnas ni la columna `id`.

Los PIN no se guardan: solo se guarda una huella (hash) con sal. Tras 5 intentos fallidos, ese usuario queda bloqueado 15 minutos.
