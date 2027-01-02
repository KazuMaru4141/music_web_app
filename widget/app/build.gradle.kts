import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
}

// HubScreen rating API key (phase 2b). CI injects it from the
// HUB_API_KEY GitHub Secret via the environment; local builds may put
// HUB_API_KEY=... in widget/local.properties instead (gitignored).
// Empty is allowed: the rating queue then parks items as auth errors
// instead of crashing.
val localProperties = Properties().apply {
    val file = rootProject.file("local.properties")
    if (file.exists()) file.inputStream().use { load(it) }
}
val hubApiKey = System.getenv("HUB_API_KEY")
    ?: localProperties.getProperty("HUB_API_KEY")
    ?: ""
android {
    namespace = "com.kazmaru.musicwidget"
    compileSdk = 34
    defaultConfig {
        applicationId = "com.kazmaru.musicwidget"
        minSdk = 26
        targetSdk = 34
        versionCode = 1
        versionName = "1.0"
        buildConfigField(
            "String", "HUB_API_KEY",
            "\"" + hubApiKey.replace("\\", "\\\\").replace("\"", "\\\"") + "\""
        )
    }
    buildTypes { release { isMinifyEnabled = false } }
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
    kotlinOptions { jvmTarget = "17" }
    buildFeatures { compose = true; buildConfig = true }
}
dependencies {
    implementation("androidx.glance:glance-appwidget:1.1.1")
    implementation("androidx.glance:glance-material3:1.1.1")
    implementation("androidx.activity:activity-compose:1.9.2")
    implementation(platform("androidx.compose:compose-bom:2024.09.00"))
    implementation("androidx.compose.material3:material3")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.8.1")
    // Rating queue drain (phase 2b). 2.9.0 is the last line that
    // builds with compileSdk 34.
    implementation("androidx.work:work-runtime-ktx:2.9.0")
    // Custom Tabs for pad URL actions (phase 3).
    implementation("androidx.browser:browser:1.8.0")
    // compileSdk 34で使える最後の版（alpha09以降はminCompileSdk 35）
    implementation("androidx.health.connect:connect-client:1.1.0-alpha08")
}
