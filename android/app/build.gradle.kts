import groovy.json.JsonSlurper

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

/** The phone and the computer are one release. */
val release = findProperty("release") as String? ?: (JsonSlurper().parse(rootDir.resolve("../package.json")) as Map<*, *>)["version"] as String

android {
    namespace = "top.argoai.dive"
    compileSdk = 35
    defaultConfig {
        applicationId = "top.argoai.dive"
        minSdk = 30
        targetSdk = 35
        versionName = release
        versionCode = release.split(".").map(String::toInt).let { (a, b, c) -> a * 10_000 + b * 100 + c }
    }
    // Android takes a new version only from who made the last one, which this key proves. It is only there where releases are made.
    System.getenv("DIVE_ANDROID_KEY")?.let { path ->
        val own = signingConfigs.create("own") {
            storeFile = File(path)
            storePassword = "android"
            keyAlias = "dive"
            keyPassword = "android"
        }
        buildTypes.getByName("release").signingConfig = own
    }
    buildFeatures.buildConfig = true
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}
kotlin.compilerOptions.jvmTarget = org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17
