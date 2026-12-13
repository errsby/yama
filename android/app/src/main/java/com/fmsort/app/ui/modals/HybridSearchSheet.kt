package com.fmsort.app.ui.modals

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.ExpandLess
import androidx.compose.material.icons.rounded.ExpandMore
import androidx.compose.material.icons.rounded.Folder
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.fmsort.app.data.model.GroupedAlbum
import com.fmsort.app.data.model.HybridSearchResponse
import com.fmsort.app.data.model.LibraryNode
import com.fmsort.app.data.model.LibraryUtils
import com.fmsort.app.data.model.ReleaseDetail
import com.fmsort.app.data.model.SearchSource
import com.fmsort.app.data.model.SystemConstants
import com.fmsort.app.data.model.UnifiedTrackSummary
import com.fmsort.app.ui.components.CoverArt
import com.fmsort.app.ui.theme.FmsortColors
import com.fmsort.app.ui.theme.MonoTextStyle
import kotlinx.coroutines.launch

private enum class SearchTab(val label: String) {
    ALL("All"),
    ALBUMS("Albums"),
    TRACKS("Tracks"),
    ARTISTS("Artists")
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun HybridSearchSheet(
    searchState: HybridSearchResponse,
    isSearching: Boolean,
    allNodes: List<LibraryNode>,
    currentNodeId: String,
    onDismiss: () -> Unit,
    onSearch: (String) -> Unit,
    onFetchReleaseDetails: suspend (SearchSource, String) -> ReleaseDetail?,
    onImportRelease: (SearchSource, String, String?) -> Unit,
    onImportTrack: (UnifiedTrackSummary, String) -> Unit,
    onImportArtist: (String, String, String?) -> Unit,
    onPreviewTrack: (UnifiedTrackSummary) -> Unit
) {
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val scope = rememberCoroutineScope()

    var query by remember { mutableStateOf("") }
    var activeTab by remember { mutableStateOf(SearchTab.ALL) }

    val eligibleNodes = remember(allNodes) {
        LibraryUtils.getAllNodes(allNodes).filterNot { SystemConstants.isSystemNode(it.id) }
    }
    var targetNodeId by remember(currentNodeId, eligibleNodes) {
        mutableStateOf(
            eligibleNodes.find { it.id == currentNodeId }?.id
                ?: eligibleNodes.firstOrNull()?.id.orEmpty()
        )
    }
    var destMenuOpen by remember { mutableStateOf(false) }

    val selectedVersions = remember { mutableStateMapOf<String, Int>() }
    var expandedAlbumId by remember { mutableStateOf<String?>(null) }
    val loadedDetails = remember { mutableStateMapOf<String, ReleaseDetail>() }
    var loadingAlbumId by remember { mutableStateOf<String?>(null) }
    var addedKeys by remember { mutableStateOf(setOf<String>()) }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        containerColor = FmsortColors.Panel,
        contentColor = FmsortColors.Fg
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .fillMaxHeight(0.92f)
                .imePadding()
                .padding(horizontal = 14.dp)
        ) {
            Column(modifier = Modifier.fillMaxWidth()) {
                Text("Hybrid Music Search", fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
                Text(
                    if (searchState.discogsConfigured) "Deezer + MusicBrainz + Discogs" else "Deezer + MusicBrainz (add Discogs PAT in Settings)",
                    fontSize = 11.sp,
                    color = FmsortColors.Muted
                )
            }

            Spacer(Modifier.height(8.dp))

            OutlinedTextField(
                value = query,
                onValueChange = { query = it },
                modifier = Modifier.fillMaxWidth(),
                placeholder = { Text("Artist, album, track, ISRC, or barcode...", fontSize = 13.sp) },
                leadingIcon = { Icon(Icons.Rounded.Search, contentDescription = null, tint = FmsortColors.Muted) },
                trailingIcon = {
                    if (isSearching) {
                        CircularProgressIndicator(modifier = Modifier.size(18.dp), strokeWidth = 2.dp, color = FmsortColors.Purple)
                    } else if (query.isNotBlank()) {
                        IconButton(onClick = { onSearch(query) }) {
                            Icon(Icons.Rounded.Search, contentDescription = "Go", tint = FmsortColors.Cyan)
                        }
                    }
                },
                singleLine = true,
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                keyboardActions = KeyboardActions(onSearch = { onSearch(query) }),
                colors = OutlinedTextFieldDefaults.colors(
                    focusedBorderColor = FmsortColors.Purple,
                    unfocusedBorderColor = FmsortColors.Border,
                    focusedContainerColor = FmsortColors.Bg,
                    unfocusedContainerColor = FmsortColors.Bg
                )
            )

            Spacer(Modifier.height(8.dp))

            // Destination crate selector
            Box {
                val destName = eligibleNodes.find { it.id == targetNodeId }?.name ?: "Root Library"
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(8.dp))
                        .background(FmsortColors.Bg)
                        .border(1.dp, FmsortColors.Border, RoundedCornerShape(8.dp))
                        .clickable { destMenuOpen = true }
                        .padding(horizontal = 10.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Icon(Icons.Rounded.Folder, contentDescription = null, tint = FmsortColors.Cyan, modifier = Modifier.size(16.dp))
                        Text("Import to: $destName", fontSize = 12.5.sp, color = FmsortColors.Fg)
                    }
                    Icon(Icons.Rounded.ExpandMore, contentDescription = null, tint = FmsortColors.Muted, modifier = Modifier.size(16.dp))
                }
                DropdownMenu(
                    expanded = destMenuOpen,
                    onDismissRequest = { destMenuOpen = false },
                    modifier = Modifier.background(FmsortColors.Panel)
                ) {
                    DropdownMenuItem(
                        text = { Text("Root Library", color = FmsortColors.Fg) },
                        onClick = { targetNodeId = ""; destMenuOpen = false }
                    )
                    eligibleNodes.forEach { n ->
                        DropdownMenuItem(
                            text = { Text("${n.type}: ${n.name}", color = FmsortColors.Fg, fontSize = 13.sp) },
                            onClick = { targetNodeId = n.id; destMenuOpen = false }
                        )
                    }
                }
            }

