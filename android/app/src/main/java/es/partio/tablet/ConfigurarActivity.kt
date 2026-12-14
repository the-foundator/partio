package es.partio.tablet

import android.content.Intent
import android.os.Bundle
import android.view.View
import android.widget.Button
import android.widget.EditText
import android.widget.TextView
import androidx.activity.ComponentActivity
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions
import java.util.concurrent.Executors

/** Primera vez (o llave rechazada): se escanea el QR con la llave de esta tablet y se prueba. */
class ConfigurarActivity : ComponentActivity() {
    companion object {
        const val AVISO = "aviso"
    }

    private val fondo = Executors.newSingleThreadExecutor()
    private lateinit var estado: TextView
    private lateinit var id: EditText
    private lateinit var secreto: EditText
    private lateinit var guardar: Button

    private val escanear = registerForActivityResult(ScanContract()) { r ->
        val texto = r.contents ?: return@registerForActivityResult
        val llave = Llave.desdeTexto(texto)
        if (llave == null) {
            mostrar(getString(R.string.qr_no_valido), error = true)
        } else {
            id.setText(llave.id)
            secreto.setText(llave.secreto)
            probarYGuardar()
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.configurar)
        estado = findViewById(R.id.estado)
        id = findViewById(R.id.id)
        secreto = findViewById(R.id.secreto)
        guardar = findViewById(R.id.guardar)

        intent.getStringExtra(AVISO)?.let { mostrar(it, error = true) }
        findViewById<Button>(R.id.escanear).setOnClickListener {
            escanear.launch(
                ScanOptions().setDesiredBarcodeFormats(ScanOptions.QR_CODE).setPrompt(getString(R.string.apunta_al_qr))
                    .setBeepEnabled(false).setOrientationLocked(false)
            )
        }
        findViewById<View>(R.id.manual).setOnClickListener {
            findViewById<View>(R.id.campos).visibility = View.VISIBLE
            it.visibility = View.GONE
        }
        guardar.setOnClickListener { probarYGuardar() }
    }

    override fun onDestroy() {
        fondo.shutdown()
        super.onDestroy()
    }

    private fun probarYGuardar() {
        val llave = Llave(id.text.toString().trim(), secreto.text.toString().trim())
        if (llave.id.isEmpty() || llave.secreto.isEmpty()) return mostrar(getString(R.string.faltan_datos), error = true)
        guardar.isEnabled = false
        mostrar(getString(R.string.probando), error = false)
        fondo.execute {
            val r = Red.probar(llave)
            runOnUiThread {
                guardar.isEnabled = true
                when (r) {
                    Red.Prueba.OK -> {
                        Llave.guardar(this, llave)
                        startActivity(Intent(this, MainActivity::class.java))
                        finish()
                    }
                    Red.Prueba.LLAVE_NO_VALIDA -> mostrar(getString(R.string.llave_no_valida), error = true)
                    Red.Prueba.SIN_CONEXION -> mostrar(getString(R.string.sin_conexion), error = true)
                }
            }
        }
    }

    private fun mostrar(texto: String, error: Boolean) {
        estado.text = texto
        estado.setTextColor(getColor(if (error) R.color.error else R.color.gris))
        estado.visibility = View.VISIBLE
    }
}
