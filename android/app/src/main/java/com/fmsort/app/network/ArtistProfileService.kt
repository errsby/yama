package com.fmsort.app.network

import com.fmsort.app.data.model.ArtistProfileData
import com.fmsort.app.data.model.ArtistSocialLink
import com.fmsort.app.data.model.ResolvedShareLinks
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import java.net.URLEncoder

class ArtistProfileService {
    suspend fun getArtistProfile(artistName: String): ArtistProfileData = coroutineScope {
        val clean = artistName.trim()
        if (clean.isBlank()) return@coroutineScope ArtistProfileData(name = "")

        val deezerDeferred = async {
            runCatching {
                val url = "https://api.deezer.com/search/artist?q=${encode(clean)}&limit=1"
                HttpClients.getJson(url)?.arr("data")?.firstOrNull()?.asObj()
            }.getOrNull()
        }

        val wikiDeferred = async {
            runCatching {
                val direct = HttpClients.getJson(
                    "https://en.wikipedia.org/api/rest_v1/page/summary/${encode(clean.replace(' ', '_'))}"
                )
                val combined = "${direct.str("description").orEmpty()} ${direct.str("extract").orEmpty()}"
                if (direct != null && Regex("music|band|duo|trio|singer|composer|producer|artist|electronic|dj|album|techno|house|rap|rock|metal|pop|hip hop|punk|indie|soundtrack", RegexOption.IGNORE_CASE).containsMatchIn(combined)) {
                    direct
                } else {
                    val searchJson = HttpClients.getJson(
                        "https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encode("$clean musician")}&utf8=&format=json"
                    )
                    val firstTitle = searchJson?.obj("query")?.arr("search")?.firstOrNull()?.asObj()?.str("title")
                    firstTitle?.let {
                        HttpClients.getJson("https://en.wikipedia.org/api/rest_v1/page/summary/${encode(it.replace(' ', '_'))}")
                    }
                }
            }.getOrNull()
        }

        val dz = deezerDeferred.await()
        val wiki = wikiDeferred.await()

        val deezerId = dz?.long("id")
        val deezerUrl = dz?.str("link") ?: deezerId?.let { "https://www.deezer.com/artist/$it" }
        val wikiUrl = wiki?.obj("content_urls")?.obj("desktop")?.str("page")
        val picture = dz?.str("picture_big") ?: dz?.str("picture_medium")
            ?: wiki?.obj("originalimage")?.str("source")
            ?: wiki?.obj("thumbnail")?.str("source")

        val socials = buildList {
            if (!deezerUrl.isNullOrBlank()) add(ArtistSocialLink("deezer", "Deezer", deezerUrl))
            if (!wikiUrl.isNullOrBlank()) add(ArtistSocialLink("wikipedia", "Wikipedia", wikiUrl))
            add(ArtistSocialLink("discogs", "Discogs", "https://www.discogs.com/search/?q=${encode(clean)}&type=artist"))
            add(ArtistSocialLink("musicbrainz", "MusicBrainz", "https://musicbrainz.org/search?query=${encode(clean)}&type=artist"))
        }

        ArtistProfileData(
            name = dz?.str("name") ?: clean,
            bio = wiki?.str("extract"),
            description = wiki?.str("description"),
            picture = picture,
            fanCount = dz?.int("nb_fan"),
            albumCount = dz?.int("nb_album"),
            deezerId = deezerId,
            deezerUrl = deezerUrl,
            wikipediaUrl = wikiUrl,
            socials = socials
        )
    }

    private fun encode(s: String): String = URLEncoder.encode(s, "UTF-8")
}

class ShareResolveService(private val deezer: DeezerService) {
    suspend fun resolveShareLinks(
        type: String,
        title: String,
        artist: String = "",
        album: String = "",
        isrc: String = "",
        mb: String = ""
    ): ResolvedShareLinks = coroutineScope {
        val cleanTitle = title.trim()
        val cleanArtist = artist.trim()
        val cleanMb = mb.trim()

        var deezerUrl: String? = null
        if (cleanMb.startsWith("deezer-")) {
            val dzId = cleanMb.removePrefix("deezer-")
            deezerUrl = "https://www.deezer.com/track/$dzId"
        } else if (type == "track") {
            val dzId = runCatching { deezer.resolveTrackId(cleanTitle, cleanArtist, isrc) }.getOrNull()
            if (dzId != null) deezerUrl = "https://www.deezer.com/track/$dzId"
        } else if (type == "album") {
            val rel = runCatching { deezer.searchReleases("$cleanArtist $cleanTitle".trim()).firstOrNull() }.getOrNull()
            if (rel != null) deezerUrl = "https://www.deezer.com/album/${rel.id}"
        } else if (type == "artist") {
            val art = runCatching { deezer.searchArtists(cleanTitle).firstOrNull() }.getOrNull()
            if (art != null) deezerUrl = "https://www.deezer.com/artist/${art.id}"
        }

        val odesliDeferred = async {
            deezerUrl?.let { url ->
                runCatching {
                    HttpClients.getJson(
                        "https://api.odesli.co/v1-alpha.1/links?url=${encode(url)}&userCountry=US"
                    )
                }.getOrNull()
            }
        }

        val odesli = odesliDeferred.await()
        val lp = odesli?.obj("linksByPlatform")
        val mbLink = if (cleanMb.isNotBlank() && !cleanMb.startsWith("deezer-") && !cleanMb.startsWith("discogs-")) {
            "https://musicbrainz.org/release/$cleanMb"
        } else null
        val dgLink = if (cleanMb.startsWith("discogs-")) {
            "https://www.discogs.com/release/${cleanMb.removePrefix("discogs-")}"
        } else {
            "https://www.discogs.com/search/?q=${encode("$cleanArtist $cleanTitle".trim())}"
        }

        ResolvedShareLinks(
            universal = odesli?.str("pageUrl"),
            spotify = lp?.obj("spotify")?.str("url"),
            apple = lp?.obj("appleMusic")?.str("url"),
            deezer = lp?.obj("deezer")?.str("url") ?: deezerUrl,
            ytmusic = lp?.obj("youtubeMusic")?.str("url"),
            youtube = lp?.obj("youtube")?.str("url"),
            tidal = lp?.obj("tidal")?.str("url"),
            amazon = lp?.obj("amazonMusic")?.str("url"),
            discogs = dgLink,
            musicbrainz = mbLink ?: "https://musicbrainz.org/search?query=${encode("$cleanArtist $cleanTitle".trim())}&type=$type",
            isDirect = odesli != null || deezerUrl != null
        )
    }

    private fun encode(s: String): String = URLEncoder.encode(s, "UTF-8")
}
