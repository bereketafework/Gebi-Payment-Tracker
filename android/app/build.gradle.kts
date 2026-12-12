import java.io.File

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.android)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
    alias(libs.plugins.ksp)
    alias(libs.plugins.hilt)
}

/** Reads a Gradle property first, then an environment variable, then the default. */
fun cfg(prop: String, env: String, default: String = ""): String =
    (project.findProperty(prop) as String?)?.takeIf { it.isNotBlank() }
        ?: System.getenv(env)?.takeIf { it.isNotBlank() }
        ?: default

fun String.asBuildConfigString(): String = "\"" + replace("\\", "\\\\").replace("\"", "\\\"") + "\""

val rulesDir: File = rootProject.layout.projectDirectory.dir("../rules").asFile

val gebiVersionCode = cfg("gebi.versionCode", "GEBI_VERSION_CODE", "1").toInt()
val gebiVersionName = cfg("gebi.versionName", "GEBI_VERSION_NAME", "1.0.0")

val keystorePath = cfg("gebi.keystorePath", "GEBI_KEYSTORE_PATH")
val hasReleaseKeystore = keystorePath.isNotBlank() && File(keystorePath).exists()

// Test (debug) builds from CI are signed with one shared debug keystore (secret GEBI_DEBUG_KEYSTORE_BASE64),
// so every build installs over the previous one. Locally Android's default ~/.android/debug.keystore is used.
val debugKeystorePath = cfg("gebi.debugKeystorePath", "GEBI_DEBUG_KEYSTORE_PATH")