            Spacer(Modifier.height(8.dp))

            Row(
                modifier = Modifier.horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                SearchTab.entries.forEach { tab ->
                    FilterChip(
                        selected = activeTab == tab,
                        onClick = { activeTab = tab },
                        label = { Text(tab.label, fontSize = 12.sp) },
                        colors = FilterChipDefaults.filterChipColors(
                            selectedContainerColor = FmsortColors.Purple.copy(alpha = 0.25f),
                            selectedLabelColor = FmsortColors.Fg
                        )
                    )
                }
            }

            Spacer(Modifier.height(6.dp))

            LazyColumn(
                modifier = Modifier.weight(1f),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                if ((activeTab == SearchTab.ALL || activeTab == SearchTab.ARTISTS) && searchState.artists.isNotEmpty()) {
                    item {
                        Text("Artists", fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = FmsortColors.Muted)
                    }
                    items(searchState.artists, key = { "art_${it.source}_${it.id}" }) { artist ->
                        val added = addedKeys.contains("art_${artist.id}")
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(8.dp))
                                .background(FmsortColors.Card)
                                .border(1.dp, FmsortColors.Border, RoundedCornerShape(8.dp))
                                .padding(10.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            CoverArt(src = artist.thumb, seed = artist.name, size = 38.dp, isCircle = true)
                            Spacer(Modifier.width(10.dp))
                            Column(modifier = Modifier.weight(1f)) {
                                Text(artist.name, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                Text("${artist.source.badge} · ${artist.nbAlbum} releases", fontSize = 11.sp, color = FmsortColors.Muted)
                            }
                            IconButton(
                                onClick = {
                                    addedKeys = addedKeys + "art_${artist.id}"
                                    onImportArtist(artist.name, artist.thumb, targetNodeId.ifBlank { null })
                                }
                            ) {
                                Icon(
                                    if (added) Icons.Rounded.Check else Icons.Rounded.Add,
                                    contentDescription = "Add Artist",
                                    tint = if (added) FmsortColors.Green else FmsortColors.Cyan
                                )
                            }
                        }
                    }
                }

                if ((activeTab == SearchTab.ALL || activeTab == SearchTab.ALBUMS) && searchState.albums.isNotEmpty()) {
                    item {
                        Text("Releases (${searchState.albums.size})", fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = FmsortColors.Muted)
                    }
                    items(searchState.albums, key = { it.id }) { album ->
                        AlbumResultCard(
                            album = album,
                            selectedIdx = selectedVersions[album.id] ?: 0,
                            onSelectVersion = { selectedVersions[album.id] = it },
                            isExpanded = expandedAlbumId == album.id,
                            isLoadingDetails = loadingAlbumId == album.id,
                            details = loadedDetails[album.id],
                            onToggleExpand = {
                                if (expandedAlbumId == album.id) {
                                    expandedAlbumId = null
                                } else {
                                    expandedAlbumId = album.id
                                    val v = album.versions[selectedVersions[album.id] ?: 0]
                                    if (!loadedDetails.containsKey(album.id)) {
                                        loadingAlbumId = album.id
                                        scope.launch {
                                            val det = onFetchReleaseDetails(v.source, v.id)
                                            if (det != null) loadedDetails[album.id] = det
                                            loadingAlbumId = null
                                        }
                                    }
                                }
                            },
                            onImport = {
                                val v = album.versions[selectedVersions[album.id] ?: 0]
                                onImportRelease(v.source, v.id, targetNodeId.ifBlank { null })
                                onDismiss()
                            }
                        )
                    }
                }

                if ((activeTab == SearchTab.ALL || activeTab == SearchTab.TRACKS) && searchState.tracks.isNotEmpty()) {
                    item {
                        Text("Tracks (${searchState.tracks.size})", fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = FmsortColors.Muted)
                    }
                    items(searchState.tracks, key = { "tr_${it.id}" }) { tr ->
                        val added = addedKeys.contains("tr_${tr.id}")
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(8.dp))
                                .background(FmsortColors.Card)
                                .border(1.dp, FmsortColors.Border, RoundedCornerShape(8.dp))
                                .padding(8.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            CoverArt(src = tr.cover, seed = tr.album.ifBlank { tr.title }, size = 38.dp)
                            Spacer(Modifier.width(10.dp))
                            Column(modifier = Modifier.weight(1f)) {
                                Text(tr.title, fontWeight = FontWeight.Medium, fontSize = 13.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                Text("${tr.artist} · ${tr.album}", fontSize = 11.sp, color = FmsortColors.Muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            }
                            Text(LibraryUtils.fmtDuration(tr.duration), style = MonoTextStyle, color = FmsortColors.Muted)
                            IconButton(onClick = { onPreviewTrack(tr) }) {
                                Icon(Icons.Rounded.PlayArrow, contentDescription = "Play", tint = FmsortColors.Fg)
                            }
                            IconButton(
                                enabled = targetNodeId.isNotBlank(),
                                onClick = {
                                    addedKeys = addedKeys + "tr_${tr.id}"
                                    onImportTrack(tr, targetNodeId)
                                }
                            ) {
                                Icon(
                                    if (added) Icons.Rounded.Check else Icons.Rounded.Add,
                                    contentDescription = "Add Track",
                                    tint = if (added) FmsortColors.Green else FmsortColors.Cyan
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun AlbumResultCard(
    album: GroupedAlbum,
    selectedIdx: Int,
    onSelectVersion: (Int) -> Unit,
    isExpanded: Boolean,
    isLoadingDetails: Boolean,
    details: ReleaseDetail?,
    onToggleExpand: () -> Unit,
    onImport: () -> Unit
) {
    val activeVersion = album.versions.getOrElse(selectedIdx) { album.versions.first() }
    var versionMenu by remember { mutableStateOf(false) }

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(10.dp))
            .background(FmsortColors.Card)
            .border(1.dp, FmsortColors.Border, RoundedCornerShape(10.dp))
            .padding(10.dp)
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            CoverArt(src = activeVersion.thumb.ifBlank { album.thumb }, seed = album.title, size = 46.dp)
            Spacer(Modifier.width(10.dp))
            Column(modifier = Modifier.weight(1f)) {
                Text(album.title, fontWeight = FontWeight.SemiBold, fontSize = 13.5.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(album.artist, fontSize = 12.sp, color = FmsortColors.Muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(activeVersion.badgeLabel, fontSize = 10.5.sp, color = FmsortColors.Cyan, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            IconButton(onClick = onToggleExpand) {
                Icon(
                    if (isExpanded) Icons.Rounded.ExpandLess else Icons.Rounded.ExpandMore,
                    contentDescription = "Tracklist",
                    tint = FmsortColors.Muted
                )
            }
            IconButton(onClick = onImport) {
                Icon(Icons.Rounded.Add, contentDescription = "Import Album", tint = FmsortColors.Purple)
            }
        }

        if (album.versions.size > 1) {
            Spacer(Modifier.height(6.dp))
            Box {
                Text(
                    "${album.versions.size} editions available · Tap to switch",
                    fontSize = 11.sp,
                    color = FmsortColors.Purple,
                    modifier = Modifier
                        .clip(RoundedCornerShape(6.dp))
                        .background(FmsortColors.Bg)
                        .border(1.dp, FmsortColors.Border, RoundedCornerShape(6.dp))
                        .clickable { versionMenu = true }
                        .padding(horizontal = 8.dp, vertical = 4.dp)
                )
                DropdownMenu(
                    expanded = versionMenu,
                    onDismissRequest = { versionMenu = false },
                    modifier = Modifier.background(FmsortColors.Panel)
                ) {
                    album.versions.forEachIndexed { idx, v ->
                        DropdownMenuItem(
                            text = { Text(v.badgeLabel, fontSize = 12.sp, color = FmsortColors.Fg) },
                            onClick = { onSelectVersion(idx); versionMenu = false }
                        )
                    }
                }
            }
        }

        if (isExpanded) {
            Spacer(Modifier.height(8.dp))
            if (isLoadingDetails) {
                CircularProgressIndicator(modifier = Modifier.size(18.dp), strokeWidth = 2.dp, color = FmsortColors.Purple)
            } else if (details != null) {
                details.tracks.forEachIndexed { idx, t ->
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(vertical = 2.dp),
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        Text(
                            "${idx + 1}. ${t.title}",
                            fontSize = 11.5.sp,
                            color = FmsortColors.Muted,
                            modifier = Modifier.weight(1f),
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                        Text(LibraryUtils.fmtDuration(t.length), style = MonoTextStyle, color = FmsortColors.MutedDim)
                    }
                }
            }
        }
    }
}
