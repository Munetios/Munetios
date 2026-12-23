package net.supervidplayer.app

import android.Manifest
import android.content.ContentValues
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.provider.MediaStore
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.util.Base64
import android.webkit.JavascriptInterface
import org.json.JSONObject
import java.io.File

/** What the page can ask the phone or TV to do. Calls arrive on a WebView thread, and only the app's own pages are answered. */
class Bridge(private val activity: MainActivity) {
    private var speech: SpeechRecognizer? = null

    private fun ui(action: () -> Unit) = activity.runOnUiThread { if (!activity.isDestroyed && activity.onOwnPage()) action() }

    @JavascriptInterface fun ready(value: String) = ui { activity.pageReady() }
    @JavascriptInterface fun setTheme(theme: String) = ui { activity.setLightBars(status = theme == "light", navigation = theme.startsWith("light")) }
    @JavascriptInterface fun setPlaying(state: String) = ui { activity.setPlaying(state) }
    @JavascriptInterface fun setMedia(json: String) = ui { activity.media.update(JSONObject(json)) }
    @JavascriptInterface fun exit(value: String) = ui { activity.finish() }

    @JavascriptInterface fun share(json: String) = ui {
        val data = JSONObject(json)
        val text = listOf(data.optString("text"), data.optString("url")).filter { it.isNotBlank() }.joinToString("\n")
        val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text).putExtra(Intent.EXTRA_SUBJECT, data.optString("title"))
        activity.startActivity(Intent.createChooser(send, data.optString("title").ifBlank { null }))
    }

    @JavascriptInterface fun saveFile(name: String, type: String, base64: String) = ui {
        Thread {
            val saved = runCatching { save(name.replace(Regex("[\\\\/:*?\"<>|\\p{Cntrl}]"), "_"), type, Base64.decode(base64, Base64.DEFAULT)) }.isSuccess
            activity.runOnUiThread { activity.script("window.SVPApp?.saved($saved)") }
        }.start()
    }

    private fun save(name: String, type: String, bytes: ByteArray) {
        if (Build.VERSION.SDK_INT >= 29) {
            val values = ContentValues().apply {
                put(MediaStore.Downloads.DISPLAY_NAME, name); put(MediaStore.Downloads.MIME_TYPE, type.substringBefore(';'))
                put(MediaStore.Downloads.IS_PENDING, 1)
            }
            val resolver = activity.contentResolver
            val uri = checkNotNull(resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values))
            try { checkNotNull(resolver.openOutputStream(uri)).use { it.write(bytes) } } catch (error: Exception) { resolver.delete(uri, null, null); throw error }
            resolver.update(uri, ContentValues().apply { put(MediaStore.Downloads.IS_PENDING, 0) }, null, null)
        } else File(activity.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), name).writeBytes(bytes)
    }

    // ---- voice search
    @JavascriptInterface fun hasSpeech(): Boolean = !BuildConfig.TV && SpeechRecognizer.isRecognitionAvailable(activity)

    @JavascriptInterface fun startSpeech(language: String) = ui {
        if (activity.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) listen(language)
        else activity.askPermissions(arrayOf(Manifest.permission.RECORD_AUDIO)) { granted ->
            if (granted) listen(language) else { emit("error", "not-allowed"); emit("end") }
        }
    }
    @JavascriptInterface fun stopSpeech(value: String) = ui { speech?.stopListening() }
    @JavascriptInterface fun cancelSpeech(value: String) = ui { release() }

    private fun emit(type: String, value: String = "") = activity.script("window.SVPAppSpeech?.(${JSONObject.quote(type)},${JSONObject.quote(value)})")
    fun release() { speech?.destroy(); speech = null }

    private fun listen(language: String) {
        release()
        speech = SpeechRecognizer.createSpeechRecognizer(activity).apply {
            setRecognitionListener(object : RecognitionListener {
                override fun onReadyForSpeech(params: Bundle?) = emit("start")
                override fun onPartialResults(results: Bundle?) { text(results)?.let { emit("partial", it) } }
                override fun onResults(results: Bundle?) { text(results)?.let { emit("result", it) }; emit("end"); release() }
                override fun onError(error: Int) {
                    emit("error", if (error == SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS) "not-allowed" else "no-speech"); emit("end"); release()
                }
                private fun text(results: Bundle?) = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()?.takeIf { it.isNotBlank() }
                override fun onBeginningOfSpeech() {}
                override fun onRmsChanged(rmsdB: Float) {}
                override fun onBufferReceived(buffer: ByteArray?) {}
                override fun onEndOfSpeech() {}
                override fun onEvent(eventType: Int, params: Bundle?) {}
            })
            startListening(Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
                .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_WEB_SEARCH)
                .putExtra(RecognizerIntent.EXTRA_LANGUAGE, language).putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true))
        }
    }
}
