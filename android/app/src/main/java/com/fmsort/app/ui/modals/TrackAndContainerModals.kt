package com.fmsort.app.ui.modals

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.focusable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.ContentCopy
import androidx.compose.material.icons.rounded.Delete
import androidx.compose.material.icons.rounded.Download
import androidx.compose.material.icons.rounded.Folder
import androidx.compose.material.icons.rounded.Link
import androidx.compose.material.icons.rounded.OpenInNew
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material.icons.rounded.Share
import androidx.compose.material.icons.rounded.Upload
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Switch
import androidx.compose.material3.Tab
import androidx.compose.material3.TabRow
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.fmsort.app.data.model.AppCustomSettings
import com.fmsort.app.data.model.DeezerSession
import com.fmsort.app.data.model.HardwareModifierTracker
import com.fmsort.app.data.model.KeyAction
import com.fmsort.app.data.model.KeyBinding
import com.fmsort.app.data.model.KeyCategory
import com.fmsort.app.data.model.KeyModifier
import com.fmsort.app.data.model.LibraryNode
import com.fmsort.app.data.model.LibraryUtils
import com.fmsort.app.data.model.ResolvedShareLinks
import com.fmsort.app.data.model.SystemConstants
import com.fmsort.app.data.model.Track
import com.fmsort.app.ui.theme.FmsortColors
import com.fmsort.app.ui.theme.MonoTextStyle

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TrackEditSheet(
    track: Track,
    onDismiss: () -> Unit,
    onSave: (Track) -> Unit,
    onPlay: (Track) -> Unit,
    onShare: (Track) -> Unit,
    onDelete: (Long) -> Unit
) {
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    var title by remember(track.id) { mutableStateOf(track.title) }
    var artist by remember(track.id) { mutableStateOf(track.artist) }
    var album by remember(track.id) { mutableStateOf(track.album) }
    var year by remember(track.id) { mutableStateOf(if (track.year > 0) track.year.toString() else "") }
    var format by remember(track.id) { mutableStateOf(track.format) }
    var catNo by remember(track.id) { mutableStateOf(track.catalogNo) }
    var barcode by remember(track.id) { mutableStateOf(track.barcode) }
    var mbid by remember(track.id) { mutableStateOf(track.mbid) }
    var isrc by remember(track.id) { mutableStateOf(track.isrc) }
    var length by remember(track.id) { mutableStateOf(if (track.length > 0) track.length.toString() else "") }
    var bpm by remember(track.id) { mutableStateOf(if (track.bpm > 0) track.bpm.toString() else "") }
    var key by remember(track.id) { mutableStateOf(track.key) }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        containerColor = FmsortColors.Panel,
        contentColor = FmsortColors.Fg
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .fillMaxHeight(0.88f)
                .padding(horizontal = 16.dp)
                .verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text("Track Inspector", fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
                Row {
                    IconButton(onClick = { onPlay(track) }) {
                        Icon(Icons.Rounded.PlayArrow, contentDescription = "Play", tint = FmsortColors.Purple)
                    }
                    IconButton(onClick = { onShare(track) }) {
                        Icon(Icons.Rounded.Share, contentDescription = "Share Links", tint = FmsortColors.Cyan)
                    }
                    IconButton(onClick = { onDelete(track.id); onDismiss() }) {
                        Icon(Icons.Rounded.Delete, contentDescription = "Delete", tint = FmsortColors.Red)
                    }
                }
            }

            FmsortField("Title", title) { title = it }
            FmsortField("Artist", artist) { artist = it }
            FmsortField("Album", album) { album = it }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Box(Modifier.weight(1f)) { FmsortField("Year", year) { year = it } }
                Box(Modifier.weight(1f)) { FmsortField("Format", format) { format = it } }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Box(Modifier.weight(1f)) { FmsortField("Cat#", catNo) { catNo = it } }
                Box(Modifier.weight(1f)) { FmsortField("Barcode", barcode) { barcode = it } }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Box(Modifier.weight(1f)) { FmsortField("Length (sec)", length) { length = it } }
                Box(Modifier.weight(1f)) { FmsortField("BPM", bpm) { bpm = it } }
                Box(Modifier.weight(1f)) { FmsortField("Key", key) { key = it } }
            }
            FmsortField("ISRC", isrc) { isrc = it }
            FmsortField("MBID / Source ID", mbid) { mbid = it }

            Button(
                onClick = {
                    onSave(
                        track.copy(
                            title = title.trim().ifBlank { track.title },
                            artist = artist.trim(),
                            album = album.trim(),
                            year = year.toIntOrNull() ?: 0,
                            format = format.trim(),
                            catalogNo = catNo.trim(),
                            barcode = barcode.trim(),
                            mbid = mbid.trim(),
                            isrc = isrc.trim(),
                            length = length.toIntOrNull() ?: 0,
                            bpm = bpm.toIntOrNull() ?: 0,
                            key = key.trim()
                        )
                    )
                    onDismiss()
                },
                modifier = Modifier.fillMaxWidth(),
                colors = ButtonDefaults.buttonColors(containerColor = FmsortColors.Fg, contentColor = FmsortColors.Bg)
            ) {
                Text("Save Changes", fontWeight = FontWeight.SemiBold)
            }
            Spacer(Modifier.height(18.dp))
        }
    }
}

