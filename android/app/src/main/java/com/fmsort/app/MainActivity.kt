package com.fmsort.app

import android.content.Intent
import android.net.Uri
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.viewModels
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.focusable
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.scrollable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.AutoAwesome
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.ChevronRight
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.DoneAll
import androidx.compose.material.icons.rounded.ExpandMore
import androidx.compose.material.icons.rounded.FilterList
import androidx.compose.material.icons.rounded.Info
import androidx.compose.material.icons.rounded.Layers
import androidx.compose.material.icons.rounded.LibraryMusic
import androidx.compose.material.icons.rounded.Pause
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material.icons.rounded.Settings
import androidx.compose.material.icons.rounded.SkipNext
import androidx.compose.material.icons.rounded.SkipPrevious
import androidx.compose.material.icons.rounded.Tune
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DrawerValue
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.ModalDrawerSheet
import androidx.compose.material3.ModalNavigationDrawer
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Snackbar
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberDrawerState
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.blur
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isCtrlPressed
import androidx.compose.ui.input.key.isMetaPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import com.fmsort.app.audio.PlayerUiState
import com.fmsort.app.data.model.ClipboardOp
import com.fmsort.app.data.model.ColumnKey
import com.fmsort.app.data.model.HardwareModifierTracker
import com.fmsort.app.data.model.KeyAction
import com.fmsort.app.data.model.KeyModifier
import com.fmsort.app.data.model.LibraryNode
import com.fmsort.app.data.model.LibraryUtils
import com.fmsort.app.data.model.ReleaseDetail
import com.fmsort.app.data.model.SearchSource
import com.fmsort.app.data.model.SortDirection
import com.fmsort.app.data.model.SystemConstants
import com.fmsort.app.data.model.Track
import com.fmsort.app.ui.ActiveViewMode
import com.fmsort.app.ui.MainUiState
import com.fmsort.app.ui.MainViewModel
import com.fmsort.app.ui.components.BottomOverlayBar
import com.fmsort.app.ui.components.CoverArt
import com.fmsort.app.ui.components.StudioLibraryDrawerOverlay
import com.fmsort.app.ui.components.buildVisibleDrawerNodeIds
import com.fmsort.app.ui.components.getFunkyPalette
import com.fmsort.app.ui.modals.CommandPaletteDialog
import com.fmsort.app.ui.modals.ContainerEditDialog
import com.fmsort.app.ui.modals.HybridSearchSheet
import com.fmsort.app.ui.modals.MoveTracksSheet
import com.fmsort.app.ui.modals.NewTrackDialog
import com.fmsort.app.ui.modals.SettingsSheet
import com.fmsort.app.ui.modals.ShareLinksSheet
import com.fmsort.app.ui.modals.TrackEditSheet
import com.fmsort.app.ui.theme.FmsortColors
import com.fmsort.app.ui.theme.FmsortTheme
import com.fmsort.app.ui.theme.MonoTextStyle
import androidx.compose.runtime.Immutable
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

class MainActivity : ComponentActivity() {
    private val viewModel: MainViewModel by viewModels()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.dark(android.graphics.Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.dark(android.graphics.Color.TRANSPARENT)
        )
        setContent {
            FmsortTheme {
                FmsortRootScreen(viewModel)
            }
        }
    }
}

@Immutable
sealed interface TableRowItem {
    @Immutable
    data class ContainerRow(
        val node: LibraryNode,
        val depth: Int,
        val hasSubItems: Boolean,
        val isCollapsed: Boolean,
        val childTracks: List<Track>,
        val coverUrl: String?,
        val artistDisplay: String,
        val albumDisplay: String,
        val yearDisplay: String,
        val formatDisplay: String,
        val isrcDisplay: String,
        val lenDisplay: String,
        val canonicalAlbumKey: String
    ) : TableRowItem

    @Immutable
    data class TrackRow(
        val track: Track,
        val parentNode: LibraryNode,
        val depth: Int,
        val displayIndex: Int,
        val coverUrl: String?,
        val durationText: String,
        val canonicalAlbumKey: String
    ) : TableRowItem
}

private fun tableRowKey(row: TableRowItem): String = when (row) {
    is TableRowItem.ContainerRow -> "h_${row.node.id}"
    is TableRowItem.TrackRow -> "t_${row.track.id}_${row.parentNode.id}"
}

private fun colWidthDp(col: ColumnKey): Dp = when (col) {
    ColumnKey.TRACK_NO -> 34.dp
    ColumnKey.TITLE -> 200.dp
    ColumnKey.ARTIST -> 114.dp
    ColumnKey.ALBUM -> 122.dp
    ColumnKey.YEAR -> 58.dp
    ColumnKey.FORMAT -> 84.dp
    ColumnKey.CAT -> 92.dp
    ColumnKey.BC -> 96.dp
    ColumnKey.MBID -> 76.dp
    ColumnKey.ISRC -> 104.dp
    ColumnKey.LEN -> 54.dp
    ColumnKey.BPM -> 48.dp
    ColumnKey.KEY -> 46.dp
}

