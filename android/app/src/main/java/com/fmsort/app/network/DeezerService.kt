package com.fmsort.app.network

import com.fmsort.app.data.model.DeezerUser
import com.fmsort.app.data.model.DiscoverArtistDetails
import com.fmsort.app.data.model.PlayEntry
import com.fmsort.app.data.model.ReleaseDetail
import com.fmsort.app.data.model.ReleaseTrackDetail
import com.fmsort.app.data.model.SearchSource
import com.fmsort.app.data.model.UnifiedArtistSummary
import com.fmsort.app.data.model.UnifiedReleaseSummary
import com.fmsort.app.data.model.UnifiedTrackSummary
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.net.URLEncoder
import java.util.concurrent.ConcurrentHashMap

data class DeezerUserSession(
    val userId: Long,
    val apiToken: String,
    val licenseToken: String,
    val sessionCookie: String,
    val isSubscriber: Boolean,
    val subscriptionType: String,
    val user: DeezerUser,
    val timestamp: Long = System.currentTimeMillis()
)

data class DeezerRecentlyPlayedItem(
    val deezerId: String,
    val title: String,
    val artist: String,
    val album: String,
    val year: Int,
    val length: Int,
    val coverUrl: String,
    val isrc: String,
    val playedAt: Long?
)

class DeezerService {
    private val cache = ConcurrentHashMap<String, Pair<Long, Any>>()
    private val userSessionCache = ConcurrentHashMap<String, DeezerUserSession>()
    private val resolveCache = ConcurrentHashMap<String, Long>()
    private val ttlMs = 30 * 60 * 1000L

    private fun cleanArl(arl: String): String =
        arl.trim()
            .replace(Regex("^arl\\s*=\\s*", RegexOption.IGNORE_CASE), "")
            .trim('"', '\'', ' ')

    suspend fun searchArtists(query: String): List<UnifiedArtistSummary> {
        val clean = query.trim()
        if (clean.isBlank()) return emptyList()
        val url = "https://api.deezer.com/search/artist?q=${encode(clean)}&limit=6"
        val data = HttpClients.getJson(url) ?: return emptyList()
        return data.arr("data")?.mapNotNull { el ->
            val obj = el.asObj() ?: return@mapNotNull null
            val id = obj.long("id")?.toString() ?: return@mapNotNull null
            UnifiedArtistSummary(
                source = SearchSource.DEEZER,
                id = id,
                name = obj.str("name") ?: "Unknown Artist",
                thumb = obj.str("picture_medium") ?: obj.str("picture_big") ?: obj.str("picture_small") ?: "",
                nbAlbum = obj.int("nb_album") ?: 0
            )
        } ?: emptyList()
    }

    suspend fun searchReleases(query: String): List<UnifiedReleaseSummary> {
        val clean = query.trim()
        if (clean.isBlank()) return emptyList()

        val isrcClean = clean.replace(Regex("[- ]"), "").uppercase()
        if (Regex("^[A-Z]{2}[A-Z0-9]{3}\\d{7}$").matches(isrcClean)) {
            val t = HttpClients.getJson("https://api.deezer.com/track/isrc:${encode(isrcClean)}")
            val alb = t.obj("album")
            val albId = alb?.long("id")
            if (alb != null && albId != null) {
                return listOf(
                    UnifiedReleaseSummary(
                        source = SearchSource.DEEZER,
                        id = albId.toString(),
                        title = alb.str("title") ?: "Untitled Album",
                        artist = t.obj("artist")?.str("name") ?: "Unknown Artist",
                        year = 0,
                        format = "Digital Release",
                        catalogNo = "—",
                        barcode = "—",
                        country = "",
                        label = "",
                        thumb = alb.str("cover_medium") ?: alb.str("cover") ?: "",
                        trackCount = 0
                    )
                )
            }
        }

        val url = "https://api.deezer.com/search/album?q=${encode(clean)}&limit=25"
        val json = HttpClients.getJson(url) ?: return emptyList()
        return json.arr("data")?.mapNotNull { el ->
            val item = el.asObj() ?: return@mapNotNull null
            val id = item.long("id")?.toString() ?: return@mapNotNull null
            UnifiedReleaseSummary(
                source = SearchSource.DEEZER,
                id = id,
                title = item.str("title") ?: "Untitled",
                artist = item.obj("artist")?.str("name") ?: "Unknown Artist",
                year = 0,
                format = "Digital Release",
                catalogNo = "—",
                barcode = "—",
                country = "",
                label = "",
                thumb = item.str("cover_medium") ?: item.str("cover_small") ?: "",
                trackCount = item.int("nb_tracks") ?: 0
            )
        } ?: emptyList()
    }

