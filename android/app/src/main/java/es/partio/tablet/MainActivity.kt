package es.partio.tablet

import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.util.Base64
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.ServiceWorkerClient
import android.webkit.ServiceWorkerController
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.core.content.FileProvider
import org.json.JSONObject
import java.io.File
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Partio en la tablet: abre https://partio.es en un WebView y añade la llave de Cloudflare Access
 * de esta tablet a cada petición, así no hace falta el código por correo. El PIN de Partio se sigue
 * pidiendo dentro de la app. La web se carga del servidor, así que se actualiza sola.
 */
class MainActivity : ComponentActivity() {
    private lateinit var web: WebView
    private lateinit var llave: Llave
    private val comprobando = AtomicBoolean(false)
    private val fondo = Executors.newSingleThreadExecutor()

    @SuppressLint("SetJavaScriptEnabled", "JavascriptInterface")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        llave = Llave.cargar(this) ?: return configurar(null)

        web = WebView(this)
        setContentView(web)
        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true // la cola de partes sin conexión vive en localStorage
            allowFileAccess = false
            allowContentAccess = false
            setSupportMultipleWindows(false)
            setGeolocationEnabled(false)
        }
        web.addJavascriptInterface(Puente(), "PartioTablet")
        web.webChromeClient = WebChromeClient()
        web.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, req: WebResourceRequest): WebResourceResponse? =
                Red.cargar(req, llave, ::comprobarLlave)

            // Solo partio.es se abre dentro de la app (el puente con la llave solo existe aquí).
            override fun shouldOverrideUrlLoading(view: WebView, req: WebResourceRequest): Boolean {
                if (Red.esPartio(req.url)) return false
                abrirFuera(req.url)
                return true
            }

            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                recreate()
                return true
            }
        }
        // El service worker (copia sin conexión) descarga los archivos por su cuenta: también con llave.
        ServiceWorkerController.getInstance().setServiceWorkerClient(object : ServiceWorkerClient() {
            override fun shouldInterceptRequest(req: WebResourceRequest): WebResourceResponse? =
                Red.cargar(req, llave, ::comprobarLlave)
        })
        web.setDownloadListener { url, _, _, _, _ -> if (!url.startsWith("blob:")) abrirFuera(Uri.parse(url)) }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (web.canGoBack()) web.goBack() else finish()
            }
        })

        if (savedInstanceState != null) web.restoreState(savedInstanceState) else web.loadUrl(Red.ORIGEN + "/")
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        if (::web.isInitialized) web.saveState(outState)
    }

    override fun onDestroy() {
        fondo.shutdown()
        if (::web.isInitialized) web.destroy()
        super.onDestroy()
    }

    /**
     * Cloudflare ha rechazado una petición: se comprueba la llave aparte (puede ser un fallo puntual)
     * y, si de verdad ya no vale (borrada, caducada), se pide configurarla otra vez. Los partes pendientes
     * siguen guardados en la tablet.
     */
    private fun comprobarLlave() {
        if (!comprobando.compareAndSet(false, true)) return
        if (fondo.isShutdown) return
        fondo.execute {
            val r = Red.probar(llave)
            runOnUiThread {
                comprobando.set(false)
                if (r == Red.Prueba.LLAVE_NO_VALIDA && !isFinishing) configurar(getString(R.string.llave_rechazada))
            }
        }
    }

    private fun configurar(aviso: String?) {
        startActivity(Intent(this, ConfigurarActivity::class.java).putExtra(ConfigurarActivity.AVISO, aviso))
        finish()
    }

    private fun abrirFuera(uri: Uri) {
        try {
            startActivity(Intent(Intent.ACTION_VIEW, uri))
        } catch (e: ActivityNotFoundException) {
            Toast.makeText(this, R.string.sin_app_para_abrir, Toast.LENGTH_LONG).show()
        }
    }

    /** Lo que la web de Partio puede pedir a la app (window.PartioTablet). */
    inner class Puente {
        /** Cabeceras de la llave para las llamadas a la API, en JSON. */
        @JavascriptInterface
        fun headers(): String = JSONObject(llave.cabeceras()).toString()

        @JavascriptInterface
        fun keyRejected() = runOnUiThread { comprobarLlave() }

        /** Guarda un PDF generado en la web y lo abre con el visor de la tablet (para verlo, enviarlo o imprimirlo). */
        @JavascriptInterface
        fun saveFile(nombre: String, mime: String, base64: String) {
            val limpio = nombre.replace(Regex("[^\\w .()-]"), "_").take(100).ifBlank { "documento.pdf" }
            val dir = File(cacheDir, "pdf").apply { mkdirs() }
            val archivo = File(dir, limpio)
            archivo.writeBytes(Base64.decode(base64, Base64.DEFAULT))
            val uri = FileProvider.getUriForFile(this@MainActivity, "es.partio.tablet.archivos", archivo)
            runOnUiThread {
                try {
                    startActivity(
                        Intent(Intent.ACTION_VIEW).setDataAndType(uri, mime).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    )
                } catch (e: ActivityNotFoundException) {
                    startActivity(
                        Intent.createChooser(
                            Intent(Intent.ACTION_SEND).setType(mime).putExtra(Intent.EXTRA_STREAM, uri)
                                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION),
                            limpio
                        )
                    )
                }
            }
        }
    }
}