@Composable
fun ContainerEditDialog(
    titleLabel: String,
    initialName: String = "",
    initialCategory: String = "",
    existingCategories: List<String>,
    onDismiss: () -> Unit,
    onConfirm: (name: String, category: String?) -> Unit
) {
    var name by remember { mutableStateOf(initialName) }
    var category by remember { mutableStateOf(initialCategory) }

    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = FmsortColors.Panel,
        titleContentColor = FmsortColors.Fg,
        textContentColor = FmsortColors.Fg,
        title = { Text(titleLabel, fontSize = 16.sp, fontWeight = FontWeight.SemiBold) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                FmsortField("Name", name) { name = it }

                FmsortField("Category (optional — lifts to root)", category) { category = it }
                if (existingCategories.isNotEmpty()) {
                    Row(
                        modifier = Modifier.horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        existingCategories.forEach { c ->
                            FilterChip(
                                selected = category == c,
                                onClick = { category = if (category == c) "" else c },
                                label = { Text(c, fontSize = 11.sp) }
                            )
                        }
                    }
                }
            }
        },
        confirmButton = {
            Button(
                enabled = name.isNotBlank(),
                onClick = { onConfirm(name.trim(), category.trim().ifBlank { null }); onDismiss() },
                colors = ButtonDefaults.buttonColors(containerColor = FmsortColors.Fg, contentColor = FmsortColors.Bg)
            ) {
                Text("Save")
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("Cancel", color = FmsortColors.Muted) }
        }
    )
}