    suspend fun searchTracks(query: String): List<UnifiedTrackSummary> {
        val q = query.trim()
        if (q.isBlank()) return emptyList()

        val cleanIsrc = q.replace(Regex("[- ]"), "").uppercase()
        if (Regex("^[A-Z]{2}[A-Z0-9]{3}\\d{7}$").matches(cleanIsrc)) {
            val t = HttpClients.getJson("https://api.deezer.com/track/isrc:${encode(cleanIsrc)}")
            val tid = t?.long("id")
            if (t != null && tid != null && t.obj("error") == null) {
                return listOf(parsePublicTrack(t, fallbackIsrc = cleanIsrc))
            }
        }

        val url = "https://api.deezer.com/search/track?q=${encode(q)}&limit=25"
        val json = HttpClients.getJson(url) ?: return emptyList()
        return json.arr("data")?.mapNotNull { el ->
            val t = el.asObj() ?: return@mapNotNull null
            if (t.long("id") == null) return@mapNotNull null
            parsePublicTrack(t)
        } ?: emptyList()
    }

    private fun parsePublicTrack(t: JsonObject, fallbackIsrc: String = ""): UnifiedTrackSummary {
        val alb = t.obj("album")
        val art = t.obj("artist")
        val releaseDate = alb?.str("release_date").orEmpty()
        val year = Regex("^(\\d{4})").find(releaseDate)?.groupValues?.get(1)?.toIntOrNull() ?: 0
        return UnifiedTrackSummary(
            id = t.long("id")?.toString() ?: "",
            title = t.str("title") ?: t.str("title_short") ?: "Untitled",
            artist = art?.str("name") ?: "Unknown Artist",
            album = alb?.str("title") ?: "Singles & Releases",
            duration = t.int("duration") ?: 0,
            cover = alb?.str("cover_medium") ?: alb?.str("cover") ?: art?.str("picture_medium") ?: "",
            preview = t.str("preview") ?: "",
            isrc = t.str("isrc") ?: fallbackIsrc,
            year = year,
            albumId = alb?.long("id")?.toString(),
            artistId = art?.long("id")?.toString(),
            source = SearchSource.DEEZER
        )
    }

    suspend fun getReleaseDetails(albumId: String): ReleaseDetail? = coroutineScope {
        val cleanId = albumId.trim().removePrefix("deezer-")
        val data = HttpClients.getJson("https://api.deezer.com/album/$cleanId") ?: return@coroutineScope null
        val albumTitle = data.str("title") ?: "Untitled"
        val albumArtist = data.obj("artist")?.str("name") ?: "Unknown Artist"
        val releaseDate = data.str("release_date").orEmpty()
        val year = Regex("^(\\d{4})").find(releaseDate)?.groupValues?.get(1)?.toIntOrNull() ?: 0
        val barcode = data.str("upc").orEmpty().ifBlank { "—" }
        val label = data.str("label").orEmpty()
        val coverUrl = data.str("cover_big") ?: data.str("cover_medium") ?: data.str("cover_small") ?: ""
        val trackList = data.obj("tracks")?.arr("data") ?: JsonArray(emptyList())

        val trackDetails = trackList.take(80).map { el ->
            async {
                val tr = el.asObj() ?: return@async null
                val tid = tr.long("id") ?: return@async null
                val full = runCatching {
                    HttpClients.getJson("https://api.deezer.com/track/$tid")
                }.getOrNull()
                val isrc = full?.str("isrc").orEmpty().ifBlank { tr.str("isrc").orEmpty() }
                val bpm = full?.double("bpm")?.toInt() ?: 0
                ReleaseTrackDetail(
                    title = tr.str("title") ?: tr.str("title_short") ?: "Untitled",
                    artist = tr.obj("artist")?.str("name") ?: albumArtist,
                    album = albumTitle,
                    year = year,
                    format = "Digital",
                    catalogNo = "—",
                    barcode = barcode,
                    mbid = "deezer-$tid",
                    isrc = isrc,
                    length = tr.int("duration") ?: 0,
                    bpm = bpm,
                    coverUrl = coverUrl,
                    preview = tr.str("preview").orEmpty()
                )
            }
        }.awaitAll().filterNotNull()

        ReleaseDetail(
            source = SearchSource.DEEZER,
            id = cleanId,
            title = albumTitle,
            artist = albumArtist,
            year = year,
            format = "Digital",
            catalogNo = "—",
            barcode = barcode,
            label = label,
            coverUrl = coverUrl,
            tracks = trackDetails
        )
    }

