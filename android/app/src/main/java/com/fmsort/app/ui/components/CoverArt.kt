package com.fmsort.app.ui.components

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.QueueMusic
import androidx.compose.material.icons.rounded.Album
import androidx.compose.material.icons.rounded.History
import androidx.compose.material.icons.rounded.MusicNote
import androidx.compose.material.icons.rounded.Person
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import coil.compose.AsyncImage
import coil.request.ImageRequest
import coil.size.Precision
import com.fmsort.app.data.model.SystemConstants
import com.fmsort.app.ui.theme.FmsortColors

private val PALETTES: List<List<Color>> = listOf(
    listOf(Color(0xFF0A0017), Color(0xFFFF007F), Color(0xFF00F0FF), Color(0xFFFFE600), Color(0xFF7928CA)),
    listOf(Color(0xFF180B2A), Color(0xFFFF0055), Color(0xFFFF5400), Color(0xFFFFBD00), Color(0xFF00F5D4)),
    listOf(Color(0xFF09090E), Color(0xFFF72585), Color(0xFF7209B7), Color(0xFF3A0CA3), Color(0xFF4CC9F0)),
    listOf(Color(0xFF0D0E12), Color(0xFFD4AF37), Color(0xFF64748B), Color(0xFF06B6D4), Color(0xFFF59E0B)),
    listOf(Color(0xFF10002B), Color(0xFF3C096C), Color(0xFF7B2CBF), Color(0xFFC77DFF), Color(0xFFE0AAFF)),
    listOf(Color(0xFF061D12), Color(0xFF2A9D8F), Color(0xFFE9C46A), Color(0xFFF4A261), Color(0xFFE76F51)),
    listOf(Color(0xFF020B14), Color(0xFF00C6FF), Color(0xFF0072FF), Color(0xFF38EF7D), Color(0xFF11998E)),
    listOf(Color(0xFF13091E), Color(0xFFA855F7), Color(0xFFC084FC), Color(0xFFE9D5FF), Color(0xFFF3E8FF)),
    listOf(Color(0xFF0A0F1D), Color(0xFF3B82F6), Color(0xFF10B981), Color(0xFFF59E0B), Color(0xFFEC4899)),
    listOf(Color(0xFF0D0007), Color(0xFF9F1239), Color(0xFFE11D48), Color(0xFFFB7185), Color(0xFFFDA4AF))
)

fun getFunkyPalette(seed: String): List<Color> {
    val h = fnv1a(seed.ifBlank { "fmsort" })
    return PALETTES[(h % PALETTES.size).toInt()]
}

private fun fnv1a(str: String): Long {
    var h = 2166136261L
    for (ch in str) {
        h = h xor ch.code.toLong()
        h = (h * 16777619L) and 0xFFFFFFFFL
    }
    return h
}

