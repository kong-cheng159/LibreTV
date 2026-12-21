package app.libretv.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp

private val Colors = darkColorScheme(
    primary = Color(0xFFFFC857),
    onPrimary = Color(0xFF201500),
    primaryContainer = Color(0xFF4A3715),
    onPrimaryContainer = Color(0xFFFFE7A8),
    secondary = Color(0xFF88A9FF),
    onSecondary = Color(0xFF08142C),
    background = Color(0xFF080F1D),
    surface = Color(0xFF101B2D),
    surfaceVariant = Color(0xFF192941),
    onBackground = Color(0xFFF3F6FA),
    onSurface = Color(0xFFF3F6FA),
    onSurfaceVariant = Color(0xFF9AA9BC),
    error = Color(0xFFFF8585),
)

@Composable
fun LibreTheme(content: @Composable () -> Unit) {
    val type = androidx.compose.material3.Typography(
        displayLarge = TextStyle(fontSize = 28.sp, lineHeight = 32.sp, fontWeight = FontWeight.SemiBold),
        headlineSmall = TextStyle(fontSize = 20.sp, lineHeight = 24.sp, fontWeight = FontWeight.SemiBold),
        titleLarge = TextStyle(fontSize = 16.sp, lineHeight = 21.sp, fontWeight = FontWeight.SemiBold),
        titleMedium = TextStyle(fontSize = 14.sp, lineHeight = 18.sp, fontWeight = FontWeight.Medium),
        bodyLarge = TextStyle(fontSize = 13.sp, lineHeight = 18.sp),
        bodyMedium = TextStyle(fontSize = 12.sp, lineHeight = 16.sp),
        bodySmall = TextStyle(fontSize = 10.sp, lineHeight = 14.sp),
        labelLarge = TextStyle(fontSize = 12.sp, lineHeight = 16.sp, fontWeight = FontWeight.Medium),
        labelMedium = TextStyle(fontSize = 10.sp, lineHeight = 13.sp, fontWeight = FontWeight.Medium),
    )
    MaterialTheme(colorScheme = Colors, typography = type, content = content)
}
