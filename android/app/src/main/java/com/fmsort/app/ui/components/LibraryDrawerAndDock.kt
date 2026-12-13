package com.fmsort.app.ui.components

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.AccountTree
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.AutoAwesome
import androidx.compose.material.icons.rounded.ChevronRight
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.ContentCopy
import androidx.compose.material.icons.rounded.Delete
import androidx.compose.material.icons.rounded.Edit
import androidx.compose.material.icons.rounded.ExpandMore
import androidx.compose.material.icons.rounded.Explore
import androidx.compose.material.icons.rounded.Folder
import androidx.compose.material.icons.rounded.FolderOpen
import androidx.compose.material.icons.rounded.LibraryMusic
import androidx.compose.material.icons.rounded.Pause
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.PushPin
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material.icons.rounded.Share
import androidx.compose.material.icons.rounded.SkipNext
import androidx.compose.material.icons.rounded.SkipPrevious
import androidx.compose.material.icons.rounded.UnfoldMore
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.fmsort.app.audio.PlayerUiState
import com.fmsort.app.data.model.ClipboardOp
import com.fmsort.app.data.model.LibraryNode
import com.fmsort.app.data.model.LibraryUtils
import com.fmsort.app.data.model.SystemConstants
import com.fmsort.app.data.model.Track
import com.fmsort.app.ui.ActiveViewMode
import com.fmsort.app.ui.MainUiState
import com.fmsort.app.ui.theme.FmsortColors
import com.fmsort.app.ui.theme.MonoTextStyle

fun buildVisibleDrawerNodeIds(
    tree: List<LibraryNode>,
    ui: MainUiState,
    allCategories: List<String>
): List<String> {
    val isDeezerLinked = ui.deezerSession?.isLinked == true
    val systemNodes = tree.filter {
        SystemConstants.isSystemNode(it.id) &&
            (it.id != SystemConstants.SYSTEM_RECENTLY_PLAYED_ID || isDeezerLinked)
    }
    val userRoots = tree.filterNot { SystemConstants.isSystemNode(it.id) }
    val pinnedNodes = ui.pinnedCrateIds.mapNotNull { id -> LibraryUtils.findNodeById(userRoots, id) }
    val pinnedIdsSet = pinnedNodes.map { it.id }.toSet()
    val unpinnedRoots = userRoots.filterNot { pinnedIdsSet.contains(it.id) }
    val uncategorized = if (ui.customSettings.sectionByCategory) {
        unpinnedRoots.filter { it.category.isNullOrBlank() }
    } else unpinnedRoots

    val out = mutableListOf<String>()
    systemNodes.forEach { out.add(it.id) }
    fun appendTree(n: LibraryNode) {
        out.add(n.id)
        if (ui.openNodes.contains(n.id) && n.children.isNotEmpty()) {
            n.children.forEach(::appendTree)
        }
    }
    pinnedNodes.forEach(::appendTree)
    uncategorized.forEach(::appendTree)
    if (ui.customSettings.sectionByCategory) {
        allCategories.forEach { cat ->
            if (!ui.collapsedCategories.contains(cat)) {
                unpinnedRoots.filter { it.category == cat }.forEach(::appendTree)
            }
        }
    }
    return out
}

