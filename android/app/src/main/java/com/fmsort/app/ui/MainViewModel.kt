package com.fmsort.app.ui

import android.app.Application
import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.fmsort.app.FmsortApp
import com.fmsort.app.audio.PlayerUiState
import com.fmsort.app.data.model.AppCustomSettings
import com.fmsort.app.data.model.ArtistProfileData
import com.fmsort.app.data.model.ClipboardOp
import com.fmsort.app.data.model.ClipboardState
import com.fmsort.app.data.model.ColumnKey
import com.fmsort.app.data.model.DeezerSession
import com.fmsort.app.data.model.DiscoverArtistDetails
import com.fmsort.app.data.model.HybridSearchResponse
import com.fmsort.app.data.model.KeyAction
import com.fmsort.app.data.model.KeyBinding
import com.fmsort.app.data.model.LibraryNode
import com.fmsort.app.data.model.LibraryUtils
import com.fmsort.app.data.model.ReleaseDetail
import com.fmsort.app.data.model.ResolvedShareLinks
import com.fmsort.app.data.model.SearchSource
import com.fmsort.app.data.model.SortConfig
import com.fmsort.app.data.model.SortDirection
import com.fmsort.app.data.model.SystemConstants
import com.fmsort.app.data.model.Track
import com.fmsort.app.data.model.UnifiedTrackSummary
import com.fmsort.app.data.model.Workspace
import com.fmsort.app.data.repository.AlbumSyncResult
import com.fmsort.app.data.repository.SyncResult
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

enum class ActiveViewMode {
    LIBRARY,
    DISCOVER,
    ARTIST_PROFILE
}

val DEFAULT_COLUMN_VISIBILITY: Map<ColumnKey, Boolean> = mapOf(
    ColumnKey.TRACK_NO to true,
    ColumnKey.TITLE to true,
    ColumnKey.ARTIST to true,
    ColumnKey.ALBUM to true,
    ColumnKey.YEAR to true,
    ColumnKey.FORMAT to true,
    ColumnKey.CAT to true,
    ColumnKey.MBID to true,
    ColumnKey.ISRC to true,
    ColumnKey.LEN to true,
    ColumnKey.BC to false,
    ColumnKey.BPM to false,
    ColumnKey.KEY to false
)

data class MainUiState(
    val isLibraryLoaded: Boolean = false,
    val activeNodeId: String = "f_kraut",
    val viewMode: ActiveViewMode = ActiveViewMode.LIBRARY,
    val filterText: String = "",
    val sortConfig: SortConfig? = null,
    val visibleColumns: Map<ColumnKey, Boolean> = DEFAULT_COLUMN_VISIBILITY,
    val selectedTrackIds: Set<Long> = emptySet(),
    val selectedNodeIds: Set<String> = emptySet(),
    val openNodes: Set<String> = setOf("f_kraut", "n_neu", "n_cluster", "p_night", "f_downtown", "n_arthur"),
    val collapsedTableSections: Set<String> = emptySet(),
    val expandedArtistAlbums: Set<String> = emptySet(),
    val collapsedCategories: Set<String> = emptySet(),
    val pinnedCrateIds: List<String> = emptyList(),
    val clipboard: ClipboardState? = null,
    val workspaces: List<Workspace> = listOf(Workspace("ws_main", "Krautrock & Adjacent", "f_kraut")),
    val activeWorkspaceId: String = "ws_main",
    val customCategories: List<String> = emptyList(),
    val completedAlbumKeys: Set<String> = emptySet(),
    val completionFolderIds: Set<String> = emptySet(),
    val customSettings: AppCustomSettings = AppCustomSettings(),
    val keybinds: Map<String, KeyBinding> = KeyAction.defaultMap(),
    val isOnline: Boolean = true,
    val deezerSession: DeezerSession? = null,
    val discogsToken: String = "",
    val statusMessage: String? = null,
    val isBusy: Boolean = false,
    val artistInfoExpanded: Boolean = false,
    val loadingProfile: Boolean = false,

    // Hybrid Search
    val searchState: HybridSearchResponse = HybridSearchResponse(),
    val isSearching: Boolean = false,

    // Discover
    val discoverArtist: DiscoverArtistDetails? = null,
    val artistProfile: ArtistProfileData? = null,
    val isDiscoverLoading: Boolean = false,

    // Share Links
    val shareLinks: ResolvedShareLinks? = null,
    val isResolvingShare: Boolean = false
)

