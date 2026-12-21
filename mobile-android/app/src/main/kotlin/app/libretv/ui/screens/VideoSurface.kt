package app.libretv.ui.screens

import android.view.GestureDetector
import android.view.MotionEvent
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.VideoSize
import androidx.media3.ui.PlayerView
import androidx.media3.ui.AspectRatioFrameLayout
import app.libretv.playback.Media3PlayerEngine
import app.libretv.playback.PlayPhase
import app.libretv.source.FailureKind
import app.libretv.ui.state.AppEvent
import app.libretv.ui.state.PlayerUi
import kotlinx.coroutines.delay

@Composable
internal fun VideoSurface(
    engine: Media3PlayerEngine,
    state: PlayerUi,
    onEvent: (AppEvent) -> Unit,
    modifier: Modifier = Modifier,
    fullScreen: Boolean = false,
    onVideoTap: (() -> Unit)? = null,
    onVideoDoubleTap: ((forward: Boolean) -> Unit)? = null,
    playbackSpeed: Float = 1f,
    onBufferingChanged: (Boolean) -> Unit = {},
) {
    val request = state.request ?: return
    val dispatch by rememberUpdatedState(onEvent)
    val reportBuffering by rememberUpdatedState(onBufferingChanged)
    val videoTap by rememberUpdatedState(onVideoTap)
    val videoDoubleTap by rememberUpdatedState(onVideoDoubleTap)
    val current by rememberUpdatedState(state)
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    var aspect by remember(engine) { mutableFloatStateOf(16f / 9f) }
    var seekDrag by remember(engine) { mutableFloatStateOf(0f) }
    key(engine) {
        Box(
            if (fullScreen) modifier.fillMaxSize()
            else modifier.fillMaxWidth().aspectRatio(aspect)
                .pointerInput(engine, state.generation) {
                    detectHorizontalDragGestures(
                        onDragStart = { seekDrag = 0f },
                        onHorizontalDrag = { _, amount -> seekDrag += amount },
                        onDragEnd = {
                            if (kotlin.math.abs(seekDrag) > 24f) {
                                val delta = (seekDrag * 3_000L).toLong()
                                val target = (current.positionMs + delta).coerceAtLeast(0L)
                                engine.seekTo(target)
                                dispatch(AppEvent.SeekTo(target))
                            }
                            seekDrag = 0f
                        },
                    )
                },
        ) {
        AndroidView(factory = { context ->
            PlayerView(context).also { view ->
                engine.prepare(request)
                val exo = requireNotNull(engine.player)
                view.player = exo
                view.useController = false
                view.setOnClickListener { videoTap?.invoke() }
                if (onVideoDoubleTap != null) {
                    val gestures = GestureDetector(context, object : GestureDetector.SimpleOnGestureListener() {
                        override fun onDown(event: MotionEvent): Boolean = true

                        override fun onSingleTapConfirmed(event: MotionEvent): Boolean = view.performClick()

                        override fun onDoubleTap(event: MotionEvent): Boolean {
                            videoDoubleTap?.invoke(event.x >= view.width / 2f)
                            return true
                        }
                    })
                    view.setOnTouchListener { _, event ->
                        gestures.onTouchEvent(event)
                        true
                    }
                }
                view.resizeMode = AspectRatioFrameLayout.RESIZE_MODE_FIT
                view.setShowFastForwardButton(true)
                view.setShowRewindButton(true)
                view.setShowNextButton(false)
                view.setShowPreviousButton(false)
                exo.addListener(object : Player.Listener {
                    override fun onPlaybackStateChanged(playbackState: Int) {
                        reportBuffering(playbackState == Player.STATE_BUFFERING)
                        when (playbackState) {
                            Player.STATE_READY -> dispatch(AppEvent.PlayerReady(state.generation, exo.duration.takeIf { it > 0 }))
                            Player.STATE_ENDED -> dispatch(AppEvent.PlayerEnded(state.generation, exo.currentPosition))
                        }
                    }
                    override fun onVideoSizeChanged(size: VideoSize) {
                        if (size.width > 0 && size.height > 0) aspect = size.width * size.pixelWidthHeightRatio / size.height
                    }
                    override fun onTracksChanged(tracks: androidx.media3.common.Tracks) {
                        dispatch(AppEvent.TracksReported(state.generation, engine.videoQualityOptions()))
                        engine.selectVideoQuality(current.qualityId)
                        dispatch(AppEvent.AudioTracksReported(state.generation, engine.audioTrackLabels()))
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
                exo.setPlaybackSpeed(playbackSpeed)
                exo.seekTo(state.positionMs)
                exo.playWhenReady = !state.startPaused && state.phase != PlayPhase.PAUSED
                exo.prepare()
            }
        }, modifier = Modifier.fillMaxSize())
        }
    }
    LaunchedEffect(engine, state.qualityId) {
        engine.selectVideoQuality(state.qualityId)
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