@Composable
fun StudioLibraryDrawerOverlay(
    tree: List<LibraryNode>,
    ui: MainUiState,
    allCategories: List<String>,
    focusedNodeId: String? = null,
    onDismiss: () -> Unit,
    onOpenCommandPalette: () -> Unit,
    onSelectNode: (String) -> Unit,
    onToggleExpand: (String) -> Unit,
    onTogglePin: (String) -> Unit,
    onToggleCategoryCollapse: (String) -> Unit,
    onToggleSectionByCategory: () -> Unit,
    onAddCategory: () -> Unit,
    onNewContainer: (String?) -> Unit,
    onEditNode: (LibraryNode) -> Unit,
    onDeleteNode: (String) -> Unit,
    onCopyNode: (LibraryNode, ClipboardOp) -> Unit,
    onPasteInto: (String) -> Unit,
    onToggleFolderCompletion: (String) -> Unit,
    onRenameCategory: (String) -> Unit,
    onDeleteCategory: (String) -> Unit,
    onSyncRecentlyPlayed: () -> Unit,
    onOpenDiscover: () -> Unit
) {
    val isDeezerLinked = ui.deezerSession?.isLinked == true
    val systemNodes = remember(tree, isDeezerLinked) {
        tree.filter {
            SystemConstants.isSystemNode(it.id) &&
                (it.id != SystemConstants.SYSTEM_RECENTLY_PLAYED_ID || isDeezerLinked)
        }
    }
    val userRoots = remember(tree) { tree.filterNot { SystemConstants.isSystemNode(it.id) } }
    val pinnedNodes = remember(userRoots, ui.pinnedCrateIds) {
        ui.pinnedCrateIds.mapNotNull { id -> LibraryUtils.findNodeById(userRoots, id) }
    }
    val pinnedIdsSet = remember(pinnedNodes) { pinnedNodes.map { it.id }.toSet() }
    val unpinnedRoots = remember(userRoots, pinnedIdsSet) {
        userRoots.filterNot { pinnedIdsSet.contains(it.id) }
    }
    val uncategorized = remember(unpinnedRoots, ui.customSettings.sectionByCategory) {
        if (ui.customSettings.sectionByCategory) unpinnedRoots.filter { it.category.isNullOrBlank() } else unpinnedRoots
    }
    val drawerListState = rememberLazyListState()
    val visibleIds = remember(tree, ui.openNodes, ui.pinnedCrateIds, ui.collapsedCategories, ui.customSettings.sectionByCategory, isDeezerLinked, allCategories) {
        buildVisibleDrawerNodeIds(tree, ui, allCategories)
    }
    LaunchedEffect(focusedNodeId) {
        val id = focusedNodeId ?: return@LaunchedEffect
        val idx = visibleIds.indexOf(id)
        if (idx >= 0) drawerListState.animateScrollToItem(idx)
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(FmsortColors.Panel)
            .statusBarsPadding()
            .navigationBarsPadding()
    ) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 10.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                Row(
                    modifier = Modifier
                        .weight(1f)
                        .height(36.dp)
                        .clip(RoundedCornerShape(8.dp))
                        .background(Color.White.copy(alpha = 0.05f))
                        .border(1.dp, Color.White.copy(alpha = 0.09f), RoundedCornerShape(8.dp))
                        .clickable { onDismiss(); onOpenCommandPalette() }
                        .padding(horizontal = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    Icon(Icons.Rounded.Search, contentDescription = null, tint = FmsortColors.Muted, modifier = Modifier.size(15.dp))
                    Text(
                        "Search library & commands...",
                        fontSize = 12.5.sp,
                        color = FmsortColors.Muted,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f)
                    )
                }

                DrawerHeaderIconBtn(
                    active = ui.customSettings.sectionByCategory,
                    onClick = onToggleSectionByCategory
                ) {
                    Icon(
                        Icons.Rounded.AccountTree,
                        contentDescription = "Section by Category",
                        tint = if (ui.customSettings.sectionByCategory) FmsortColors.Fg else FmsortColors.Muted,
                        modifier = Modifier.size(16.dp)
                    )
                }
                DrawerHeaderIconBtn(active = false, onClick = onAddCategory) {
                    Icon(Icons.Rounded.Add, contentDescription = "New Category", tint = FmsortColors.Muted, modifier = Modifier.size(17.dp))
                }
                DrawerHeaderIconBtn(active = false, onClick = { onNewContainer(null) }) {
                    Icon(Icons.Rounded.Folder, contentDescription = "New Crate", tint = FmsortColors.Fg, modifier = Modifier.size(16.dp))
                }
            }

            HorizontalDivider(color = Color.White.copy(alpha = 0.08f))

            LazyColumn(
                state = drawerListState,
                modifier = Modifier.weight(1f),
                contentPadding = PaddingValues(vertical = 6.dp)
            ) {
                items(systemNodes, key = { "sys_${it.id}" }) { sys ->
                    val active = ui.viewMode == ActiveViewMode.LIBRARY && ui.activeNodeId == sys.id
                    val focused = focusedNodeId == sys.id
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 8.dp, vertical = 2.dp)
                            .clip(RoundedCornerShape(8.dp))
                            .background(if (active) Color.White.copy(alpha = 0.1f) else Color.Transparent)
                            .then(if (focused) Modifier.border(1.5.dp, FmsortColors.Cyan, RoundedCornerShape(8.dp)) else Modifier)
                            .clickable { onSelectNode(sys.id); onDismiss() }
                            .padding(horizontal = 10.dp, vertical = 9.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        CoverArt(src = sys.coverUrl, seed = sys.name, size = 22.dp, cornerRadius = 4.dp, isSystem = true, nodeId = sys.id)
                        Spacer(Modifier.width(10.dp))
                        Text(sys.name, fontSize = 13.5.sp, fontWeight = if (active) FontWeight.SemiBold else FontWeight.Normal, color = FmsortColors.Fg, modifier = Modifier.weight(1f))
                        if (sys.tracks.isNotEmpty()) {
                            Text("${sys.tracks.size}", style = MonoTextStyle, fontSize = 11.sp, color = FmsortColors.MutedDim)
                        }
                        if (ui.isOnline) {
                            IconButton(onClick = onSyncRecentlyPlayed, modifier = Modifier.size(28.dp)) {
                                Icon(Icons.Rounded.Refresh, contentDescription = "Sync", tint = FmsortColors.Cyan, modifier = Modifier.size(15.dp))
                            }
                        }
                    }
                }

                if (ui.isOnline && !ui.customSettings.disableDiscovery) {
                    item(key = "sys_discover") {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(horizontal = 8.dp, vertical = 2.dp)
                                .clip(RoundedCornerShape(8.dp))
                                .background(if (ui.viewMode == ActiveViewMode.DISCOVER) Color.White.copy(alpha = 0.1f) else Color.Transparent)
                                .clickable { onOpenDiscover(); onDismiss() }
                                .padding(horizontal = 10.dp, vertical = 9.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Icon(Icons.Rounded.Explore, contentDescription = null, tint = FmsortColors.Indigo, modifier = Modifier.size(20.dp))
                            Spacer(Modifier.width(10.dp))
                            Text("Discover", fontSize = 13.5.sp, color = FmsortColors.Fg)
                        }
                    }
                }

                item(key = "div_sys") {
                    HorizontalDivider(modifier = Modifier.padding(vertical = 6.dp, horizontal = 12.dp), color = Color.White.copy(alpha = 0.08f))
                }

                if (pinnedNodes.isNotEmpty()) {
                    items(pinnedNodes, key = { "pin_${it.id}" }) { node ->
                        DrawerTreeNodeRow(
                            node = node,
                            depth = 0,
                            ui = ui,
                            isPinned = true,
                            focusedNodeId = focusedNodeId,
                            onSelectNode = { onSelectNode(it); onDismiss() },
                            onToggleExpand = onToggleExpand,
                            onTogglePin = onTogglePin,
                            onNewChild = onNewContainer,
                            onEditNode = onEditNode,
                            onDeleteNode = onDeleteNode,
                            onCopyNode = onCopyNode,
                            onPasteInto = onPasteInto,
                            onToggleFolderCompletion = onToggleFolderCompletion
                        )
                    }
                    item(key = "div_pin") {
                        HorizontalDivider(modifier = Modifier.padding(vertical = 6.dp, horizontal = 12.dp), color = Color.White.copy(alpha = 0.08f))
                    }
                }

                items(uncategorized, key = { "uncat_${it.id}" }) { node ->
                    DrawerTreeNodeRow(
                        node = node,
                        depth = 0,
                        ui = ui,
                        isPinned = false,
                        focusedNodeId = focusedNodeId,
                        onSelectNode = { onSelectNode(it); onDismiss() },
                        onToggleExpand = onToggleExpand,
                        onTogglePin = onTogglePin,
                        onNewChild = onNewContainer,
                        onEditNode = onEditNode,
                        onDeleteNode = onDeleteNode,
                        onCopyNode = onCopyNode,
                        onPasteInto = onPasteInto,
                        onToggleFolderCompletion = onToggleFolderCompletion
                    )
                }

                if (ui.customSettings.sectionByCategory) {
                    allCategories.forEach { cat ->
                        val catNodes = unpinnedRoots.filter { it.category == cat }
                        val collapsed = ui.collapsedCategories.contains(cat)
                        item(key = "cat_hdr_$cat") {
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clickable { onToggleCategoryCollapse(cat) }
                                    .padding(start = 12.dp, end = 8.dp, top = 10.dp, bottom = 4.dp),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Icon(
                                    if (collapsed) Icons.Rounded.ChevronRight else Icons.Rounded.ExpandMore,
                                    contentDescription = null,
                                    tint = FmsortColors.MutedDim,
                                    modifier = Modifier.size(16.dp)
                                )
                                Spacer(Modifier.width(4.dp))
                                Text(
                                    cat.uppercase(),
                                    fontSize = 11.sp,
                                    fontWeight = FontWeight.Bold,
                                    letterSpacing = 0.6.sp,
                                    color = FmsortColors.Muted,
                                    modifier = Modifier.weight(1f)
                                )
                                Text("${catNodes.size}", style = MonoTextStyle, fontSize = 10.5.sp, color = FmsortColors.MutedDim)
                                Spacer(Modifier.width(4.dp))
                                IconButton(onClick = { onRenameCategory(cat) }, modifier = Modifier.size(24.dp)) {
                                    Icon(Icons.Rounded.Edit, contentDescription = "Rename", tint = FmsortColors.MutedDim, modifier = Modifier.size(13.dp))
                                }
                                IconButton(onClick = { onDeleteCategory(cat) }, modifier = Modifier.size(24.dp)) {
                                    Icon(Icons.Rounded.Delete, contentDescription = "Delete", tint = FmsortColors.Red.copy(alpha = 0.75f), modifier = Modifier.size(13.dp))
                                }
                            }
                        }
                        if (!collapsed) {
                            if (catNodes.isEmpty()) {
                                item(key = "cat_empty_$cat") {
                                    Text(
                                        "No crates in this category",
                                        fontSize = 11.5.sp,
                                        color = FmsortColors.MutedDim,
                                        modifier = Modifier.padding(start = 32.dp, top = 2.dp, bottom = 4.dp)
                                    )
                                }
                            } else {
                                items(catNodes, key = { "cat_${cat}_${it.id}" }) { node ->
                                    DrawerTreeNodeRow(
                                        node = node,
                                        depth = 0,
                                        ui = ui,
                                        isPinned = false,
                                        focusedNodeId = focusedNodeId,
                                        onSelectNode = { onSelectNode(it); onDismiss() },
                                        onToggleExpand = onToggleExpand,
                                        onTogglePin = onTogglePin,
                                        onNewChild = onNewContainer,
                                        onEditNode = onEditNode,
                                        onDeleteNode = onDeleteNode,
                                        onCopyNode = onCopyNode,
                                        onPasteInto = onPasteInto,
                                        onToggleFolderCompletion = onToggleFolderCompletion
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
private fun DrawerHeaderIconBtn(
    active: Boolean,
    onClick: () -> Unit,
    content: @Composable () -> Unit
) {
    Box(
        modifier = Modifier
            .size(36.dp)
            .clip(RoundedCornerShape(8.dp))
            .background(if (active) Color.White.copy(alpha = 0.14f) else Color.White.copy(alpha = 0.05f))
            .border(1.dp, if (active) Color.White.copy(alpha = 0.25f) else Color.White.copy(alpha = 0.09f), RoundedCornerShape(8.dp))
            .clickable(onClick = onClick),
        contentAlignment = Alignment.Center
    ) {
        content()
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun DrawerTreeNodeRow(
    node: LibraryNode,
    depth: Int,
    ui: MainUiState,
    isPinned: Boolean,
    focusedNodeId: String?,
    onSelectNode: (String) -> Unit,
    onToggleExpand: (String) -> Unit,
    onTogglePin: (String) -> Unit,
    onNewChild: (String?) -> Unit,
    onEditNode: (LibraryNode) -> Unit,
    onDeleteNode: (String) -> Unit,
    onCopyNode: (LibraryNode, ClipboardOp) -> Unit,
    onPasteInto: (String) -> Unit,
    onToggleFolderCompletion: (String) -> Unit
) {
    val hasChildren = node.children.isNotEmpty()
    val expanded = ui.openNodes.contains(node.id)
    val selected = ui.viewMode == ActiveViewMode.LIBRARY && ui.activeNodeId == node.id
    val isFocused = focusedNodeId == node.id
    val completionEnabledHere = ui.completionFolderIds.contains(node.id)
    var menuOpen by remember { mutableStateOf(false) }
    val haptic = LocalHapticFeedback.current

    Box(modifier = Modifier.fillMaxWidth()) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 8.dp, vertical = 1.dp)
                .clip(RoundedCornerShape(7.dp))
                .background(if (selected) FmsortColors.Selection.copy(alpha = 0.8f) else Color.Transparent)
                .then(if (isFocused) Modifier.border(1.5.dp, FmsortColors.Cyan, RoundedCornerShape(7.dp)) else Modifier)
                .combinedClickable(
                    onClick = { onSelectNode(node.id) },
                    onLongClick = {
                        haptic.performHapticFeedback(HapticFeedbackType.LongPress)
                        menuOpen = true
                    }
                )
                .padding(start = (8 + depth * 14).dp, end = 8.dp, top = 7.dp, bottom = 7.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            if (hasChildren) {
                Icon(
                    if (expanded) Icons.Rounded.ExpandMore else Icons.Rounded.ChevronRight,
                    contentDescription = null,
                    tint = FmsortColors.Muted,
                    modifier = Modifier
                        .size(20.dp)
                        .clickable { onToggleExpand(node.id) }
                )
            } else {
                Spacer(Modifier.width(20.dp))
            }
            Spacer(Modifier.width(5.dp))
            val artSrc = remember(node) { LibraryUtils.resolveNodeCover(node) }
            CoverArt(
                src = artSrc,
                seed = node.name,
                size = 22.dp,
                cornerRadius = 4.dp,
                isCircle = node.type == "Artist",
                nodeType = node.type
            )
            Spacer(Modifier.width(8.dp))
            Text(
                node.name,
                fontSize = 13.5.sp,
                color = if (selected) FmsortColors.Fg else FmsortColors.Accent,
                fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f)
            )
            IconButton(onClick = { onTogglePin(node.id) }, modifier = Modifier.size(26.dp)) {
                Icon(
                    Icons.Rounded.PushPin,
                    contentDescription = "Pin",
                    tint = if (isPinned) FmsortColors.Amber else FmsortColors.MutedDim.copy(alpha = 0.5f),
                    modifier = Modifier.size(13.dp)
                )
            }
        }

        DropdownMenu(
            expanded = menuOpen,
            onDismissRequest = { menuOpen = false },
            modifier = Modifier.background(FmsortColors.Panel)
        ) {
            DropdownMenuItem(text = { Text("Add Sub-Crate") }, onClick = { menuOpen = false; onNewChild(node.id) })
            DropdownMenuItem(text = { Text("Edit / Categorize") }, onClick = { menuOpen = false; onEditNode(node) })
            DropdownMenuItem(
                text = {
                    Text(
                        if (completionEnabledHere) "Completion Mode: On ✓" else "Completion Mode: Off",
                        color = if (completionEnabledHere) FmsortColors.Green else FmsortColors.Fg
                    )
                },
                onClick = { menuOpen = false; onToggleFolderCompletion(node.id) }
            )
            DropdownMenuItem(text = { Text("Copy") }, onClick = { menuOpen = false; onCopyNode(node, ClipboardOp.COPY) })
            DropdownMenuItem(text = { Text("Cut") }, onClick = { menuOpen = false; onCopyNode(node, ClipboardOp.CUT) })
            if (ui.clipboard != null) {
                DropdownMenuItem(text = { Text("Paste (${ui.clipboard.label})", color = FmsortColors.Cyan) }, onClick = { menuOpen = false; onPasteInto(node.id) })
            }
            DropdownMenuItem(text = { Text("Delete", color = FmsortColors.Red) }, onClick = { menuOpen = false; onDeleteNode(node.id) })
        }
    }

    if (expanded && hasChildren) {
        node.children.forEach { child ->
            DrawerTreeNodeRow(
                node = child,
                depth = depth + 1,
                ui = ui,
                isPinned = ui.pinnedCrateIds.contains(child.id),
                focusedNodeId = focusedNodeId,
                onSelectNode = onSelectNode,
                onToggleExpand = onToggleExpand,
                onTogglePin = onTogglePin,
                onNewChild = onNewChild,
                onEditNode = onEditNode,
                onDeleteNode = onDeleteNode,
                onCopyNode = onCopyNode,
                onPasteInto = onPasteInto,
                onToggleFolderCompletion = onToggleFolderCompletion
            )
        }
    }
}

/**
 * Clean bottom overlay shown ONLY when tracks/nodes are selected or audio is active.
 * Keeps 100% of screen height available for the list when idle.
 */
@Composable
fun BottomOverlayBar(
    ui: MainUiState,
    playerState: PlayerUiState,
    onTogglePlay: () -> Unit,
    onNextTrack: () -> Unit,
    onPrevTrack: () -> Unit,
    onSeekTrack: (Float) -> Unit,
    onJumpToAlbum: (Track) -> Unit,
    onNavigateToArtist: (String) -> Unit,
    onMoveSelected: () -> Unit,
    onCopySelected: () -> Unit,
    onShareSelected: () -> Unit,
    onResolveIsrcSelected: () -> Unit,
    onDeleteSelected: () -> Unit,
    onClearSelection: () -> Unit
) {
    val hasSelection = ui.selectedTrackIds.isNotEmpty() || ui.selectedNodeIds.isNotEmpty()
    if (!hasSelection && playerState.currentTrack == null) return

    val isSubscriber = ui.deezerSession?.isLinked == true
    val tierLabel = if (isSubscriber) (ui.deezerSession?.user?.subscriptionType ?: "HiFi") else "Preview"
    val isCompactHeight = LocalConfiguration.current.screenHeightDp < 700

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .background(
                Brush.verticalGradient(
                    listOf(Color.Transparent, FmsortColors.Bg.copy(alpha = 0.94f), FmsortColors.Bg)
                )
            )
            .navigationBarsPadding()
            .padding(horizontal = 8.dp, vertical = if (isCompactHeight) 5.dp else 8.dp),
        verticalArrangement = Arrangement.spacedBy(if (isCompactHeight) 5.dp else 8.dp)
    ) {
        if (hasSelection) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(12.dp))
                    .background(FmsortColors.Glass)
                    .border(1.dp, Color.White.copy(alpha = 0.14f), RoundedCornerShape(12.dp))
                    .horizontalScroll(rememberScrollState())
                    .padding(horizontal = 10.dp, vertical = 7.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                val selCount = ui.selectedTrackIds.size + ui.selectedNodeIds.size
                Text("$selCount", style = MonoTextStyle, fontWeight = FontWeight.Bold, color = FmsortColors.Fg)
                if (ui.selectedTrackIds.isNotEmpty()) {
                    SelectionBarChip("Move", Icons.Rounded.FolderOpen, onClick = onMoveSelected)
                    SelectionBarChip("Copy", Icons.Rounded.ContentCopy, onClick = onCopySelected)
                    if (ui.isOnline && ui.selectedTrackIds.size == 1) {
                        SelectionBarChip("Share", Icons.Rounded.Share, onClick = onShareSelected)
                    }
                    if (ui.isOnline) {
                        SelectionBarChip("ISRCs", Icons.Rounded.AutoAwesome, onClick = onResolveIsrcSelected)
                    }
                    SelectionBarChip("Delete", Icons.Rounded.Delete, danger = true, onClick = onDeleteSelected)
                } else {
                    SelectionBarChip("Delete", Icons.Rounded.Delete, danger = true, onClick = onDeleteSelected)
                }
                Box(
                    modifier = Modifier
                        .size(30.dp)
                        .clip(RoundedCornerShape(8.dp))
                        .background(Color.White.copy(alpha = 0.06f))
                        .clickable(onClick = onClearSelection),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(Icons.Rounded.Close, contentDescription = "Clear", tint = FmsortColors.Muted, modifier = Modifier.size(16.dp))
                }
            }
        }

        if (playerState.currentTrack != null) {
            BottomNowPlayingBar(
                playerState = playerState,
                tierLabel = tierLabel,
                isSubscriber = isSubscriber,
                onTogglePlay = onTogglePlay,
                onNext = onNextTrack,
                onPrev = onPrevTrack,
                onSeek = onSeekTrack,
                onJumpToAlbum = onJumpToAlbum,
                onNavigateToArtist = onNavigateToArtist
            )
        }
    }
}

@Composable
private fun BottomNowPlayingBar(
    playerState: PlayerUiState,
    tierLabel: String,
    isSubscriber: Boolean,
    onTogglePlay: () -> Unit,
    onNext: () -> Unit,
    onPrev: () -> Unit,
    onSeek: (Float) -> Unit,
    onJumpToAlbum: (Track) -> Unit,
    onNavigateToArtist: (String) -> Unit
) {
    val track = playerState.currentTrack ?: return
    val duration = playerState.durationSec.coerceAtLeast(1f)
    val pos = playerState.currentPositionSec.coerceIn(0f, duration)
    val isCompactHeight = LocalConfiguration.current.screenHeightDp < 700

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(10.dp))
            .background(FmsortColors.Glass)
            .border(1.dp, Color.White.copy(alpha = 0.12f), RoundedCornerShape(10.dp))
            .padding(horizontal = 9.dp, vertical = if (isCompactHeight) 5.dp else 7.dp)
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            CoverArt(
                src = track.coverUrl,
                seed = track.album.ifBlank { track.title },
                size = if (isCompactHeight) 28.dp else 32.dp,
                cornerRadius = 5.dp,
                modifier = Modifier.clickable { onJumpToAlbum(track) }
            )
            Column(modifier = Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                    Text(
                        track.title,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = FmsortColors.Fg,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f, fill = false)
                    )
                    Text(
                        tierLabel,
                        fontSize = 9.sp,
                        color = if (isSubscriber) FmsortColors.Green else FmsortColors.Amber,
                        modifier = Modifier
                            .clip(RoundedCornerShape(4.dp))
                            .background(Color.White.copy(alpha = 0.06f))
                            .padding(horizontal = 4.dp, vertical = 1.dp)
                    )
                }
                Text(
                    "${track.artist} · ${LibraryUtils.fmtDuration(pos.toInt())} / ${LibraryUtils.fmtDuration(duration.toInt())}",
                    fontSize = 11.sp,
                    color = FmsortColors.Muted,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.clickable { onNavigateToArtist(track.artist) }
                )
            }
            IconButton(onClick = onPrev, modifier = Modifier.size(28.dp)) {
                Icon(Icons.Rounded.SkipPrevious, contentDescription = "Prev", tint = FmsortColors.Muted, modifier = Modifier.size(18.dp))
            }
            Box(
                modifier = Modifier
                    .size(30.dp)
                    .clip(CircleShape)
                    .background(FmsortColors.Fg)
                    .clickable(onClick = onTogglePlay),
                contentAlignment = Alignment.Center
            ) {
                if (playerState.isLoading) {
                    CircularProgressIndicator(modifier = Modifier.size(14.dp), strokeWidth = 2.dp, color = FmsortColors.Bg)
                } else {
                    Icon(
                        if (playerState.isPlaying) Icons.Rounded.Pause else Icons.Rounded.PlayArrow,
                        contentDescription = "Play/Pause",
                        tint = FmsortColors.Bg,
                        modifier = Modifier.size(18.dp)
                    )
                }
            }
            IconButton(onClick = onNext, modifier = Modifier.size(28.dp)) {
                Icon(Icons.Rounded.SkipNext, contentDescription = "Next", tint = FmsortColors.Muted, modifier = Modifier.size(18.dp))
            }
        }

        if (playerState.error != null) {
            Text(playerState.error, fontSize = 10.sp, color = FmsortColors.Red, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }

        Slider(
            value = pos,
            onValueChange = onSeek,
            valueRange = 0f..duration,
            modifier = Modifier.fillMaxWidth().height(14.dp),
            colors = SliderDefaults.colors(
                thumbColor = FmsortColors.Fg,
                activeTrackColor = FmsortColors.Fg,
                inactiveTrackColor = FmsortColors.Border
            )
        )
    }
}

