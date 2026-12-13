package com.fmsort.app.network

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.longOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.MediaType.Companion.toMediaType
import java.util.concurrent.TimeUnit

object HttpClients {
    const val USER_AGENT = "FMSort/1.0.0 ( https://github.com/err/fmsort )"
    const val BROWSER_UA =
        "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36"

    val json = Json {
        ignoreUnknownKeys = true
        isLenient = true
        coerceInputValues = true
    }

    val okHttp: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(12, TimeUnit.SECONDS)
        .readTimeout(25, TimeUnit.SECONDS)
        .writeTimeout(15, TimeUnit.SECONDS)
        .followRedirects(true)
        .build()

    suspend fun getText(url: String, headers: Map<String, String> = emptyMap()): String? =
        withContext(Dispatchers.IO) {
            val builder = Request.Builder()
                .url(url)
                .header("User-Agent", USER_AGENT)
                .header("Accept", "application/json")
            headers.forEach { (k, v) -> builder.header(k, v) }
            okHttp.newCall(builder.build()).execute().use { res ->
                if (!res.isSuccessful) return@withContext null
                res.body?.string()
            }
        }

    suspend fun getJson(url: String, headers: Map<String, String> = emptyMap()): JsonObject? {
        val text = getText(url, headers) ?: return null
        return runCatching { json.parseToJsonElement(text).jsonObject }.getOrNull()
    }

    suspend fun postJson(
        url: String,
        bodyJson: String,
        headers: Map<String, String> = emptyMap()
    ): Pair<JsonObject?, List<String>> = withContext(Dispatchers.IO) {
        val mediaType = "application/json; charset=utf-8".toMediaType()
        val builder = Request.Builder()
            .url(url)
            .post(bodyJson.toRequestBody(mediaType))
            .header("User-Agent", BROWSER_UA)
            .header("Content-Type", "application/json")
            .header("Accept", "application/json")
        headers.forEach { (k, v) -> builder.header(k, v) }
        okHttp.newCall(builder.build()).execute().use { res ->
            val setCookies = res.headers("Set-Cookie")
            if (!res.isSuccessful) return@withContext (null to setCookies)
            val text = res.body?.string() ?: return@withContext (null to setCookies)
            val parsed = runCatching { json.parseToJsonElement(text).jsonObject }.getOrNull()
            parsed to setCookies
        }
    }
}

fun JsonObject?.str(key: String): String? {
    val el = this?.get(key) ?: return null
    val prim = el as? JsonPrimitive ?: return null
    return if (prim.isString) prim.content else prim.content.takeIf { it != "null" }
}

fun JsonObject?.int(key: String): Int? =
    (this?.get(key) as? JsonPrimitive)?.intOrNull

fun JsonObject?.long(key: String): Long? =
    (this?.get(key) as? JsonPrimitive)?.longOrNull

fun JsonObject?.double(key: String): Double? =
    (this?.get(key) as? JsonPrimitive)?.doubleOrNull

fun JsonObject?.bool(key: String): Boolean? =
    (this?.get(key) as? JsonPrimitive)?.content?.toBooleanStrictOrNull()

fun JsonObject?.obj(key: String): JsonObject? =
    this?.get(key) as? JsonObject

fun JsonObject?.arr(key: String): JsonArray? =
    this?.get(key) as? JsonArray

fun JsonElement?.asObj(): JsonObject? = this as? JsonObject