@Composable
fun NewTrackDialog(
    defaultAlbum: String = "",
    defaultArtist: String = "",
    onDismiss: () -> Unit,
    onCreate: (title: String, artist: String, album: String, year: Int, format: String, cat: String, bc: String, isrc: String, len: Int, bpm: Int, key: String) -> Unit
) {
    var title by remember { mutableStateOf("") }
    var artist by remember { mutableStateOf(defaultArtist) }
    var album by remember { mutableStateOf(defaultAlbum) }
    var year by remember { mutableStateOf("") }
    var format by remember { mutableStateOf("Digital") }
    var bpm by remember { mutableStateOf("") }
    var key by remember { mutableStateOf("") }
    var isrc by remember { mutableStateOf("") }

    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = FmsortColors.Panel,
        title = { Text("Add Manual Track", fontSize = 16.sp, fontWeight = FontWeight.SemiBold, color = FmsortColors.Fg) },
        text = {
            Column(
                modifier = Modifier.verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                FmsortField("Title *", title) { title = it }
                FmsortField("Artist", artist) { artist = it }
                FmsortField("Album", album) { album = it }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Box(Modifier.weight(1f)) { FmsortField("Year", year) { year = it } }
                    Box(Modifier.weight(1f)) { FmsortField("Format", format) { format = it } }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Box(Modifier.weight(1f)) { FmsortField("BPM", bpm) { bpm = it } }
                    Box(Modifier.weight(1f)) { FmsortField("Key", key) { key = it } }
                }
                FmsortField("ISRC", isrc) { isrc = it }
            }
        },
        confirmButton = {
            Button(
                enabled = title.isNotBlank(),
                onClick = {
                    onCreate(
                        title.trim(),
                        artist.trim(),
                        album.trim(),
                        year.toIntOrNull() ?: 0,
                        format.trim(),
                        "",
                        "",
                        isrc.trim(),
                        0,
                        bpm.toIntOrNull() ?: 0,
                        key.trim()
                    )
                    onDismiss()
                },
                colors = ButtonDefaults.buttonColors(containerColor = FmsortColors.Fg, contentColor = FmsortColors.Bg)
            ) { Text("Add Track") }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("Cancel", color = FmsortColors.Muted) }
        }
    )
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun MoveTracksSheet(
    allNodes: List<LibraryNode>,
    onDismiss: () -> Unit,
    onSelectTarget: (String) -> Unit
) {
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val targets = remember(allNodes) {
        LibraryUtils.getAllNodes(allNodes).filterNot { SystemConstants.isSystemNode(it.id) }
    }
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        containerColor = FmsortColors.Panel,
        contentColor = FmsortColors.Fg
    ) {
        Column(modifier = Modifier.padding(16.dp)) {
            Text("Move Tracks To Crate", fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
            Spacer(Modifier.height(10.dp))
            LazyColumn(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                items(targets, key = { it.id }) { n ->
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(8.dp))
                            .background(FmsortColors.Card)
                            .border(1.dp, FmsortColors.Border, RoundedCornerShape(8.dp))
                            .clickable { onSelectTarget(n.id); onDismiss() }
                            .padding(12.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Icon(Icons.Rounded.Folder, contentDescription = null, tint = FmsortColors.Cyan, modifier = Modifier.size(18.dp))
                        Spacer(Modifier.width(10.dp))
                        Column(modifier = Modifier.weight(1f)) {
                            Text(n.name, fontWeight = FontWeight.Medium)
                            Text(listOfNotNull(n.type, n.category).joinToString(" · "), fontSize = 11.sp, color = FmsortColors.Muted)
                        }
                    }
                }
            }
            Spacer(Modifier.height(20.dp))
        }
    }
}

