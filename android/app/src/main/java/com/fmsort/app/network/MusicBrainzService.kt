package com.fmsort.app.network

import com.fmsort.app.data.model.ReleaseDetail
import com.fmsort.app.data.model.ReleaseTrackDetail
import com.fmsort.app.data.model.SearchSource
import com.fmsort.app.data.model.UnifiedReleaseSummary
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.jsonObject
import java.net.URLEncoder

class MusicBrainzService {
    private val rateMutex = Mutex()
    private var lastRequestAt = 0L
    private val cache = LinkedHashMap<String, Pair<Long, Any>>(64, 0.75f, true)
    private val ttlMs = 30 * 60 * 1000L

    private suspend fun fetchWithRateLimit(url: String) = rateMutex.withLock {
        val cached = cache[url]
        if (cached != null && System.currentTimeMillis() - cached.first < ttlMs) {
            return@withLock cached.second as? kotlinx.serialization.json.JsonObject
        }
        val elapsed = System.currentTimeMillis() - lastRequestAt
        if (elapsed < 1100L) {
            kotlinx.coroutines.delay(1100L - elapsed)
        }
        lastRequestAt = System.currentTimeMillis()
        val data = HttpClients.getJson(url)
        if (data != null) {
            cache[url] = System.currentTimeMillis() to data
        }
        data
    }

    suspend fun searchReleases(query: String): List<UnifiedReleaseSummary> {
        val clean = query.trim()
        if (clean.isBlank()) return emptyList()
        val isBarcode = Regex("^\\d{8,14}$").matches(clean)
        val mbQuery = if (isBarcode) "barcode:$clean" else clean
        val url = "https://musicbrainz.org/ws/2/release/?query=${encode(mbQuery)}&fmt=json&limit=25"
        val data = fetchWithRateLimit(url) ?: return emptyList()
        val releases = data.arr("releases") ?: return emptyList()

        return releases.mapNotNull { el ->
            val r = el.asObj() ?: return@mapNotNull null
            val id = r.str("id") ?: return@mapNotNull null
            val artist = (r.arr("artist-credit")?.joinToString("") { ac ->
                val obj = ac.asObj()
                (obj?.str("name") ?: "") + (obj?.str("joinphrase") ?: "")
            } ?: "").ifBlank { "Unknown Artist" }

            val dateStr = r.str("date").orEmpty()
            val year = Regex("^(\\d{4})").find(dateStr)?.groupValues?.get(1)?.toIntOrNull() ?: 0

            val media = r.arr("media")
            val firstMedia = media?.firstOrNull()?.asObj()
            val format = firstMedia?.str("format")
                ?: if (media != null && media.isNotEmpty()) "${media.size}x Media" else "Release"

            val labelInfo = r.arr("label-info-list")?.firstOrNull()?.asObj()
            val catalogNo = labelInfo?.str("catalog-number").orEmpty().ifBlank { "—" }
            val label = labelInfo?.obj("label")?.str("name").orEmpty()

            val trackCount = r.int("track-count") ?: media?.sumOf { m ->
                m.asObj()?.int("track-count") ?: 0
            } ?: 0

            UnifiedReleaseSummary(
                source = SearchSource.MUSICBRAINZ,
                id = id,
                title = r.str("title") ?: "Untitled",
                artist = artist,
                year = year,
                format = format,
                catalogNo = catalogNo,
                barcode = r.str("barcode").orEmpty().ifBlank { "—" },
                country = r.str("country").orEmpty(),
                label = label,
                thumb = "https://coverartarchive.org/release/$id/front-250",
                trackCount = trackCount
            )
        }
    }

    suspend fun getReleaseDetails(mbid: String): ReleaseDetail? {
        val cleanId = mbid.trim()
        if (cleanId.isBlank()) return null
        val url = "https://musicbrainz.org/ws/2/release/$cleanId?inc=recordings+artists+labels+isrcs&fmt=json"
        val data = fetchWithRateLimit(url) ?: return null

        val artist = (data.arr("artist-credit")?.joinToString("") { ac ->
            val obj = ac.asObj()
            (obj?.str("name") ?: "") + (obj?.str("joinphrase") ?: "")
        } ?: "").ifBlank { "Unknown Artist" }

        val dateStr = data.str("date").orEmpty()
        val year = Regex("^(\\d{4})").find(dateStr)?.groupValues?.get(1)?.toIntOrNull() ?: 0
        val labelInfo = data.arr("label-info")?.firstOrNull()?.asObj()
        val catalogNo = labelInfo?.str("catalog-number").orEmpty().ifBlank { "—" }
        val label = labelInfo?.obj("label")?.str("name").orEmpty()
        val barcode = data.str("barcode").orEmpty().ifBlank { "—" }
        val albumTitle = data.str("title") ?: "Untitled"
        val coverUrl = "https://coverartarchive.org/release/$cleanId/front-500"

        val media = data.arr("media")
        val firstMedia = media?.firstOrNull()?.asObj()
        val format = firstMedia?.str("format") ?: "Release"

        val tracks = mutableListOf<ReleaseTrackDetail>()
        media?.forEach { mEl ->
            val mObj = mEl.asObj() ?: return@forEach
            val mFormat = mObj.str("format") ?: format
            mObj.arr("tracks")?.forEach { tEl ->
                val tObj = tEl.asObj() ?: return@forEach
                val rec = tObj.obj("recording")
                val trackArtist = (tObj.arr("artist-credit") ?: rec?.arr("artist-credit"))
                    ?.joinToString("") { ac ->
                        val o = ac.asObj()
                        (o?.str("name") ?: "") + (o?.str("joinphrase") ?: "")
                    }?.ifBlank { artist } ?: artist
                val isrc = rec?.arr("isrcs")?.firstOrNull()?.toString()?.trim('"').orEmpty()
                val lenMs = tObj.int("length") ?: rec?.int("length") ?: 0
                tracks.add(
                    ReleaseTrackDetail(
                        title = tObj.str("title") ?: rec?.str("title") ?: "Untitled",
                        artist = trackArtist,
                        album = albumTitle,
                        year = year,
                        format = mFormat,
                        catalogNo = catalogNo,
                        barcode = barcode,
                        mbid = rec?.str("id") ?: cleanId,
                        isrc = isrc,
                        length = (lenMs / 1000),
                        coverUrl = coverUrl
                    )
                )
            }
        }

        return ReleaseDetail(
            source = SearchSource.MUSICBRAINZ,
            id = cleanId,
            title = albumTitle,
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

    private fun encode(s: String): String = URLEncoder.encode(s, "UTF-8")
}