@Composable
fun FmsortRootScreen(vm: MainViewModel) {
    val tree by vm.tree.collectAsState()
    val ui by vm.ui.collectAsState()
    val playbackStatus by remember(vm) {
        vm.playerState
            .map { Triple(it.currentTrack?.id, it.isPlaying, it.isLoading) }
            .distinctUntilChanged()
    }.collectAsState(initial = Triple(null, false, false))

    val scope = rememberCoroutineScope()
    val snackbarHostState = remember { SnackbarHostState() }
    val context = LocalContext.current

    val drawerState = rememberDrawerState(initialValue = DrawerValue.Closed)
    var addMusicSheetOpen by remember { mutableStateOf(false) }
    var filterExpanded by remember { mutableStateOf(false) }
    var columnMenuOpen by remember { mutableStateOf(false) }

    var hybridSearchOpen by remember { mutableStateOf(false) }
    var commandPaletteOpen by remember { mutableStateOf(false) }
    var settingsOpen by remember { mutableStateOf(false) }
    var newContainerParentId by remember { mutableStateOf<String?>(null) }
    var newContainerDialogOpen by remember { mutableStateOf(false) }
    var addCategoryDialogOpen by remember { mutableStateOf(false) }
    var nodeToEdit by remember { mutableStateOf<LibraryNode?>(null) }
    var trackToEdit by remember { mutableStateOf<Track?>(null) }
    var newTrackOpen by remember { mutableStateOf(false) }
    var moveTracksOpen by remember { mutableStateOf(false) }
    var shareTargetTitle by remember { mutableStateOf<Pair<String, String>?>(null) }
    var categoryToRename by remember { mutableStateOf<String?>(null) }

    val exportLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.CreateDocument("application/json")
    ) { uri ->
        if (uri != null) {
            scope.launch {
                val json = vm.exportBackupJson()
                context.contentResolver.openOutputStream(uri)?.use { out ->
                    out.write(json.toByteArray())
                }
            }
        }
    }

    val importLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.OpenDocument()
    ) { uri ->
        if (uri != null) {
            settingsOpen = false
            scope.launch {
                val textRes = withContext(Dispatchers.IO) {
                    runCatching {
                        context.contentResolver.openInputStream(uri)?.bufferedReader()?.use { it.readText() }
                    }
                }
                val text = textRes.getOrNull()
                if (!text.isNullOrBlank()) {
                    vm.importBackupJson(text)
                } else {
                    snackbarHostState.showSnackbar("Failed to read selected backup file")
                }
            }
        }
    }

    LaunchedEffect(ui.statusMessage) {
        val msg = ui.statusMessage ?: return@LaunchedEffect
        snackbarHostState.showSnackbar(msg)
        vm.clearStatusMessage()
    }

    val isDeezerLinked = ui.deezerSession?.isLinked == true
    val activeNode = remember(tree, ui.activeNodeId, isDeezerLinked) {
        val requested = LibraryUtils.findNodeById(tree, ui.activeNodeId)
        val allowed = requested?.takeIf { isDeezerLinked || it.id != SystemConstants.SYSTEM_RECENTLY_PLAYED_ID }
        allowed
            ?: tree.firstOrNull { !SystemConstants.isSystemNode(it.id) }
            ?: if (isDeezerLinked) tree.firstOrNull() else null
    }

    val activePath = remember(tree, activeNode) {
        activeNode?.let { LibraryUtils.findNodePath(tree, it.id) } ?: emptyList()
    }

    val allCategories = remember(tree, ui.customCategories) {
        val fromNodes = tree.mapNotNull { it.category?.takeIf { c -> c.isNotBlank() } }
        (ui.customCategories + fromNodes).distinct().sorted()
    }

    var tableRows by remember { mutableStateOf<List<TableRowItem>>(emptyList()) }
    LaunchedEffect(activeNode, ui.filterText, ui.sortConfig, ui.collapsedTableSections, ui.expandedArtistAlbums) {
        val target = activeNode
        tableRows = if (target == null) {
            emptyList()
        } else {
            withContext(Dispatchers.Default) {
                buildTableRows(target, ui.filterText, ui.sortConfig, ui.collapsedTableSections, ui.expandedArtistAlbums)
            }
        }
    }
    var activeFlatTracks by remember { mutableStateOf<List<Track>>(emptyList()) }
    LaunchedEffect(activeNode) {
        val target = activeNode
        activeFlatTracks = if (target == null) emptyList() else withContext(Dispatchers.Default) {
            LibraryUtils.flattenTracks(target)
        }
    }
    val completionEnabledIds = remember(tree, ui.completionFolderIds) {
        LibraryUtils.computeCompletionEnabledIds(tree, ui.completionFolderIds)
    }

    val modTracker = remember { HardwareModifierTracker() }
    val rootFocusRequester = remember { FocusRequester() }
    val filterFocusRequester = remember { FocusRequester() }
    var filterFieldFocused by remember { mutableStateOf(false) }
    val tableListState = rememberLazyListState()
    var focusedRowKey by remember(ui.activeNodeId, ui.viewMode) { mutableStateOf<String?>(null) }
    var focusedDrawerNodeId by remember { mutableStateOf<String?>(null) }

    LaunchedEffect(Unit) {
        runCatching { rootFocusRequester.requestFocus() }
    }
    LaunchedEffect(drawerState.isOpen) {
        if (drawerState.isOpen) {
            if (focusedDrawerNodeId == null) {
                focusedDrawerNodeId = activeNode?.id
                    ?: buildVisibleDrawerNodeIds(tree, ui, allCategories).firstOrNull()
            }
        } else {
            runCatching { rootFocusRequester.requestFocus() }
        }
    }
    LaunchedEffect(filterExpanded) {
        if (filterExpanded) runCatching { filterFocusRequester.requestFocus() }
        else runCatching { rootFocusRequester.requestFocus() }
    }
    LaunchedEffect(focusedRowKey) {
        val k = focusedRowKey ?: return@LaunchedEffect
        val idx = tableRows.indexOfFirst { tableRowKey(it) == k }
        if (idx >= 0) tableListState.animateScrollToItem(idx + 2)
    }

    BackHandler(enabled = drawerState.isOpen) {
        scope.launch { drawerState.close() }
    }

    ModalNavigationDrawer(
        drawerState = drawerState,
        scrimColor = Color.Black.copy(alpha = 0.62f),
        modifier = Modifier
            .fillMaxSize()
            .background(FmsortColors.Bg)
            .focusRequester(rootFocusRequester)
            .focusable()
            .onPreviewKeyEvent { event ->
                val native = event.nativeKeyEvent
                val isModPress = modTracker.updateFromEvent(native)
                // Consume FN/SYM modifier key events outside text fields so Titan 2 symbol popup won't interrupt chords
                if ((HardwareModifierTracker.isFnModifierKey(native) || HardwareModifierTracker.isSymModifierKey(native)) &&
                    !filterFieldFocused
                ) {
                    return@onPreviewKeyEvent true
                }
                if (isModPress || event.type != KeyEventType.KeyDown) return@onPreviewKeyEvent false

                fun matches(action: KeyAction): Boolean {
                    val b = ui.keybinds[action.id] ?: action.defaultBinding
                    if (filterFieldFocused && b.modifier == KeyModifier.NONE && action != KeyAction.CLEAR_OR_BACK) {
                        return false
                    }
                    return modTracker.matches(b, native)
                }

                val kc = native.keyCode
                val hasMod = modTracker.hasAnyModifier(native)

                // Global modifier / escape actions
                if (matches(KeyAction.OPEN_COMMAND_PALETTE)) {
                    commandPaletteOpen = true
                    return@onPreviewKeyEvent true
                }
                if (matches(KeyAction.FOCUS_FILTER)) {
                    if (filterExpanded && ui.filterText.isEmpty() && filterFieldFocused) {
                        filterExpanded = false
                    } else {
                        filterExpanded = true
                        runCatching { filterFocusRequester.requestFocus() }
                    }
                    return@onPreviewKeyEvent true
                }
                if (matches(KeyAction.TOGGLE_DRAWER) || (!filterFieldFocused && !hasMod && kc == android.view.KeyEvent.KEYCODE_TAB)) {
                    scope.launch { if (drawerState.isOpen) drawerState.close() else drawerState.open() }
                    return@onPreviewKeyEvent true
                }
                if (matches(KeyAction.OPEN_SETTINGS)) {
                    settingsOpen = true
                    return@onPreviewKeyEvent true
                }
                if (matches(KeyAction.OPEN_DISCOVER)) {
                    if (ui.isOnline && !ui.customSettings.disableDiscovery) vm.openDiscover()
                    return@onPreviewKeyEvent true
                }
                if (matches(KeyAction.OPEN_ADD_MENU)) {
                    if (ui.isOnline) addMusicSheetOpen = true
                    return@onPreviewKeyEvent true
                }
                if (matches(KeyAction.OPEN_HYBRID_SEARCH)) {
                    if (ui.isOnline) hybridSearchOpen = true
                    return@onPreviewKeyEvent true
                }

                // Clear / Esc
                if (matches(KeyAction.CLEAR_OR_BACK)) {
                    when {
                        drawerState.isOpen -> scope.launch { drawerState.close() }
                        filterExpanded -> {
                            vm.setFilterText("")
                            filterExpanded = false
                        }
                        ui.selectedTrackIds.isNotEmpty() || ui.selectedNodeIds.isNotEmpty() -> vm.clearSelection()
                        ui.viewMode != ActiveViewMode.LIBRARY -> activeNode?.let { vm.selectNode(it.id) }
                        activePath.size > 1 -> vm.selectNode(activePath[activePath.size - 2].id)
                    }
                    return@onPreviewKeyEvent true
                }

                if (filterFieldFocused) return@onPreviewKeyEvent false

                // Global Playback
                if (matches(KeyAction.PLAY_PAUSE)) {
                    vm.playback.togglePlayPause()
                    return@onPreviewKeyEvent true
                }
                if (matches(KeyAction.NEXT_TRACK) || (!hasMod && kc == android.view.KeyEvent.KEYCODE_MEDIA_NEXT)) {
                    vm.playback.next()
                    return@onPreviewKeyEvent true
                }
                if (matches(KeyAction.PREV_TRACK) || (!hasMod && kc == android.view.KeyEvent.KEYCODE_MEDIA_PREVIOUS)) {
                    vm.playback.previous()
                    return@onPreviewKeyEvent true
                }

                // Navigation within Slide-In Drawer when open
                if (drawerState.isOpen) {
                    val vis = buildVisibleDrawerNodeIds(tree, ui, allCategories)
                    if (vis.isEmpty()) return@onPreviewKeyEvent false
                    val curIdx = vis.indexOf(focusedDrawerNodeId).takeIf { it >= 0 } ?: 0
                    val curNode = LibraryUtils.findNodeById(tree, vis[curIdx])
                    when {
                        matches(KeyAction.NAV_UP) || (!hasMod && kc == android.view.KeyEvent.KEYCODE_DPAD_UP) -> {
                            val next = if (curIdx > 0) curIdx - 1 else vis.lastIndex
                            focusedDrawerNodeId = vis[next]
                            return@onPreviewKeyEvent true
                        }
                        matches(KeyAction.NAV_DOWN) || (!hasMod && kc == android.view.KeyEvent.KEYCODE_DPAD_DOWN) -> {
                            val next = (curIdx + 1) % vis.size
                            focusedDrawerNodeId = vis[next]
                            return@onPreviewKeyEvent true
                        }
                        matches(KeyAction.NAV_RIGHT) || matches(KeyAction.PLAY_FOCUSED) ||
                            (!hasMod && kc == android.view.KeyEvent.KEYCODE_DPAD_RIGHT) -> {
                            if (curNode != null) {
                                if (curNode.children.isNotEmpty() && !ui.openNodes.contains(curNode.id) && !matches(KeyAction.PLAY_FOCUSED)) {
                                    vm.toggleNodeExpanded(curNode.id)
                                } else {
                                    vm.selectNode(curNode.id)
                                    scope.launch { drawerState.close() }
                                }
                            }
                            return@onPreviewKeyEvent true
                        }
                        matches(KeyAction.NAV_LEFT) || (!hasMod && kc == android.view.KeyEvent.KEYCODE_DPAD_LEFT) -> {
                            if (curNode != null && curNode.children.isNotEmpty() && ui.openNodes.contains(curNode.id)) {
                                vm.toggleNodeExpanded(curNode.id)
                            } else {
                                scope.launch { drawerState.close() }
                            }
                            return@onPreviewKeyEvent true
                        }
                        matches(KeyAction.INSPECT_FOCUSED) -> {
                            if (curNode != null && !SystemConstants.isSystemNode(curNode.id)) nodeToEdit = curNode
                            return@onPreviewKeyEvent true
                        }
                        matches(KeyAction.TOGGLE_COMPLETION) -> {
                            if (curNode != null && !SystemConstants.isSystemNode(curNode.id)) vm.toggleFolderCompletion(curNode.id)
                            return@onPreviewKeyEvent true
                        }
                    }
                    return@onPreviewKeyEvent false
                }

                // Main List WASD & Row Actions
                val curRowIdx = tableRows.indexOfFirst { tableRowKey(it) == focusedRowKey }
                val focusedRow = tableRows.getOrNull(curRowIdx)

                when {
                    matches(KeyAction.NAV_UP) || (!hasMod && kc == android.view.KeyEvent.KEYCODE_DPAD_UP) -> {
                        if (tableRows.isNotEmpty()) {
                            val nextIdx = if (curRowIdx > 0) curRowIdx - 1 else tableRows.lastIndex
                            focusedRowKey = tableRowKey(tableRows[nextIdx])
                        }
                        return@onPreviewKeyEvent true
                    }
                    matches(KeyAction.NAV_DOWN) || (!hasMod && kc == android.view.KeyEvent.KEYCODE_DPAD_DOWN) -> {
                        if (tableRows.isNotEmpty()) {
                            val nextIdx = if (curRowIdx >= 0) (curRowIdx + 1) % tableRows.size else 0
                            focusedRowKey = tableRowKey(tableRows[nextIdx])
                        }
                        return@onPreviewKeyEvent true
                    }
                    matches(KeyAction.NAV_RIGHT) || (!hasMod && kc == android.view.KeyEvent.KEYCODE_DPAD_RIGHT) -> {
                        when (focusedRow) {
                            is TableRowItem.ContainerRow -> {
                                if (focusedRow.hasSubItems && focusedRow.isCollapsed) {
                                    vm.toggleTableSection(focusedRow.node.id)
                                } else {
                                    vm.selectNode(focusedRow.node.id)
                                }
                            }
                            is TableRowItem.TrackRow -> vm.playback.playTrack(focusedRow.track, activeFlatTracks)
                            null -> if (tableRows.isNotEmpty()) focusedRowKey = tableRowKey(tableRows.first())
                        }
                        return@onPreviewKeyEvent true
                    }
                    matches(KeyAction.PLAY_FOCUSED) -> {
                        when (focusedRow) {
                            is TableRowItem.ContainerRow -> vm.selectNode(focusedRow.node.id)
                            is TableRowItem.TrackRow -> vm.playback.playTrack(focusedRow.track, activeFlatTracks)
                            null -> Unit
                        }
                        return@onPreviewKeyEvent true
                    }
                    matches(KeyAction.NAV_LEFT) || (!hasMod && kc == android.view.KeyEvent.KEYCODE_DPAD_LEFT) -> {
                        when {
                            focusedRow is TableRowItem.ContainerRow && focusedRow.hasSubItems && !focusedRow.isCollapsed ->
                                vm.toggleTableSection(focusedRow.node.id)
                            ui.viewMode != ActiveViewMode.LIBRARY ->
                                activeNode?.let { vm.selectNode(it.id) }
                            activePath.size > 1 ->
                                vm.selectNode(activePath[activePath.size - 2].id)
                            else -> scope.launch { drawerState.open() }
                        }
                        return@onPreviewKeyEvent true
                    }
                    matches(KeyAction.TOGGLE_SELECT) -> {
                        when (focusedRow) {
                            is TableRowItem.ContainerRow -> vm.toggleNodeSelected(focusedRow.node.id)
                            is TableRowItem.TrackRow -> vm.toggleTrackSelected(focusedRow.track.id, multi = true)
                            null -> Unit
                        }
                        return@onPreviewKeyEvent true
                    }
                    matches(KeyAction.INSPECT_FOCUSED) -> {
                        when (focusedRow) {
                            is TableRowItem.TrackRow -> trackToEdit = focusedRow.track
                            is TableRowItem.ContainerRow -> if (!SystemConstants.isSystemNode(focusedRow.node.id)) nodeToEdit = focusedRow.node
                            null -> activeNode?.takeIf { !SystemConstants.isSystemNode(it.id) }?.let { nodeToEdit = it }
                        }
                        return@onPreviewKeyEvent true
                    }
                    matches(KeyAction.MOVE_SELECTED) -> {
                        if (ui.selectedTrackIds.isEmpty() && focusedRow is TableRowItem.TrackRow) {
                            vm.toggleTrackSelected(focusedRow.track.id, multi = false)
                        }
                        if (ui.selectedTrackIds.isNotEmpty() || focusedRow is TableRowItem.TrackRow) {
                            moveTracksOpen = true
                        }
                        return@onPreviewKeyEvent true
                    }
                    matches(KeyAction.COPY_SELECTED) -> {
                        when {
                            ui.selectedTrackIds.isNotEmpty() -> vm.copyOrCutSelectedTracks(ClipboardOp.COPY)
                            focusedRow is TableRowItem.ContainerRow -> vm.copyOrCutNode(focusedRow.node, ClipboardOp.COPY)
                            focusedRow is TableRowItem.TrackRow -> {
                                vm.toggleTrackSelected(focusedRow.track.id, multi = false)
                                vm.copyOrCutSelectedTracks(ClipboardOp.COPY)
                            }
                        }
                        return@onPreviewKeyEvent true
                    }
                    matches(KeyAction.SHARE_FOCUSED) -> {
                        if (!ui.isOnline) return@onPreviewKeyEvent true
                        val tr = when {
                            focusedRow is TableRowItem.TrackRow -> focusedRow.track
                            ui.selectedTrackIds.isNotEmpty() -> activeFlatTracks.find { it.id == ui.selectedTrackIds.first() }
                            else -> null
                        }
                        if (tr != null) {
                            shareTargetTitle = tr.title to tr.artist
                            vm.resolveShareLinks("track", tr.title, tr.artist, tr.album, tr.isrc, tr.mbid)
                        }
                        return@onPreviewKeyEvent true
                    }
                    matches(KeyAction.TOGGLE_COMPLETION) -> {
                        val targetId = (focusedRow as? TableRowItem.ContainerRow)?.node?.id ?: activeNode?.id
                        if (targetId != null && !SystemConstants.isSystemNode(targetId)) {
                            vm.toggleFolderCompletion(targetId)
                        }
                        return@onPreviewKeyEvent true
                    }
                    matches(KeyAction.DELETE_SELECTED) -> {
                        when {
                            ui.selectedTrackIds.isNotEmpty() -> vm.deleteSelectedTracks()
                            ui.selectedNodeIds.isNotEmpty() -> ui.selectedNodeIds.forEach { vm.deleteContainer(it) }
                            focusedRow is TableRowItem.TrackRow -> vm.deleteSingleTrack(focusedRow.track.id)
                            focusedRow is TableRowItem.ContainerRow -> vm.deleteContainer(focusedRow.node.id)
                        }
                        return@onPreviewKeyEvent true
                    }
                }
                false
            },
        drawerContent = {
            ModalDrawerSheet(
                drawerContainerColor = FmsortColors.Panel,
                drawerContentColor = FmsortColors.Fg,
                drawerShape = RoundedCornerShape(topEnd = 16.dp, bottomEnd = 16.dp),
                windowInsets = WindowInsets(0, 0, 0, 0),
                modifier = Modifier
                    .fillMaxHeight()
                    .fillMaxWidth(0.84f)
                    .widthIn(max = 340.dp)
            ) {
                StudioLibraryDrawerOverlay(
                    tree = tree,
                    ui = ui,
                    allCategories = allCategories,
                    focusedNodeId = focusedDrawerNodeId,
                    onDismiss = { scope.launch { drawerState.close() } },
                    onOpenCommandPalette = { commandPaletteOpen = true },
                    onSelectNode = { vm.selectNode(it) },
                    onToggleExpand = { vm.toggleNodeExpanded(it) },
                    onTogglePin = { vm.togglePinCrate(it) },
                    onToggleCategoryCollapse = { vm.toggleCategoryCollapsed(it) },
                    onToggleSectionByCategory = { vm.updateCustomSettings { it.copy(sectionByCategory = !it.sectionByCategory) } },
                    onAddCategory = { addCategoryDialogOpen = true },
                    onNewContainer = { parentId -> newContainerParentId = parentId; newContainerDialogOpen = true },
                    onEditNode = { nodeToEdit = it },
                    onDeleteNode = { vm.deleteContainer(it) },
                    onCopyNode = { n, op -> vm.copyOrCutNode(n, op) },
                    onPasteInto = { vm.pasteToNode(it) },
                    onToggleFolderCompletion = { vm.toggleFolderCompletion(it) },
                    onRenameCategory = { categoryToRename = it },
                    onDeleteCategory = { vm.deleteCategory(it) },
                    onSyncRecentlyPlayed = { vm.syncRecentlyPlayed(force = true) },
                    onOpenDiscover = { vm.openDiscover() }
                )
            }
        }
    ) {
        Scaffold(
            containerColor = FmsortColors.Bg,
            snackbarHost = {
                SnackbarHost(snackbarHostState) { data ->
                    Snackbar(
                        containerColor = FmsortColors.Hover,
                        contentColor = FmsortColors.Fg,
                        shape = RoundedCornerShape(8.dp),
                        modifier = Modifier
                            .padding(horizontal = 12.dp, vertical = 4.dp)
                            .border(1.dp, FmsortColors.Border, RoundedCornerShape(8.dp))
                    ) {
                        Text(data.visuals.message, fontSize = 12.5.sp, color = FmsortColors.Fg)
                    }
                }
            },
            bottomBar = {
                val playerState by vm.playerState.collectAsState()
                BottomOverlayBar(
                    ui = ui,
                    playerState = playerState,
                    onTogglePlay = { vm.playback.togglePlayPause() },
                    onNextTrack = { vm.playback.next() },
                    onPrevTrack = { vm.playback.previous() },
                    onSeekTrack = { vm.playback.seekTo(it) },
                    onJumpToAlbum = { tr -> vm.openAlbumByName(tr.album, tr.artist) },
                    onNavigateToArtist = { artist -> vm.openArtistProfile(artist) },
                    onMoveSelected = { moveTracksOpen = true },
                    onCopySelected = { vm.copyOrCutSelectedTracks(ClipboardOp.COPY) },
                    onShareSelected = {
                        val tid = ui.selectedTrackIds.firstOrNull()
                        val tr = activeNode?.let { LibraryUtils.flattenTracks(it).find { t -> t.id == tid } }
                        if (tr != null) {
                            shareTargetTitle = tr.title to tr.artist
                            vm.resolveShareLinks("track", tr.title, tr.artist, tr.album, tr.isrc, tr.mbid)
                        }
                    },
                    onResolveIsrcSelected = {
                        val selected = activeNode?.let {
                            LibraryUtils.flattenTracks(it).filter { t -> ui.selectedTrackIds.contains(t.id) }
                        }.orEmpty()
                        vm.resolveIsrcs(selected)
                    },
                    onDeleteSelected = {
                        if (ui.selectedTrackIds.isNotEmpty()) vm.deleteSelectedTracks()
                        else ui.selectedNodeIds.forEach { vm.deleteContainer(it) }
                    },
                    onClearSelection = { vm.clearSelection() }
                )
            }
        ) { innerPadding ->
            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(bottom = innerPadding.calculateBottomPadding())
            ) {
                if (ui.viewMode != ActiveViewMode.LIBRARY) {
                    CompactSubViewHeader(
                        title = if (ui.viewMode == ActiveViewMode.DISCOVER) "Discover" else (ui.artistProfile?.name ?: "Artist"),
                        onBack = { activeNode?.let { vm.selectNode(it.id) } },
                        onOpenSettings = { settingsOpen = true }
                    )
                }

                // Main Viewport
                when (ui.viewMode) {
                    ActiveViewMode.LIBRARY -> {
                        if (activeNode == null) {
                            Box(modifier = Modifier.fillMaxSize().statusBarsPadding(), contentAlignment = Alignment.Center) {
                                Text(
                                    if (!ui.isLibraryLoaded) "Loading library..." else "No crates in library",
                                    color = FmsortColors.Muted
                                )
                            }
                        } else {
                            LibraryTableViewport(
                                tree = tree,
                                activeNode = activeNode,
                                activePath = activePath,
                                activeFlatTracks = activeFlatTracks,
                                tableRows = tableRows,
                                listState = tableListState,
                                focusedRowKey = focusedRowKey,
                                completionEnabledIds = completionEnabledIds,
                                filterFocusRequester = filterFocusRequester,
                                onFilterFocusChanged = { filterFieldFocused = it },
                                ui = ui,
                                currentTrackId = playbackStatus.first,
                                isPlaying = playbackStatus.second,
                                isLoadingTrack = playbackStatus.third,
                                filterExpanded = filterExpanded || ui.filterText.isNotEmpty(),
                                columnMenuOpen = columnMenuOpen,
                                onToggleColumnMenu = { columnMenuOpen = !columnMenuOpen },
                                onDismissColumnMenu = { columnMenuOpen = false },
                                onToggleColumn = { vm.toggleColumnVisible(it) },
                                onOpenLibraryDrawer = { scope.launch { drawerState.open() } },
                                onSelectNode = { vm.selectNode(it) },
                                onToggleFilter = {
                                    if (filterExpanded && ui.filterText.isNotEmpty()) vm.setFilterText("")
                                    filterExpanded = !filterExpanded
                                },
                                onFilterChange = { vm.setFilterText(it) },
                                onOpenAddMusic = { addMusicSheetOpen = true },
                                onOpenSettings = { settingsOpen = true },
                                onEditActiveCrate = {
                                    if (!SystemConstants.isSystemNode(activeNode.id)) nodeToEdit = activeNode
                                },
                                onToggleSection = { vm.toggleTableSection(it) },
                                onSortToggle = { vm.toggleSort(it) },
                                onPlayTrack = { tr, q -> vm.playback.playTrack(tr, q) },
                                onToggleTrackSelected = { id, multi -> vm.toggleTrackSelected(id, multi) },
                                onToggleNodeSelected = { vm.toggleNodeSelected(it) },
                                onEditTrack = { trackToEdit = it },
                                onEditNode = { nodeToEdit = it },
                                onDeleteTrack = { vm.deleteSingleTrack(it) },
                                onDeleteNode = { vm.deleteContainer(it) },
                                onShareTrack = { tr ->
                                    shareTargetTitle = tr.title to tr.artist
                                    vm.resolveShareLinks("track", tr.title, tr.artist, tr.album, tr.isrc, tr.mbid)
                                },
                                onToggleCompleted = { artist, album -> vm.toggleAlbumCompleted(artist, album) },
                                onToggleFolderCompletion = { vm.toggleFolderCompletion(it) },
                                onOpenArtist = { vm.openArtistProfile(it) },
                                onOpenAlbum = { al, ar -> vm.openAlbumByName(al, ar) },
                                onResolveIsrcs = { tracks -> vm.resolveIsrcs(tracks) },
                                onSyncAlbum = { vm.syncAlbum(it) },
                                onDedupAlbum = { vm.deduplicateAlbum(it) },
                                onSyncRecentlyPlayed = { vm.syncRecentlyPlayed(force = true) },
                                onToggleArtistInfo = { vm.toggleArtistInfo(activeNode.name) },
                                onOpenHybridSearch = { hybridSearchOpen = true },
                                onOpenNewContainer = { newContainerParentId = activeNode.id; newContainerDialogOpen = true },
                                onOpenNewTrack = { newTrackOpen = true }
                            )
                        }
                    }

                    ActiveViewMode.ARTIST_PROFILE -> {
                        ArtistProfileScreen(
                            ui = ui,
                            onBack = { activeNode?.let { vm.selectNode(it.id) } },
                            onFetchReleaseDetails = { src, id -> vm.fetchReleaseDetails(src, id) },
                            onPlayTrack = { tr ->
                                vm.playback.playDirectPreview(tr.id, tr.title, tr.artist, tr.album, tr.cover, tr.preview, tr.duration)
                            },
                            onImportAlbum = { source, id ->
                                vm.importRelease(source, id, activeNode?.id?.takeIf { !SystemConstants.isSystemNode(it) })
                            }
                        )
                    }

                    ActiveViewMode.DISCOVER -> {
                        DiscoverScreen(
                            vm = vm,
                            ui = ui,
                            onOpenArtist = { id, name -> vm.openDiscoverArtistById(id, name) },
                            onImportRelease = { source, id ->
                                vm.importRelease(source, id, activeNode?.id?.takeIf { !SystemConstants.isSystemNode(it) })
                            }
                        )
                    }
                }
            }
        }
    }

    // Popovers / Dialogs / Modals
    if (addMusicSheetOpen) {
        AddMusicBottomSheet(
            targetName = activeNode?.name ?: "Library",
            onDismiss = { addMusicSheetOpen = false },
            onSearchAndImport = { addMusicSheetOpen = false; hybridSearchOpen = true },
            onAddManualTrack = { addMusicSheetOpen = false; newTrackOpen = true },
            onNewSubCrate = {
                addMusicSheetOpen = false
                newContainerParentId = activeNode?.id?.takeIf { !SystemConstants.isSystemNode(it) }
                newContainerDialogOpen = true
            }
        )
    }

    if (hybridSearchOpen) {
        HybridSearchSheet(
            searchState = ui.searchState,
            isSearching = ui.isSearching,
            allNodes = tree,
            currentNodeId = activeNode?.id.orEmpty(),
            onDismiss = { hybridSearchOpen = false },
            onSearch = { vm.runHybridSearch(it) },
            onFetchReleaseDetails = { src, id -> vm.fetchReleaseDetails(src, id) },
            onImportRelease = { src, id, dest -> vm.importRelease(src, id, dest) },
            onImportTrack = { tr, dest -> vm.importSingleTrack(tr, dest) },
            onImportArtist = { name, cover, dest -> vm.importArtist(name, cover, dest) },
            onPreviewTrack = { tr ->
                vm.playback.playDirectPreview(tr.id, tr.title, tr.artist, tr.album, tr.cover, tr.preview, tr.duration)
            }
        )
    }

    trackToEdit?.let { tr ->
        TrackEditSheet(
            track = tr,
            onDismiss = { trackToEdit = null },
            onSave = { vm.updateTrack(it) },
            onPlay = { vm.playback.playTrack(it) },
            onShare = { t ->
                shareTargetTitle = t.title to t.artist
                vm.resolveShareLinks("track", t.title, t.artist, t.album, t.isrc, t.mbid)
            },
            onDelete = { id -> vm.deleteSingleTrack(id) }
        )
    }

    if (newContainerDialogOpen) {
        ContainerEditDialog(
            titleLabel = "New Crate / Folder",
            existingCategories = allCategories,
            onDismiss = { newContainerDialogOpen = false },
            onConfirm = { name, cat ->
                vm.createContainer(newContainerParentId, "Folder", name, cat)
            }
        )
    }

    nodeToEdit?.let { n ->
        ContainerEditDialog(
            titleLabel = "Edit \"${n.name}\"",
            initialName = n.name,
            initialCategory = n.category.orEmpty(),
            existingCategories = allCategories,
            onDismiss = { nodeToEdit = null },
            onConfirm = { name, cat ->
                vm.updateContainer(n.id, name, n.type, cat)
            }
        )
    }

    if (newTrackOpen && activeNode != null && !SystemConstants.isSystemNode(activeNode.id)) {
        NewTrackDialog(
            defaultAlbum = if (activeNode.type == "Album") activeNode.name else "",
            defaultArtist = if (activeNode.type == "Artist") activeNode.name else "",
            onDismiss = { newTrackOpen = false },
            onCreate = { title, artist, album, year, format, cat, bc, isrc, len, bpm, key ->
                vm.addTrack(activeNode.id, title, artist, album, year, format, cat, bc, isrc, len, bpm, key)
            }
        )
    }

    if (moveTracksOpen) {
        MoveTracksSheet(
            allNodes = tree,
            onDismiss = { moveTracksOpen = false },
            onSelectTarget = { targetId -> vm.moveSelectedTracks(targetId) }
        )
    }

    if (commandPaletteOpen) {
        CommandPaletteDialog(
            allNodes = tree,
            isDeezerLinked = isDeezerLinked,
            isOnline = ui.isOnline,
            onDismiss = { commandPaletteOpen = false },
            onSelectNode = { vm.selectNode(it) },
            onOpenDiscover = { vm.openDiscover() },
            onOpenSearch = { hybridSearchOpen = true },
            onOpenSettings = { settingsOpen = true }
        )
    }

    shareTargetTitle?.let { (title, artist) ->
        ShareLinksSheet(
            title = title,
            subtitle = artist,
            links = ui.shareLinks,
            isLoading = ui.isResolvingShare,
            onDismiss = { shareTargetTitle = null }
        )
    }

    if (settingsOpen) {
        SettingsSheet(
            settings = ui.customSettings,
            keybinds = ui.keybinds,
            deezerSession = ui.deezerSession,
            discogsToken = ui.discogsToken,
            isBusy = ui.isBusy,
            isOnline = ui.isOnline,
            onDismiss = { settingsOpen = false },
            onUpdateSettings = { vm.updateCustomSettings(it) },
            onUpdateKeybind = { id, binding -> vm.updateKeybind(id, binding) },
            onResetKeybinds = { vm.resetKeybinds() },
            onLinkArl = { arl, cb -> vm.linkDeezerArl(arl, cb) },
            onUnlinkDeezer = { vm.unlinkDeezer() },
            onSyncRecentlyPlayed = { vm.syncRecentlyPlayed(force = true) },
            onSaveDiscogsToken = { vm.saveDiscogsToken(it) },
            onExportBackup = { exportLauncher.launch("fmsort-library-backup.json") },
            onImportBackup = { importLauncher.launch(arrayOf("application/json", "text/plain", "*/*")) }
        )
    }

    if (addCategoryDialogOpen) {
        var catDraft by remember { mutableStateOf("") }
        AlertDialog(
            onDismissRequest = { addCategoryDialogOpen = false },
            containerColor = FmsortColors.Panel,
            title = { Text("New Category Section", color = FmsortColors.Fg, fontSize = 15.sp, fontWeight = FontWeight.SemiBold) },
            text = {
                OutlinedTextField(
                    value = catDraft,
                    onValueChange = { catDraft = it },
                    placeholder = { Text("e.g. Playlists, Vinyl Crates") },
                    singleLine = true,
                    colors = OutlinedTextFieldDefaults.colors(
                        focusedBorderColor = FmsortColors.Border,
                        unfocusedBorderColor = FmsortColors.Border
                    )
                )
            },
            confirmButton = {
                TextButton(onClick = {
                    if (catDraft.isNotBlank()) vm.addCategory(catDraft)
                    addCategoryDialogOpen = false
                }) { Text("Create", color = FmsortColors.Fg) }
            },
            dismissButton = {
                TextButton(onClick = { addCategoryDialogOpen = false }) { Text("Cancel", color = FmsortColors.Muted) }
            }
        )
    }

    categoryToRename?.let { oldCat ->
        var draft by remember(oldCat) { mutableStateOf(oldCat) }
        AlertDialog(
            onDismissRequest = { categoryToRename = null },
            containerColor = FmsortColors.Panel,
            title = { Text("Rename Category", color = FmsortColors.Fg) },
            text = {
                OutlinedTextField(
                    value = draft,
                    onValueChange = { draft = it },
                    singleLine = true,
                    colors = OutlinedTextFieldDefaults.colors(
                        focusedBorderColor = FmsortColors.Border,
                        unfocusedBorderColor = FmsortColors.Border
                    )
                )
            },
            confirmButton = {
                TextButton(onClick = {
                    if (draft.isNotBlank()) vm.renameCategory(oldCat, draft)
                    categoryToRename = null
                }) { Text("Rename", color = FmsortColors.Fg) }
            },
            dismissButton = {
                TextButton(onClick = { categoryToRename = null }) { Text("Cancel", color = FmsortColors.Muted) }
            }
        )
    }
}

