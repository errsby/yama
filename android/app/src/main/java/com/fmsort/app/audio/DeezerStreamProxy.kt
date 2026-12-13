package com.fmsort.app.audio

import com.fmsort.app.network.DeezerService
import com.fmsort.app.network.HttpClients
import com.fmsort.app.network.arr
import com.fmsort.app.network.asObj
import com.fmsort.app.network.obj
import com.fmsort.app.network.str
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.io.OutputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.security.MessageDigest
import javax.crypto.Cipher
import javax.crypto.spec.IvParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * Local 127.0.0.1 HTTP streaming proxy that resolves Deezer CDN tracks (using subscriber ARL
 * or public 30s preview fallback), decrypts Blowfish-CBC 2048-byte stripes on the fly, caches
 * decrypted buffers in an LRU map, and serves HTTP Range requests for ExoPlayer scrubbing.
 */
class DeezerStreamProxy(
    private val deezer: DeezerService,
    private val arlProvider: suspend () -> String
) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var serverSocket: ServerSocket? = null
    private var port: Int = 0

    private val audioCache = object : LinkedHashMap<String, CachedAudio>(16, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, CachedAudio>?): Boolean = size > 12
    }

    data class CachedAudio(val bytes: ByteArray, val mime: String)

    fun start() {
        if (serverSocket != null) return
        val ss = ServerSocket(0, 16, InetAddress.getByName("127.0.0.1"))
        serverSocket = ss
        port = ss.localPort
        scope.launch {
            while (!ss.isClosed) {
                try {
                    val client = ss.accept()
                    scope.launch { handleClient(client) }
                } catch (_: Throwable) {
                    if (ss.isClosed) break
                }
            }
        }
    }

    fun getStreamUrl(deezerTrackId: Long): String {
        if (port == 0) start()
        return "http://127.0.0.1:$port/stream/$deezerTrackId"
    }

    private fun handleClient(socket: Socket) {
        socket.use { s ->
            val input = s.getInputStream().bufferedReader()
            val requestLine = input.readLine() ?: return
            val path = requestLine.split(" ").getOrNull(1).orEmpty()
            var rangeHeader: String? = null
            while (true) {
                val line = input.readLine() ?: break
                if (line.isBlank()) break
                if (line.startsWith("Range:", ignoreCase = true)) {
                    rangeHeader = line.substringAfter(':').trim()
                }
            }

            val idStr = path.substringAfter("/stream/", "").substringBefore('?').trim()
            if (idStr.isBlank()) {
                writeError(s.getOutputStream(), 400, "Missing track id")
                return
            }

            val audio = runBlocking {
                runCatching { loadDecryptedAudio(idStr) }.getOrNull()
            }
            if (audio == null) {
                writeError(s.getOutputStream(), 404, "Stream unavailable")
                return
            }

            serveBytes(s.getOutputStream(), audio.bytes, audio.mime, rangeHeader)
        }
    }

    private fun serveBytes(out: OutputStream, data: ByteArray, mime: String, rangeHeader: String?) {
        val total = data.size
        if (rangeHeader != null && rangeHeader.startsWith("bytes=")) {
            val rangeSpec = rangeHeader.removePrefix("bytes=").split("-")
            val start = rangeSpec.getOrNull(0)?.toIntOrNull()?.coerceIn(0, (total - 1).coerceAtLeast(0)) ?: 0
            val end = rangeSpec.getOrNull(1)?.toIntOrNull()?.coerceIn(start, (total - 1).coerceAtLeast(0)) ?: (total - 1)
            val len = (end - start + 1).coerceAtLeast(0)
            val headers = buildString {
                append("HTTP/1.1 206 Partial Content\r\n")
                append("Content-Type: $mime\r\n")
                append("Accept-Ranges: bytes\r\n")
                append("Content-Range: bytes $start-$end/$total\r\n")
                append("Content-Length: $len\r\n")
                append("Connection: close\r\n\r\n")
            }
            out.write(headers.toByteArray())
            out.write(data, start, len)
        } else {
            val headers = buildString {
                append("HTTP/1.1 200 OK\r\n")
                append("Content-Type: $mime\r\n")
                append("Accept-Ranges: bytes\r\n")
                append("Content-Length: $total\r\n")
                append("Connection: close\r\n\r\n")
            }
            out.write(headers.toByteArray())
            out.write(data)
        }
        out.flush()
    }

    private fun writeError(out: OutputStream, code: Int, msg: String) {
        val body = msg.toByteArray()
        val headers = "HTTP/1.1 $code Error\r\nContent-Length: ${body.size}\r\nConnection: close\r\n\r\n"
        out.write(headers.toByteArray())
        out.write(body)
        out.flush()
    }

    private suspend fun loadDecryptedAudio(trackId: String): CachedAudio? {
        val cleanId = trackId.removePrefix("deezer-")
        val arl = arlProvider().trim()
        val cacheKey = "$cleanId:${if (arl.isNotBlank()) "sub" else "free"}"
        synchronized(audioCache) {
            audioCache[cacheKey]?.let { return it }
        }

        var mediaUrl = ""
        var encrypted = false
        var mime = "audio/mpeg"

        if (arl.isNotBlank()) {
            var session = deezer.getUserSession(arl)
            if (session != null && session.licenseToken.isNotBlank()) {
                val songUrl = "https://www.deezer.com/ajax/gw-light.php?method=song.getData&api_version=1.0&api_token=${session.apiToken}&input=3"
                val (sData, _) = HttpClients.postJson(
                    songUrl,
                    """{"sng_id":"$cleanId","SNG_ID":"$cleanId"}""",
                    mapOf("Cookie" to session.sessionCookie)
                )
                val results = sData?.obj("results")
                val trackToken = results?.str("TRACK_TOKEN")
                    ?: results?.str("track_token")
                    ?: results?.obj("DATA")?.str("TRACK_TOKEN")
                    ?: ""

                if (trackToken.isNotBlank()) {
                    for (fmt in listOf("MP3_320", "MP3_128", "FLAC")) {
                        if (mediaUrl.isNotBlank()) break
                        val reqBody = """{"license_token":"${session.licenseToken}","media":[{"type":"FULL","formats":[{"cipher":"BF_CBC_STRIPE","format":"$fmt"}]}],"track_tokens":["$trackToken"]}"""
                        val (mData, _) = HttpClients.postJson("https://media.deezer.com/v1/get_url", reqBody)
                        val mediaObj = mData?.arr("data")?.firstOrNull()?.asObj()?.arr("media")?.firstOrNull()?.asObj()
                        val srcUrl = mediaObj?.arr("sources")?.firstOrNull()?.asObj()?.str("url")
                        if (!srcUrl.isNullOrBlank()) {
                            mediaUrl = srcUrl
                            encrypted = mediaObj.obj("cipher") != null || mediaObj.str("cipher") == "BF_CBC_STRIPE"
                            mime = if (fmt == "FLAC") "audio/flac" else "audio/mpeg"
                        }
                    }
                }
            }
        }

        if (mediaUrl.isNotBlank()) {
            val bytes = downloadBytes(mediaUrl)
            if (bytes != null && bytes.isNotEmpty()) {
                val finalBytes = if (encrypted) decryptBlowfishStripes(bytes, cleanId) else bytes
                val detected = detectMime(finalBytes, mime)
                val cached = CachedAudio(finalBytes, detected)
                synchronized(audioCache) { audioCache[cacheKey] = cached }
                return cached
            }
        }

        // Public 30s preview fallback
        val pubTrack = HttpClients.getJson("https://api.deezer.com/track/$cleanId")
        val previewUrl = pubTrack?.str("preview").orEmpty()
        if (previewUrl.isNotBlank()) {
            val bytes = downloadBytes(previewUrl)
            if (bytes != null && bytes.isNotEmpty()) {
                val detected = detectMime(bytes, "audio/mpeg")
                val cached = CachedAudio(bytes, detected)
                synchronized(audioCache) { audioCache[cacheKey] = cached }
                return cached
            }
        }

        return null
    }

    private fun downloadBytes(url: String): ByteArray? {
        val req = Request.Builder()
            .url(url)
            .header("User-Agent", HttpClients.BROWSER_UA)
            .build()
        return HttpClients.okHttp.newCall(req).execute().use { res ->
            if (!res.isSuccessful) return@use null
            res.body?.bytes()
        }
    }

    private fun getBlowfishKey(trackId: String): ByteArray {
        val secret = "g4el58wc0zvf9na1"
        val md5Bytes = MessageDigest.getInstance("MD5").digest(trackId.toByteArray())
        val hex = md5Bytes.joinToString("") { "%02x".format(it) }
        val key = ByteArray(16)
        for (i in 0 until 16) {
            key[i] = (hex[i].code xor hex[i + 16].code xor secret[i].code).toByte()
        }
        return key
    }

    private fun decryptBlowfishStripes(encrypted: ByteArray, trackId: String): ByteArray {
        val keySpec = SecretKeySpec(getBlowfishKey(trackId), "Blowfish")
        val ivSpec = IvParameterSpec(byteArrayOf(0, 1, 2, 3, 4, 5, 6, 7))
        val out = ByteArrayOutputStream(encrypted.size)
        val chunkSize = 2048
        var offset = 0
        var chunkIdx = 0
        while (offset < encrypted.size) {
            val end = minOf(offset + chunkSize, encrypted.size)
            val len = end - offset
            if (chunkIdx % 3 == 0 && len == chunkSize) {
                val cipher = Cipher.getInstance("Blowfish/CBC/NoPadding")
                cipher.init(Cipher.DECRYPT_MODE, keySpec, ivSpec)
                out.write(cipher.doFinal(encrypted, offset, len))
            } else {
                out.write(encrypted, offset, len)
            }
            offset = end
            chunkIdx++
        }
        return out.toByteArray()
    }

    private fun detectMime(buf: ByteArray, fallback: String): String {
        if (buf.size < 4) return fallback
        val magic = String(buf, 0, 4, Charsets.US_ASCII)
        return when {
            magic == "fLaC" -> "audio/flac"
            magic == "OggS" -> "audio/ogg"
            magic == "RIFF" -> "audio/wav"
            buf.size > 8 && String(buf, 4, 4, Charsets.US_ASCII) == "ftyp" -> "audio/mp4"
            magic.startsWith("ID3") -> "audio/mpeg"
            else -> fallback
        }
    }
}