class MainViewModel(application: Application) : AndroidViewModel(application) {
    private val app = application as FmsortApp
    private val repo = app.repository
    private val searchService = app.hybridSearchService
    private val artistProfileService = app.artistProfileService
    private val shareResolveService = app.shareResolveService
    val playback = app.playbackController

    val tree: StateFlow<List<LibraryNode>> = repo.treeFlow
        .stateIn(viewModelScope, SharingStarted.Eagerly, emptyList())

    val playerState: StateFlow<PlayerUiState> = playback.state

    private val _ui = MutableStateFlow(MainUiState())
    val ui: StateFlow<MainUiState> = _ui.asStateFlow()

    private var searchJob: Job? = null
    private val hydratedNodeIds = mutableSetOf<String>()
    private val connectivityManager =
        application.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
    @Volatile
    private var connectivityReady = false
    @Volatile
    private var currentNetwork: Network? = null
    private val networkCallback = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) {
            currentNetwork = network
            val caps = connectivityManager?.getNetworkCapabilities(network)
            val online = caps?.isValidatedInternet() == true
            applyOnlineState(online, notify = true)
        }

        override fun onCapabilitiesChanged(network: Network, capabilities: NetworkCapabilities) {
            currentNetwork = network
            applyOnlineState(capabilities.isValidatedInternet(), notify = true)
        }

        override fun onLost(network: Network) {
            if (currentNetwork == null || currentNetwork == network) {
                currentNetwork = null
                applyOnlineState(false, notify = true)
            }
        }

        override fun onUnavailable() {
            currentNetwork = null
            applyOnlineState(false, notify = true)
        }

        override fun onBlockedStatusChanged(network: Network, blocked: Boolean) {
            if (currentNetwork == network && blocked) {
                applyOnlineState(false, notify = true)
            }
        }
    }

    init {
        playback.connect()
        val (initialNet, initialOnline) = queryCurrentOnline()
        currentNetwork = initialNet
        _ui.update { it.copy(isOnline = initialOnline) }
        runCatching { connectivityManager?.registerDefaultNetworkCallback(networkCallback) }
        viewModelScope.launch {
            repo.initializeIfNeeded()
            refreshPreferences()
            val (nowNet, nowOnline) = queryCurrentOnline()
            if (nowOnline) currentNetwork = nowNet else if (nowNet == null) currentNetwork = null
            connectivityReady = true
            _ui.update {
                it.copy(
                    isLibraryLoaded = true,
                    isOnline = nowOnline,
                    statusMessage = if (!nowOnline) "Offline mode — internet actions hidden" else it.statusMessage
                )
            }
            LibraryUtils.findNodeById(tree.value, _ui.value.activeNodeId)?.let { hydrateArtworkForNode(it) }
        }
    }

    private fun NetworkCapabilities.isValidatedInternet(): Boolean =
        hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) &&
            hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)

    private fun queryCurrentOnline(): Pair<Network?, Boolean> {
        val cm = connectivityManager ?: return null to false
        val active = cm.activeNetwork ?: return null to false
        val caps = cm.getNetworkCapabilities(active) ?: return active to false
        return active to caps.isValidatedInternet()
    }

    private fun applyOnlineState(online: Boolean, notify: Boolean) {
        var becameOnline = false
        _ui.update { state ->
            if (state.isOnline == online) return@update state
            if (online) becameOnline = true
            val msg = if (notify && connectivityReady) {
                if (online) "Back online — internet features restored"
                else "Offline mode — internet actions hidden"
            } else {
                state.statusMessage
            }
            state.copy(isOnline = online, statusMessage = msg)
        }
        if (becameOnline) {
            viewModelScope.launch {
                LibraryUtils.findNodeById(tree.value, _ui.value.activeNodeId)?.let { hydrateArtworkForNode(it) }
            }
        }
    }

    override fun onCleared() {
        super.onCleared()
        runCatching { connectivityManager?.unregisterNetworkCallback(networkCallback) }
    }

    private suspend fun refreshPreferences() {
        val cats = repo.getCustomCategories()
        val completed = repo.getCompletedAlbumKeys()
        val completionFolders = repo.getCompletionFolderIds()
        val settings = repo.getCustomSettings()
        val keybinds = repo.getCustomKeybinds()
        val workspaces = repo.getWorkspaces()
        val session = repo.getDeezerSession()
        val dgToken = repo.getDiscogsToken()
        val firstWs = workspaces.firstOrNull()
        val fallbackNonSystem = tree.value.firstOrNull { !SystemConstants.isSystemNode(it.id) }?.id ?: "f_kraut"
        _ui.update {
            val rawActive = firstWs?.nodeId ?: it.activeNodeId
            val resolvedActive = if (session?.isLinked != true && rawActive == SystemConstants.SYSTEM_RECENTLY_PLAYED_ID) {
                fallbackNonSystem
            } else rawActive
            it.copy(
                customCategories = cats,
                completedAlbumKeys = completed,
                completionFolderIds = completionFolders,
                customSettings = settings,
                keybinds = keybinds,
                workspaces = workspaces,
                activeWorkspaceId = firstWs?.id ?: "ws_main",
                activeNodeId = resolvedActive,
                deezerSession = session,
                discogsToken = dgToken
            )
        }
    }

    fun selectNode(nodeId: String) {
        val node = LibraryUtils.findNodeById(tree.value, nodeId)
        _ui.update { state ->
            val updatedWs = state.workspaces.map { ws ->
                if (ws.id == state.activeWorkspaceId) {
                    ws.copy(nodeId = nodeId, name = node?.name ?: ws.name)
                } else ws
            }
            viewModelScope.launch { repo.saveWorkspaces(updatedWs) }
            state.copy(
                activeNodeId = nodeId,
                viewMode = ActiveViewMode.LIBRARY,
                selectedTrackIds = emptySet(),
                selectedNodeIds = emptySet(),
                expandedArtistAlbums = emptySet(),
                artistInfoExpanded = false,
                workspaces = updatedWs
            )
        }
        if (node != null) hydrateArtworkForNode(node)
    }

    private fun hydrateArtworkForNode(node: LibraryNode) {
        if (!_ui.value.isOnline) return
        if (SystemConstants.isSystemNode(node.id) || !hydratedNodeIds.add(node.id)) return
        val needsWork = ((node.type == "Artist" || node.type == "Album") && node.coverUrl.isNullOrBlank()) ||
            node.children.any { (it.type == "Artist" || it.type == "Album") && it.coverUrl.isNullOrBlank() }
        if (!needsWork) return
        val parentArtist = LibraryUtils.findNodePath(tree.value, node.id)
            ?.dropLast(1)
            ?.lastOrNull { it.type == "Artist" }
            ?.name
        viewModelScope.launch {
            runCatching { repo.hydrateMissingArtwork(node, parentArtist) }
        }
    }

    fun openInNewWorkspace(node: LibraryNode) {
        val existing = _ui.value.workspaces.find { it.nodeId == node.id }
        if (existing != null) {
            switchWorkspace(existing.id)
            return
        }
        val ws = Workspace("ws_${System.currentTimeMillis()}", node.name, node.id)
        val next = _ui.value.workspaces + ws
        _ui.update {
            it.copy(
                workspaces = next,
                activeWorkspaceId = ws.id,
                activeNodeId = node.id,
                viewMode = ActiveViewMode.LIBRARY
            )
        }
        viewModelScope.launch { repo.saveWorkspaces(next) }
    }

    fun toggleArtistInfo(artistName: String) {
        val next = !_ui.value.artistInfoExpanded
        _ui.update { it.copy(artistInfoExpanded = next) }
        if (next && artistName.isNotBlank()) {
            _ui.update { it.copy(loadingProfile = true) }
            viewModelScope.launch {
                val profile = runCatching { artistProfileService.getArtistProfile(artistName) }.getOrNull()
                _ui.update { it.copy(artistProfile = profile, loadingProfile = false) }
            }
        }
    }

    fun openArtistProfile(artistName: String) {
        if (artistName.isBlank()) return
        // If this artist exists in library, jump directly to its node first like web handleNavigateToArtist!
        val existingArtist = LibraryUtils.getAllNodes(tree.value)
            .find { it.type == "Artist" && it.name.equals(artistName, ignoreCase = true) }
        if (existingArtist != null) {
            selectNode(existingArtist.id)
            return
        }
        if (!_ui.value.isOnline) {
            toast("Offline — artist not in local library")
            return
        }
        _ui.update {
            it.copy(
                viewMode = ActiveViewMode.ARTIST_PROFILE,
                isDiscoverLoading = true,
                artistProfile = ArtistProfileData(name = artistName),
                discoverArtist = null
            )
        }
        viewModelScope.launch {
            val profile = runCatching { artistProfileService.getArtistProfile(artistName) }.getOrNull()
            val dzId = profile?.deezerId
            val details = if (dzId != null) {
                runCatching { app.deezerService.getArtistDetails(dzId.toString()) }.getOrNull()
            } else null
            _ui.update {
                it.copy(
                    artistProfile = profile ?: ArtistProfileData(name = artistName),
                    discoverArtist = details,
                    isDiscoverLoading = false
                )
            }
        }
    }

    fun openAlbumByName(albumName: String, artistName: String) {
        val existing = LibraryUtils.getAllNodes(tree.value).find {
            it.type == "Album" && it.name.equals(albumName, ignoreCase = true)
        }
        if (existing != null) {
            selectNode(existing.id)
        } else if (artistName.isNotBlank()) {
            openArtistProfile(artistName)
        }
    }

    fun openDiscover() {
        _ui.update { it.copy(viewMode = ActiveViewMode.DISCOVER) }
    }

    fun openDiscoverArtistById(artistId: String, fallbackName: String = "") {
        _ui.update {
            it.copy(
                viewMode = ActiveViewMode.ARTIST_PROFILE,
                isDiscoverLoading = true,
                artistProfile = ArtistProfileData(name = fallbackName),
                discoverArtist = null
            )
        }
        viewModelScope.launch {
            val details = runCatching { app.deezerService.getArtistDetails(artistId) }.getOrNull()
            val profile = if (details != null) {
                runCatching { artistProfileService.getArtistProfile(details.name) }.getOrNull()
            } else null
            _ui.update {
                it.copy(
                    discoverArtist = details,
                    artistProfile = profile ?: ArtistProfileData(name = details?.name ?: fallbackName),
                    isDiscoverLoading = false
                )
            }
        }
    }

    fun toggleNodeExpanded(nodeId: String) {
        _ui.update {
            val next = if (it.openNodes.contains(nodeId)) it.openNodes - nodeId else it.openNodes + nodeId
            it.copy(openNodes = next)
        }
    }

    fun toggleTableSection(nodeId: String) {
        val target = LibraryUtils.findNodeById(tree.value, nodeId)
        _ui.update { state ->
            if (target?.type == "Album") {
                val next = if (state.expandedArtistAlbums.contains(nodeId)) {
                    state.expandedArtistAlbums - nodeId
                } else {
                    state.expandedArtistAlbums + nodeId
                }
                state.copy(expandedArtistAlbums = next)
            } else {
                val next = if (state.collapsedTableSections.contains(nodeId)) {
                    state.collapsedTableSections - nodeId
                } else {
                    state.collapsedTableSections + nodeId
                }
                state.copy(collapsedTableSections = next)
            }
        }
    }

    fun togglePinCrate(nodeId: String) {
        if (SystemConstants.isSystemNode(nodeId)) return
        _ui.update { state ->
            val next = if (state.pinnedCrateIds.contains(nodeId)) {
                state.pinnedCrateIds - nodeId
            } else {
                state.pinnedCrateIds + nodeId
            }
            state.copy(pinnedCrateIds = next)
        }
    }

    fun toggleColumnVisible(col: ColumnKey) {
        if (col == ColumnKey.TITLE) return
        _ui.update { state ->
            val cur = state.visibleColumns[col] ?: false
            state.copy(visibleColumns = state.visibleColumns + (col to !cur))
        }
    }

    fun toggleCategoryCollapsed(category: String) {
        _ui.update {
            val next = if (it.collapsedCategories.contains(category)) {
                it.collapsedCategories - category
            } else {
                it.collapsedCategories + category
            }
            it.copy(collapsedCategories = next)
        }
    }

    fun setFilterText(text: String) {
        _ui.update { it.copy(filterText = text) }
    }

    fun toggleSort(key: ColumnKey) {
        _ui.update { state ->
            val current = state.sortConfig
            val next = when {
                current == null || current.key != key -> SortConfig(key, SortDirection.ASC)
                current.direction == SortDirection.ASC -> SortConfig(key, SortDirection.DESC)
                else -> null
            }
            state.copy(sortConfig = next)
        }
    }

    fun toggleTrackSelected(trackId: Long, multi: Boolean = false) {
        _ui.update { state ->
            val next = if (multi) {
                if (state.selectedTrackIds.contains(trackId)) state.selectedTrackIds - trackId
                else state.selectedTrackIds + trackId
            } else {
                if (state.selectedTrackIds.size == 1 && state.selectedTrackIds.contains(trackId)) emptySet()
                else setOf(trackId)
            }
            state.copy(selectedTrackIds = next, selectedNodeIds = emptySet())
        }
    }

    fun toggleNodeSelected(nodeId: String) {
        _ui.update { state ->
            val next = if (state.selectedNodeIds.contains(nodeId)) {
                state.selectedNodeIds - nodeId
            } else {
                state.selectedNodeIds + nodeId
            }
            state.copy(selectedNodeIds = next, selectedTrackIds = emptySet())
        }
    }

    fun clearSelection() {
        _ui.update { it.copy(selectedTrackIds = emptySet(), selectedNodeIds = emptySet()) }
    }

    fun createContainer(parentId: String?, type: String, name: String, category: String?) {
        if (name.isBlank()) return
        viewModelScope.launch {
            val node = repo.createNode(parentId, type, name, category = category)
            if (!category.isNullOrBlank()) {
                repo.addCustomCategory(category)
                _ui.update { it.copy(customCategories = repo.getCustomCategories()) }
            }
            _ui.update {
                it.copy(
                    openNodes = if (parentId != null) it.openNodes + parentId else it.openNodes,
                    activeNodeId = node.id,
                    viewMode = ActiveViewMode.LIBRARY,
                    statusMessage = "Created ${type.lowercase()} \"$name\""
                )
            }
        }
    }

    fun addCategory(name: String) {
        val clean = name.trim()
        if (clean.isBlank()) return
        viewModelScope.launch {
            repo.addCustomCategory(clean)
            _ui.update { it.copy(customCategories = repo.getCustomCategories(), statusMessage = "Created category \"$clean\"") }
        }
    }

    fun updateContainer(id: String, name: String, type: String, category: String?) {
        if (SystemConstants.isSystemNode(id)) return
        viewModelScope.launch {
            repo.updateNode(id, name = name, type = type, category = category, updateCategory = true)
            if (!category.isNullOrBlank()) {
                repo.addCustomCategory(category)
                _ui.update { it.copy(customCategories = repo.getCustomCategories()) }
            }
            toast("Updated \"$name\"")
        }
    }

    fun deleteContainer(id: String) {
        if (SystemConstants.isSystemNode(id)) return
        viewModelScope.launch {
            repo.deleteNode(id)
            val fallback = tree.value.firstOrNull { !SystemConstants.isSystemNode(it.id) && it.id != id }?.id
                ?: if (_ui.value.deezerSession?.isLinked == true) SystemConstants.SYSTEM_RECENTLY_PLAYED_ID else ""
            _ui.update {
                it.copy(
                    activeNodeId = if (it.activeNodeId == id) fallback else it.activeNodeId,
                    selectedNodeIds = it.selectedNodeIds - id,
                    statusMessage = "Deleted crate"
                )
            }
        }
    }

    fun renameCategory(oldName: String, newName: String) {
        viewModelScope.launch {
            repo.renameCategory(oldName, newName)
            _ui.update { it.copy(customCategories = repo.getCustomCategories()) }
            toast("Renamed category to \"$newName\"")
        }
    }

    fun deleteCategory(name: String) {
        viewModelScope.launch {
            repo.deleteCategory(name)
            _ui.update { it.copy(customCategories = repo.getCustomCategories()) }
            toast("Deleted category \"$name\"")
        }
    }

    fun addTrack(
        nodeId: String,
        title: String,
        artist: String,
        album: String,
        year: Int,
        format: String,
        catalogNo: String,
        barcode: String,
        isrc: String,
        length: Int,
        bpm: Int,
        key: String
    ) {
        if (SystemConstants.isSystemNode(nodeId) || title.isBlank()) return
        viewModelScope.launch {
            repo.createTrack(
                nodeId = nodeId,
                title = title,
                artist = artist.ifBlank { "Unknown Artist" },
                album = album.ifBlank { "Untitled" },
                year = year,
                format = format,
                catalogNo = catalogNo,
                barcode = barcode,
                isrc = isrc,
                length = length,
                bpm = bpm,
                key = key
            )
            toast("Added \"$title\"")
        }
    }

    fun updateTrack(track: Track) {
        viewModelScope.launch {
            repo.updateTrack(track)
            toast("Saved \"${track.title}\"")
        }
    }

    fun resolveIsrcs(tracks: List<Track>) {
        if (tracks.isEmpty()) return
        viewModelScope.launch {
            _ui.update { it.copy(isBusy = true) }
            var resolved = 0
            for (t in tracks) {
                if (t.isrc.isNotBlank() && t.isrc != "—") continue
                val results = runCatching { app.deezerService.searchTracks("${t.artist} ${t.title}") }.getOrDefault(emptyList())
                val firstIsrc = results.firstOrNull { it.isrc.isNotBlank() }?.isrc
                if (!firstIsrc.isNullOrBlank()) {
                    repo.updateTrack(t.copy(isrc = firstIsrc))
                    resolved++
                }
            }
            _ui.update { it.copy(isBusy = false, statusMessage = "Resolved ISRCs for $resolved track(s)") }
        }
    }

    fun deleteSelectedTracks() {
        val ids = _ui.value.selectedTrackIds.toList()
        if (ids.isEmpty()) return
        viewModelScope.launch {
            repo.deleteTracks(ids)
            _ui.update { it.copy(selectedTrackIds = emptySet(), statusMessage = "Deleted ${ids.size} tracks") }
        }
    }

    fun deleteSingleTrack(id: Long) {
        viewModelScope.launch {
            repo.deleteTracks(listOf(id))
            _ui.update { it.copy(selectedTrackIds = it.selectedTrackIds - id, statusMessage = "Deleted track") }
        }
    }

    fun moveSelectedTracks(targetNodeId: String) {
        val ids = _ui.value.selectedTrackIds.toList()
        if (ids.isEmpty()) return
        viewModelScope.launch {
            repo.moveTracks(ids, targetNodeId)
            _ui.update { it.copy(selectedTrackIds = emptySet(), statusMessage = "Moved ${ids.size} tracks") }
        }
    }

    fun copyOrCutSelectedTracks(op: ClipboardOp) {
        val ids = _ui.value.selectedTrackIds.toList()
        if (ids.isEmpty()) return
        _ui.update {
            it.copy(
                clipboard = ClipboardState(op, isTracks = true, trackIds = ids, label = "${ids.size} tracks"),
                selectedTrackIds = emptySet(),
                statusMessage = "${if (op == ClipboardOp.COPY) "Copied" else "Cut"} ${ids.size} tracks"
            )
        }
    }

    fun copyOrCutNode(node: LibraryNode, op: ClipboardOp) {
        if (SystemConstants.isSystemNode(node.id)) return
        _ui.update {
            it.copy(
                clipboard = ClipboardState(op, isTracks = false, nodeIds = listOf(node.id), label = node.name),
                statusMessage = "${if (op == ClipboardOp.COPY) "Copied" else "Cut"} \"${node.name}\""
            )
        }
    }

    fun pasteToNode(targetNodeId: String) {
        val clip = _ui.value.clipboard ?: return
        viewModelScope.launch {
            repo.pasteClipboard(clip, targetNodeId)
            _ui.update {
                it.copy(
                    clipboard = if (clip.operation == ClipboardOp.CUT) null else clip,
                    statusMessage = "Pasted ${clip.label}"
                )
            }
        }
    }

    fun toggleAlbumCompleted(artist: String, album: String) {
        val key = LibraryUtils.getCanonicalAlbumKey(artist, album)
        if (key.isBlank()) return
        viewModelScope.launch {
            val next = repo.toggleAlbumCompleted(key)
            _ui.update { it.copy(completedAlbumKeys = next) }
        }
    }

    fun toggleFolderCompletion(folderId: String) {
        if (SystemConstants.isSystemNode(folderId)) return
        viewModelScope.launch {
            val next = repo.toggleCompletionFolderId(folderId)
            val enabled = next.contains(folderId)
            _ui.update {
                it.copy(
                    completionFolderIds = next,
                    statusMessage = if (enabled) "Album completion tracking enabled for crate" else "Album completion tracking disabled for crate"
                )
            }
        }
    }

    fun switchWorkspace(wsId: String) {
        val ws = _ui.value.workspaces.find { it.id == wsId } ?: return
        _ui.update {
            it.copy(
                activeWorkspaceId = wsId,
                activeNodeId = ws.nodeId ?: it.activeNodeId,
                viewMode = ActiveViewMode.LIBRARY,
                selectedTrackIds = emptySet(),
                selectedNodeIds = emptySet()
            )
        }
    }

    fun closeWorkspace(wsId: String) {
        if (_ui.value.workspaces.size <= 1) return
        val next = _ui.value.workspaces.filterNot { it.id == wsId }
        val activeWs = if (_ui.value.activeWorkspaceId == wsId) next.first() else next.find { it.id == _ui.value.activeWorkspaceId } ?: next.first()
        _ui.update {
            it.copy(
                workspaces = next,
                activeWorkspaceId = activeWs.id,
                activeNodeId = activeWs.nodeId ?: it.activeNodeId
            )
        }
        viewModelScope.launch { repo.saveWorkspaces(next) }
    }

    fun runHybridSearch(query: String) {
        searchJob?.cancel()
        if (query.isBlank()) {
            _ui.update { it.copy(searchState = HybridSearchResponse(), isSearching = false) }
            return
        }
        _ui.update { it.copy(isSearching = true) }
        searchJob = viewModelScope.launch {
            searchService.streamHybridSearch(query).collect { res ->
                _ui.update {
                    it.copy(
                        searchState = res,
                        isSearching = res.discogsLoading
                    )
                }
            }
        }
    }

    suspend fun fetchReleaseDetails(source: SearchSource, id: String): ReleaseDetail? =
        searchService.fetchReleaseDetails(source, id)

    fun importRelease(source: SearchSource, id: String, targetParentId: String?) {
        viewModelScope.launch {
            _ui.update { it.copy(isBusy = true) }
            val details = searchService.fetchReleaseDetails(source, id)
            if (details != null) {
                val createdId = repo.importReleaseAsAlbum(details, targetParentId)
                _ui.update { state ->
                    val updatedWs = state.workspaces.map { ws ->
                        if (ws.id == state.activeWorkspaceId) ws.copy(nodeId = createdId, name = details.title)
                        else ws
                    }
                    viewModelScope.launch { repo.saveWorkspaces(updatedWs) }
                    state.copy(
                        isBusy = false,
                        activeNodeId = createdId,
                        viewMode = ActiveViewMode.LIBRARY,
                        workspaces = updatedWs,
                        openNodes = if (targetParentId != null) state.openNodes + targetParentId else state.openNodes,
                        statusMessage = "Imported \"${details.title}\" (${details.tracks.size} tracks)"
                    )
                }
            } else {
                _ui.update { it.copy(isBusy = false, statusMessage = "Failed to fetch release details") }
            }
        }
    }

    fun importSingleTrack(track: UnifiedTrackSummary, targetNodeId: String) {
        if (SystemConstants.isSystemNode(targetNodeId)) return
        viewModelScope.launch {
            repo.createTrack(
                nodeId = targetNodeId,
                title = track.title,
                artist = track.artist,
                album = track.album,
                year = track.year,
                format = "Digital",
                mbid = if (track.source == SearchSource.DEEZER) "deezer-${track.id}" else "",
                isrc = track.isrc,
                length = track.duration,
                coverUrl = track.cover
            )
            toast("Imported \"${track.title}\"")
        }
    }

    fun importArtist(artistName: String, coverUrl: String, targetParentId: String?) {
        viewModelScope.launch {
            val node = repo.createNode(targetParentId, "Artist", artistName, coverUrl = coverUrl)
            _ui.update {
                it.copy(
                    activeNodeId = node.id,
                    viewMode = ActiveViewMode.LIBRARY,
                    statusMessage = "Added artist \"$artistName\""
                )
            }
        }
    }

    fun syncAlbum(albumId: String) {
        viewModelScope.launch {
            _ui.update { it.copy(isBusy = true) }
            runCatching { repo.syncAlbumTracklist(albumId) }
                .onSuccess { r: AlbumSyncResult ->
                    _ui.update {
                        it.copy(
                            isBusy = false,
                            statusMessage = "Synced ${r.albumTitle}: +${r.addedCount} added, ${r.updatedCount} updated"
                        )
                    }
                }
                .onFailure { err ->
                    _ui.update { it.copy(isBusy = false, statusMessage = err.message ?: "Album sync failed") }
                }
        }
    }

    fun deduplicateAlbum(albumId: String) {
        viewModelScope.launch {
            val (removed, remaining) = repo.deduplicateAlbum(albumId)
            toast("Removed $removed duplicates ($remaining tracks left)")
        }
    }

    fun updateCustomSettings(update: (AppCustomSettings) -> AppCustomSettings) {
        val next = update(_ui.value.customSettings)
        _ui.update { it.copy(customSettings = next) }
        viewModelScope.launch { repo.saveCustomSettings(next) }
    }

    fun updateKeybind(actionId: String, binding: KeyBinding) {
        val next = _ui.value.keybinds + (actionId to binding)
        _ui.update { it.copy(keybinds = next) }
        viewModelScope.launch { repo.saveCustomKeybinds(next) }
    }

    fun resetKeybinds() {
        val defaults = KeyAction.defaultMap()
        _ui.update { it.copy(keybinds = defaults, statusMessage = "Keybinds reset to defaults") }
        viewModelScope.launch { repo.saveCustomKeybinds(defaults) }
    }

    fun saveDiscogsToken(token: String) {
        viewModelScope.launch {
            repo.saveDiscogsToken(token)
            _ui.update { it.copy(discogsToken = token.trim(), statusMessage = "Saved Discogs token") }
        }
    }

    fun linkDeezerArl(arl: String, onDone: (Result<DeezerSession>) -> Unit) {
        viewModelScope.launch {
            val res = repo.linkDeezerArl(arl)
            res.onSuccess { sess ->
                _ui.update { it.copy(deezerSession = sess, statusMessage = "Linked Deezer (${sess.user?.name})") }
            }
            onDone(res)
        }
    }

    fun unlinkDeezer() {
        viewModelScope.launch {
            repo.unlinkDeezer()
            val fallback = tree.value.firstOrNull { !SystemConstants.isSystemNode(it.id) }?.id.orEmpty()
            _ui.update { state ->
                state.copy(
                    deezerSession = null,
                    activeNodeId = if (state.activeNodeId == SystemConstants.SYSTEM_RECENTLY_PLAYED_ID) fallback else state.activeNodeId,
                    statusMessage = "Unlinked Deezer session"
                )
            }
        }
    }

    fun syncRecentlyPlayed(force: Boolean = true, onDone: ((SyncResult) -> Unit)? = null) {
        viewModelScope.launch {
            _ui.update { it.copy(isBusy = true) }
            val res = repo.syncRecentlyPlayed(force)
            _ui.update {
                it.copy(
                    isBusy = false,
                    statusMessage = res.message ?: res.error ?: "Sync complete"
                )
            }
            onDone?.invoke(res)
        }
    }

    fun resolveShareLinks(type: String, title: String, artist: String = "", album: String = "", isrc: String = "", mb: String = "") {
        _ui.update { it.copy(isResolvingShare = true, shareLinks = null) }
        viewModelScope.launch {
            val links = runCatching {
                shareResolveService.resolveShareLinks(type, title, artist, album, isrc, mb)
            }.getOrNull()
            _ui.update { it.copy(isResolvingShare = false, shareLinks = links) }
        }
    }

    suspend fun exportBackupJson(): String = repo.exportBackupJson()

    fun importBackupJson(raw: String) {
        viewModelScope.launch {
            _ui.update { it.copy(isBusy = true) }
            repo.importBackupJson(raw)
                .onSuccess { res ->
                    val targetId = res.firstRootNodeId ?: ""
                    val targetName = res.firstRootNodeName ?: "Library"
                    val newWs = listOf(Workspace("ws_main", targetName, targetId.ifBlank { null }))
                    repo.saveWorkspaces(newWs)
                    refreshPreferences()
                    _ui.update {
                        it.copy(
                            isBusy = false,
                            activeNodeId = targetId,
                            viewMode = ActiveViewMode.LIBRARY,
                            filterText = "",
                            selectedTrackIds = emptySet(),
                            selectedNodeIds = emptySet(),
                            collapsedTableSections = emptySet(),
                            expandedArtistAlbums = emptySet(),
                            statusMessage = "Restored ${res.nodeCount} crates & ${res.trackCount} tracks"
                        )
                    }
                }
                .onFailure { err ->
                    _ui.update {
                        it.copy(
                            isBusy = false,
                            statusMessage = "Restore failed: ${err.message}"
                        )
                    }
                }
        }
    }

    fun clearStatusMessage() {
        _ui.update { it.copy(statusMessage = null) }
    }

    private fun toast(msg: String) {
        _ui.update { it.copy(statusMessage = msg) }
    }
}
