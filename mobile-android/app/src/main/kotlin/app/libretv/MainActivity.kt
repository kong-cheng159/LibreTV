package app.libretv

import android.content.pm.PackageManager
import android.os.Bundle
import android.view.Window
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.compose.ui.platform.LocalContext
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import app.libretv.ui.FormFactor
import app.libretv.ui.LaunchEntry
import app.libretv.ui.LibreViewModel
import app.libretv.ui.chooseFormFactor
import app.libretv.ui.shell.PhoneApp
import app.libretv.ui.shell.TvApp
import app.libretv.ui.state.AppEvent
import app.libretv.ui.state.Overlay
import app.libretv.ui.theme.LibreTheme

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val factor = chooseFormFactor(
            LaunchEntry.PHONE,
            packageManager.hasSystemFeature(PackageManager.FEATURE_LEANBACK),
            packageManager.hasSystemFeature(PackageManager.FEATURE_TOUCHSCREEN),
        )
        setContent { LibreRoot(factor, window) { finish() } }
    }
}

class TvActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent { LibreRoot(FormFactor.TV, window) { finish() } }
    }
}

@androidx.compose.runtime.Composable
private fun LibreRoot(factor: FormFactor, window: Window, finish: () -> Unit) {
    LibreTheme {
        val viewModel: LibreViewModel = viewModel(factory = LibreViewModel.factory(factor, LocalContext.current.applicationContext))
        val state by viewModel.state.collectAsStateWithLifecycle()
        LaunchedEffect(viewModel) { viewModel.finish.collect { finish() } }
        BackHandler { viewModel.onEvent(AppEvent.Back) }
        if (state.overlay == Overlay.PLAYER) {
            DisposableEffect(window) {
                val controller = WindowCompat.getInsetsController(window, window.decorView)
                val previousBehavior = controller.systemBarsBehavior
                controller.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                controller.hide(WindowInsetsCompat.Type.systemBars())
                onDispose {
                    controller.show(WindowInsetsCompat.Type.systemBars())
                    controller.systemBarsBehavior = previousBehavior
                }
            }
        }
        if (state.formFactor == FormFactor.TV) TvApp(state, viewModel::onEvent) else PhoneApp(state, viewModel::onEvent)
    }
}