    suspend fun getArtistDetails(artistId: String): DiscoverArtistDetails? = coroutineScope {
        val cleanId = artistId.trim()
        val artistDeferred = async { HttpClients.getJson("https://api.deezer.com/artist/$cleanId") }
        val topDeferred = async { HttpClients.getJson("https://api.deezer.com/artist/$cleanId/top?limit=30") }
        val albumsDeferred = async { HttpClients.getJson("https://api.deezer.com/artist/$cleanId/albums?limit=100") }

        val artistData = artistDeferred.await() ?: return@coroutineScope null
        val artistName = artistData.str("name") ?: "Unknown Artist"
        val picture = artistData.str("picture_big")
            ?: artistData.str("picture_medium")
            ?: artistData.str("picture")
            ?: ""

        val topTracks = topDeferred.await()?.arr("data")?.mapNotNull { el ->
            val t = el.asObj() ?: return@mapNotNull null
            if (t.long("id") == null) return@mapNotNull null
            parsePublicTrack(t)
        } ?: emptyList()

        val albums = albumsDeferred.await()?.arr("data")?.mapNotNull { el ->
            val item = el.asObj() ?: return@mapNotNull null
            val id = item.long("id")?.toString() ?: return@mapNotNull null
            val rd = item.str("release_date").orEmpty()
            val yr = Regex("^(\\d{4})").find(rd)?.groupValues?.get(1)?.toIntOrNull() ?: 0
            val recType = item.str("record_type")?.uppercase() ?: "Album"
            UnifiedReleaseSummary(
                source = SearchSource.DEEZER,
                id = id,
                title = item.str("title") ?: "Untitled",
                artist = artistName,
                year = yr,
                format = recType,
                catalogNo = "—",
                barcode = "—",
                country = "",
                label = "",
                thumb = item.str("cover_medium") ?: item.str("cover_small") ?: "",
                trackCount = item.int("nb_tracks") ?: 0
            )
        } ?: emptyList()

        DiscoverArtistDetails(
            id = cleanId.toLongOrNull() ?: 0L,
            name = artistName,
            picture = picture,
            nbAlbum = artistData.int("nb_album") ?: albums.size,
            nbFan = artistData.int("nb_fan") ?: 0,
            topTracks = topTracks,
            albums = albums
        )
    }