android {
    namespace = "et.gebi.app"
    compileSdk = 35

    defaultConfig {
        applicationId = "et.gebi.app"
        minSdk = 26
        targetSdk = 35
        versionCode = gebiVersionCode
        versionName = gebiVersionName

        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"

        buildConfigField("String", "DEFAULT_SERVER_URL", cfg("gebi.serverUrl", "GEBI_SERVER_URL", "https://gebi.local").asBuildConfigString())
        buildConfigField("String", "FIREBASE_APP_ID", cfg("gebi.firebaseAppId", "FIREBASE_APP_ID").asBuildConfigString())
        buildConfigField("String", "FIREBASE_API_KEY", cfg("gebi.firebaseApiKey", "FIREBASE_API_KEY").asBuildConfigString())
        buildConfigField("String", "FIREBASE_PROJECT_ID", cfg("gebi.firebaseProjectId", "FIREBASE_PROJECT_ID").asBuildConfigString())
        buildConfigField("String", "FIREBASE_SENDER_ID", cfg("gebi.firebaseSenderId", "FIREBASE_SENDER_ID").asBuildConfigString())
        // Optional build-time pin of the rule-bundle Ed25519 public key (base64, 32 bytes). Empty = trust on first use.
        buildConfigField("String", "RULES_PUBLIC_KEY", cfg("gebi.rulesPublicKey", "GEBI_RULES_PUBLIC_KEY").asBuildConfigString())
        buildConfigField("String", "RULES_KEY_ID", cfg("gebi.rulesKeyId", "GEBI_RULES_KEY_ID").asBuildConfigString())

        resourceConfigurations += listOf("en", "am")
    }

    signingConfigs {
        getByName("debug") {
            if (debugKeystorePath.isNotBlank() && File(debugKeystorePath).exists()) {
                // Android's standard debug keystore credentials (not secret: they are the same everywhere).
                storeFile = File(debugKeystorePath)
                storePassword = "android"
                keyAlias = "androiddebugkey"
                keyPassword = "android"
            }
        }
        create("release") {
            if (hasReleaseKeystore) {
                storeFile = File(keystorePath)
                storePassword = cfg("gebi.keystorePassword", "GEBI_KEYSTORE_PASSWORD")
                keyAlias = cfg("gebi.keyAlias", "GEBI_KEY_ALIAS")
                keyPassword = cfg("gebi.keyPassword", "GEBI_KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        debug {
            applicationIdSuffix = ".debug"
            versionNameSuffix = "-debug"
        }
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
            // Falls back to the debug key so CI/local release builds still produce an installable APK.
            signingConfig = if (hasReleaseKeystore) signingConfigs.getByName("release") else signingConfigs.getByName("debug")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    testOptions {
        unitTests {
            // Pure-JVM tests: android.* stubs return defaults instead of throwing.
            isReturnDefaultValues = true
            all {
                it.systemProperty("gebi.rulesDir", rulesDir.absolutePath)
            }
        }
    }

    packaging {
        resources {
            excludes += listOf(
                "META-INF/NOTICE.md",
                "META-INF/LICENSE.md",
                "META-INF/NOTICE.txt",
                "META-INF/LICENSE.txt",
                "META-INF/DEPENDENCIES",
                "META-INF/INDEX.LIST"
            )
        }
    }
}

/**
 * Copies the shared rule bundle (`../rules/bundle/bundle.json`, the single source of truth) into
 * generated assets as `rules/bundle.json`, so every APK ships the current rules as its offline default.
 */
abstract class CopyRuleBundleTask : DefaultTask() {
    @get:InputFile
    abstract val bundleFile: RegularFileProperty

    @get:OutputDirectory
    abstract val outputDir: DirectoryProperty

    @TaskAction
    fun copy() {
        val out = outputDir.get().asFile
        out.deleteRecursively()
        val target = File(out, "rules/bundle.json")
        target.parentFile.mkdirs()
        bundleFile.get().asFile.copyTo(target, overwrite = true)
    }
}

val copyRuleBundle = tasks.register<CopyRuleBundleTask>("copyRuleBundle") {
    bundleFile.set(File(rulesDir, "bundle/bundle.json"))
    outputDir.set(layout.buildDirectory.dir("generated/gebi/rules-assets"))
}

androidComponents {
    onVariants { variant ->
        variant.sources.assets?.addGeneratedSourceDirectory(copyRuleBundle, CopyRuleBundleTask::outputDir)
    }
}

dependencies {
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.appcompat)
    implementation(libs.androidx.activity.compose)
    implementation(libs.androidx.lifecycle.runtime.compose)
    implementation(libs.androidx.lifecycle.viewmodel.compose)
    implementation(libs.androidx.lifecycle.process)

    implementation(platform(libs.androidx.compose.bom))
    implementation(libs.androidx.compose.ui)
    implementation(libs.androidx.compose.ui.graphics)
    implementation(libs.androidx.compose.ui.tooling.preview)
    implementation(libs.androidx.compose.material3)
    implementation(libs.androidx.compose.material.icons.core)
    implementation(libs.androidx.navigation.compose)
    debugImplementation(libs.androidx.compose.ui.tooling)

    implementation(libs.androidx.room.runtime)
    implementation(libs.androidx.room.ktx)
    ksp(libs.androidx.room.compiler)

    implementation(libs.androidx.work.runtime.ktx)
    implementation(libs.androidx.datastore.preferences)
    implementation(libs.androidx.biometric)
    implementation(libs.kotlinx.serialization.json)
    implementation(libs.kotlinx.coroutines.android)

    implementation(libs.hilt.android)
    ksp(libs.hilt.compiler)
    implementation(libs.androidx.hilt.navigation.compose)
    implementation(libs.androidx.hilt.work)
    ksp(libs.androidx.hilt.compiler)

    implementation(libs.okhttp)
    implementation(libs.okhttp.logging)
    implementation(libs.retrofit)
    implementation(libs.socketio.client) {
        exclude(group = "org.json", module = "json")
    }
    implementation(libs.tink.android)

    implementation(platform(libs.firebase.bom))
    implementation(libs.firebase.messaging)

    implementation(libs.zxing.android.embedded)

    testImplementation(libs.junit)
    testImplementation(libs.kotlinx.coroutines.test)
    testImplementation(libs.okhttp.mockwebserver)
}