@Composable
fun CoverArt(
    src: String?,
    seed: String,
    size: Dp = 40.dp,
    cornerRadius: Dp = 6.dp,
    isCircle: Boolean = false,
    isSystem: Boolean = false,
    nodeId: String? = null,
    nodeType: String = if (isCircle) "Artist" else "Album",
    modifier: Modifier = Modifier
) {
    val shape = if (isCircle) CircleShape else RoundedCornerShape(cornerRadius)

    if (isSystem || SystemConstants.isSystemNode(nodeId)) {
        Box(
            modifier = modifier
                .size(size)
                .clip(shape)
                .background(
                    Brush.linearGradient(
                        listOf(Color(0xFF1D1B2E), Color(0xFF111827))
                    )
                )
                .border(1.dp, FmsortColors.Cyan.copy(alpha = 0.4f), shape),
            contentAlignment = Alignment.Center
        ) {
            Icon(
                imageVector = Icons.Rounded.History,
                contentDescription = "Recently Played",
                tint = FmsortColors.Cyan,
                modifier = Modifier.size(size * 0.56f)
            )
        }
        return
    }

    val cleanSrc = src?.trim().orEmpty()
    val isFolderLike = nodeType.equals("Folder", ignoreCase = true)
    val useLightweightTile = isFolderLike && size < 36.dp
    val context = LocalContext.current
    val density = LocalDensity.current
    val targetPx = remember(size, density.density) {
        with(density) { size.roundToPx().coerceAtLeast(32) }
    }
    val imageModel = remember(cleanSrc, targetPx, context) {
        if (cleanSrc.isBlank()) null
        else ImageRequest.Builder(context)
            .data(cleanSrc)
            .size(targetPx)
            .precision(Precision.INEXACT)
            .crossfade(false)
            .build()
    }
    val tileBrush = remember(seed, useLightweightTile) {
        if (!useLightweightTile) null
        else {
            val palette = getFunkyPalette(seed)
            Brush.linearGradient(
                listOf(
                    palette[0],
                    palette[1].copy(alpha = 0.72f),
                    palette[4].copy(alpha = 0.55f)
                )
            )
        }
    }

    Box(
        modifier = modifier
            .size(size)
            .clip(shape)
            .then(
                if (tileBrush != null) Modifier.background(tileBrush)
                else Modifier.background(if (!isFolderLike) Color(0xFF15151A) else Color(0xFF09090B))
            )
            .border(1.dp, FmsortColors.BorderSubtle, shape),
        contentAlignment = Alignment.Center
    ) {
        if (isFolderLike && !useLightweightTile) {
            GenerativeArt(seed = seed, modifier = Modifier.fillMaxSize())
        } else if (!isFolderLike) {
            val fallbackIcon = when {
                isCircle || nodeType.equals("Artist", ignoreCase = true) -> Icons.Rounded.Person
                nodeType.equals("Playlist", ignoreCase = true) -> Icons.AutoMirrored.Rounded.QueueMusic
                nodeType.equals("Track", ignoreCase = true) -> Icons.Rounded.MusicNote
                else -> Icons.Rounded.Album
            }
            Icon(
                imageVector = fallbackIcon,
                contentDescription = seed,
                tint = FmsortColors.Muted,
                modifier = Modifier.size(size * 0.54f)
            )
        }
        if (imageModel != null) {
            AsyncImage(
                model = imageModel,
                contentDescription = seed,
                contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxSize()
            )
        }
    }
}

@Composable
fun GenerativeArt(seed: String, modifier: Modifier = Modifier) {
    val palette = remember(seed) {
        val h = fnv1a(seed.ifBlank { "fmsort" })
        PALETTES[(h % PALETTES.size).toInt()]
    }
    val hash = remember(seed) { fnv1a(seed.ifBlank { "fmsort" }) }

    Canvas(modifier = modifier) {
        val w = this.size.width
        val h = this.size.height
        drawRect(
            brush = Brush.linearGradient(
                colors = listOf(palette[0], palette[1].copy(alpha = 0.45f), palette[4].copy(alpha = 0.35f)),
                start = Offset.Zero,
                end = Offset(w, h)
            )
        )
        val style = (hash % 3L).toInt()
        when (style) {
            0 -> {
                drawCircle(
                    color = palette[2].copy(alpha = 0.45f),
                    radius = w * 0.42f,
                    center = Offset(w * 0.7f, h * 0.3f)
                )
                drawCircle(
                    color = palette[3].copy(alpha = 0.7f),
                    radius = w * 0.25f,
                    center = Offset(w * 0.35f, h * 0.65f),
                    style = Stroke(width = (w * 0.06f).coerceAtLeast(2f))
                )
            }
            1 -> {
                drawRect(
                    color = palette[2].copy(alpha = 0.5f),
                    topLeft = Offset(w * 0.12f, h * 0.12f),
                    size = Size(w * 0.55f, h * 0.55f)
                )
                drawCircle(
                    color = palette[3].copy(alpha = 0.65f),
                    radius = w * 0.22f,
                    center = Offset(w * 0.68f, h * 0.68f)
                )
            }
            else -> {
                for (i in 1..3) {
                    drawCircle(
                        color = palette[i].copy(alpha = 0.55f),
                        radius = w * (0.45f - i * 0.1f),
                        center = Offset(w * 0.5f, h * 0.5f),
                        style = Stroke(width = (w * 0.05f).coerceAtLeast(1.5f))
                    )
                }
            }
        }
    }
}
