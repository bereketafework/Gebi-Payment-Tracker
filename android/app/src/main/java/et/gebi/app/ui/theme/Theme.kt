package et.gebi.app.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ColorScheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

val Emerald = Color(0xFF0E6B47)
val EmeraldContainer = Color(0xFFD2F4E3)
val Gold = Color(0xFFB57B00)

/** Semantic colors not covered by Material roles (money direction, status badges). */
@Immutable
data class GebiColors(
    val credit: Color,
    val debit: Color,
    val creditContainer: Color,
    val debitContainer: Color,
    val warning: Color,
    val warningContainer: Color,
    val danger: Color,
    val dangerContainer: Color,
    val success: Color,
    val successContainer: Color,
    val neutralContainer: Color
)

private val LightExtra = GebiColors(
    credit = Color(0xFF137333), debit = Color(0xFFC5221F),
    creditContainer = Color(0xFFE6F4EA), debitContainer = Color(0xFFFCE8E6),
    warning = Color(0xFF8A5A00), warningContainer = Color(0xFFFFF0C2),
    danger = Color(0xFFB3261E), dangerContainer = Color(0xFFF9DEDC),
    success = Color(0xFF137333), successContainer = Color(0xFFD7F5DF),
    neutralContainer = Color(0xFFEDF2EF)
)

private val DarkExtra = GebiColors(
    credit = Color(0xFF6DD58C), debit = Color(0xFFFF8A80),
    creditContainer = Color(0xFF113A22), debitContainer = Color(0xFF4A1512),
    warning = Color(0xFFFFCA58), warningContainer = Color(0xFF3E2C00),
    danger = Color(0xFFFFB4AB), dangerContainer = Color(0xFF5C1A15),
    success = Color(0xFF6DD58C), successContainer = Color(0xFF123B20),
    neutralContainer = Color(0xFF222A26)
)

private val LightColors: ColorScheme = lightColorScheme(
    primary = Emerald, onPrimary = Color.White,
    primaryContainer = EmeraldContainer, onPrimaryContainer = Color(0xFF033822),
    secondary = Gold, onSecondary = Color.White,
    secondaryContainer = Color(0xFFFFE9B3), onSecondaryContainer = Color(0xFF3E2900),
    background = Color(0xFFF6F8F7), surface = Color(0xFFF6F8F7),
    surfaceVariant = Color(0xFFE3EAE6), surfaceContainer = Color(0xFFFFFFFF),
    surfaceContainerLow = Color(0xFFFFFFFF), surfaceContainerHigh = Color(0xFFEFF3F1),
    error = Color(0xFFB3261E)
)

private val DarkColors: ColorScheme = darkColorScheme(
    primary = Color(0xFF5AD59F), onPrimary = Color(0xFF003823),
    primaryContainer = Color(0xFF0A5135), onPrimaryContainer = Color(0xFFD2F4E3),
    secondary = Color(0xFFFFCA58), onSecondary = Color(0xFF3E2900),
    secondaryContainer = Color(0xFF5A4100), onSecondaryContainer = Color(0xFFFFE9B3),
    background = Color(0xFF0F1412), surface = Color(0xFF0F1412),
    surfaceVariant = Color(0xFF2A332E), surfaceContainer = Color(0xFF171D1A),
    surfaceContainerLow = Color(0xFF171D1A), surfaceContainerHigh = Color(0xFF1F2622)
)

private val AppTypography = Typography().let { t ->
    t.copy(
        displaySmall = t.displaySmall.copy(fontWeight = FontWeight.Bold),
        headlineMedium = t.headlineMedium.copy(fontWeight = FontWeight.Bold),
        headlineSmall = t.headlineSmall.copy(fontWeight = FontWeight.SemiBold),
        titleLarge = t.titleLarge.copy(fontWeight = FontWeight.SemiBold),
        titleMedium = t.titleMedium.copy(fontWeight = FontWeight.SemiBold)
    )
}

val AmountStyle = TextStyle(fontSize = 20.sp, fontWeight = FontWeight.Bold, letterSpacing = 0.sp)

val LocalGebiColors = staticCompositionLocalOf { LightExtra }

object GebiTheme {
    val colors: GebiColors @Composable get() = LocalGebiColors.current
}

@Composable
fun GebiTheme(themeMode: String = "system", content: @Composable () -> Unit) {
    val dark = when (themeMode) {
        "light" -> false
        "dark" -> true
        else -> isSystemInDarkTheme()
    }
    androidx.compose.runtime.CompositionLocalProvider(LocalGebiColors provides if (dark) DarkExtra else LightExtra) {
        MaterialTheme(
            colorScheme = if (dark) DarkColors else LightColors,
            typography = AppTypography,
            shapes = Shapes(
                small = RoundedCornerShape(10.dp),
                medium = RoundedCornerShape(16.dp),
                large = RoundedCornerShape(24.dp)
            ),
            content = content
        )
    }
}

