package com.fmsort.app.audio

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import androidx.annotation.OptIn
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.session.MediaController
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSessionService
import androidx.media3.session.SessionToken
import com.fmsort.app.data.model.Track
import com.fmsort.app.network.DeezerService
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

class FmsortMediaService : MediaSessionService() {
    private var mediaSession: MediaSession? = null

    @OptIn(UnstableApi::class)
    override fun onCreate() {
        super.onCreate()
        val player = ExoPlayer.Builder(this)
            .setAudioAttributes(
                AudioAttributes.Builder()
                    .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC)
                    .setUsage(C.USAGE_MEDIA)
                    .build(),
                true
            )
            .setHandleAudioBecomingNoisy(true)
            .build()
        mediaSession = MediaSession.Builder(this, player).build()
    }

    override fun onGetSession(controllerInfo: MediaSession.ControllerInfo): MediaSession? = mediaSession

    override fun onTaskRemoved(rootIntent: Intent?) {
        val player = mediaSession?.player
        if (player != null && !player.playWhenReady) {
            stopSelf()
        }
    }

    override fun onDestroy() {
        mediaSession?.run {
            player.release()
            release()
            mediaSession = null
        }
        super.onDestroy()
    }
}

data class PlayerUiState(
    val currentTrack: Track? = null,
    val deezerTrackId: Long? = null,
    val isPlaying: Boolean = false,
    val isLoading: Boolean = false,
    val currentPositionSec: Float = 0f,
    val durationSec: Float = 0f,
    val playlist: List<Track> = emptyList(),
    val error: String? = null
)

class PlaybackController(
    private val context: Context,
    private val deezer: DeezerService,
    private val proxy: DeezerStreamProxy
) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private val _state = MutableStateFlow(PlayerUiState())
    val state: StateFlow<PlayerUiState> = _state.asStateFlow()

    private var controller: MediaController? = null
    private var positionJob: Job? = null
    private var loadJob: Job? = null

    fun connect() {
        if (controller != null) return
        proxy.start()
        val token = SessionToken(context, ComponentName(context, FmsortMediaService::class.java))
        val future = MediaController.Builder(context, token).buildAsync()
        future.addListener(
            {
                runCatching {
                    val mc = future.get()
                    controller = mc
                    attachListener(mc)
                }
            },
            context.mainExecutor
        )
    }

    private fun attachListener(mc: MediaController) {
        mc.addListener(object : Player.Listener {
            override fun onIsPlayingChanged(isPlaying: Boolean) {
                _state.update { it.copy(isPlaying = isPlaying) }
                if (isPlaying) startPositionTicker() else stopPositionTicker()
            }

            override fun onPlaybackStateChanged(playbackState: Int) {
                val loading = playbackState == Player.STATE_BUFFERING
                val dur = (mc.duration.takeIf { it > 0 } ?: 0L) / 1000f
                _state.update {
                    it.copy(
                        isLoading = loading,
                        durationSec = if (dur > 0f) dur else it.durationSec
                    )
                }
                if (playbackState == Player.STATE_ENDED) {
                    next()
                }
            }

            override fun onPlayerError(error: PlaybackException) {
                _state.update {
                    it.copy(
                        isPlaying = false,
                        isLoading = false,
                        error = error.localizedMessage ?: "Playback failed"
                    )
                }
            }
        })
    }

    fun playTrack(track: Track, queue: List<Track> = emptyList()) {
        connect()
        loadJob?.cancel()
        val activeQueue = if (queue.isNotEmpty()) queue else listOf(track)
        _state.update {
            it.copy(
                currentTrack = track,
                playlist = activeQueue,
                isLoading = true,
                error = null,
                currentPositionSec = 0f,
                durationSec = track.length.toFloat()
            )
        }

        loadJob = scope.launch {
            val dzId = resolveDeezerId(track)
            if (dzId == null) {
                _state.update {
                    it.copy(isLoading = false, isPlaying = false, error = "No stream found for \"${track.title}\"")
                }
                return@launch
            }
            val streamUrl = proxy.getStreamUrl(dzId)
            val meta = MediaMetadata.Builder()
                .setTitle(track.title)
                .setArtist(track.artist)
                .setAlbumTitle(track.album)
                .build()
            val item = MediaItem.Builder()
                .setUri(streamUrl)
                .setMediaId(dzId.toString())
                .setMediaMetadata(meta)
                .build()

            val mc = controller
            if (mc != null) {
                mc.setMediaItem(item)
                mc.prepare()
                mc.play()
                _state.update { it.copy(deezerTrackId = dzId) }
            } else {
                // Retry briefly while MediaController finishes binding
                delay(250)
                controller?.let { readyMc ->
                    readyMc.setMediaItem(item)
                    readyMc.prepare()
                    readyMc.play()
                    _state.update { it.copy(deezerTrackId = dzId) }
                }
            }
        }
    }

    fun playDirectPreview(id: String, title: String, artist: String, album: String, coverUrl: String, previewUrl: String, duration: Int) {
        val pseudoTrack = Track(
            id = -(id.toLongOrNull() ?: System.currentTimeMillis()),
            nodeId = "discover",
            title = title,
            artist = artist,
            album = album,
            length = duration,
            mbid = "deezer-$id",
            coverUrl = coverUrl
        )
        if (previewUrl.isNotBlank() && id.toLongOrNull() == null) {
            connect()
            val item = MediaItem.Builder().setUri(previewUrl).build()
            controller?.apply {
                setMediaItem(item)
                prepare()
                play()
            }
            _state.update { it.copy(currentTrack = pseudoTrack, isLoading = true, error = null) }
        } else {
            playTrack(pseudoTrack, listOf(pseudoTrack))
        }
    }

    private suspend fun resolveDeezerId(track: Track): Long? {
        if (track.mbid.startsWith("deezer-")) {
            track.mbid.removePrefix("deezer-").toLongOrNull()?.let { return it }
        }
        return deezer.resolveTrackId(track.title, track.artist, track.isrc)
    }

    fun togglePlayPause() {
        val mc = controller ?: return
        if (mc.isPlaying) mc.pause() else mc.play()
    }

    fun seekTo(seconds: Float) {
        controller?.seekTo((seconds * 1000f).toLong().coerceAtLeast(0L))
        _state.update { it.copy(currentPositionSec = seconds) }
    }

    fun next() {
        val s = _state.value
        val cur = s.currentTrack ?: return
        val idx = s.playlist.indexOfFirst { it.id == cur.id && it.title == cur.title }
        if (idx >= 0 && idx + 1 < s.playlist.size) {
            playTrack(s.playlist[idx + 1], s.playlist)
        }
    }

    fun previous() {
        val mc = controller
        if (mc != null && mc.currentPosition > 3000L) {
            seekTo(0f)
            return
        }
        val s = _state.value
        val cur = s.currentTrack ?: return
        val idx = s.playlist.indexOfFirst { it.id == cur.id && it.title == cur.title }
        if (idx > 0) {
            playTrack(s.playlist[idx - 1], s.playlist)
        }
    }

    private fun startPositionTicker() {
        positionJob?.cancel()
        positionJob = scope.launch {
            while (true) {
                val mc = controller
                if (mc != null) {
                    val pos = mc.currentPosition / 1000f
                    val dur = (mc.duration.takeIf { it > 0 } ?: 0L) / 1000f
                    _state.update {
                        it.copy(
                            currentPositionSec = pos,
                            durationSec = if (dur > 0f) dur else it.durationSec
                        )
                    }
                }
                delay(350)
            }
        }
    }

    private fun stopPositionTicker() {
        positionJob?.cancel()
        positionJob = null
    }
}
