plugins {
    id("com.android.application")
}

android {
    namespace = "app.cheppindi"
    compileSdk = 37

    defaultConfig {
        applicationId = "app.cheppindi"
        minSdk = 31 // call sound needs Android 12
        targetSdk = 36
        versionCode = 1
        versionName = "0.1"
    }

    // The app shows the same pages as the website, packed inside.
    sourceSets["main"].assets.srcDir("../../public")

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures { aidl = true }
}

dependencies {
    // Starts our call helper as Android's "shell" user, the only one allowed to use call sound.
    implementation("dev.rikka.shizuku:api:13.1.5")
    implementation("dev.rikka.shizuku:provider:13.1.5")
}
