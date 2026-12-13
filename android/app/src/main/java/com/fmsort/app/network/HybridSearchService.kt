package com.fmsort.app.network

import com.fmsort.app.data.model.HybridSearchResponse
import com.fmsort.app.data.model.LibraryUtils
import com.fmsort.app.data.model.ReleaseDetail
import com.fmsort.app.data.model.SearchCounts
import com.fmsort.app.data.model.SearchSource
import com.fmsort.app.data.model.UnifiedArtistSummary
import com.fmsort.app.data.model.UnifiedReleaseSummary
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flow

class HybridSearchService(
    val deezer: DeezerService,
    val discogs: DiscogsService,
    val musicBrainz: MusicBrainzService
) {
    fun streamHybridSearch(query: String): Flow<HybridSearchResponse> = flow {
        val q = query.trim()
        if (q.isBlank()) {
            emit(HybridSearchResponse())
            return@flow
        }

        val discogsReady = discogs.isConfigured()

        val (dzArtists, dzReleases, dzTracks, mbReleases) = coroutineScope {
            val a = async { runCatching { deezer.searchArtists(q) }.getOrDefault(emptyList()) }
            val r = async { runCatching { deezer.searchReleases(q) }.getOrDefault(emptyList()) }
            val t = async { runCatching { deezer.searchTracks(q) }.getOrDefault(emptyList()) }
            val mb = async { runCatching { musicBrainz.searchReleases(q) }.getOrDefault(emptyList()) }
            Quad(a.await(), r.await(), t.await(), mb.await())
        }

        val fastReleases = dzReleases + mbReleases
        val fastAlbums = LibraryUtils.groupReleasesIntoAlbums(fastReleases)

        emit(
            HybridSearchResponse(
                artists = dzArtists,
                albums = fastAlbums,
                tracks = dzTracks,
                releases = fastReleases,
                discogsConfigured = discogsReady,
                discogsLoading = discogsReady,
                phase = if (discogsReady) "fast" else "done",
                counts = SearchCounts(
                    artists = dzArtists.size,
                    albums = fastAlbums.size,
                    tracks = dzTracks.size,
                    totalVersions = fastReleases.size,
                    deezerCount = dzReleases.size,
                    discogsCount = 0
                )
            )
        )

        if (!discogsReady) return@flow

        val (dgArtists, dgReleases) = coroutineScope {
            val a = async { runCatching { discogs.searchArtists(q) }.getOrDefault(emptyList()) }
            val r = async { runCatching { discogs.searchReleases(q) }.getOrDefault(emptyList()) }
            a.await() to r.await()
        }

        val mergedArtists = mergeArtists(dzArtists, dgArtists)
        val allReleases = dzReleases + dgReleases + mbReleases
        val mergedAlbums = LibraryUtils.groupReleasesIntoAlbums(allReleases)

        emit(
            HybridSearchResponse(
                artists = mergedArtists,
                albums = mergedAlbums,
                tracks = dzTracks,
                releases = allReleases,
                discogsConfigured = true,
                discogsLoading = false,
                phase = "discogs",
                counts = SearchCounts(
                    artists = mergedArtists.size,
                    albums = mergedAlbums.size,
                    tracks = dzTracks.size,
                    totalVersions = allReleases.size,
                    deezerCount = dzReleases.size,
                    discogsCount = dgReleases.size
                )
            )
        )
    }

    suspend fun fetchReleaseDetails(source: SearchSource, id: String): ReleaseDetail? {
        return when (source) {
            SearchSource.DEEZER -> deezer.getReleaseDetails(id)
            SearchSource.DISCOGS -> discogs.getReleaseDetails(id)
            SearchSource.MUSICBRAINZ -> musicBrainz.getReleaseDetails(id)
        }
    }

    private fun mergeArtists(
        dz: List<UnifiedArtistSummary>,
        dg: List<UnifiedArtistSummary>
    ): List<UnifiedArtistSummary> {
        val seen = HashSet<String>()
        val out = mutableListOf<UnifiedArtistSummary>()
        for (a in dz + dg) {
            val k = LibraryUtils.normalizeArtist(a.name)
            if (seen.add(k)) out.add(a)
        }
        return out
    }

    private data class Quad<A, B, C, D>(val a: A, val b: B, val c: C, val d: D)
}