@Composable
fun CommandPaletteDialog(
    allNodes: List<LibraryNode>,
    isDeezerLinked: Boolean = false,
    isOnline: Boolean = true,
    onDismiss: () -> Unit,
    onSelectNode: (String) -> Unit,
    onOpenDiscover: () -> Unit,
    onOpenSearch: () -> Unit,
    onOpenSettings: () -> Unit
) {
    var query by remember { mutableStateOf("") }
    val nodes = remember(allNodes, query, isDeezerLinked) {
        val flat = LibraryUtils.getAllNodes(allNodes)
            .filter { isDeezerLinked || it.id != SystemConstants.SYSTEM_RECENTLY_PLAYED_ID }
        if (query.isBlank()) flat else flat.filter {
            it.name.contains(query, ignoreCase = true) ||
                it.type.contains(query, ignoreCase = true) ||
                (it.category?.contains(query, ignoreCase = true) == true)
        }
    }

    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = FmsortColors.Panel,
        title = {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Icon(Icons.Rounded.Search, contentDescription = null, tint = FmsortColors.Purple)
                Text("Quick Jump (⌘K)", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = FmsortColors.Fg)
            }
        },
        text = {
            Column(modifier = Modifier.heightIn(max = 300.dp)) {
                OutlinedTextField(
                    value = query,
                    onValueChange = { query = it },
                    placeholder = { Text("Jump to crate, artist, album, or action...", fontSize = 12.5.sp) },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                    colors = OutlinedTextFieldDefaults.colors(
                        focusedBorderColor = FmsortColors.Purple,
                        unfocusedBorderColor = FmsortColors.Border
                    )
                )
                Spacer(Modifier.height(8.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    if (isOnline) {
                        FilterChip(selected = false, onClick = { onDismiss(); onOpenSearch() }, label = { Text("+ Import", fontSize = 11.sp) })
                        FilterChip(selected = false, onClick = { onDismiss(); onOpenDiscover() }, label = { Text("Discover", fontSize = 11.sp) })
                    }
                    FilterChip(selected = false, onClick = { onDismiss(); onOpenSettings() }, label = { Text("Settings", fontSize = 11.sp) })
                }
                Spacer(Modifier.height(6.dp))
                LazyColumn(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    items(nodes.take(30), key = { it.id }) { node ->
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(6.dp))
                                .clickable { onSelectNode(node.id); onDismiss() }
                                .padding(horizontal = 8.dp, vertical = 8.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween
                        ) {
                            Text(node.name, color = FmsortColors.Fg, fontSize = 13.sp, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                            Text(node.type, color = FmsortColors.Muted, fontSize = 11.sp)
                        }
                    }
                }
            }
        },
        confirmButton = {}
    )
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ShareLinksSheet(
    title: String,
    subtitle: String,
    links: ResolvedShareLinks?,
    isLoading: Boolean,
    onDismiss: () -> Unit
) {
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val context = LocalContext.current
    val clipboard = LocalClipboardManager.current

    val entries = remember(links) {
        if (links == null) emptyList() else listOfNotNull(
            links.universal?.let { "Universal (Songlink)" to it },
            links.deezer?.let { "Deezer" to it },
            links.spotify?.let { "Spotify" to it },
            links.apple?.let { "Apple Music" to it },
            links.ytmusic?.let { "YouTube Music" to it },
            links.youtube?.let { "YouTube" to it },
            links.tidal?.let { "Tidal" to it },
            links.discogs?.let { "Discogs" to it },
            links.musicbrainz?.let { "MusicBrainz" to it }
        )
    }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        containerColor = FmsortColors.Panel,
        contentColor = FmsortColors.Fg
    ) {
        Column(modifier = Modifier.padding(16.dp)) {
            Text(title, fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
            if (subtitle.isNotBlank()) Text(subtitle, fontSize = 12.sp, color = FmsortColors.Muted)
            Spacer(Modifier.height(12.dp))
            if (isLoading) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    CircularProgressIndicator(modifier = Modifier.size(18.dp), strokeWidth = 2.dp, color = FmsortColors.Cyan)
                    Text("Resolving platform links via Odesli & Deezer...", fontSize = 12.5.sp, color = FmsortColors.Muted)
                }
            } else {
                entries.forEach { (label, url) ->
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(vertical = 4.dp)
                            .clip(RoundedCornerShape(8.dp))
                            .background(FmsortColors.Card)
                            .border(1.dp, FmsortColors.Border, RoundedCornerShape(8.dp))
                            .padding(horizontal = 10.dp, vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Icon(Icons.Rounded.Link, contentDescription = null, tint = FmsortColors.Cyan, modifier = Modifier.size(16.dp))
                        Spacer(Modifier.width(8.dp))
                        Column(modifier = Modifier.weight(1f)) {
                            Text(label, fontSize = 13.sp, fontWeight = FontWeight.Medium)
                            Text(url, fontSize = 10.5.sp, color = FmsortColors.Muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                        IconButton(onClick = { clipboard.setText(AnnotatedString(url)) }) {
                            Icon(Icons.Rounded.ContentCopy, contentDescription = "Copy", tint = FmsortColors.Muted, modifier = Modifier.size(16.dp))
                        }
                        IconButton(onClick = {
                            runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) }
                        }) {
                            Icon(Icons.Rounded.OpenInNew, contentDescription = "Open", tint = FmsortColors.Fg, modifier = Modifier.size(16.dp))
                        }
                    }
                }
            }
            Spacer(Modifier.height(20.dp))
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SettingsSheet(
    settings: AppCustomSettings,
    keybinds: Map<String, KeyBinding>,
    deezerSession: DeezerSession?,
    discogsToken: String,
    isBusy: Boolean,
    isOnline: Boolean = true,
    onDismiss: () -> Unit,
    onUpdateSettings: ((AppCustomSettings) -> AppCustomSettings) -> Unit,
    onUpdateKeybind: (String, KeyBinding) -> Unit,
    onResetKeybinds: () -> Unit,
    onLinkArl: (String, (Result<DeezerSession>) -> Unit) -> Unit,
    onUnlinkDeezer: () -> Unit,
    onSyncRecentlyPlayed: () -> Unit,
    onSaveDiscogsToken: (String) -> Unit,
    onExportBackup: () -> Unit,
    onImportBackup: () -> Unit
) {
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    var tabIdx by remember { mutableIntStateOf(0) }
    var arlInput by remember { mutableStateOf("") }
    var arlError by remember { mutableStateOf<String?>(null) }
    var dgTokenInput by remember(discogsToken) { mutableStateOf(discogsToken) }
    var capturingAction by remember { mutableStateOf<KeyAction?>(null) }
    val captureTracker = remember { HardwareModifierTracker() }
    val captureRequester = remember { FocusRequester() }
    var heldModHint by remember { mutableStateOf("Waiting for key...") }

    LaunchedEffect(capturingAction, tabIdx) {
        if (tabIdx == 2 && capturingAction != null) {
            heldModHint = "Hold Fn / Sym / Alt / Ctrl (optional) + press key"
            runCatching { captureRequester.requestFocus() }
        }
    }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        containerColor = FmsortColors.Panel,
        contentColor = FmsortColors.Fg
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .fillMaxHeight(0.88f)
                .padding(horizontal = 16.dp)
        ) {
            Text("Settings & Preferences", fontSize = 16.sp, fontWeight = FontWeight.SemiBold)

            TabRow(
                selectedTabIndex = tabIdx,
                containerColor = FmsortColors.Panel,
                contentColor = FmsortColors.Fg
            ) {
                Tab(selected = tabIdx == 0, onClick = { tabIdx = 0 }, text = { Text("General", fontSize = 12.5.sp) })
                Tab(selected = tabIdx == 1, onClick = { tabIdx = 1 }, text = { Text("Backup", fontSize = 12.5.sp) })
                Tab(selected = tabIdx == 2, onClick = { tabIdx = 2 }, text = { Text("Keybinds", fontSize = 12.5.sp) })
            }

            Spacer(Modifier.height(12.dp))

            Column(
                modifier = Modifier
                    .weight(1f)
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                when (tabIdx) {
                    0 -> {
                        if (isOnline) {
                            // Deezer ARL card
                            Column(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clip(RoundedCornerShape(10.dp))
                                    .background(FmsortColors.Card)
                                    .border(1.dp, FmsortColors.Border, RoundedCornerShape(10.dp))
                                    .padding(12.dp),
                                verticalArrangement = Arrangement.spacedBy(8.dp)
                            ) {
                                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween, modifier = Modifier.fillMaxWidth()) {
                                    Text("Deezer Subscriber (ARL)", fontWeight = FontWeight.SemiBold)
                                    Text(
                                        if (deezerSession?.isLinked == true) "${deezerSession.user?.name} (${deezerSession.user?.subscriptionType})" else "Preview Only",
                                        fontSize = 11.sp,
                                        color = if (deezerSession?.isLinked == true) FmsortColors.Green else FmsortColors.Muted
                                    )
                                }
                                if (deezerSession?.isLinked == true) {
                                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                        Button(
                                            onClick = onSyncRecentlyPlayed,
                                            enabled = !isBusy,
                                            colors = ButtonDefaults.buttonColors(containerColor = FmsortColors.Cyan, contentColor = FmsortColors.Bg)
                                        ) {
                                            Icon(Icons.Rounded.Refresh, contentDescription = null, modifier = Modifier.size(16.dp))
                                            Spacer(Modifier.width(6.dp))
                                            Text("Sync Recently Played")
                                        }
                                        OutlinedButton(onClick = onUnlinkDeezer) {
                                            Text("Unlink", color = FmsortColors.Red)
                                        }
                                    }
                                } else {
                                    FmsortField("Paste Deezer ARL Cookie", arlInput) { arlInput = it; arlError = null }
                                    if (arlError != null) Text(arlError!!, fontSize = 11.5.sp, color = FmsortColors.Red)
                                    Button(
                                        onClick = {
                                            onLinkArl(arlInput) { res ->
                                                res.onFailure { arlError = it.message ?: "Failed to verify ARL" }
                                            }
                                        },
                                        colors = ButtonDefaults.buttonColors(containerColor = FmsortColors.Purple)
                                    ) {
                                        Text("Verify & Link ARL")
                                    }
                                }
                            }

                            // Discogs PAT card
                            Column(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clip(RoundedCornerShape(10.dp))
                                    .background(FmsortColors.Card)
                                    .border(1.dp, FmsortColors.Border, RoundedCornerShape(10.dp))
                                    .padding(12.dp),
                                verticalArrangement = Arrangement.spacedBy(8.dp)
                            ) {
                                Text("Discogs Personal Access Token", fontWeight = FontWeight.SemiBold)
                                FmsortField("Discogs Token (for vinyl & cat# search)", dgTokenInput) { dgTokenInput = it }
                                Button(
                                    onClick = { onSaveDiscogsToken(dgTokenInput) },
                                    colors = ButtonDefaults.buttonColors(containerColor = FmsortColors.Fg, contentColor = FmsortColors.Bg)
                                ) { Text("Save Discogs Token") }
                            }
                        } else {
                            Column(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clip(RoundedCornerShape(10.dp))
                                    .background(FmsortColors.Card)
                                    .border(1.dp, FmsortColors.Border, RoundedCornerShape(10.dp))
                                    .padding(horizontal = 12.dp, vertical = 10.dp),
                                verticalArrangement = Arrangement.spacedBy(4.dp)
                            ) {
                                Text("Offline Mode", fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = FmsortColors.Amber)
                                Text(
                                    "Network is disconnected. Internet-only settings (Deezer ARL & Discogs PAT) and online actions are hidden.",
                                    fontSize = 11.sp,
                                    color = FmsortColors.Muted
                                )
                            }
                        }

                        // Per-crate Album Completion Mode note (crate-specific, not global)
                        Column(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(10.dp))
                                .background(FmsortColors.Card)
                                .border(1.dp, FmsortColors.Border, RoundedCornerShape(10.dp))
                                .padding(horizontal = 12.dp, vertical = 10.dp),
                            verticalArrangement = Arrangement.spacedBy(4.dp)
                        ) {
                            Text("Album Completion Mode", fontSize = 13.sp, fontWeight = FontWeight.Medium)
                            Text(
                                "Per-folder/crate setting. Toggle it from any crate's Hero bar or ··· menu to track completed albums inside that crate.",
                                fontSize = 11.sp,
                                color = FmsortColors.Muted
                            )
                        }

                        SettingToggleRow(
                            title = "Section Crates by Category",
                            subtitle = "Group root crates under category headers in drawer",
                            checked = settings.sectionByCategory
                        ) { checked -> onUpdateSettings { it.copy(sectionByCategory = checked) } }

                        SettingToggleRow(
                            title = "Disable Workspaces Bar",
                            subtitle = "Hide multi-crate workspace tabs",
                            checked = settings.disableWorkspaces
                        ) { checked -> onUpdateSettings { it.copy(disableWorkspaces = checked) } }

                        SettingToggleRow(
                            title = "Disable Discovery View",
                            subtitle = "Hide unindexed Deezer Discover mode",
                            checked = settings.disableDiscovery
                        ) { checked -> onUpdateSettings { it.copy(disableDiscovery = checked) } }
                    }
                    1 -> {
                        Text("Export or restore your full SQLite crate tree, tracks, categories, and completion badges as JSON.", fontSize = 12.5.sp, color = FmsortColors.Muted)
                        Button(
                            onClick = onExportBackup,
                            modifier = Modifier.fillMaxWidth(),
                            colors = ButtonDefaults.buttonColors(containerColor = FmsortColors.Fg, contentColor = FmsortColors.Bg)
                        ) {
                            Icon(Icons.Rounded.Download, contentDescription = null, modifier = Modifier.size(18.dp))
                            Spacer(Modifier.width(8.dp))
                            Text("Export Library JSON Backup")
                        }
                        OutlinedButton(
                            onClick = onImportBackup,
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Icon(Icons.Rounded.Upload, contentDescription = null, modifier = Modifier.size(18.dp), tint = FmsortColors.Cyan)
                            Spacer(Modifier.width(8.dp))
                            Text("Restore Library from JSON", color = FmsortColors.Cyan)
                        }
                    }
                    2 -> {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text(
                                "Supports Fn, Sym, Alt, and Ctrl. Tap a shortcut to rebind or tap its modifier badge to cycle.",
                                fontSize = 11.sp,
                                color = FmsortColors.Muted,
                                modifier = Modifier.weight(1f).padding(end = 8.dp)
                            )
                            TextButton(onClick = { capturingAction = null; onResetKeybinds() }) {
                                Text("Reset", fontSize = 12.sp, color = FmsortColors.Cyan)
                            }
                        }

                        capturingAction?.let { targetAction ->
                            Column(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clip(RoundedCornerShape(10.dp))
                                    .background(FmsortColors.Purple.copy(alpha = 0.16f))
                                    .border(1.5.dp, FmsortColors.Purple, RoundedCornerShape(10.dp))
                                    .focusRequester(captureRequester)
                                    .focusable()
                                    .onPreviewKeyEvent { keyEvent ->
                                        val native = keyEvent.nativeKeyEvent
                                        captureTracker.updateFromEvent(native)
                                        val mods = listOfNotNull(
                                            if (captureTracker.isFnActive(native)) "FN" else null,
                                            if (captureTracker.isSymActive(native)) "SYM" else null,
                                            if (captureTracker.isAltActive(native)) "ALT" else null,
                                            if (captureTracker.isCtrlActive(native)) "CTRL" else null
                                        )
                                        heldModHint = if (mods.isNotEmpty()) {
                                            "Holding: ${mods.joinToString(" + ")} — press key..."
                                        } else {
                                            "Hold Fn / Sym / Alt / Ctrl (optional) + press key"
                                        }

                                        if (keyEvent.type == KeyEventType.KeyDown &&
                                            !HardwareModifierTracker.isPureModifierKey(native)
                                        ) {
                                            val mod = captureTracker.detectCapturedModifier(native)
                                            onUpdateKeybind(targetAction.id, KeyBinding(native.keyCode, mod))
                                            capturingAction = null
                                            return@onPreviewKeyEvent true
                                        }
                                        HardwareModifierTracker.isFnModifierKey(native) ||
                                            HardwareModifierTracker.isSymModifierKey(native)
                                    }
                                    .padding(12.dp),
                                verticalArrangement = Arrangement.spacedBy(4.dp)
                            ) {
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Text(
                                        "Rebinding: ${targetAction.label}",
                                        fontSize = 12.5.sp,
                                        fontWeight = FontWeight.SemiBold,
                                        color = FmsortColors.Fg
                                    )
                                    Text(
                                        "Cancel",
                                        fontSize = 11.5.sp,
                                        color = FmsortColors.Muted,
                                        modifier = Modifier.clickable { capturingAction = null }
                                    )
                                }
                                Text(heldModHint, style = MonoTextStyle, fontSize = 11.5.sp, color = FmsortColors.Cyan)
                            }
                        }

                        KeyCategory.entries.forEach { cat ->
                            Text(
                                cat.title.uppercase(),
                                fontSize = 10.5.sp,
                                fontWeight = FontWeight.Bold,
                                color = FmsortColors.Muted,
                                modifier = Modifier.padding(top = 4.dp)
                            )
                            KeyAction.entries.filter { it.category == cat }.forEach { action ->
                                val binding = keybinds[action.id] ?: action.defaultBinding
                                val isRecordingThis = capturingAction == action
                                Row(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .clip(RoundedCornerShape(8.dp))
                                        .background(if (isRecordingThis) FmsortColors.Purple.copy(alpha = 0.14f) else FmsortColors.Card)
                                        .border(
                                            1.dp,
                                            if (isRecordingThis) FmsortColors.Purple else FmsortColors.Border,
                                            RoundedCornerShape(8.dp)
                                        )
                                        .clickable { capturingAction = if (isRecordingThis) null else action }
                                        .padding(horizontal = 10.dp, vertical = 9.dp),
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Text(
                                        action.label,
                                        fontSize = 12.5.sp,
                                        color = FmsortColors.Fg,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                        modifier = Modifier.weight(1f).padding(end = 8.dp)
                                    )
                                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                                        Box(
                                            modifier = Modifier
                                                .clip(RoundedCornerShape(5.dp))
                                                .background(Color.White.copy(alpha = 0.06f))
                                                .border(1.dp, Color.White.copy(alpha = 0.14f), RoundedCornerShape(5.dp))
                                                .clickable {
                                                    onUpdateKeybind(
                                                        action.id,
                                                        binding.copy(modifier = KeyModifier.next(binding.modifier))
                                                    )
                                                }
                                                .padding(horizontal = 7.dp, vertical = 3.dp)
                                        ) {
                                            Text(
                                                if (binding.modifier == KeyModifier.NONE) "Single" else binding.modifier.shortLabel,
                                                fontSize = 10.5.sp,
                                                color = FmsortColors.Muted
                                            )
                                        }
                                        Text(
                                            if (isRecordingThis) "Press key..." else binding.formatLabel(),
                                            style = MonoTextStyle,
                                            fontSize = 11.5.sp,
                                            color = if (isRecordingThis) FmsortColors.Purple else FmsortColors.Cyan
                                        )
                                    }
                                }
                            }
                        }
                    }
                }
                Spacer(Modifier.height(24.dp))
            }
        }
    }
}