    suspend fun resolveTrackId(title: String, artist: String, isrc: String? = null): Long? {
        val rawTitle = title.trim()
        val rawArtist = artist.trim()
        val cleanIsrc = isrc.orEmpty().replace(Regex("[- ]"), "").uppercase()
        val strippedTitle = rawTitle
            .replace(Regex("\\s*\\([^)]*(?:remaster|live|mono|stereo|bonus|edit|mix)[^)]*\\)", RegexOption.IGNORE_CASE), "")
            .replace(Regex("\\s*-\\s*(?:remaster|live|mono|stereo|bonus|edit|mix).*$", RegexOption.IGNORE_CASE), "")
            .trim()
        val cTitle = cleanQueryTerm(strippedTitle.ifBlank { rawTitle })
        val cArtist = cleanQueryTerm(rawArtist)

        val key = "${cArtist.lowercase()}:::${cTitle.lowercase()}:::$cleanIsrc"
        resolveCache[key]?.let { return it }

        if (Regex("^[A-Z]{2}[A-Z0-9]{3}\\d{7}$").matches(cleanIsrc)) {
            val item = HttpClients.getJson("https://api.deezer.com/track/isrc:${encode(cleanIsrc)}")
            val id = item?.long("id")
            if (id != null && item.obj("error") == null) {
                resolveCache[key] = id
                return id
            }
        }

        if (cArtist.isNotBlank() && cTitle.isNotBlank()) {
            val q = "artist:\"${cArtist}\" track:\"${cTitle}\""
            val data = HttpClients.getJson("https://api.deezer.com/search?q=${encode(q)}&limit=5")
            val id = data?.arr("data")?.firstOrNull()?.asObj()?.long("id")
            if (id != null) {
                resolveCache[key] = id
                return id
            }
        }

        if (cTitle.isNotBlank() || cArtist.isNotBlank()) {
            val combined = "$cArtist $cTitle".trim()
            val data = HttpClients.getJson("https://api.deezer.com/search?q=${encode(combined)}&limit=10")
            val id = data?.arr("data")?.firstOrNull()?.asObj()?.long("id")
            if (id != null) {
                resolveCache[key] = id
                return id
            }
        }

        if (cTitle.isNotBlank()) {
            val q = "track:\"${cTitle}\""
            val data = HttpClients.getJson("https://api.deezer.com/search?q=${encode(q)}&limit=15")
            val items = data?.arr("data")
            if (items != null && items.isNotEmpty()) {
                val lowerArtist = cArtist.lowercase()
                val match = items.firstOrNull { el ->
                    val itemArtist = el.asObj()?.obj("artist")?.str("name")?.lowercase().orEmpty()
                    lowerArtist.isBlank() || itemArtist.contains(lowerArtist) || lowerArtist.contains(itemArtist)
                } ?: items.firstOrNull()
                val id = match?.asObj()?.long("id")
                if (id != null) {
                    resolveCache[key] = id
                    return id
                }
            }
        }
        return null
    }

    suspend fun getUserSession(arl: String, forceRefresh: Boolean = false): DeezerUserSession? {
        val clean = cleanArl(arl)
        if (clean.isBlank()) return null

        val cached = userSessionCache[clean]
        if (!forceRefresh && cached != null && System.currentTimeMillis() - cached.timestamp < 6 * 60 * 60 * 1000L) {
            return cached
        }

        val url = "https://www.deezer.com/ajax/gw-light.php?method=deezer.getUserData&api_version=1.0&api_token=&input=3"
        val (data, setCookies) = HttpClients.postJson(
            url,
            "{}",
            mapOf(
                "Referer" to "https://www.deezer.com/",
                "Origin" to "https://www.deezer.com",
                "Cookie" to "arl=$clean"
            )
        )
        val results = data?.obj("results") ?: return null
        val user = results.obj("USER") ?: return null
        val userId = user.long("USER_ID") ?: 0L
        if (userId == 0L) return null

        val cookieMap = linkedMapOf("arl" to clean)
        for (hdr in setCookies) {
            val first = hdr.substringBefore(';').trim()
            val eq = first.indexOf('=')
            if (eq > 0) {
                cookieMap[first.substring(0, eq).trim()] = first.substring(eq + 1).trim()
            }
        }
        val sid = results.str("SESSION_ID") ?: user.str("SESSION_ID").orEmpty()
        if (sid.isNotBlank() && !cookieMap.containsKey("sid")) {
            cookieMap["sid"] = sid
        }
        val sessionCookie = cookieMap.entries.joinToString("; ") { "${it.key}=${it.value}" }

        val options = user.obj("OPTIONS")
        val isLossless = options.bool("web_lossless") ?: false
        val isHq = options.bool("web_hq") ?: false
        val licenseToken = options.str("license_token")
            ?: user.str("license_token")
            ?: results.obj("OPTIONS")?.str("license_token")
            ?: results.str("license_token")
            ?: ""
        val isSubscriber = isLossless || isHq || licenseToken.isNotBlank()
        val subType = when {
            isLossless -> "HiFi"
            isHq -> "Premium"
            isSubscriber -> "Subscriber"
            else -> "Free"
        }
        val picHash = user.str("USER_PICTURE")
        val picUrl = picHash?.takeIf { it.isNotBlank() }?.let {
            "https://e-cdns-images.dzcdn.net/images/user/$it/250x250-000000-80-0-0.jpg"
        }
        val displayName = user.str("BLOG_NAME")?.takeIf { it.isNotBlank() }
            ?: user.str("FIRST_NAME")?.takeIf { it.isNotBlank() }
            ?: user.str("EMAIL")?.takeIf { it.isNotBlank() }
            ?: "Deezer User #$userId"

        val sess = DeezerUserSession(
            userId = userId,
            apiToken = results.str("checkForm").orEmpty(),
            licenseToken = licenseToken,
            sessionCookie = sessionCookie,
            isSubscriber = isSubscriber,
            subscriptionType = subType,
            user = DeezerUser(
                id = userId,
                name = displayName,
                email = user.str("EMAIL"),
                isSubscriber = isSubscriber,
                subscriptionType = subType,
                picture = picUrl
            )
        )
        userSessionCache[clean] = sess
        return sess
    }

