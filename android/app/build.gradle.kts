plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// Firma: GitHub Actions pasa el almacén de claves por variables de entorno (secretos del repositorio).
// Sin ellas se compila firmado con la clave de depuración, que vale para probar pero no para actualizar.
val keystorePath: String? = System.getenv("PARTIO_KEYSTORE")

android {
    namespace = "es.partio.tablet"
    compileSdk = 35

    defaultConfig {
        applicationId = "es.partio.tablet"
        minSdk = 24
        targetSdk = 35
        versionCode = (System.getenv("PARTIO_VERSION_CODE") ?: "1").toInt()
        versionName = "1.0." + (System.getenv("PARTIO_VERSION_CODE") ?: "0")
    }

    signingConfigs {
        if (keystorePath != null) {
            create("release") {
                storeFile = file(keystorePath)
                storePassword = System.getenv("PARTIO_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("PARTIO_KEY_ALIAS") ?: "partio"
                keyPassword = System.getenv("PARTIO_KEYSTORE_PASSWORD")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = if (keystorePath != null) signingConfigs.getByName("release") else signingConfigs.getByName("debug")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    implementation("androidx.activity:activity-ktx:1.9.3")
    implementation("com.journeyapps:zxing-android-embedded:4.3.0")
}
