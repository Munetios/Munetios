import java.io.File
import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// Release signing: storeFile, storePassword, keyAlias and keyPassword, kept outside the project so no web server can serve them
val signing = Properties().apply { File(System.getProperty("user.home"), ".android/supervidplayer-net-release.properties").takeIf { it.exists() }?.inputStream()?.use { load(it) } }

android {
    namespace = "net.supervidplayer.app"
    compileSdk = 36
    defaultConfig {
        applicationId = "net.supervidplayer.app"
        minSdk = 26
        targetSdk = 36
        versionName = "1.0.0"
        buildConfigField("String", "ORIGIN", "\"https://supervidplayer.net\"")
    }
    flavorDimensions += "device"
    productFlavors {
        create("mobile") {
            dimension = "device"
            versionCode = 100
            buildConfigField("boolean", "TV", "false")
            buildConfigField("String", "START", "\"/supervidplayer/home\"")
        }
        // Same listing in Google Play; TV devices get the higher version code
        create("tv") {
            dimension = "device"
            versionCode = 101
            buildConfigField("boolean", "TV", "true")
            buildConfigField("String", "START", "\"/supervidplayer/tv/\"")
        }
    }
    signingConfigs {
        if (signing.isNotEmpty()) create("release") {
            storeFile = rootProject.file(signing.getProperty("storeFile"))
            storePassword = signing.getProperty("storePassword")
            keyAlias = signing.getProperty("keyAlias")
            keyPassword = signing.getProperty("keyPassword")
        }
    }
    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfig = signingConfigs.findByName("release")
        }
    }
    buildFeatures { buildConfig = true }
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
    kotlinOptions { jvmTarget = "17" }
}

dependencies {
    implementation("androidx.activity:activity-ktx:1.10.1")
    implementation("androidx.core:core-ktx:1.16.0")
}