    suspend fun fetchRecentlyPlayed(arl: String, force: Boolean = false): List<DeezerRecentlyPlayedItem> {
        val clean = cleanArl(arl)
        if (clean.isBlank()) throw IllegalArgumentException("Deezer subscriber ARL cookie is required")
        var session = getUserSession(clean, force)
            ?: throw IllegalStateException("Invalid or expired Deezer ARL cookie session")

        suspend fun callGw(method: String, body: String): JsonObject? {
            val token = session.apiToken.ifBlank { "null" }
            val gwUrl = "https://www.deezer.com/ajax/gw-light.php?method=${encode(method)}&api_version=1.0&api_token=${encode(token)}&input=3"
            val headers = mapOf(
                "Referer" to "https://www.deezer.com/",
                "Origin" to "https://www.deezer.com",
                "X-Requested-With" to "XMLHttpRequest",
                "Cookie" to session.sessionCookie
            )
            val (res, _) = HttpClients.postJson(gwUrl, body, headers)
            val errObj = res?.obj("error")
            if (errObj != null && errObj.isNotEmpty()) {
                val refreshed = getUserSession(clean, true)
                if (refreshed != null) {
                    session = refreshed
                    val retryToken = refreshed.apiToken.ifBlank { "null" }
                    val retryUrl = "https://www.deezer.com/ajax/gw-light.php?method=${encode(method)}&api_version=1.0&api_token=${encode(retryToken)}&input=3"
                    val (retryRes, _) = HttpClients.postJson(retryUrl, body, headers + ("Cookie" to refreshed.sessionCookie))
                    return retryRes
                }
            }
            return res
        }

        val methods = listOf(
            "user.getHistory",
            "user.getListeningHistory",
            "history.getSongs",
            "user.getSongsHistory",
            "deezer.pageHistory"
        )
        var rawItems: List<JsonObject> = emptyList()
        for (method in methods) {
            val pages = mutableListOf<JsonObject>()
            var start = 0
            var prevSig = ""
            while (start < 1000) {
                val body = """{"USER_ID":${session.userId},"user_id":${session.userId},"nb":100,"NB":100,"start":$start,"START":$start,"index":$start}"""
                val payload = callGw(method, body)
                val extracted = extractTracksFromPayload(payload)
                if (extracted.isEmpty()) break
                val sig = extracted.joinToString("|") {
                    val id = it.str("SNG_ID") ?: it.str("sng_id") ?: it.str("id") ?: ""
                    "$id@${parsePlayedAt(it) ?: ""}"
                }
                if (sig == prevSig) break
                pages.addAll(extracted)
                prevSig = sig
                if (extracted.size < 100) break
                start += extracted.size
            }
            if (pages.isNotEmpty()) {
                rawItems = pages
                break
            }
        }

        if (rawItems.isEmpty()) {
            val restData = HttpClients.getJson(
                "https://api.deezer.com/user/${session.userId}/history?limit=100",
                mapOf("Cookie" to session.sessionCookie)
            )
            rawItems = extractTracksFromPayload(restData)
        }

        return rawItems.mapNotNull { item ->
            val rawId = item.str("SNG_ID") ?: item.str("sng_id") ?: item.str("id") ?: item.str("track_id")
                ?: return@mapNotNull null
            val title = (item.str("SNG_TITLE") ?: item.str("sng_title") ?: item.str("title") ?: "Untitled Track").trim()
            val artist = (item.str("ART_NAME") ?: item.str("art_name")
                ?: item.obj("artist")?.str("name") ?: item.str("artist") ?: "Unknown Artist").trim()
            val album = (item.str("ALB_TITLE") ?: item.str("alb_title")
                ?: item.obj("album")?.str("title") ?: item.str("album") ?: "Unknown Album").trim()
            val duration = item.int("DURATION") ?: item.int("duration") ?: 0
            val rawDate = item.str("PHYSICAL_RELEASE_DATE") ?: item.str("DIGITAL_RELEASE_DATE")
                ?: item.str("release_date") ?: item.obj("album")?.str("release_date") ?: ""
            val year = rawDate.take(4).toIntOrNull() ?: 0

            val albPic = item.str("ALB_PICTURE") ?: item.str("alb_picture")
            val coverUrl = when {
                albPic != null && Regex("^[0-9a-f]{32}$", RegexOption.IGNORE_CASE).matches(albPic) ->
                    "https://e-cdns-images.dzcdn.net/images/cover/$albPic/500x500-000000-80-0-0.jpg"
                item.obj("album") != null ->
                    item.obj("album")?.str("cover_big") ?: item.obj("album")?.str("cover_medium") ?: item.obj("album")?.str("cover") ?: ""
                else -> item.str("cover_big") ?: item.str("cover_medium") ?: item.str("cover") ?: ""
            }
            val isrc = (item.str("ISRC") ?: item.str("isrc") ?: "—").trim()
            DeezerRecentlyPlayedItem(
                deezerId = rawId,
                title = title,
                artist = artist,
                album = album,
                year = year,
                length = duration,
                coverUrl = coverUrl,
                isrc = isrc,
                playedAt = parsePlayedAt(item)
            )
        }
    }

