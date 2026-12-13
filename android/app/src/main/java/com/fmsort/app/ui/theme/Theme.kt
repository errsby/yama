package com.fmsort.app.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp

object FmsortColors {
    val Bg = Color(0xFF09090B)
    val Panel = Color(0xFF0F0F12)
    val Glass = Color(0xF20E0E11)
    val Card = Color(0xFF121215)
    val Hover = Color(0xFF18181B)
    val Border = Color(0xFF27272A)
    val RowBorder = Color(0xFF1C1C20)
    val BorderSubtle = Color(0x18FFFFFF)
    val Selection = Color(0xFF1E293B)
    val Fg = Color(0xFFFAFAFA)
    val Muted = Color(0xFFA1A1AA)
    val MutedDim = Color(0xFF71717A)
    val Accent = Color(0xFFE4E4E7)
    val Blue = Color(0xFF60A5FA)
    val Indigo = Color(0xFF818CF8)
    val Purple = Color(0xFFA855F7)
    val Cyan = Color(0xFF38BDF8)
    val Green = Color(0xFF22C55E)
    val Amber = Color(0xFFF59E0B)
    val Red = Color(0xFFF87171)
    val RedBg = Color(0xFF450A0A)
}

private val DarkScheme = darkColorScheme(
    primary = FmsortColors.Fg,
    onPrimary = FmsortColors.Bg,
    secondary = FmsortColors.Blue,
    onSecondary = Color.Black,
    background = FmsortColors.Bg,
    onBackground = FmsortColors.Fg,
    surface = FmsortColors.Panel,
    onSurface = FmsortColors.Fg,
    surfaceVariant = FmsortColors.Hover,
    onSurfaceVariant = FmsortColors.Muted,
    outline = FmsortColors.Border,
    error = FmsortColors.Red
)

val MonoTextStyle = TextStyle(
    fontFamily = FontFamily.Monospace,
    fontSize = 11.5.sp,
    letterSpacing = 0.sp
)

private val FmsortTypography = Typography(
    titleLarge = TextStyle(
        fontWeight = FontWeight.Bold,
        fontSize = 20.sp,
        letterSpacing = (-0.4).sp,
        color = FmsortColors.Fg
    ),
    titleMedium = TextStyle(
        fontWeight = FontWeight.SemiBold,
        fontSize = 14.sp,
        color = FmsortColors.Fg
    ),
    bodyMedium = TextStyle(
        fontWeight = FontWeight.Normal,
        fontSize = 13.sp,
        color = FmsortColors.Fg
    ),
    bodySmall = TextStyle(
        fontWeight = FontWeight.Normal,
        fontSize = 11.5.sp,
        color = FmsortColors.Muted
    ),
    labelSmall = TextStyle(
        fontWeight = FontWeight.Medium,
        fontSize = 10.5.sp,
        color = FmsortColors.Muted
    )
)

@Composable
fun FmsortTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = DarkScheme,
        typography = FmsortTypography,
        content = content
    )
}
