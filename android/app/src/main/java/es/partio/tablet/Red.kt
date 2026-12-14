package es.partio.tablet

import android.net.Uri
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import java.io.ByteArrayInputStream
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

/** Peticiones a partio.es con la llave de la tablet. */
object Red {
    const val ORIGEN = "https://partio.es"

    fun esPartio(uri: Uri?) = uri != null && uri.scheme == "https" && uri.host == "partio.es"

    enum class Prueba { OK, LLAVE_NO_VALIDA, SIN_CONEXION }

    // Cabeceras que no se reenvían: la compresión la resuelve HttpURLConnection y sin las condicionales
    // el servidor nunca responde 304 (WebResourceResponse no admite respuestas 3xx).
    private val NO_REENVIAR = setOf("accept-encoding", "if-none-match", "if-modified-since", "cookie")
    private val NO_DEVOLVER = setOf("content-encoding", "content-length", "transfer-encoding", "set-cookie")

    /**
     * Carga los archivos de la app (GET) añadiendo la llave. Las llamadas a la API (POST) no pasan por
     * aquí: las hace la propia web con las cabeceras que le da PartioTablet.headers().
     * Devuelve null si no es de partio.es o si no hay conexión (así el service worker usa su copia).
     */
    fun cargar(req: WebResourceRequest, llave: Llave, alRechazar: () -> Unit): WebResourceResponse? {
        if (req.method != "GET" || !esPartio(req.url)) return null
        return try {
            val con = abrir(req.url.toString(), llave)
            for ((k, v) in req.requestHeaders) if (k.lowercase() !in NO_REENVIAR) con.setRequestProperty(k, v)
            val codigo = con.responseCode
            if (codigo in 300..399) { alRechazar(); return null } // Access manda a su página de entrada
            if (codigo !in 100..299 && codigo !in 400..599) return null
            if (codigo == 401 || codigo == 403) alRechazar()
            val cuerpo = (if (codigo >= 400) con.errorStream else con.inputStream) ?: ByteArrayInputStream(ByteArray(0))
            val tipo = con.contentType ?: "application/octet-stream"
            val mime = tipo.substringBefore(';').trim()
            val charset = Regex("charset=([^;]+)", RegexOption.IGNORE_CASE).find(tipo)?.groupValues?.get(1)?.trim()
            val cabeceras = con.headerFields
                .filterKeys { it != null && it.lowercase() !in NO_DEVOLVER }
                .mapKeys { it.key!! }
                .mapValues { it.value.joinToString(", ") }
            val motivo = con.responseMessage?.takeIf { it.isNotBlank() } ?: if (codigo < 400) "OK" else "Error"
            WebResourceResponse(mime, charset, codigo, motivo, cabeceras, cuerpo)
        } catch (e: IOException) {
            null
        }
    }

    /** Comprueba la llave contra /api/health. Se llama fuera del hilo principal. */
    fun probar(llave: Llave): Prueba = try {
        val con = abrir("$ORIGEN/api/health", llave)
        val codigo = con.responseCode
        when {
            codigo == 200 && con.inputStream.bufferedReader().use { it.readText() }.contains("partio") -> Prueba.OK
            codigo in 300..499 -> Prueba.LLAVE_NO_VALIDA // Access sin llave válida: 302 a su página de entrada o 401/403
            else -> Prueba.SIN_CONEXION
        }
    } catch (e: IOException) {
        Prueba.SIN_CONEXION
    }

    private fun abrir(url: String, llave: Llave): HttpURLConnection {
        val con = URL(url).openConnection() as HttpURLConnection
        con.instanceFollowRedirects = false // nunca seguir a la página de entrada de Cloudflare
        con.useCaches = false
        con.connectTimeout = 15_000
        con.readTimeout = 30_000
        for ((k, v) in llave.cabeceras()) con.setRequestProperty(k, v)
        return con
    }
}