@Composable
private fun CompactSubViewHeader(
    title: String,
    onBack: () -> Unit,
    onOpenSettings: () -> Unit
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .background(FmsortColors.Bg)
            .statusBarsPadding()
            .padding(horizontal = 12.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        Row(
            modifier = Modifier
                .weight(1f)
                .height(34.dp)
                .clip(RoundedCornerShape(8.dp))
                .background(Color.White.copy(alpha = 0.05f))
                .border(1.dp, Color.White.copy(alpha = 0.1f), RoundedCornerShape(8.dp))
                .clickable(onClick = onBack)
                .padding(horizontal = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp)
        ) {
            Icon(Icons.AutoMirrored.Rounded.ArrowBack, contentDescription = "Back", tint = FmsortColors.Fg, modifier = Modifier.size(16.dp))
            Text(title, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = FmsortColors.Fg, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        Box(
            modifier = Modifier
                .size(34.dp)
                .clip(RoundedCornerShape(8.dp))
                .background(Color.White.copy(alpha = 0.05f))
                .border(1.dp, Color.White.copy(alpha = 0.1f), RoundedCornerShape(8.dp))
                .clickable(onClick = onOpenSettings),
            contentAlignment = Alignment.Center
        ) {
            Icon(Icons.Rounded.Settings, contentDescription = "Settings", tint = FmsortColors.Fg, modifier = Modifier.size(16.dp))
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun AddMusicBottomSheet(
    targetName: String,
    onDismiss: () -> Unit,
    onSearchAndImport: () -> Unit,
    onAddManualTrack: () -> Unit,
    onNewSubCrate: () -> Unit
) {
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        containerColor = FmsortColors.Panel,
        contentColor = FmsortColors.Fg
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 16.dp, vertical = 6.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Column(modifier = Modifier.fillMaxWidth()) {
                Text("Add to $targetName", fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
                Text("Import releases or create tracks & sub-crates", fontSize = 12.sp, color = FmsortColors.Muted)
            }

            AddMusicSheetOption(
                icon = Icons.Rounded.AutoAwesome,
                iconTint = FmsortColors.Blue,
                iconBg = Color(0xFF1E3A5F),
                title = "Search & Import Releases",
                subtitle = "Search Discogs, Deezer & MusicBrainz catalogs",
                onClick = onSearchAndImport
            )

            AddMusicSheetOption(
                icon = Icons.Rounded.Add,
                iconTint = Color(0xFF34D399),
                iconBg = Color(0xFF143825),
                title = "Add Track Manually",
                subtitle = "Enter custom metadata, BPM, key & catalog tags",
                onClick = onAddManualTrack
            )

            AddMusicSheetOption(
                icon = Icons.Rounded.Layers,
                iconTint = FmsortColors.Indigo,
                iconBg = Color(0xFF1E1B4B),
                title = "New Crate / Folder",
                subtitle = "Create a folder inside this crate to organize music",
                onClick = onNewSubCrate
            )

            Spacer(Modifier.height(18.dp))
        }
    }
}

@Composable
private fun AddMusicSheetOption(
    icon: androidx.compose.ui.graphics.vector.ImageVector,
    iconTint: Color,
    iconBg: Color,
    title: String,
    subtitle: String,
    onClick: () -> Unit
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .background(FmsortColors.Card)
            .border(1.dp, FmsortColors.Border, RoundedCornerShape(12.dp))
            .clickable(onClick = onClick)
            .padding(14.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Box(
            modifier = Modifier
                .size(40.dp)
                .clip(RoundedCornerShape(10.dp))
                .background(iconBg),
            contentAlignment = Alignment.Center
        ) {
            Icon(icon, contentDescription = null, tint = iconTint, modifier = Modifier.size(20.dp))
        }
        Column(modifier = Modifier.weight(1f)) {
            Text(title, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = FmsortColors.Fg)
            Text(subtitle, fontSize = 12.sp, color = FmsortColors.Muted)
        }
        Icon(Icons.Rounded.ChevronRight, contentDescription = null, tint = FmsortColors.MutedDim)
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun LibraryTableViewport(
    tree: List<LibraryNode>,
    activeNode: LibraryNode,
    activePath: List<LibraryNode>,
    activeFlatTracks: List<Track>,
    tableRows: List<TableRowItem>,
    listState: LazyListState,
    focusedRowKey: String?,
    completionEnabledIds: Set<String>,
    filterFocusRequester: FocusRequester,
    onFilterFocusChanged: (Boolean) -> Unit,
    ui: MainUiState,
    currentTrackId: Long?,
    isPlaying: Boolean,
    isLoadingTrack: Boolean,
    filterExpanded: Boolean,
    columnMenuOpen: Boolean,
    onToggleColumnMenu: () -> Unit,
    onDismissColumnMenu: () -> Unit,
    onToggleColumn: (ColumnKey) -> Unit,
    onOpenLibraryDrawer: () -> Unit,
    onSelectNode: (String) -> Unit,
    onToggleFilter: () -> Unit,
    onFilterChange: (String) -> Unit,
    onOpenAddMusic: () -> Unit,
    onOpenSettings: () -> Unit,
    onEditActiveCrate: () -> Unit,
    onToggleSection: (String) -> Unit,
    onSortToggle: (ColumnKey) -> Unit,
    onPlayTrack: (Track, List<Track>) -> Unit,
    onToggleTrackSelected: (Long, Boolean) -> Unit,
    onToggleNodeSelected: (String) -> Unit,
    onEditTrack: (Track) -> Unit,
    onEditNode: (LibraryNode) -> Unit,
    onDeleteTrack: (Long) -> Unit,
    onDeleteNode: (String) -> Unit,
    onShareTrack: (Track) -> Unit,
    onToggleCompleted: (String, String) -> Unit,
    onToggleFolderCompletion: (String) -> Unit,
    onOpenArtist: (String) -> Unit,
    onOpenAlbum: (String, String) -> Unit,
    onResolveIsrcs: (List<Track>) -> Unit,
    onSyncAlbum: (String) -> Unit,
    onDedupAlbum: (String) -> Unit,
    onSyncRecentlyPlayed: () -> Unit,
    onToggleArtistInfo: () -> Unit,
    onOpenHybridSearch: () -> Unit,
    onOpenNewContainer: () -> Unit,
    onOpenNewTrack: () -> Unit
) {
    val activeCols = remember(ui.visibleColumns) {
        ColumnKey.entries.filter { ui.visibleColumns[it] == true }
    }
    val hScroll = rememberScrollState()
    val scrolledPastHero by remember {
        derivedStateOf { listState.firstVisibleItemIndex > 0 || listState.firstVisibleItemScrollOffset > 20 }
    }
    val heroArt = remember(activeNode, ui.artistProfile) {
        LibraryUtils.resolveNodeCover(activeNode) ?: ui.artistProfile?.picture
    }
    val palette = remember(activeNode.name) { getFunkyPalette(activeNode.name) }

    Box(modifier = Modifier.fillMaxSize().background(FmsortColors.Bg)) {
        // Unified atmospheric backdrop shared seamlessly across Top Bar & Hero Banner
        if (!scrolledPastHero) {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(250.dp)
                    .background(Color(0xFF0D0D10))
            ) {
                if (!heroArt.isNullOrBlank() && activeNode.type != "Folder") {
                    AsyncImage(
                        model = heroArt,
                        contentDescription = null,
                        contentScale = ContentScale.Crop,
                        modifier = Modifier
                            .matchParentSize()
                            .alpha(0.32f)
                            .blur(24.dp)
                    )
                } else {
                    Box(
                        modifier = Modifier
                            .matchParentSize()
                            .background(
                                Brush.radialGradient(
                                    colors = listOf(palette[1].copy(alpha = 0.24f), Color.Transparent)
                                )
                            )
                    )
                }
                Box(
                    modifier = Modifier
                        .matchParentSize()
                        .background(
                            Brush.verticalGradient(
                                listOf(Color(0x5509090B), Color(0xBB09090B), FmsortColors.Bg)
                            )
                        )
                )
            }
        }

        Column(modifier = Modifier.fillMaxSize()) {
            // Pinned Edge-to-Edge Breadcrumb + Studio Actions Bar (transparent at top to blend cleanly into Hero)
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(if (scrolledPastHero) FmsortColors.Bg.copy(alpha = 0.96f) else Color.Transparent)
            ) {
                StudioBreadcrumbBar(
                    activeNode = activeNode,
                    activePath = activePath,
                    ui = ui,
                    filterExpanded = filterExpanded,
                    filterFocusRequester = filterFocusRequester,
                    onFilterFocusChanged = onFilterFocusChanged,
                    onOpenLibraryDrawer = onOpenLibraryDrawer,
                    onSelectNode = onSelectNode,
                    onToggleFilter = onToggleFilter,
                    onFilterChange = onFilterChange,
                    onOpenAddMusic = onOpenAddMusic,
                    onOpenSettings = onOpenSettings
                )
            }

            LazyColumn(
                state = listState,
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth()
                    .scrollable(state = hScroll, orientation = Orientation.Horizontal, reverseDirection = true)
            ) {
            // 1. Active Container Hero Banner (.active-hero-banner) with Crate Info & Side Actions Button
            item(key = "hero_${activeNode.id}") {
                ActiveHeroBanner(
                    activeNode = activeNode,
                    activePath = activePath,
                    activeFlatTracks = activeFlatTracks,
                    heroArt = heroArt,
                    completionEnabled = completionEnabledIds.contains(activeNode.id),
                    ui = ui,
                    onResolveIsrcs = { onResolveIsrcs(activeFlatTracks) },
                    onSyncAlbum = { onSyncAlbum(activeNode.id) },
                    onDedupAlbum = { onDedupAlbum(activeNode.id) },
                    onSyncRecentlyPlayed = onSyncRecentlyPlayed,
                    onToggleArtistInfo = onToggleArtistInfo,
                    onToggleCompleted = onToggleCompleted,
                    onToggleFolderCompletion = onToggleFolderCompletion,
                    onEditActiveCrate = onEditActiveCrate
                )
            }

            // 2. Sticky Table Header Row (horizontally scrolled synchronously with rows)
            stickyHeader(key = "table_header") {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(FmsortColors.Bg)
                        .horizontalScroll(hScroll)
                        .border(1.dp, FmsortColors.Border)
                        .padding(vertical = 7.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    activeCols.forEach { col ->
                        val sorted = ui.sortConfig?.key == col
                        val arrow = if (!sorted) "" else if (ui.sortConfig?.direction == SortDirection.ASC) " ↑" else " ↓"
                        Text(
                            text = "${col.label}$arrow",
                            fontSize = 11.5.sp,
                            fontWeight = FontWeight.Medium,
                            color = if (sorted) FmsortColors.Fg else FmsortColors.Muted,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier
                                .width(colWidthDp(col))
                                .clickable { onSortToggle(col) }
                                .padding(horizontal = 8.dp)
                        )
                    }
                    Box(
                        modifier = Modifier.width(36.dp),
                        contentAlignment = Alignment.Center
                    ) {
                        IconButton(onClick = onToggleColumnMenu, modifier = Modifier.size(22.dp)) {
                            Icon(Icons.Rounded.Tune, contentDescription = "Columns", tint = if (columnMenuOpen) FmsortColors.Fg else FmsortColors.Muted, modifier = Modifier.size(13.dp))
                        }
                        if (columnMenuOpen) {
                            DropdownMenu(
                                expanded = columnMenuOpen,
                                onDismissRequest = onDismissColumnMenu,
                                modifier = Modifier.background(FmsortColors.Card)
                            ) {
                                ColumnKey.entries.filter { it != ColumnKey.TITLE }.forEach { col ->
                                    val checked = ui.visibleColumns[col] == true
                                    DropdownMenuItem(
                                        text = {
                                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                                Checkbox(checked = checked, onCheckedChange = null)
                                                Text(col.label, color = FmsortColors.Fg, fontSize = 12.5.sp)
                                            }
                                        },
                                        onClick = { onToggleColumn(col) }
                                    )
                                }
                            }
                        }
                    }
                }
            }

            // 3. Empty state or Tree Table Rows
            if (tableRows.isEmpty()) {
                item(key = "empty_table") {
                    EmptyContainerState(
                        activeNode = activeNode,
                        filterText = ui.filterText,
                        isOnline = ui.isOnline,
                        onSyncRecentlyPlayed = onSyncRecentlyPlayed,
                        onOpenNewContainer = onOpenNewContainer,
                        onOpenHybridSearch = onOpenHybridSearch,
                        onOpenNewTrack = onOpenNewTrack
                    )
                }
            } else {
                items(
                    items = tableRows,
                    key = { row -> tableRowKey(row) },
                    contentType = { row -> if (row is TableRowItem.ContainerRow) 0 else 1 }
                ) { row ->
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clipToBounds()
                            .layout { measurable, constraints ->
                                val placeable = measurable.measure(constraints.copy(minWidth = constraints.maxWidth, maxWidth = Constraints.Infinity))
                                layout(constraints.maxWidth, placeable.height) {
                                    placeable.placeRelative(-hScroll.value, 0)
                                }
                            }
                    ) {
                        when (row) {
                            is TableRowItem.ContainerRow -> {
                                val rowCompletionEnabled = completionEnabledIds.contains(row.node.id)
                                val isAlbum = row.node.type == "Album"
                                val isIncomplete = rowCompletionEnabled && isAlbum &&
                                    row.canonicalAlbumKey.isNotEmpty() &&
                                    !ui.completedAlbumKeys.contains(row.canonicalAlbumKey)
                                val albumCompleted = rowCompletionEnabled && isAlbum &&
                                    row.canonicalAlbumKey.isNotEmpty() && !isIncomplete
                                ContainerTableRow(
                                    row = row,
                                    cols = activeCols,
                                    isSelected = ui.selectedNodeIds.contains(row.node.id),
                                    isFocused = focusedRowKey == tableRowKey(row),
                                    isIncomplete = isIncomplete,
                                    albumCompleted = albumCompleted,
                                    completionEnabled = rowCompletionEnabled,
                                    completionExplicitlyOnHere = ui.completionFolderIds.contains(row.node.id),
                                    onToggleCollapse = { onToggleSection(row.node.id) },
                                    onClickRow = {
                                        if (ui.selectedTrackIds.isNotEmpty() || ui.selectedNodeIds.isNotEmpty()) {
                                            onToggleNodeSelected(row.node.id)
                                        } else if (row.hasSubItems) {
                                            onToggleSection(row.node.id)
                                        } else {
                                            onSelectNode(row.node.id)
                                        }
                                    },
                                    onDoubleOrOpen = { onSelectNode(row.node.id) },
                                    onToggleSelected = { onToggleNodeSelected(row.node.id) },
                                    onEdit = { onEditNode(row.node) },
                                    onDelete = { onDeleteNode(row.node.id) },
                                    onToggleFolderCompletion = { onToggleFolderCompletion(row.node.id) },
                                    onToggleAlbumCompleted = onToggleCompleted,
                                    onOpenArtist = onOpenArtist,
                                    onOpenAlbum = onOpenAlbum
                                )
                            }
                            is TableRowItem.TrackRow -> {
                                val rowCompletionEnabled = completionEnabledIds.contains(row.parentNode.id)
                                val isIncomplete = rowCompletionEnabled &&
                                    row.canonicalAlbumKey.isNotEmpty() &&
                                    !ui.completedAlbumKeys.contains(row.canonicalAlbumKey)
                                TrackTableRow(
                                    row = row,
                                    cols = activeCols,
                                    isSelected = ui.selectedTrackIds.contains(row.track.id),
                                    isFocused = focusedRowKey == tableRowKey(row),
                                    isPlaying = currentTrackId == row.track.id && isPlaying,
                                    isCurrentTrack = currentTrackId == row.track.id,
                                    isLoading = currentTrackId == row.track.id && isLoadingTrack,
                                    isIncomplete = isIncomplete,
                                    completionEnabled = rowCompletionEnabled,
                                    isOnline = ui.isOnline,
                                    onPlay = { onPlayTrack(row.track, activeFlatTracks) },
                                    onClickRow = {
                                        onToggleTrackSelected(row.track.id, ui.selectedTrackIds.isNotEmpty())
                                    },
                                    onToggleMultiSelect = { onToggleTrackSelected(row.track.id, true) },
                                    onEdit = { onEditTrack(row.track) },
                                    onShare = { onShareTrack(row.track) },
                                    onDelete = { onDeleteTrack(row.track.id) },
                                    onToggleCompleted = { onToggleCompleted(row.track.artist, row.track.album) },
                                    onOpenArtist = onOpenArtist,
                                    onOpenAlbum = onOpenAlbum
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}
}

@Composable
private fun StudioBreadcrumbBar(
    activeNode: LibraryNode,
    activePath: List<LibraryNode>,
    ui: MainUiState,
    filterExpanded: Boolean,
    filterFocusRequester: FocusRequester,
    onFilterFocusChanged: (Boolean) -> Unit,
    onOpenLibraryDrawer: () -> Unit,
    onSelectNode: (String) -> Unit,
    onToggleFilter: () -> Unit,
    onFilterChange: (String) -> Unit,
    onOpenAddMusic: () -> Unit,
    onOpenSettings: () -> Unit
) {
    val isCompactHeight = LocalConfiguration.current.screenHeightDp < 700
    val actionBtnSize = if (isCompactHeight) 30.dp else 34.dp
    val isEditableNode = !SystemConstants.isSystemNode(activeNode.id)

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .statusBarsPadding()
            .padding(horizontal = 12.dp, vertical = if (isCompactHeight) 5.dp else 8.dp),
        verticalArrangement = Arrangement.spacedBy(if (isCompactHeight) 5.dp else 7.dp)
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Row(
                modifier = Modifier
                    .weight(1f)
                    .horizontalScroll(rememberScrollState()),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp)
            ) {
                Row(
                    modifier = Modifier
                        .clip(RoundedCornerShape(4.dp))
                        .clickable(onClick = onOpenLibraryDrawer)
                        .padding(horizontal = 4.dp, vertical = 3.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                    Icon(Icons.Rounded.LibraryMusic, contentDescription = "Open Crates Drawer", tint = FmsortColors.Fg, modifier = Modifier.size(13.dp))
                    Text(
                        "Library",
                        fontSize = 12.sp,
                        color = FmsortColors.Fg,
                        fontWeight = FontWeight.SemiBold,
                        textDecoration = TextDecoration.Underline
                    )
                }
                activePath.forEachIndexed { idx, item ->
                    Text("/", fontSize = 12.sp, color = Color(0xFF52525B))
                    val isLast = idx == activePath.lastIndex
                    Text(
                        item.name,
                        fontSize = 12.sp,
                        fontWeight = if (isLast) FontWeight.SemiBold else FontWeight.Medium,
                        color = if (isLast) FmsortColors.Accent else FmsortColors.Muted,
                        modifier = Modifier
                            .clip(RoundedCornerShape(4.dp))
                            .clickable(enabled = !isLast) { onSelectNode(item.id) }
                            .padding(horizontal = 4.dp, vertical = 2.dp)
                    )
                }
            }

            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(5.dp)
            ) {
                Box(
                    modifier = Modifier
                        .size(actionBtnSize)
                        .clip(RoundedCornerShape(8.dp))
                        .background(if (filterExpanded) Color.White.copy(alpha = 0.16f) else Color.White.copy(alpha = 0.06f))
                        .border(
                            1.dp,
                            if (filterExpanded) Color.White.copy(alpha = 0.3f) else Color.White.copy(alpha = 0.11f),
                            RoundedCornerShape(8.dp)
                        )
                        .clickable(onClick = onToggleFilter),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(
                        Icons.Rounded.Search,
                        contentDescription = "Filter Page",
                        tint = if (ui.filterText.isNotEmpty()) FmsortColors.Blue else FmsortColors.Fg,
                        modifier = Modifier.size(15.dp)
                    )
                }

                if (isEditableNode && ui.isOnline) {
                    Row(
                        modifier = Modifier
                            .height(actionBtnSize)
                            .clip(RoundedCornerShape(8.dp))
                            .background(
                                Brush.verticalGradient(
                                    listOf(Color.White.copy(alpha = 0.13f), Color.White.copy(alpha = 0.05f))
                                )
                            )
                            .border(1.dp, Color.White.copy(alpha = 0.18f), RoundedCornerShape(8.dp))
                            .clickable(onClick = onOpenAddMusic)
                            .padding(horizontal = 9.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(4.dp)
                    ) {
                        Icon(Icons.Rounded.Add, contentDescription = null, tint = FmsortColors.Fg, modifier = Modifier.size(14.dp))
                        Text("Add", fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold, color = FmsortColors.Fg)
                    }
                }

                Box(
                    modifier = Modifier
                        .size(actionBtnSize)
                        .clip(RoundedCornerShape(8.dp))
                        .background(Color.White.copy(alpha = 0.06f))
                        .border(1.dp, Color.White.copy(alpha = 0.11f), RoundedCornerShape(8.dp))
                        .clickable(onClick = onOpenSettings),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(Icons.Rounded.Settings, contentDescription = "Settings", tint = FmsortColors.Fg, modifier = Modifier.size(15.dp))
                }
            }
        }

        AnimatedVisibility(visible = filterExpanded) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(36.dp)
                    .clip(RoundedCornerShape(8.dp))
                    .background(FmsortColors.Glass)
                    .border(1.dp, Color.White.copy(alpha = 0.15f), RoundedCornerShape(8.dp))
                    .padding(horizontal = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Icon(Icons.Rounded.FilterList, contentDescription = null, tint = FmsortColors.Muted, modifier = Modifier.size(15.dp))
                Box(modifier = Modifier.weight(1f), contentAlignment = Alignment.CenterStart) {
                    if (ui.filterText.isEmpty()) {
                        Text("Filter tracks, artists, albums, cat#, ISRC...", fontSize = 12.sp, color = FmsortColors.MutedDim, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                    BasicTextField(
                        value = ui.filterText,
                        onValueChange = onFilterChange,
                        singleLine = true,
                        textStyle = TextStyle(color = FmsortColors.Fg, fontSize = 12.5.sp),
                        cursorBrush = SolidColor(FmsortColors.Fg),
                        modifier = Modifier
                            .fillMaxWidth()
                            .focusRequester(filterFocusRequester)
                            .onFocusChanged { onFilterFocusChanged(it.isFocused) }
                    )
                }
                if (ui.filterText.isNotEmpty()) {
                    Icon(
                        Icons.Rounded.Close,
                        contentDescription = "Clear",
                        tint = FmsortColors.Muted,
                        modifier = Modifier.size(15.dp).clickable { onFilterChange("") }
                    )
                }
            }
        }

        if (ui.isBusy) {
            LinearProgressIndicator(
                modifier = Modifier.fillMaxWidth().height(2.dp),
                color = FmsortColors.Blue,
                trackColor = FmsortColors.Border
            )
        }
    }
}

@Composable
private fun ActiveHeroBanner(
    activeNode: LibraryNode,
    activePath: List<LibraryNode>,
    activeFlatTracks: List<Track>,
    heroArt: String?,
    completionEnabled: Boolean,
    ui: MainUiState,
    onResolveIsrcs: () -> Unit,
    onSyncAlbum: () -> Unit,
    onDedupAlbum: () -> Unit,
    onSyncRecentlyPlayed: () -> Unit,
    onToggleArtistInfo: () -> Unit,
    onToggleCompleted: (String, String) -> Unit,
    onToggleFolderCompletion: (String) -> Unit,
    onEditActiveCrate: () -> Unit
) {
    val isSys = SystemConstants.isSystemNode(activeNode.id)
    val palette = remember(activeNode.name) { getFunkyPalette(activeNode.name) }
    val activeArtist = activeFlatTracks.firstOrNull()?.artist
        ?: activePath.getOrNull(activePath.size - 2)?.takeIf { it.type == "Artist" }?.name.orEmpty()
    val isAlbumCompleted = completionEnabled && activeNode.type == "Album" &&
        ui.completedAlbumKeys.contains(LibraryUtils.getCanonicalAlbumKey(activeArtist, activeNode.name))
    var crateActionsMenuOpen by remember { mutableStateOf(false) }

    Box(
        modifier = Modifier.fillMaxWidth()
    ) {
        val isCompactHeight = LocalConfiguration.current.screenHeightDp < 700
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 12.dp, vertical = if (isCompactHeight) 8.dp else 12.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                CoverArt(
                    src = heroArt,
                    seed = activeNode.name,
                    size = if (isCompactHeight) 50.dp else 66.dp,
                    cornerRadius = 8.dp,
                    isCircle = activeNode.type == "Artist",
                    isSystem = isSys,
                    nodeId = activeNode.id,
                    nodeType = activeNode.type
                )

                Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text(
                            activeNode.type.uppercase(),
                            fontSize = 10.sp,
                            fontWeight = FontWeight.Bold,
                            letterSpacing = 0.8.sp,
                            color = FmsortColors.Muted
                        )
                        if (activeNode.type == "Album") {
                            activeFlatTracks.firstOrNull()?.format?.takeIf { it.isNotBlank() }?.let { fmt ->
                                Text(
                                    fmt,
                                    fontSize = 10.sp,
                                    fontWeight = FontWeight.SemiBold,
                                    color = FmsortColors.Accent,
                                    modifier = Modifier
                                        .clip(RoundedCornerShape(4.dp))
                                        .background(Color.White.copy(alpha = 0.08f))
                                        .border(1.dp, Color.White.copy(alpha = 0.12f), RoundedCornerShape(4.dp))
                                        .padding(horizontal = 6.dp, vertical = 1.dp)
                                )
                            }
                        }
                        if (isAlbumCompleted) {
                            Row(
                                modifier = Modifier
                                    .clip(RoundedCornerShape(4.dp))
                                    .background(FmsortColors.Green.copy(alpha = 0.16f))
                                    .border(1.dp, FmsortColors.Green.copy(alpha = 0.35f), RoundedCornerShape(4.dp))
                                    .clickable { onToggleCompleted(activeArtist, activeNode.name) }
                                    .padding(horizontal = 6.dp, vertical = 1.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(3.dp)
                            ) {
                                Icon(Icons.Rounded.Check, contentDescription = null, tint = FmsortColors.Green, modifier = Modifier.size(11.dp))
                                Text("COMPLETED", fontSize = 9.5.sp, fontWeight = FontWeight.Bold, color = FmsortColors.Green)
                            }
                        }
                    }

                    Text(
                        activeNode.name,
                        fontSize = if (isCompactHeight) 17.sp else 20.sp,
                        fontWeight = FontWeight.Bold,
                        color = Color.White,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis
                    )

                    val metaSummary = buildList {
                        if (activeNode.type == "Album" && activeArtist.isNotBlank()) add(activeArtist)
                        if (activeNode.type == "Album") {
                            activeFlatTracks.firstOrNull()?.year?.takeIf { it > 0 }?.let { add(it.toString()) }
                        }
                        add("${activeFlatTracks.size} ${if (activeFlatTracks.size == 1) "track" else "tracks"}")
                        if (activeFlatTracks.isNotEmpty()) add(LibraryUtils.fmtTotalRuntime(activeFlatTracks))
                    }.joinToString(" · ")
                    Text(metaSummary, fontSize = 11.5.sp, color = FmsortColors.Muted)
                }

                // Consolidated Crate Actions button to the side of crate info
                if (!isSys || ui.isOnline) {
                    Box {
                        val hasActiveFeature = (ui.isOnline && activeNode.type == "Artist" && ui.artistInfoExpanded) ||
                            (!isSys && completionEnabled)
                        Row(
                            modifier = Modifier
                                .clip(RoundedCornerShape(8.dp))
                                .background(if (hasActiveFeature) FmsortColors.Green.copy(alpha = 0.14f) else Color.White.copy(alpha = 0.08f))
                                .border(
                                    1.dp,
                                    if (hasActiveFeature) FmsortColors.Green.copy(alpha = 0.38f) else Color.White.copy(alpha = 0.16f),
                                    RoundedCornerShape(8.dp)
                                )
                                .clickable { crateActionsMenuOpen = true }
                                .padding(horizontal = 10.dp, vertical = 7.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(4.dp)
                        ) {
                            Icon(
                                Icons.Rounded.Tune,
                                contentDescription = "Crate Actions",
                                tint = if (hasActiveFeature) FmsortColors.Green else FmsortColors.Fg,
                                modifier = Modifier.size(14.dp)
                            )
                            Text("Crate", fontSize = 11.5.sp, fontWeight = FontWeight.Medium, color = FmsortColors.Fg)
                        }

                        if (crateActionsMenuOpen) {
                            DropdownMenu(
                                expanded = crateActionsMenuOpen,
                                onDismissRequest = { crateActionsMenuOpen = false },
                                modifier = Modifier.background(FmsortColors.Card)
                            ) {
                                if (isSys) {
                                    if (ui.isOnline) {
                                        DropdownMenuItem(
                                            text = { Text("Sync History") },
                                            onClick = { crateActionsMenuOpen = false; onSyncRecentlyPlayed() }
                                        )
                                    }
                                } else {
                                    if (ui.isOnline && activeNode.type == "Artist") {
                                        DropdownMenuItem(
                                            text = { Text(if (ui.artistInfoExpanded) "Hide Artist Info" else "Show Artist Info") },
                                            onClick = { crateActionsMenuOpen = false; onToggleArtistInfo() }
                                        )
                                    }
                                    if (ui.isOnline && activeNode.type == "Album") {
                                        DropdownMenuItem(
                                            text = { Text("Sync Tracklist") },
                                            onClick = { crateActionsMenuOpen = false; onSyncAlbum() }
                                        )
                                        DropdownMenuItem(
                                            text = { Text("Deduplicate") },
                                            onClick = { crateActionsMenuOpen = false; onDedupAlbum() }
                                        )
                                    }
                                    if (ui.isOnline && activeFlatTracks.any { it.isrc.isBlank() || it.isrc == "—" }) {
                                        DropdownMenuItem(
                                            text = { Text("Resolve ISRCs") },
                                            onClick = { crateActionsMenuOpen = false; onResolveIsrcs() }
                                        )
                                    }
                                    if (completionEnabled && activeNode.type == "Album") {
                                        DropdownMenuItem(
                                            text = { Text(if (isAlbumCompleted) "Mark Album Incomplete" else "Mark Album Completed") },
                                            onClick = { crateActionsMenuOpen = false; onToggleCompleted(activeArtist, activeNode.name) }
                                        )
                                    }
                                    val explicitHere = ui.completionFolderIds.contains(activeNode.id)
                                    DropdownMenuItem(
                                        text = {
                                            Text(
                                                text = when {
                                                    explicitHere -> "Completion Mode: On ✓"
                                                    completionEnabled -> "Completion Mode: Parent"
                                                    else -> "Completion Mode: Off"
                                                },
                                                color = if (completionEnabled) FmsortColors.Green else FmsortColors.Fg
                                            )
                                        },
                                        onClick = { crateActionsMenuOpen = false; onToggleFolderCompletion(activeNode.id) }
                                    )
                                    DropdownMenuItem(
                                        text = { Text("Edit / Categorize Crate") },
                                        onClick = { crateActionsMenuOpen = false; onEditActiveCrate() }
                                    )
                                }
                            }
                        }
                    }
                }
            }

            // Expandable Artist Bio Header (when Artist Info toggled & online)
            if (ui.isOnline && activeNode.type == "Artist" && ui.artistInfoExpanded) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(8.dp))
                        .background(Color.White.copy(alpha = 0.04f))
                        .border(1.dp, Color.White.copy(alpha = 0.09f), RoundedCornerShape(8.dp))
                        .padding(10.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    if (ui.loadingProfile) {
                        CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp, color = FmsortColors.Fg)
                    } else {
                        ui.artistProfile?.description?.let {
                            Text(it, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold, color = FmsortColors.Blue)
                        }
                        ui.artistProfile?.bio?.let {
                            Text(it, fontSize = 12.sp, color = FmsortColors.Muted)
                        }
                        val stats = buildList {
                            ui.artistProfile?.fanCount?.let { add("${it / 1000}K Deezer fans") }
                            ui.artistProfile?.albumCount?.let { add("$it releases") }
                        }
                        if (stats.isNotEmpty()) {
                            Text(stats.joinToString(" · "), fontSize = 11.sp, color = FmsortColors.MutedDim)
                        }
                    }
                }
            }
        }
        HorizontalDivider(modifier = Modifier.align(Alignment.BottomCenter), color = FmsortColors.Border)
    }
}

@Composable
private fun HeroPillButton(
    label: String,
    icon: androidx.compose.ui.graphics.vector.ImageVector,
    onClick: () -> Unit
) {
    Row(
        modifier = Modifier
            .clip(RoundedCornerShape(4.dp))
            .background(Color.White.copy(alpha = 0.08f))
            .border(1.dp, Color.White.copy(alpha = 0.15f), RoundedCornerShape(4.dp))
            .clickable(onClick = onClick)
            .padding(horizontal = 7.dp, vertical = 3.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp)
    ) {
        Icon(icon, contentDescription = null, tint = FmsortColors.Accent, modifier = Modifier.size(11.dp))
        Text(label, fontSize = 11.sp, color = FmsortColors.Accent)
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun ContainerTableRow(
    row: TableRowItem.ContainerRow,
    cols: List<ColumnKey>,
    isSelected: Boolean,
    isFocused: Boolean,
    isIncomplete: Boolean,
    albumCompleted: Boolean,
    completionEnabled: Boolean,
    completionExplicitlyOnHere: Boolean,
    onToggleCollapse: () -> Unit,
    onClickRow: () -> Unit,
    onDoubleOrOpen: () -> Unit,
    onToggleSelected: () -> Unit,
    onEdit: () -> Unit,
    onDelete: () -> Unit,
    onToggleFolderCompletion: () -> Unit,
    onToggleAlbumCompleted: (String, String) -> Unit,
    onOpenArtist: (String) -> Unit,
    onOpenAlbum: (String, String) -> Unit
) {
    val n = row.node
    val firstTrack = row.childTracks.firstOrNull()
    val isAlbum = n.type == "Album"
    val artistDisplay = row.artistDisplay
    var menuOpen by remember { mutableStateOf(false) }
    val haptic = LocalHapticFeedback.current

    Box {
        Row(
            modifier = Modifier
                .height(38.dp)
                .background(
                    when {
                        isSelected -> FmsortColors.Selection
                        isFocused -> FmsortColors.Cyan.copy(alpha = 0.08f)
                        else -> Color(0x04FFFFFF)
                    }
                )
                .drawBehind {
                    val y = size.height - 0.5f
                    drawLine(FmsortColors.RowBorder, Offset(0f, y), Offset(size.width, y), strokeWidth = 1f)
                }
                .then(if (isFocused) Modifier.border(1.5.dp, FmsortColors.Cyan) else Modifier)
                .then(if (isIncomplete) Modifier.alpha(0.55f) else Modifier)
                .combinedClickable(
                    onClick = onClickRow,
                    onLongClick = {
                        haptic.performHapticFeedback(HapticFeedbackType.LongPress)
                        menuOpen = true
                    },
                    onDoubleClick = onDoubleOrOpen
                ),
            verticalAlignment = Alignment.CenterVertically
        ) {
        cols.forEachIndexed { colIdx, col ->
            val padStart = if (colIdx == 0) (8 + row.depth * 14).dp else 8.dp
            when (col) {
                ColumnKey.TRACK_NO -> {
                    Text(
                        "—",
                        style = MonoTextStyle,
                        color = Color.Transparent,
                        modifier = Modifier.width(colWidthDp(col)).padding(horizontal = 8.dp)
                    )
                }
                ColumnKey.TITLE -> {
                    Row(
                        modifier = Modifier.width(colWidthDp(col)).padding(start = padStart, end = 6.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        if (row.hasSubItems) {
                            Icon(
                                if (row.isCollapsed) Icons.Rounded.ChevronRight else Icons.Rounded.ExpandMore,
                                contentDescription = null,
                                tint = FmsortColors.Muted,
                                modifier = Modifier.size(15.dp).clickable { onToggleCollapse() }
                            )
                        } else {
                            Spacer(Modifier.width(15.dp))
                        }
                        CoverArt(src = row.coverUrl, seed = n.name, size = 22.dp, cornerRadius = 4.dp, isCircle = n.type == "Artist", nodeType = n.type)
                        Text(
                            n.name,
                            fontSize = 13.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = Color.White,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.weight(1f)
                        )
                    }
                }
                ColumnKey.ARTIST -> {
                    Text(
                        artistDisplay,
                        fontSize = 12.5.sp,
                        color = if (artistDisplay != "—") FmsortColors.Accent else FmsortColors.MutedDim,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier
                            .width(colWidthDp(col))
                            .then(
                                if (artistDisplay != "—") Modifier.clickable { onOpenArtist(artistDisplay) }
                                else Modifier
                            )
                            .padding(horizontal = 8.dp)
                    )
                }
                ColumnKey.ALBUM -> {
                    Text(
                        row.albumDisplay,
                        fontSize = 12.5.sp,
                        color = FmsortColors.Muted,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier
                            .width(colWidthDp(col))
                            .then(
                                if (isAlbum) Modifier.clickable { onOpenAlbum(n.name, artistDisplay) }
                                else Modifier
                            )
                            .padding(horizontal = 8.dp)
                    )
                }
                ColumnKey.YEAR -> {
                    Text(row.yearDisplay, style = MonoTextStyle, color = FmsortColors.Muted, maxLines = 1, softWrap = false, modifier = Modifier.width(colWidthDp(col)).padding(horizontal = 8.dp))
                }
                ColumnKey.FORMAT -> {
                    Text(row.formatDisplay, fontSize = 12.sp, color = FmsortColors.Muted, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.width(colWidthDp(col)).padding(horizontal = 8.dp))
                }
                ColumnKey.CAT -> {
                    Text(if (isAlbum) firstTrack?.catalogNo?.ifBlank { "—" } ?: "—" else "—", style = MonoTextStyle, color = FmsortColors.Muted, maxLines = 1, modifier = Modifier.width(colWidthDp(col)).padding(horizontal = 8.dp))
                }
                ColumnKey.BC -> {
                    Text(if (isAlbum) firstTrack?.barcode?.ifBlank { "—" } ?: "—" else "—", style = MonoTextStyle, color = FmsortColors.Muted, maxLines = 1, modifier = Modifier.width(colWidthDp(col)).padding(horizontal = 8.dp))
                }
                ColumnKey.MBID -> {
                    val mb = if (isAlbum) firstTrack?.mbid.orEmpty() else ""
                    val disp = if (mb.length > 8) "${mb.take(8)}…" else mb.ifBlank { "—" }
                    Text(disp, style = MonoTextStyle, color = FmsortColors.Muted, maxLines = 1, modifier = Modifier.width(colWidthDp(col)).padding(horizontal = 8.dp))
                }
                ColumnKey.ISRC -> {
                    Text(row.isrcDisplay, style = MonoTextStyle, color = FmsortColors.Muted, maxLines = 1, modifier = Modifier.width(colWidthDp(col)).padding(horizontal = 8.dp))
                }
                ColumnKey.LEN -> {
                    Text(row.lenDisplay, style = MonoTextStyle, color = FmsortColors.Muted, maxLines = 1, modifier = Modifier.width(colWidthDp(col)).padding(horizontal = 8.dp))
                }
                ColumnKey.BPM, ColumnKey.KEY -> {
                    Text("—", style = MonoTextStyle, color = FmsortColors.MutedDim, modifier = Modifier.width(colWidthDp(col)).padding(horizontal = 8.dp))
                }
            }
        }
        }

        if (menuOpen) {
            DropdownMenu(expanded = menuOpen, onDismissRequest = { menuOpen = false }, modifier = Modifier.background(FmsortColors.Card)) {
                DropdownMenuItem(text = { Text("Open") }, onClick = { menuOpen = false; onDoubleOrOpen() })
                DropdownMenuItem(
                    text = { Text(if (isSelected) "Deselect" else "Select") },
                    onClick = { menuOpen = false; onToggleSelected() }
                )
                DropdownMenuItem(text = { Text("Edit / Categorize") }, onClick = { menuOpen = false; onEdit() })
                if (isAlbum && completionEnabled) {
                    DropdownMenuItem(
                        text = { Text(if (albumCompleted) "Mark Album Incomplete" else "Mark Album Completed") },
                        onClick = { menuOpen = false; onToggleAlbumCompleted(artistDisplay, n.name) }
                    )
                }
                if (!SystemConstants.isSystemNode(n.id)) {
                    DropdownMenuItem(
                        text = {
                            Text(
                                if (completionExplicitlyOnHere) "Completion Mode: On ✓" else "Completion Mode: Off",
                                color = if (completionExplicitlyOnHere) FmsortColors.Green else FmsortColors.Fg
                            )
                        },
                        onClick = { menuOpen = false; onToggleFolderCompletion() }
                    )
                }
                DropdownMenuItem(text = { Text("Delete", color = FmsortColors.Red) }, onClick = { menuOpen = false; onDelete() })
            }
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun TrackTableRow(
    row: TableRowItem.TrackRow,
    cols: List<ColumnKey>,
    isSelected: Boolean,
    isFocused: Boolean,
    isPlaying: Boolean,
    isCurrentTrack: Boolean,
    isLoading: Boolean,
    isIncomplete: Boolean,
    completionEnabled: Boolean,
    isOnline: Boolean = true,
    onPlay: () -> Unit,
    onClickRow: () -> Unit,
    onToggleMultiSelect: () -> Unit,
    onEdit: () -> Unit,
    onShare: () -> Unit,
    onDelete: () -> Unit,
    onToggleCompleted: () -> Unit,
    onOpenArtist: (String) -> Unit,
    onOpenAlbum: (String, String) -> Unit
) {
    val t = row.track
    var menuOpen by remember { mutableStateOf(false) }
    val haptic = LocalHapticFeedback.current

    Box {
        Row(
            modifier = Modifier
                .height(38.dp)
                .background(
                    when {
                        isSelected -> FmsortColors.Selection
                        isFocused -> FmsortColors.Cyan.copy(alpha = 0.08f)
                        else -> FmsortColors.Bg
                    }
                )
                .drawBehind {
                    val y = size.height - 0.5f
                    drawLine(FmsortColors.RowBorder, Offset(0f, y), Offset(size.width, y), strokeWidth = 1f)
                }
                .then(if (isFocused) Modifier.border(1.5.dp, FmsortColors.Cyan) else Modifier)
                .then(if (isIncomplete) Modifier.alpha(0.55f) else Modifier)
                .combinedClickable(
                    onClick = onClickRow,
                    onLongClick = {
                        haptic.performHapticFeedback(HapticFeedbackType.LongPress)
                        menuOpen = true
                    },
                    onDoubleClick = onPlay
                ),
            verticalAlignment = Alignment.CenterVertically
        ) {
        cols.forEachIndexed { colIdx, col ->
            val padStart = if (colIdx == 0) (8 + row.depth * 14).dp else 8.dp
            when (col) {
                ColumnKey.TRACK_NO -> {
                    Text(
                        "${row.displayIndex}",
                        style = MonoTextStyle,
                        fontSize = 11.sp,
                        color = FmsortColors.Muted,
                        modifier = Modifier.width(colWidthDp(col)).padding(horizontal = 8.dp)
                    )
                }
                ColumnKey.TITLE -> {
                    Row(
                        modifier = Modifier.width(colWidthDp(col)).padding(start = padStart, end = 6.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(7.dp)
                    ) {
                        // Circular 20dp Play/Pause button
                        Box(
                            modifier = Modifier
                                .size(20.dp)
                                .clip(CircleShape)
                                .background(if (isPlaying) Color.White.copy(alpha = 0.22f) else Color.White.copy(alpha = 0.08f))
                                .border(1.dp, if (isPlaying) Color.White.copy(alpha = 0.45f) else Color.White.copy(alpha = 0.15f), CircleShape)
                                .clickable { onPlay() },
                            contentAlignment = Alignment.Center
                        ) {
                            if (isLoading) {
                                CircularProgressIndicator(modifier = Modifier.size(10.dp), strokeWidth = 1.5.dp, color = Color.White)
                            } else {
                                Icon(
                                    if (isPlaying) Icons.Rounded.Pause else Icons.Rounded.PlayArrow,
                                    contentDescription = "Play",
                                    tint = if (isCurrentTrack) Color.White else Color(0xFFD4D4D8),
                                    modifier = Modifier.size(12.dp)
                                )
                            }
                        }

                        CoverArt(
                            src = row.coverUrl,
                            seed = t.album.ifBlank { t.title },
                            size = 22.dp,
                            cornerRadius = 4.dp
                        )

                        Text(
                            t.title,
                            fontSize = 13.sp,
                            fontWeight = if (isCurrentTrack) FontWeight.SemiBold else FontWeight.Normal,
                            color = if (isCurrentTrack) Color.White else FmsortColors.Fg,
                            textDecoration = TextDecoration.Underline,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.weight(1f)
                        )
                    }
                }
                ColumnKey.ARTIST -> {
                    Text(
                        t.artist.ifBlank { "—" },
                        fontSize = 12.5.sp,
                        color = FmsortColors.Accent,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier
                            .width(colWidthDp(col))
                            .then(
                                if (t.artist.isNotBlank()) Modifier.clickable { onOpenArtist(t.artist) }
                                else Modifier
                            )
                            .padding(horizontal = 8.dp)
                    )
                }
                ColumnKey.ALBUM -> {
                    Text(
                        t.album.ifBlank { "—" },
                        fontSize = 12.5.sp,
                        color = FmsortColors.Muted,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier
                            .width(colWidthDp(col))
                            .then(
                                if (t.album.isNotBlank()) Modifier.clickable { onOpenAlbum(t.album, t.artist) }
                                else Modifier
                            )
                            .padding(horizontal = 8.dp)
                    )
                }
                ColumnKey.YEAR -> {
                    Text(if (t.year > 0) "${t.year}" else "—", style = MonoTextStyle, color = FmsortColors.Muted, maxLines = 1, softWrap = false, modifier = Modifier.width(colWidthDp(col)).padding(horizontal = 8.dp))
                }
                ColumnKey.FORMAT -> {
                    Text(t.format.ifBlank { "—" }, fontSize = 12.sp, color = FmsortColors.Muted, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.width(colWidthDp(col)).padding(horizontal = 8.dp))
                }
                ColumnKey.CAT -> {
                    Text(t.catalogNo.ifBlank { "—" }, style = MonoTextStyle, color = FmsortColors.Muted, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.width(colWidthDp(col)).padding(horizontal = 8.dp))
                }
                ColumnKey.BC -> {
                    Text(t.barcode.ifBlank { "—" }, style = MonoTextStyle, color = FmsortColors.Muted, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.width(colWidthDp(col)).padding(horizontal = 8.dp))
                }
                ColumnKey.MBID -> {
                    val disp = if (t.mbid.length > 8) "${t.mbid.take(8)}…" else t.mbid.ifBlank { "—" }
                    Text(disp, style = MonoTextStyle, color = FmsortColors.Muted, maxLines = 1, modifier = Modifier.width(colWidthDp(col)).padding(horizontal = 8.dp))
                }
                ColumnKey.ISRC -> {
                    Text(t.isrc.ifBlank { "—" }, style = MonoTextStyle, color = FmsortColors.Muted, maxLines = 1, modifier = Modifier.width(colWidthDp(col)).padding(horizontal = 8.dp))
                }
                ColumnKey.LEN -> {
                    Text(row.durationText, style = MonoTextStyle, color = FmsortColors.Muted, modifier = Modifier.width(colWidthDp(col)).padding(horizontal = 8.dp))
                }
                ColumnKey.BPM -> {
                    Text(if (t.bpm > 0) "${t.bpm}" else "—", style = MonoTextStyle, color = FmsortColors.Muted, modifier = Modifier.width(colWidthDp(col)).padding(horizontal = 8.dp))
                }
                ColumnKey.KEY -> {
                    Text(t.key.ifBlank { "—" }, style = MonoTextStyle, color = FmsortColors.Muted, modifier = Modifier.width(colWidthDp(col)).padding(horizontal = 8.dp))
                }
            }
        }
        }

        if (menuOpen) {
            DropdownMenu(expanded = menuOpen, onDismissRequest = { menuOpen = false }, modifier = Modifier.background(FmsortColors.Card)) {
                DropdownMenuItem(text = { Text("Play") }, onClick = { menuOpen = false; onPlay() })
                DropdownMenuItem(
                    text = { Text(if (isSelected) "Deselect" else "Select") },
                    onClick = { menuOpen = false; onToggleMultiSelect() }
                )
                DropdownMenuItem(text = { Text("Inspect / Edit") }, onClick = { menuOpen = false; onEdit() })
                if (isOnline) {
                    DropdownMenuItem(text = { Text("Share Links") }, onClick = { menuOpen = false; onShare() })
                }
                if (completionEnabled && t.album.isNotBlank()) {
                    DropdownMenuItem(text = { Text("Toggle Album Completed") }, onClick = { menuOpen = false; onToggleCompleted() })
                }
                DropdownMenuItem(text = { Text("Delete", color = FmsortColors.Red) }, onClick = { menuOpen = false; onDelete() })
            }
        }
    }
}

private fun buildTableRows(
    root: LibraryNode,
    filterText: String,
    sortConfig: com.fmsort.app.data.model.SortConfig?,
    collapsedSections: Set<String>,
    expandedArtistAlbums: Set<String>
): List<TableRowItem> {
    val q = filterText.trim().lowercase()
    val out = mutableListOf<TableRowItem>()

    fun trackMatches(t: Track): Boolean {
        if (q.isBlank()) return true
        return t.title.lowercase().contains(q) ||
            t.artist.lowercase().contains(q) ||
            t.album.lowercase().contains(q) ||
            t.catalogNo.lowercase().contains(q) ||
            t.barcode.lowercase().contains(q) ||
            t.mbid.lowercase().contains(q) ||
            t.isrc.lowercase().contains(q) ||
            t.format.lowercase().contains(q)
    }

    fun nodeMatches(n: LibraryNode): Boolean {
        if (q.isBlank()) return true
        if (n.name.lowercase().contains(q) || n.type.lowercase().contains(q)) return true
        if (n.tracks.any(::trackMatches)) return true
        return n.children.any(::nodeMatches)
    }

    fun sortTracks(list: List<Track>): List<Track> {
        val s = sortConfig ?: return list.sortedWith(compareBy<Track> { it.sortOrder }.thenBy { it.id })
        val mult = if (s.direction == SortDirection.ASC) 1 else -1
        return list.sortedWith { a, b ->
            val cmp = when (s.key) {
                ColumnKey.TRACK_NO -> a.sortOrder.compareTo(b.sortOrder)
                ColumnKey.TITLE -> a.title.compareTo(b.title, ignoreCase = true)
                ColumnKey.ARTIST -> a.artist.compareTo(b.artist, ignoreCase = true)
                ColumnKey.ALBUM -> a.album.compareTo(b.album, ignoreCase = true)
                ColumnKey.YEAR -> a.year.compareTo(b.year)
                ColumnKey.FORMAT -> a.format.compareTo(b.format, ignoreCase = true)
                ColumnKey.CAT -> a.catalogNo.compareTo(b.catalogNo, ignoreCase = true)
                ColumnKey.BC -> a.barcode.compareTo(b.barcode, ignoreCase = true)
                ColumnKey.MBID -> a.mbid.compareTo(b.mbid, ignoreCase = true)
                ColumnKey.ISRC -> a.isrc.compareTo(b.isrc, ignoreCase = true)
                ColumnKey.LEN -> a.length.compareTo(b.length)
                ColumnKey.BPM -> a.bpm.compareTo(b.bpm)
                ColumnKey.KEY -> a.key.compareTo(b.key, ignoreCase = true)
            }
            cmp * mult
        }
    }

    val nodeCoverCache = HashMap<String, String?>()
    val canonicalKeyCache = HashMap<String, String>()
    fun cachedNodeCover(n: LibraryNode): String? =
        nodeCoverCache.getOrPut(n.id) { LibraryUtils.resolveNodeCover(n) }
    fun cachedCanonicalKey(artist: String, album: String): String {
        if (album.isBlank()) return ""
        val raw = "$artist\u0000$album"
        return canonicalKeyCache.getOrPut(raw) { LibraryUtils.getCanonicalAlbumKey(artist, album) }
    }

    fun walk(n: LibraryNode, depth: Int) {
        val directMatch = q.isNotBlank() && (n.name.lowercase().contains(q) || n.type.lowercase().contains(q))
        val tracks = if (q.isBlank() || directMatch) n.tracks else n.tracks.filter(::trackMatches)
        val parentCover = cachedNodeCover(n)
        sortTracks(tracks).forEachIndexed { idx, t ->
            out.add(
                TableRowItem.TrackRow(
                    track = t,
                    parentNode = n,
                    depth = depth,
                    displayIndex = idx + 1,
                    coverUrl = t.coverUrl?.takeIf { it.isNotBlank() } ?: parentCover,
                    durationText = LibraryUtils.fmtDuration(t.length),
                    canonicalAlbumKey = cachedCanonicalKey(t.artist, t.album)
                )
            )
        }
        val children = if (q.isBlank()) n.children else n.children.filter(::nodeMatches)
        for (child in children) {
            val childTracks = LibraryUtils.flattenTracks(child)
            val hasSub = child.children.isNotEmpty() || childTracks.isNotEmpty()
            val collapsed = when {
                q.isNotBlank() -> false
                !hasSub -> true
                child.type == "Album" -> !expandedArtistAlbums.contains(child.id)
                else -> collapsedSections.contains(child.id)
            }
            val firstTrack = childTracks.firstOrNull()
            val isAlbum = child.type == "Album"
            val artistDisplay = when (child.type) {
                "Album" -> firstTrack?.artist ?: "—"
                "Artist" -> child.name
                else -> "—"
            }
            val albumDisplay = when (child.type) {
                "Album" -> child.name
                "Artist" -> if (child.children.isNotEmpty()) "${child.children.size} ${if (child.children.size == 1) "release" else "releases"}" else "—"
                else -> "—"
            }
            val yearDisplay = if (isAlbum && (firstTrack?.year ?: 0) > 0) firstTrack!!.year.toString() else "—"
            val formatDisplay = if (isAlbum) (firstTrack?.format?.ifBlank { "Album" } ?: "Album") else child.type
            val isrcDisplay = if (isAlbum && childTracks.isNotEmpty()) {
                val withIsrc = childTracks.count { it.isrc.isNotBlank() && it.isrc != "—" }
                "$withIsrc/${childTracks.size}"
            } else "—"
            val totalLen = childTracks.sumOf { it.length }
            val lenDisplay = if (totalLen > 0) LibraryUtils.fmtDuration(totalLen) else if (child.children.isNotEmpty()) "${child.children.size} items" else "—"
            out.add(
                TableRowItem.ContainerRow(
                    node = child,
                    depth = depth,
                    hasSubItems = hasSub,
                    isCollapsed = collapsed,
                    childTracks = childTracks,
                    coverUrl = cachedNodeCover(child),
                    artistDisplay = artistDisplay,
                    albumDisplay = albumDisplay,
                    yearDisplay = yearDisplay,
                    formatDisplay = formatDisplay,
                    isrcDisplay = isrcDisplay,
                    lenDisplay = lenDisplay,
                    canonicalAlbumKey = if (isAlbum) cachedCanonicalKey(artistDisplay, child.name) else ""
                )
            )
            if (hasSub && !collapsed) {
                walk(child, depth + 1)
            }
        }
    }

    walk(root, 0)
    return out
}

@Composable
private fun EmptyContainerState(
    activeNode: LibraryNode,
    filterText: String,
    isOnline: Boolean = true,
    onSyncRecentlyPlayed: () -> Unit,
    onOpenNewContainer: () -> Unit,
    onOpenHybridSearch: () -> Unit,
    onOpenNewTrack: () -> Unit
) {
    Column(
        modifier = Modifier.fillMaxWidth().padding(40.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(10.dp)
    ) {
        if (filterText.isNotBlank()) {
            Text("No results for \"$filterText\"", fontWeight = FontWeight.SemiBold, color = FmsortColors.Fg)
        } else if (activeNode.id == SystemConstants.SYSTEM_RECENTLY_PLAYED_ID) {
            Text("No Recently Played Tracks", fontWeight = FontWeight.SemiBold, color = FmsortColors.Fg)
            Text(
                if (isOnline) "Link your Deezer ARL in Settings and sync your listening history."
                else "Connect to the internet to link Deezer and sync history.",
                fontSize = 12.sp,
                color = FmsortColors.Muted
            )
            if (isOnline) {
                HeroPillButton("Sync Deezer History Now", Icons.Rounded.Refresh, onClick = onSyncRecentlyPlayed)
            }
        } else if (activeNode.type == "Folder") {
            Text("${activeNode.name} is empty", fontWeight = FontWeight.SemiBold, color = FmsortColors.Fg)
            HeroPillButton("New Crate / Folder", Icons.Rounded.Add, onClick = onOpenNewContainer)
        } else {
            Text("[${activeNode.type}] ${activeNode.name} is empty", fontWeight = FontWeight.SemiBold, color = FmsortColors.Fg)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (isOnline) {
                    HeroPillButton("Import Releases", Icons.Rounded.AutoAwesome, onClick = onOpenHybridSearch)
                }
                HeroPillButton("Add Track", Icons.Rounded.Add, onClick = onOpenNewTrack)
            }
        }
    }
}

@Composable
private fun ArtistProfileScreen(
    ui: MainUiState,
    onBack: () -> Unit,
    onFetchReleaseDetails: suspend (SearchSource, String) -> ReleaseDetail?,
    onPlayTrack: (com.fmsort.app.data.model.UnifiedTrackSummary) -> Unit,
    onImportAlbum: (SearchSource, String) -> Unit
) {
    val profile = ui.artistProfile
    val details = ui.discoverArtist
    val scope = rememberCoroutineScope()
    var expandedAlbumIds by remember(profile?.name) { mutableStateOf(setOf<String>()) }
    val loadedDetails = remember(profile?.name) { mutableStateMapOf<String, ReleaseDetail>() }
    var loadingAlbumId by remember(profile?.name) { mutableStateOf<String?>(null) }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(14.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp)
    ) {
        item {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                CoverArt(src = profile?.picture ?: details?.picture, seed = profile?.name.orEmpty(), size = 68.dp, isCircle = true)
                Column(modifier = Modifier.weight(1f)) {
                    Text(profile?.name.orEmpty(), fontSize = 19.sp, fontWeight = FontWeight.Bold)
                    profile?.description?.let { Text(it, fontSize = 12.sp, color = FmsortColors.Blue) }
                    val stats = buildList {
                        profile?.fanCount?.let { add("${it / 1000}K fans") }
                        profile?.albumCount?.let { add("$it releases") }
                    }
                    if (stats.isNotEmpty()) Text(stats.joinToString(" · "), fontSize = 11.5.sp, color = FmsortColors.Muted)
                }
                TextButton(onClick = onBack) { Text("Back", color = FmsortColors.Muted) }
            }
        }
        if (ui.isDiscoverLoading) {
            item { CircularProgressIndicator(color = FmsortColors.Fg) }
        }
        profile?.bio?.let { bio ->
            item {
                Text(
                    bio,
                    fontSize = 12.5.sp,
                    color = FmsortColors.Muted,
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(8.dp))
                        .background(FmsortColors.Card)
                        .border(1.dp, FmsortColors.Border, RoundedCornerShape(8.dp))
                        .padding(12.dp)
                )
            }
        }
        if (details != null && details.topTracks.isNotEmpty()) {
            item { Text("Top Tracks", fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold) }
            items(details.topTracks.take(10), key = { "top_${it.id}" }) { tr ->
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(6.dp))
                        .background(FmsortColors.Card)
                        .clickable { onPlayTrack(tr) }
                        .padding(8.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    CoverArt(src = tr.cover, seed = tr.album, size = 32.dp)
                    Spacer(Modifier.width(10.dp))
                    Column(modifier = Modifier.weight(1f)) {
                        Text(tr.title, fontWeight = FontWeight.Medium, fontSize = 12.5.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Text(tr.album, fontSize = 11.sp, color = FmsortColors.Muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                    Text(LibraryUtils.fmtDuration(tr.duration), style = MonoTextStyle, color = FmsortColors.Muted)
                }
            }
        }
        if (details != null && details.albums.isNotEmpty()) {
            item { Text("Discography (${details.albums.size})", fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold) }
            items(details.albums, key = { "alb_${it.id}" }) { alb ->
                val isExpanded = expandedAlbumIds.contains(alb.id)
                val detail = loadedDetails[alb.id]
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(6.dp))
                        .background(FmsortColors.Card)
                        .border(1.dp, FmsortColors.Border, RoundedCornerShape(6.dp))
                ) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable {
                                if (isExpanded) {
                                    expandedAlbumIds = expandedAlbumIds - alb.id
                                } else {
                                    expandedAlbumIds = expandedAlbumIds + alb.id
                                    if (detail == null) {
                                        loadingAlbumId = alb.id
                                        scope.launch {
                                            val fetched = runCatching { onFetchReleaseDetails(alb.source, alb.id) }.getOrNull()
                                            if (fetched != null) loadedDetails[alb.id] = fetched
                                            loadingAlbumId = null
                                        }
                                    }
                                }
                            }
                            .padding(8.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Icon(
                            if (isExpanded) Icons.Rounded.ExpandMore else Icons.Rounded.ChevronRight,
                            contentDescription = null,
                            tint = FmsortColors.Muted,
                            modifier = Modifier.size(16.dp)
                        )
                        Spacer(Modifier.width(6.dp))
                        CoverArt(src = alb.thumb, seed = alb.title, size = 36.dp)
                        Spacer(Modifier.width(10.dp))
                        Column(modifier = Modifier.weight(1f)) {
                            Text(alb.title, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Text("${alb.format} · ${if (alb.year > 0) alb.year else "—"} · ${alb.trackCount} tracks", fontSize = 11.sp, color = FmsortColors.Muted)
                        }
                        IconButton(onClick = { onImportAlbum(alb.source, alb.id) }) {
                            Icon(Icons.Rounded.Add, contentDescription = "Import", tint = FmsortColors.Fg)
                        }
                    }

                    if (isExpanded) {
                        HorizontalDivider(color = FmsortColors.Border)
                        when {
                            loadingAlbumId == alb.id -> {
                                Row(
                                    modifier = Modifier.fillMaxWidth().padding(10.dp),
                                    horizontalArrangement = Arrangement.Center
                                ) {
                                    CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp, color = FmsortColors.Fg)
                                }
                            }
                            detail != null && detail.tracks.isNotEmpty() -> {
                                detail.tracks.forEachIndexed { idx, t ->
                                    Row(
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .clickable {
                                                onPlayTrack(
                                                    com.fmsort.app.data.model.UnifiedTrackSummary(
                                                        source = alb.source,
                                                        id = "${alb.id}_$idx",
                                                        title = t.title,
                                                        artist = t.artist.ifBlank { profile?.name.orEmpty() },
                                                        album = alb.title,
                                                        duration = t.length,
                                                        preview = t.preview,
                                                        cover = t.coverUrl.ifBlank { alb.thumb }
                                                    )
                                                )
                                            }
                                            .padding(horizontal = 12.dp, vertical = 7.dp),
                                        verticalAlignment = Alignment.CenterVertically
                                    ) {
                                        Text("${idx + 1}", style = MonoTextStyle, fontSize = 11.sp, color = FmsortColors.MutedDim, modifier = Modifier.width(24.dp))
                                        Text(t.title, fontSize = 12.sp, color = FmsortColors.Fg, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                                        Text(LibraryUtils.fmtDuration(t.length), style = MonoTextStyle, fontSize = 11.sp, color = FmsortColors.Muted)
                                    }
                                }
                            }
                            else -> {
                                Text("No tracklist preview available", fontSize = 11.5.sp, color = FmsortColors.Muted, modifier = Modifier.padding(10.dp))
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun DiscoverScreen(
    vm: MainViewModel,
    ui: MainUiState,
    onOpenArtist: (String, String) -> Unit,
    onImportRelease: (com.fmsort.app.data.model.SearchSource, String) -> Unit
) {
    var query by remember { mutableStateOf("") }
    Column(modifier = Modifier.fillMaxSize().padding(12.dp)) {
        OutlinedTextField(
            value = query,
            onValueChange = { query = it },
            placeholder = { Text("Discover unindexed artists, albums, tracks...", fontSize = 12.5.sp) },
            singleLine = true,
            modifier = Modifier.fillMaxWidth(),
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
            keyboardActions = KeyboardActions(onSearch = { vm.runHybridSearch(query) }),
            trailingIcon = {
                IconButton(onClick = { vm.runHybridSearch(query) }) {
                    Icon(Icons.Rounded.Search, contentDescription = "Search", tint = FmsortColors.Fg)
                }
            },
            colors = OutlinedTextFieldDefaults.colors(
                focusedBorderColor = FmsortColors.Border,
                unfocusedBorderColor = FmsortColors.Border
            )
        )
        Spacer(Modifier.height(10.dp))
        LazyColumn(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            if (ui.searchState.artists.isNotEmpty()) {
                item { Text("Artists", fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold, color = FmsortColors.Muted) }
                items(ui.searchState.artists, key = { "d_art_${it.source}_${it.id}" }) { art ->
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(6.dp))
                            .background(FmsortColors.Card)
                            .clickable {
                                if (art.source == com.fmsort.app.data.model.SearchSource.DEEZER) onOpenArtist(art.id, art.name)
                                else vm.openArtistProfile(art.name)
                            }
                            .padding(8.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        CoverArt(src = art.thumb, seed = art.name, size = 34.dp, isCircle = true)
                        Spacer(Modifier.width(10.dp))
                        Text(art.name, fontWeight = FontWeight.Medium, modifier = Modifier.weight(1f))
                        Text("Explore →", fontSize = 11.5.sp, color = FmsortColors.Blue)
                    }
                }
            }
            if (ui.searchState.tracks.isNotEmpty()) {
                item { Text("Tracks", fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold, color = FmsortColors.Muted) }
                items(ui.searchState.tracks, key = { "d_tr_${it.id}" }) { tr ->
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(6.dp))
                            .background(FmsortColors.Card)
                            .clickable {
                                vm.playback.playDirectPreview(tr.id, tr.title, tr.artist, tr.album, tr.cover, tr.preview, tr.duration)
                            }
                            .padding(8.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        CoverArt(src = tr.cover, seed = tr.album, size = 34.dp)
                        Spacer(Modifier.width(10.dp))
                        Column(modifier = Modifier.weight(1f)) {
                            Text(tr.title, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Text("${tr.artist} · ${tr.album}", fontSize = 11.sp, color = FmsortColors.Muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                        Icon(Icons.Rounded.PlayArrow, contentDescription = "Play", tint = FmsortColors.Fg)
                    }
                }
            }
            if (ui.searchState.albums.isNotEmpty()) {
                item { Text("Albums", fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold, color = FmsortColors.Muted) }
                items(ui.searchState.albums, key = { "d_alb_${it.id}" }) { alb ->
                    val first = alb.versions.first()
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(6.dp))
                            .background(FmsortColors.Card)
                            .padding(8.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        CoverArt(src = alb.thumb, seed = alb.title, size = 36.dp)
                        Spacer(Modifier.width(10.dp))
                        Column(modifier = Modifier.weight(1f)) {
                            Text(alb.title, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Text("${alb.artist} · ${first.badgeLabel}", fontSize = 11.sp, color = FmsortColors.Muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                        IconButton(onClick = { onImportRelease(first.source, first.id) }) {
                            Icon(Icons.Rounded.Add, contentDescription = "Import", tint = FmsortColors.Fg)
                        }
                    }
                }
            }
        }
    }
}