    private fun extractTracksFromPayload(el: JsonElement?, maxDepth: Int = 6): List<JsonObject> {
        if (el == null || maxDepth <= 0) return emptyList()
        if (el is JsonArray) {
            val sample = el.firstOrNull { it is JsonObject }?.asObj()
            if (sample != null) {
                val isPlaylist = sample.str("PLAYLIST_ID") != null || sample.str("type") == "playlist"
                val isTrack = !isPlaylist && (
                    sample.str("SNG_ID") != null || sample.str("sng_id") != null ||
                        ((sample.str("id") != null || sample.str("track_id") != null) &&
                            (sample.str("ART_NAME") != null || sample.obj("artist") != null || sample.int("DURATION") != null || sample.int("duration") != null))
                    )
                if (isTrack) return el.mapNotNull { it.asObj() }
            }
            for (child in el) {
                val found = extractTracksFromPayload(child, maxDepth - 1)
                if (found.isNotEmpty()) return found
            }
            return emptyList()
        }
        if (el is JsonObject) {
            val priority = listOf("history", "HISTORY", "TAB", "tab", "data", "DATA", "songs", "SONGS", "tracks", "TRACKS", "results", "RESULTS")
            for (k in priority) {
                if (el.containsKey(k)) {
                    val found = extractTracksFromPayload(el[k], maxDepth - 1)
                    if (found.isNotEmpty()) return found
                }
            }
            for ((k, v) in el) {
                if (!priority.contains(k) && (v is JsonObject || v is JsonArray)) {
                    val found = extractTracksFromPayload(v, maxDepth - 1)
                    if (found.isNotEmpty()) return found
                }
            }
        }
        return emptyList()
    }

    private fun parsePlayedAt(item: JsonObject): Long? {
        val keys = listOf("timestamp", "TIMESTAMP", "TS", "ts", "LISTEN_TIMESTAMP", "listen_timestamp", "LISTENED_AT", "listened_at", "PLAYED_AT", "played_at")
        for (k in keys) {
            val raw = (item[k] as? JsonPrimitive)?.content ?: continue
            var secs = raw.trim().toLongOrNull() ?: continue
            if (secs > 1_000_000_000_000L) secs /= 1000L
            if (secs in 1_167_609_601L..4_102_444_799L) return secs
        }
        return null
    }

    private fun cleanQueryTerm(str: String): String = str
        .replace(Regex("[’'\"`“”«»]"), "")
        .replace(Regex("[!¡?¿()\\[\\]{}\\-–—/\\\\|:]"), " ")
        .replace(Regex("\\s+"), " ")
        .trim()

    private fun encode(s: String): String = URLEncoder.encode(s, "UTF-8")
}
