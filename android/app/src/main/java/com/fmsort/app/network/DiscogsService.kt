package com.fmsort.app.network

import com.fmsort.app.data.model.ReleaseDetail
import com.fmsort.app.data.model.ReleaseTrackDetail
import com.fmsort.app.data.model.SearchSource
import com.fmsort.app.data.model.UnifiedArtistSummary
import com.fmsort.app.data.model.UnifiedReleaseSummary
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.net.URLEncoder

class DiscogsService {
    private val rateMutex = Mutex()
    private var lastRequestAt = 0L

    @Volatile
    var token: String = ""

    fun isConfigured(): Boolean = token.isNotBlank()

    private fun authHeader(): String = "Discogs token=${token.trim()}"

    private suspend fun fetchWithRateLimit(url: String) = rateMutex.withLock {
        if (!isConfigured()) return@withLock null
        val elapsed = System.currentTimeMillis() - lastRequestAt
        if (elapsed < 1050L) {
            kotlinx.coroutines.delay(1050L - elapsed)
        }
        lastRequestAt = System.currentTimeMillis()
        HttpClients.getJson(url, mapOf("Authorization" to authHeader()))
    }

    suspend fun searchArtists(query: String): List<UnifiedArtistSummary> {
        if (!isConfigured() || query.isBlank()) return emptyList()
        val url = "https://api.discogs.com/database/search?q=${encode(query.trim())}&type=artist&per_page=6"
        val data = fetchWithRateLimit(url) ?: return emptyList()
        return data.arr("results")?.mapNotNull { el ->
            val obj = el.asObj() ?: return@mapNotNull null
            val id = obj.long("id")?.toString() ?: return@mapNotNull null
            UnifiedArtistSummary(
                source = SearchSource.DISCOGS,
                id = id,
                name = (obj.str("title") ?: "Unknown Artist").replace(Regex("\\s\\(\\d+\\)$"), ""),
                thumb = obj.str("thumb") ?: obj.str("cover_image") ?: ""
            )
        } ?: emptyList()
    }

    suspend fun searchReleases(query: String): List<UnifiedReleaseSummary> {
        if (!isConfigured() || query.isBlank()) return emptyList()
        val clean = query.trim()
        val isBarcode = Regex("^\\d{8,14}$").matches(clean)
        val param = if (isBarcode) "barcode=${encode(clean)}" else "q=${encode(clean)}"
        val url = "https://api.discogs.com/database/search?$param&type=release&per_page=25"
        val data = fetchWithRateLimit(url) ?: return emptyList()
        return data.arr("results")?.mapNotNull { el ->
            val r = el.asObj() ?: return@mapNotNull null
            val id = r.long("id")?.toString() ?: return@mapNotNull null
            val fullTitle = r.str("title") ?: "Untitled"
            val parts = fullTitle.split(" - ", limit = 2)
            val artist = if (parts.size == 2) parts[0].trim() else "Unknown Artist"
            val title = if (parts.size == 2) parts[1].trim() else fullTitle
            val formats = r.arr("format")?.mapNotNull { it.toString().trim('"') }?.joinToString(", ").orEmpty()
            val labels = r.arr("label")?.firstOrNull()?.toString()?.trim('"').orEmpty()
            val barcodes = r.arr("barcode")?.firstOrNull()?.toString()?.trim('"').orEmpty().ifBlank { "—" }

            UnifiedReleaseSummary(
                source = SearchSource.DISCOGS,
                id = id,
                title = title,
                artist = artist,
                year = r.str("year")?.toIntOrNull() ?: r.int("year") ?: 0,
                format = formats.ifBlank { "Release" },
                catalogNo = r.str("catno").orEmpty().ifBlank { "—" },
                barcode = barcodes,
                country = r.str("country").orEmpty(),
                label = labels,
                thumb = r.str("thumb") ?: r.str("cover_image") ?: ""
            )
        } ?: emptyList()
    }

    suspend fun getReleaseDetails(releaseId: String): ReleaseDetail? {
        if (!isConfigured()) return null
        val cleanId = releaseId.trim()
        val data = fetchWithRateLimit("https://api.discogs.com/releases/$cleanId") ?: return null
        val title = data.str("title") ?: "Untitled"
        val artist = data.arr("artists")?.joinToString(", ") {
            it.asObj()?.str("name")?.replace(Regex("\\s\\(\\d+\\)$"), "").orEmpty()
        }?.ifBlank { "Unknown Artist" } ?: "Unknown Artist"
        val year = data.int("year") ?: 0
        val labelObj = data.arr("labels")?.firstOrNull()?.asObj()
        val label = labelObj?.str("name").orEmpty()
        val catalogNo = labelObj?.str("catno").orEmpty().ifBlank { "—" }
        val format = data.arr("formats")?.firstOrNull()?.asObj()?.let { f ->
            val name = f.str("name").orEmpty()
            val desc = f.arr("descriptions")?.mapNotNull { it.toString().trim('"') }?.joinToString(", ").orEmpty()
            listOf(name, desc).filter { it.isNotBlank() }.joinToString(", ")
        }.orEmpty().ifBlank { "Release" }
        val barcode = data.arr("identifiers")?.firstOrNull {
            it.asObj()?.str("type")?.equals("Barcode", ignoreCase = true) == true
        }?.asObj()?.str("value").orEmpty().ifBlank { "—" }
        val coverUrl = data.arr("images")?.firstOrNull()?.asObj()?.let {
            it.str("uri") ?: it.str("uri150")
        }.orEmpty()

        val tracks = data.arr("tracklist")?.mapNotNull { el ->
            val tr = el.asObj() ?: return@mapNotNull null
            if (tr.str("type_") == "heading") return@mapNotNull null
            val trArtist = tr.arr("artists")?.joinToString(", ") {
                it.asObj()?.str("name")?.replace(Regex("\\s\\(\\d+\\)$"), "").orEmpty()
            }?.ifBlank { artist } ?: artist
            ReleaseTrackDetail(
                title = tr.str("title") ?: "Untitled",
                artist = trArtist,
                album = title,
                year = year,
                format = format,
                catalogNo = catalogNo,
                barcode = barcode,
                mbid = "discogs-$cleanId",
                isrc = "",
                length = parseDuration(tr.str("duration")),
                coverUrl = coverUrl
            )
        } ?: emptyList()

        return ReleaseDetail(
            source = SearchSource.DISCOGS,
            id = cleanId,
            title = title,
            artist = artist,
            year = year,
            format = format,
            catalogNo = catalogNo,
            barcode = barcode,
            label = label,
            coverUrl = coverUrl,
            tracks = tracks
        )
    }

    private fun parseDuration(str: String?): Int {
        if (str.isNullOrBlank()) return 0
        val parts = str.trim().split(":").mapNotNull { it.toIntOrNull() }
        return when (parts.size) {
            3 -> parts[0] * 3600 + parts[1] * 60 + parts[2]
            2 -> parts[0] * 60 + parts[1]
            1 -> parts[0]
            else -> 0
        }
    }

    private fun encode(s: String): String = URLEncoder.encode(s, "UTF-8")
}
