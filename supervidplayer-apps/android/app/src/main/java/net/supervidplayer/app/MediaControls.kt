package net.supervidplayer.app

import android.content.Context
import android.media.MediaMetadata
import android.media.session.MediaSession
import android.media.session.PlaybackState
import org.json.JSONObject

/** The system's media controls: picture-in-picture buttons, headsets, remotes, Assistant and Now Playing on TV. */
class MediaControls(context: Context, private val run: (action: String, seconds: Double) -> Unit) {
    private val session = MediaSession(context, "SuperVidPlayer").apply {
        setCallback(object : MediaSession.Callback() {
            override fun onPlay() = run("play", 0.0)
            override fun onPause() = run("pause", 0.0)
            override fun onStop() = run("pause", 0.0)
            override fun onSkipToNext() = run("nexttrack", 0.0)
            override fun onSkipToPrevious() = run("previoustrack", 0.0)
            override fun onFastForward() = run("seekforward", 0.0)
            override fun onRewind() = run("seekbackward", 0.0)
            override fun onSeekTo(position: Long) = run("seekto", position / 1000.0)
        })
    }

    fun update(data: JSONObject) {
        val active = data.optBoolean("active")
        if (active) {
            session.setMetadata(MediaMetadata.Builder()
                .putString(MediaMetadata.METADATA_KEY_TITLE, data.optString("title"))
                .putString(MediaMetadata.METADATA_KEY_ARTIST, data.optString("artist"))
                .putLong(MediaMetadata.METADATA_KEY_DURATION, (data.optDouble("duration", 0.0) * 1000).toLong())
                .build())
            var actions = PlaybackState.ACTION_PLAY or PlaybackState.ACTION_PAUSE or PlaybackState.ACTION_PLAY_PAUSE or PlaybackState.ACTION_STOP or
                PlaybackState.ACTION_SEEK_TO or PlaybackState.ACTION_FAST_FORWARD or PlaybackState.ACTION_REWIND
            if (data.optBoolean("next")) actions = actions or PlaybackState.ACTION_SKIP_TO_NEXT
            if (data.optBoolean("previous")) actions = actions or PlaybackState.ACTION_SKIP_TO_PREVIOUS
            val playing = data.optBoolean("playing")
            session.setPlaybackState(PlaybackState.Builder().setActions(actions)
                .setState(if (playing) PlaybackState.STATE_PLAYING else PlaybackState.STATE_PAUSED, (data.optDouble("position", 0.0) * 1000).toLong(), if (playing) data.optDouble("rate", 1.0).toFloat() else 0f)
                .build())
        }
        session.isActive = active
    }

    fun release() = session.release()
}
