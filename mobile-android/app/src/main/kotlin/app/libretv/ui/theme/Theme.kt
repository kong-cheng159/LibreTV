package app.libretv.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

private val Colors = darkColorScheme(
    primary = Color(0xFF7C5CFF),
    onPrimary = Color.White,
    background = Color(0xFF12141A),
    surface = Color(0xFF1C1F27),
    onBackground = Color(0xFFE8E8EE),
    onSurface = Color(0xFFE8E8EE),
)

@Composable
fun LibreTheme(content: @Composable () -> Unit) {
    MaterialTheme(colorScheme = Colors, content = content)
}