@Composable
private fun SettingToggleRow(
    title: String,
    subtitle: String,
    checked: Boolean,
    onCheckedChange: (Boolean) -> Unit
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(10.dp))
            .background(FmsortColors.Card)
            .border(1.dp, FmsortColors.Border, RoundedCornerShape(10.dp))
            .padding(horizontal = 12.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween
    ) {
        Column(modifier = Modifier.weight(1f).padding(end = 8.dp)) {
            Text(title, fontSize = 13.sp, fontWeight = FontWeight.Medium)
            Text(subtitle, fontSize = 11.sp, color = FmsortColors.Muted)
        }
        Switch(checked = checked, onCheckedChange = onCheckedChange)
    }
}

@Composable
fun FmsortField(
    label: String,
    value: String,
    onValueChange: (String) -> Unit
) {
    OutlinedTextField(
        value = value,
        onValueChange = onValueChange,
        label = { Text(label, fontSize = 11.5.sp) },
        singleLine = true,
        modifier = Modifier.fillMaxWidth(),
        colors = OutlinedTextFieldDefaults.colors(
            focusedBorderColor = FmsortColors.Purple,
            unfocusedBorderColor = FmsortColors.Border,
            focusedContainerColor = FmsortColors.Bg,
            unfocusedContainerColor = FmsortColors.Bg,
            focusedLabelColor = FmsortColors.Purple,
            unfocusedLabelColor = FmsortColors.Muted
        )
    )
}
