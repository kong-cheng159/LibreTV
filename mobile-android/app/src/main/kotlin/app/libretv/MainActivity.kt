package app.libretv

import android.content.pm.PackageManager
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import app.libretv.ui.FormFactor
import app.libretv.ui.LaunchEntry
import app.libretv.ui.LibreViewModel
import app.libretv.ui.chooseFormFactor
import app.libretv.ui.shell.PhoneApp
import app.libretv.ui.shell.TvApp
import app.libretv.ui.state.AppEvent
import app.libretv.ui.theme.LibreTheme

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val factor = chooseFormFactor(
            LaunchEntry.PHONE,
            packageManager.hasSystemFeature(PackageManager.FEATURE_LEANBACK),
            packageManager.hasSystemFeature(PackageManager.FEATURE_TOUCHSCREEN),
        )
        setContent { LibreRoot(factor) { finish() } }
    }
}

class TvActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent { LibreRoot(FormFactor.TV) { finish() } }
    }
}

@androidx.compose.runtime.Composable
private fun LibreRoot(factor: FormFactor, finish: () -> Unit) {
    LibreTheme {
        val viewModel: LibreViewModel = viewModel(factory = LibreViewModel.factory(factor))
        val state by viewModel.state.collectAsStateWithLifecycle()
        LaunchedEffect(viewModel) { viewModel.finish.collect { finish() } }
        BackHandler { viewModel.onEvent(AppEvent.Back) }
        if (state.formFactor == FormFactor.TV) TvApp(state, viewModel::onEvent) else PhoneApp(state, viewModel::onEvent)
    }
}
