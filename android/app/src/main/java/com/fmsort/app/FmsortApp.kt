package com.fmsort.app

import android.app.Application
import coil.ImageLoader
import coil.ImageLoaderFactory
import coil.disk.DiskCache
import coil.memory.MemoryCache
import com.fmsort.app.audio.DeezerStreamProxy
import com.fmsort.app.audio.PlaybackController
import com.fmsort.app.data.db.FmsortDatabase
import com.fmsort.app.data.repository.LibraryRepository
import com.fmsort.app.network.ArtistProfileService
import com.fmsort.app.network.DeezerService
import com.fmsort.app.network.DiscogsService
import com.fmsort.app.network.HttpClients
import com.fmsort.app.network.HybridSearchService
import com.fmsort.app.network.MusicBrainzService
import com.fmsort.app.network.ShareResolveService
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

class FmsortApp : Application(), ImageLoaderFactory {
    val appScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    lateinit var database: FmsortDatabase
        private set
    lateinit var deezerService: DeezerService
        private set
    lateinit var discogsService: DiscogsService
        private set
    lateinit var musicBrainzService: MusicBrainzService
        private set
    lateinit var hybridSearchService: HybridSearchService
        private set
    lateinit var artistProfileService: ArtistProfileService
        private set
    lateinit var shareResolveService: ShareResolveService
        private set
    lateinit var repository: LibraryRepository
        private set
    lateinit var streamProxy: DeezerStreamProxy
        private set
    lateinit var playbackController: PlaybackController
        private set

    override fun onCreate() {
        super.onCreate()
        database = FmsortDatabase.getInstance(this)
        deezerService = DeezerService()
        discogsService = DiscogsService()
        musicBrainzService = MusicBrainzService()
        hybridSearchService = HybridSearchService(deezerService, discogsService, musicBrainzService)
        artistProfileService = ArtistProfileService()
        shareResolveService = ShareResolveService(deezerService)
        repository = LibraryRepository(database.dao(), deezerService, discogsService)
        streamProxy = DeezerStreamProxy(deezerService) {
            repository.getDeezerSession()?.arl.orEmpty()
        }
        playbackController = PlaybackController(this, deezerService, streamProxy)

        appScope.launch {
            repository.initializeIfNeeded()
        }
    }

    override fun newImageLoader(): ImageLoader {
        val imageOkHttp = HttpClients.okHttp.newBuilder()
            .addInterceptor { chain ->
                val req = chain.request().newBuilder()
                    .header("User-Agent", HttpClients.BROWSER_UA)
                    .build()
                chain.proceed(req)
            }
            .build()

        return ImageLoader.Builder(this)
            .okHttpClient(imageOkHttp)
            .respectCacheHeaders(false)
            .memoryCache {
                MemoryCache.Builder(this)
                    .maxSizePercent(0.25)
                    .build()
            }
            .diskCache {
                DiskCache.Builder()
                    .directory(cacheDir.resolve("coil_image_cache"))
                    .maxSizeBytes(100L * 1024L * 1024L)
                    .build()
            }
            .build()
    }
}
