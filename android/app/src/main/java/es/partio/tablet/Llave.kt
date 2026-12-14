package es.partio.tablet

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import org.json.JSONObject
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** Llave de servicio de Cloudflare Access de esta tablet (Client ID + Client Secret). */
data class Llave(val id: String, val secreto: String) {

    /** Cabeceras que Cloudflare Access pide en cada petición. */
    fun cabeceras(): Map<String, String> = mapOf(
        "CF-Access-Client-Id" to id,
        "CF-Access-Client-Secret" to secreto
    )

    companion object {
        private const val ALIAS = "partio-llave"
        private const val PREFS = "partio"
        private const val CAMPO = "llave"

        /** Lee el QR o el texto pegado: {"id": "...", "secret": "..."}. */
        fun desdeTexto(texto: String): Llave? = try {
            val o = JSONObject(texto.trim())
            val id = o.optString("id").trim()
            val secreto = o.optString("secret").trim()
            if (id.isNotEmpty() && secreto.isNotEmpty()) Llave(id, secreto) else null
        } catch (e: Exception) {
            null
        }

        /**
         * La llave se guarda cifrada con una clave AES del almacén seguro de Android (Android Keystore):
         * esa clave no se puede sacar de la tablet, ni con una copia de los datos de la app.
         */
        fun guardar(ctx: Context, llave: Llave) {
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.ENCRYPT_MODE, clave())
            val datos = JSONObject().put("id", llave.id).put("secret", llave.secreto).toString()
            val cifrado = cipher.doFinal(datos.toByteArray(Charsets.UTF_8))
            val valor = b64(cipher.iv) + ":" + b64(cifrado)
            ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(CAMPO, valor).apply()
        }

        fun cargar(ctx: Context): Llave? {
            val valor = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(CAMPO, null) ?: return null
            return try {
                val (iv, cifrado) = valor.split(":").map { Base64.decode(it, Base64.NO_WRAP) }
                val cipher = Cipher.getInstance("AES/GCM/NoPadding")
                cipher.init(Cipher.DECRYPT_MODE, clave(), GCMParameterSpec(128, iv))
                desdeTexto(String(cipher.doFinal(cifrado), Charsets.UTF_8))
            } catch (e: Exception) {
                null
            }
        }

        fun borrar(ctx: Context) {
            ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().remove(CAMPO).apply()
        }

        private fun clave(): SecretKey {
            val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
            (ks.getEntry(ALIAS, null) as? KeyStore.SecretKeyEntry)?.let { return it.secretKey }
            val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
            gen.init(
                KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                    .setKeySize(256)
                    .build()
            )
            return gen.generateKey()
        }

        private fun b64(b: ByteArray) = Base64.encodeToString(b, Base64.NO_WRAP)
    }
}