@Composable
private fun SelectionBarChip(
    label: String,
    icon: androidx.compose.ui.graphics.vector.ImageVector,
    danger: Boolean = false,
    onClick: () -> Unit
) {
    Row(
        modifier = Modifier
            .clip(RoundedCornerShape(7.dp))
            .background(if (danger) FmsortColors.RedBg.copy(alpha = 0.65f) else Color.White.copy(alpha = 0.07f))
            .border(1.dp, if (danger) FmsortColors.Red.copy(alpha = 0.35f) else Color.White.copy(alpha = 0.1f), RoundedCornerShape(7.dp))
            .clickable(onClick = onClick)
            .padding(horizontal = 10.dp, vertical = 7.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(5.dp)
    ) {
        Icon(icon, contentDescription = null, tint = if (danger) FmsortColors.Red else FmsortColors.Fg, modifier = Modifier.size(14.dp))
        Text(label, fontSize = 12.sp, color = if (danger) FmsortColors.Red else FmsortColors.Fg, fontWeight = FontWeight.Medium)
    }
}

/**
 * Android-native Window Switcher Bottom Sheet:
 * Shows open workspace windows as rich touch cards + quick "Open Crate in New Window" picker.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun WorkspaceSwitcherSheet(
    tree: List<LibraryNode>,
    ui: MainUiState,
    onDismiss: () -> Unit,
    onSelectWorkspace: (String) -> Unit,
    onCloseWorkspace: (String) -> Unit,
    onOpenNodeInNewWindow: (LibraryNode) -> Unit
) {
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    var query by remember { mutableStateOf("") }
    val allNodes = remember(tree, query) {
        val flat = LibraryUtils.getAllNodes(tree)
        if (query.isBlank()) flat else flat.filter {
            it.name.contains(query, ignoreCase = true) || it.type.contains(query, ignoreCase = true)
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
                .fillMaxHeight(0.82f)
                .padding(horizontal = 16.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Text("Open Windows (${ui.workspaces.size})", fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
            }

            // Open workspace tabs as clean mobile window cards
            LazyColumn(
                modifier = Modifier.weight(1f),
                verticalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                items(ui.workspaces, key = { it.id }) { ws ->
                    val wsNode = ws.nodeId?.let { LibraryUtils.findNodeById(tree, it) }
                    val active = ws.id == ui.activeWorkspaceId
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(10.dp))
                            .background(if (active) Color.White.copy(alpha = 0.09f) else FmsortColors.Card)
                            .border(
                                1.dp,
                                if (active) Color.White.copy(alpha = 0.28f) else FmsortColors.Border,
                                RoundedCornerShape(10.dp)
                            )
                            .clickable { onSelectWorkspace(ws.id); onDismiss() }
                            .padding(horizontal = 12.dp, vertical = 10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        CoverArt(
                            src = wsNode?.coverUrl,
                            seed = wsNode?.name ?: ws.name,
                            size = 34.dp,
                            cornerRadius = 6.dp,
                            isSystem = SystemConstants.isSystemNode(wsNode?.id),
                            nodeId = wsNode?.id
                        )
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                wsNode?.name ?: ws.name,
                                fontSize = 13.5.sp,
                                fontWeight = if (active) FontWeight.SemiBold else FontWeight.Medium,
                                color = FmsortColors.Fg,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                            Text(
                                buildString {
                                    append(wsNode?.type ?: "Window")
                                    wsNode?.let {
                                        val count = LibraryUtils.flattenTracks(it).size
                                        append(" · $count tracks")
                                    }
                                },
                                fontSize = 11.5.sp,
                                color = FmsortColors.Muted
                            )
                        }
                        if (ui.workspaces.size > 1) {
                            IconButton(onClick = { onCloseWorkspace(ws.id) }) {
                                Icon(Icons.Rounded.Close, contentDescription = "Close Window", tint = FmsortColors.Muted)
                            }
                        }
                    }
                }

                item {
                    Spacer(Modifier.height(6.dp))
                    HorizontalDivider(color = FmsortColors.Border)
                    Spacer(Modifier.height(8.dp))
                    Text("Open Crate in New Window", fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = FmsortColors.Muted)
                    Spacer(Modifier.height(6.dp))
                    OutlinedTextField(
                        value = query,
                        onValueChange = { query = it },
                        placeholder = { Text("Search crates & folders...", fontSize = 12.5.sp) },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                        colors = OutlinedTextFieldDefaults.colors(
                            focusedBorderColor = FmsortColors.Border,
                            unfocusedBorderColor = FmsortColors.Border,
                            focusedContainerColor = FmsortColors.Bg,
                            unfocusedContainerColor = FmsortColors.Bg
                        )
                    )
                }

                items(allNodes, key = { "new_win_${it.id}" }) { node ->
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(8.dp))
                            .background(FmsortColors.Card)
                            .border(1.dp, FmsortColors.Border, RoundedCornerShape(8.dp))
                            .clickable { onOpenNodeInNewWindow(node); onDismiss() }
                            .padding(horizontal = 10.dp, vertical = 9.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        CoverArt(
                            src = node.coverUrl,
                            seed = node.name,
                            size = 24.dp,
                            cornerRadius = 4.dp,
                            isSystem = SystemConstants.isSystemNode(node.id),
                            nodeId = node.id
                        )
                        Column(modifier = Modifier.weight(1f)) {
                            Text(node.name, fontSize = 13.sp, color = FmsortColors.Fg, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Text(listOfNotNull(node.type, node.category).joinToString(" · "), fontSize = 11.sp, color = FmsortColors.Muted)
                        }
                        Icon(Icons.Rounded.Add, contentDescription = "Open", tint = FmsortColors.Muted, modifier = Modifier.size(18.dp))
                    }
                }
            }
        }
    }
}
