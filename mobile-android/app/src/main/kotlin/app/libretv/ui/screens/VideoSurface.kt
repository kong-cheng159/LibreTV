package app.libretv.ui.screens

import android.view.SurfaceView
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.VideoSize
import app.libretv.playback.Media3PlayerEngine
import app.libretv.playback.PlayPhase
import app.libretv.source.FailureKind
import app.libretv.ui.state.AppEvent
import app.libretv.ui.state.PlayerUi
import kotlinx.coroutines.delay

@Composable
internal fun VideoSurface(engine: Media3PlayerEngine, state: PlayerUi, onEvent: (AppEvent) -> Unit) {
    val request = state.request ?: return
    val dispatch by rememberUpdatedState(onEvent)
    val current by rememberUpdatedState(state)
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    var aspect by remember(engine) { mutableFloatStateOf(16f / 9f) }
    key(engine) {
        AndroidView(factory = { context ->
            SurfaceView(context).also { surface ->
                engine.prepare(request)
                val exo = requireNotNull(engine.player)
                exo.setVideoSurfaceView(surface)
                exo.addListener(object : Player.Listener {
                    override fun onPlaybackStateChanged(playbackState: Int) {
                        when (playbackState) {
                            Player.STATE_READY -> dispatch(AppEvent.PlayerReady(state.generation, exo.duration.takeIf { it > 0 }))
                            Player.STATE_ENDED -> dispatch(AppEvent.Tick(state.generation, exo.duration.coerceAtLeast(exo.currentPosition)))
                        }
                    }
                    override fun onVideoSizeChanged(size: VideoSize) {
                        if (size.width > 0 && size.height > 0) aspect = size.width * size.pixelWidthHeightRatio / size.height
                    }
                    override fun onRenderedFirstFrame() {
                        android.util.Log.i("LibrePlayback", "Rendered first video frame")
                    }
                    override fun onPlayerError(error: PlaybackException) {
                        android.util.Log.w("LibrePlayback", error.errorCodeName)
                        val kind = if (error.errorCode in 2000..2999) FailureKind.UNREACHABLE else FailureKind.DECODE_FAILED
                        dispatch(AppEvent.PlayerFailed(state.generation, kind))
                    }
                })
                exo.seekTo(state.positionMs)
                exo.prepare()
                exo.play()
            }
        }, modifier = Modifier.fillMaxWidth().aspectRatio(aspect))
    }
    DisposableEffect(engine, lifecycle) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_STOP) {
                engine.pause()
                if (current.phase == PlayPhase.PLAYING) dispatch(AppEvent.TogglePlay)
            }
        }
        lifecycle.addObserver(observer)
        onDispose { lifecycle.removeObserver(observer); engine.release() }
    }
    LaunchedEffect(engine) {
        while (true) {
            delay(500)
            engine.player?.takeIf { it.isPlaying }?.let { dispatch(AppEvent.Tick(state.generation, it.currentPosition)) }
        }
    }
}
