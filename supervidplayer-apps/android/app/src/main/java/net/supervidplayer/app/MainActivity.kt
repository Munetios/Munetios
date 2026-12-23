package net.supervidplayer.app

import android.Manifest
import android.annotation.SuppressLint
import android.app.DownloadManager
import android.app.PictureInPictureParams
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.util.Rational
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.*
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import org.json.JSONObject

/** The one screen of SuperVidPlayer: phones and tablets (mobile flavor) and Android TV (tv flavor). */
class MainActivity : ComponentActivity() {
    private lateinit var root: FrameLayout
    private lateinit var web: WebView
    private lateinit var origin: Uri
    private lateinit var bridge: Bridge
    lateinit var media: MediaControls
        private set
    private var insetScript = ""
    private var fullscreen: View? = null
    private var fullscreenDone: WebChromeClient.CustomViewCallback? = null
    private var playing: Rational? = null
    private var fileCallback: ValueCallback<Array<Uri>>? = null
    private var permissionResult: ((Boolean) -> Unit)? = null

    private val chooseFiles = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        val data = result.data
        val clip = data?.clipData
        val files = when {
            result.resultCode != RESULT_OK -> null
            clip != null -> Array(clip.itemCount) { clip.getItemAt(it).uri }
            else -> data?.data?.let { arrayOf(it) }
        }
        fileCallback?.onReceiveValue(files); fileCallback = null
    }
    private val requestPermissions = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { result ->
        permissionResult?.invoke(result.isNotEmpty() && result.values.all { it }); permissionResult = null
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        if (Build.VERSION.SDK_INT >= 29) window.isNavigationBarContrastEnforced = false
        origin = Uri.parse(BuildConfig.ORIGIN)
        // Debug builds only: adb shell am start ... --es origin http://localhost:3977
        if (BuildConfig.DEBUG) {
            intent.getStringExtra("origin")?.let { origin = Uri.parse(it) }
            WebView.setWebContentsDebuggingEnabled(true)
        }
        bridge = Bridge(this)
        media = MediaControls(this) { action, value -> script("(window.SVPApp?.media || window.SVPMediaSession?.run)?.('$action', $value)") }
        val bundle = WebBundle(assets, origin)
        web = WebView(this).apply {
            setBackgroundColor(Color.TRANSPARENT)
            isVerticalScrollBarEnabled = false
            overScrollMode = View.OVER_SCROLL_NEVER
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                mediaPlaybackRequiresUserGesture = false
                allowFileAccess = false
                allowContentAccess = false
                mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
                userAgentString = "$userAgentString SuperVidPlayer/${BuildConfig.VERSION_NAME}${if (BuildConfig.TV) " TV" else ""}"
            }
            addJavascriptInterface(bridge, "SVPNative")
            webViewClient = Client(bundle)
            webChromeClient = Chrome()
            setDownloadListener { url, _, disposition, type, _ -> download(url, disposition, type) }
        }
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, false)
        ServiceWorkerController.getInstance().setServiceWorkerClient(object : ServiceWorkerClient() {
            override fun shouldInterceptRequest(request: WebResourceRequest) = bundle.respond(request)
        })
        root = FrameLayout(this)
        root.addView(web, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        setContentView(root)
        ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            val keyboard = insets.getInsets(WindowInsetsCompat.Type.ime()).bottom
            // The page draws behind the bars and pads itself; the keyboard makes the page shorter
            view.setPadding(0, 0, 0, keyboard)
            val scale = resources.displayMetrics.density
            val sides = listOf(bars.top, bars.right, if (keyboard > 0) 0 else bars.bottom, bars.left).joinToString(",") { "%.1f".format(java.util.Locale.ROOT, it / scale) }
            insetScript = "window.SVPApp?.setInsets?.($sides)"
            script(insetScript)
            WindowInsetsCompat.CONSUMED
        }
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) { override fun handleOnBackPressed() = goBack() })
        if (savedInstanceState == null && handleReturn(intent)) return
        if (savedInstanceState == null || web.restoreState(savedInstanceState) == null) web.loadUrl(addressOf(intent))
    }

    private val sso by lazy { getSharedPreferences("browser_signin", MODE_PRIVATE) }
    private val hex = Regex("[0-9a-f]{64}")
    private val callback = "/api/auth/svp-sso/callback"
    private var fallback: String? = null
    private var showLoginAfterCallback = false

    private fun mobileSite() = !BuildConfig.TV && origin.toString().trimEnd('/') == "https://supervidplayer.net"

    private fun handleReturn(intent: Intent): Boolean {
        val uri = intent.data ?: return false
        if (!mobileSite() || uri.path != callback) return false
        val state = uri.getQueryParameter("state").orEmpty()
        val code = uri.getQueryParameter("code")
        if (uri.scheme != "https" || uri.encodedAuthority != "supervidplayer.net" ||
            uri.encodedPath != callback || !hex.matches(state) || state != sso.getString("state", null) ||
            uri.getQueryParameters("state").size != 1 || uri.getQueryParameters("code").size > 1 ||
            (code != null && !hex.matches(code))) {
            // A regular browser SSO redirect belongs to the browser that owns its verifier.
            if (uri.scheme == "https" && uri.encodedAuthority == "supervidplayer.net" && uri.encodedPath == callback && !uri.getBooleanQueryParameter("fromBrowser", false)) {
                val browser = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_APP_BROWSER)
                    .resolveActivity(packageManager)?.packageName
                if (browser != null && browser != packageName && browser != "android") {
                    try { startActivity(Intent(Intent.ACTION_VIEW, uri).setPackage(browser)) }
                    catch (_: ActivityNotFoundException) { }
                }
            }
            if (web.url == null) web.loadUrl(addressOf(Intent()))
            return true
        }
        fallback = sso.getString("fallback", null)
        val age = System.currentTimeMillis() - sso.getLong("started", 0L)
        sso.edit().clear().apply()
        if (age !in 0L..120000L) {
            web.loadUrl(fallback ?: addressOf(Intent()))
            return true
        }
        // The server checks the HttpOnly verifier cookie and redeems the code once.
        val result = origin.buildUpon().path(callback).appendQueryParameter("state", state)
        showLoginAfterCallback = code == null
        if (code != null) result.appendQueryParameter("code", code)
        web.loadUrl(result.build().toString())
        return true
    }

    private fun addressOf(intent: Intent): String {
        val link = intent.data
        return if (!BuildConfig.TV && link != null && link.host == origin.host) link.buildUpon().scheme(origin.scheme).encodedAuthority(origin.encodedAuthority).build().toString()
        else origin.toString().trimEnd('/') + BuildConfig.START
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        if (handleReturn(intent)) return
        if (intent.data != null && !BuildConfig.TV) {
            val url = JSONObject.quote(addressOf(intent))
            script("window.SVPApp ? window.SVPApp.open($url) : location.assign($url)")
        }
    }

    // ------------------------------------------------------------------ used by the bridge
    fun script(code: String, result: ((String) -> Unit)? = null) = web.evaluateJavascript(code, result)
    fun onOwnPage() = Uri.parse(web.url ?: "").let { it.scheme == origin.scheme && it.authority == origin.authority }
    fun pageReady() { script(insetScript); followTextSize(resources.configuration) }

    // Text follows the font size chosen in Android's settings. The TV layout is already drawn for reading from a sofa.
    private fun followTextSize(config: Configuration) {
        if (BuildConfig.TV) { web.settings.textZoom = 100; return }
        web.settings.textZoom = (config.fontScale * 100).toInt()
        script("window.SVPApp?.setTextScale?.(${config.fontScale})")
    }
    override fun onConfigurationChanged(newConfig: Configuration) { super.onConfigurationChanged(newConfig); followTextSize(newConfig) }
    fun askPermissions(names: Array<String>, done: (Boolean) -> Unit) { permissionResult?.invoke(false); permissionResult = done; requestPermissions.launch(names) }

    fun setLightBars(status: Boolean, navigation: Boolean) {
        root.setBackgroundColor(if (navigation) 0xFFFDF0F8.toInt() else 0xFF160822.toInt())
        WindowCompat.getInsetsController(window, root).apply { isAppearanceLightStatusBars = status; isAppearanceLightNavigationBars = navigation }
    }

    fun setPlaying(state: String) {
        val size = state.split(':').mapNotNull { it.toIntOrNull() }.takeIf { it.size == 2 && it.all { side -> side > 0 } }
        playing = size?.let { (width, height) ->
            val ratio = width.toDouble() / height
            if (ratio in 0.42..2.38) Rational(width, height) else if (ratio < 1) Rational(9, 21) else Rational(21, 9)
        }
        if (playing != null) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        if (Build.VERSION.SDK_INT >= 31 && hasPictureInPicture()) setPictureInPictureParams(pictureParams())
    }

    // ------------------------------------------------------------------ picture-in-picture
    private fun hasPictureInPicture() = !BuildConfig.TV && packageManager.hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE)
    private fun pictureParams() = PictureInPictureParams.Builder().apply {
        playing?.let { setAspectRatio(it) }
        if (Build.VERSION.SDK_INT >= 31) { setAutoEnterEnabled(playing != null); setSeamlessResizeEnabled(true) }
    }.build()
    override fun onUserLeaveHint() {
        super.onUserLeaveHint()
        if (Build.VERSION.SDK_INT < 31 && playing != null && hasPictureInPicture()) runCatching { enterPictureInPictureMode(pictureParams()) }
    }
    override fun onPictureInPictureModeChanged(isInPictureInPictureMode: Boolean, newConfig: Configuration) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig)
        script("window.SVPApp?.setPictureInPicture?.($isInPictureInPictureMode)")
    }
    override fun onStart() { super.onStart(); web.onResume() }
    override fun onStop() {
        super.onStop()
        script("document.querySelectorAll('video').forEach(video => video.pause())")
        CookieManager.getInstance().flush()
    }
    override fun onSaveInstanceState(outState: Bundle) { super.onSaveInstanceState(outState); web.saveState(outState) }
    override fun onDestroy() { bridge.release(); media.release(); root.removeView(web); web.destroy(); super.onDestroy() }

    // ------------------------------------------------------------------ keys
    private fun goBack() {
        if (fullscreen != null) { web.webChromeClient?.onHideCustomView(); return }
        script("(window.SVPApp || window.SVPTV)?.back?.()") { handled ->
            when {
                handled == "true" -> Unit
                handled == "null" && web.canGoBack() -> web.goBack()
                BuildConfig.TV -> finish()
                else -> moveTaskToBack(true)
            }
        }
    }
    @SuppressLint("RestrictedApi") // Activity.dispatchKeyEvent is public; lint reports androidx's own override of it
    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        val action = when (event.keyCode) {
            KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE, KeyEvent.KEYCODE_HEADSETHOOK -> "toggle"
            KeyEvent.KEYCODE_MEDIA_PLAY -> "play"
            KeyEvent.KEYCODE_MEDIA_PAUSE, KeyEvent.KEYCODE_MEDIA_STOP -> "pause"
            KeyEvent.KEYCODE_MEDIA_FAST_FORWARD, KeyEvent.KEYCODE_MEDIA_SKIP_FORWARD -> "forward"
            KeyEvent.KEYCODE_MEDIA_REWIND, KeyEvent.KEYCODE_MEDIA_SKIP_BACKWARD -> "back"
            KeyEvent.KEYCODE_MEDIA_NEXT -> "next"
            KeyEvent.KEYCODE_MEDIA_PREVIOUS -> "previous"
            KeyEvent.KEYCODE_CAPTIONS -> "captions"
            KeyEvent.KEYCODE_SEARCH -> "search"
            else -> null
        }
        if (BuildConfig.TV && action != null) {
            if (event.action == KeyEvent.ACTION_DOWN) script("window.SVPTV?.media('$action')")
            return true
        }
        return super.dispatchKeyEvent(event)
    }

    // ------------------------------------------------------------------ links and downloads
    private fun openOutside(url: Uri) {
        if (url.scheme !in setOf("https", "http", "mailto")) return
        try { startActivity(Intent(Intent.ACTION_VIEW, url).addCategory(Intent.CATEGORY_BROWSABLE)) } catch (_: ActivityNotFoundException) {}
    }
    private fun download(url: String, disposition: String?, type: String?) {
        val address = Uri.parse(url)
        if (address.scheme !in setOf("https", "http") || address.authority != origin.authority) return
        val name = URLUtil.guessFileName(url, disposition, type)
        val request = DownloadManager.Request(address).setTitle(name).setMimeType(type)
            .addRequestHeader("User-Agent", web.settings.userAgentString)
            .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
        CookieManager.getInstance().getCookie(url)?.let { request.addRequestHeader("Cookie", it) }
        if (Build.VERSION.SDK_INT >= 29) request.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name)
        else request.setDestinationInExternalFilesDir(this, Environment.DIRECTORY_DOWNLOADS, name)
        getSystemService(DownloadManager::class.java).enqueue(request)
    }

    private inner class Client(private val bundle: WebBundle) : WebViewClient() {
        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest) = bundle.respond(request)
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            val url = request.url
            if (mobileSite() && request.isForMainFrame && request.method == "GET") {
                if (showLoginAfterCallback && request.isRedirect && url.scheme == "https" && url.encodedAuthority == "supervidplayer.net") {
                    showLoginAfterCallback = false
                    view.loadUrl(fallback ?: addressOf(Intent()))
                    return true
                }
                if (url.scheme == "https" && url.encodedAuthority == "supervidplayer.net" &&
                    url.path in setOf("/signin", "/signin/") && !request.isRedirect &&
                    url.queryParameterNames.all { it == "continue" } && onOwnPage()) {
                    fallback = url.toString()
                    val destination = url.getQueryParameter("continue")
                        ?.takeIf { it.startsWith("/supervidplayer/") && !it.contains('\\') } ?: BuildConfig.START
                    view.loadUrl(origin.buildUpon().path("/api/auth/svp-sso/start")
                        .appendQueryParameter("native", "1").appendQueryParameter("continue", destination).build().toString())
                    return true
                }
                if (url.scheme == "https" && url.encodedAuthority == "video.munetios.com" &&
                    url.encodedPath == "/api/auth/svp-sso/authorize" && request.isRedirect &&
                    url.getQueryParameter("target") == "https://supervidplayer.net") {
                    val state = url.getQueryParameter("state").orEmpty()
                    if (!hex.matches(state) || !hex.matches(url.getQueryParameter("challenge").orEmpty())) return true
                    val login = fallback ?: "https://supervidplayer.net/signin/"
                    sso.edit().putString("state", state).putString("fallback", login)
                        .putLong("started", System.currentTimeMillis()).apply()
                    CookieManager.getInstance().flush()
                    try {
                        val browserUrl = url.buildUpon().appendQueryParameter("android", "1").build()
                        startActivity(Intent(Intent.ACTION_VIEW, browserUrl).addCategory(Intent.CATEGORY_BROWSABLE))
                    } catch (_: ActivityNotFoundException) {
                        sso.edit().clear().apply()
                        view.loadUrl(login)
                    }
                    return true
                }
            }
            if (!request.isForMainFrame || url.scheme == origin.scheme && url.authority == origin.authority) return false
            openOutside(url)
            return true
        }
        // Google doesn't allow signing in inside a web view, so its button would only lead to an error page
        override fun onPageCommitVisible(view: WebView, url: String) {
            if (onOwnPage() && Uri.parse(url).path?.startsWith("/signin") == true)
                script("{const s=document.createElement('style');s.textContent='#googleSignIn,#googleSignInDivider{display:none!important}';document.head.append(s)}")
        }
        // The app's own pages are bundled, so this is a page that needs the network (sign-in, Studio): go back to the app
        override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, errorResponse: WebResourceResponse) {
            if (mobileSite() && request.isForMainFrame && request.url.path == callback) {
                showLoginAfterCallback = false
                view.loadUrl(fallback ?: addressOf(Intent()))
            }
        }
        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
            if (request.isForMainFrame) showLoginAfterCallback = false
            if (request.isForMainFrame && request.url.path != BuildConfig.START) view.loadUrl(origin.toString().trimEnd('/') + BuildConfig.START)
        }
        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean { recreate(); return true }
    }

    private inner class Chrome : WebChromeClient() {
        override fun onShowCustomView(view: View, callback: CustomViewCallback) {
            if (fullscreen != null) { callback.onCustomViewHidden(); return }
            fullscreen = view; fullscreenDone = callback
            view.setBackgroundColor(Color.BLACK)
            root.addView(view, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
            WindowCompat.getInsetsController(window, root).apply {
                systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                hide(WindowInsetsCompat.Type.systemBars())
            }
            if (!BuildConfig.TV) requestedOrientation = if ((playing?.toFloat() ?: 1.78f) >= 1f) ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE else ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT
        }
        override fun onHideCustomView() {
            val view = fullscreen ?: return
            fullscreen = null
            root.removeView(view)
            WindowCompat.getInsetsController(window, root).show(WindowInsetsCompat.Type.systemBars())
            if (!BuildConfig.TV) requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
            fullscreenDone?.onCustomViewHidden(); fullscreenDone = null
        }
        override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
            fileCallback?.onReceiveValue(null); fileCallback = callback
            // Several types (video/mp4, .mov, image/*) need the system picker with a type list
            val types = params.acceptTypes.flatMap { it.split(',') }.map { it.trim() }.filter { it.isNotEmpty() }
                .mapNotNull { if (it.startsWith(".")) MimeTypeMap.getSingleton().getMimeTypeFromExtension(it.drop(1).lowercase()) else it }.distinct()
            val pick = Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType(types.singleOrNull() ?: "*/*")
                .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.mode == FileChooserParams.MODE_OPEN_MULTIPLE)
            if (types.size > 1) pick.putExtra(Intent.EXTRA_MIME_TYPES, types.toTypedArray())
            return try { chooseFiles.launch(pick); true } catch (_: ActivityNotFoundException) { fileCallback?.onReceiveValue(null); fileCallback = null; true }
        }
        override fun onPermissionRequest(request: PermissionRequest) = runOnUiThread {
            val needed = request.resources.mapNotNull {
                when (it) { PermissionRequest.RESOURCE_AUDIO_CAPTURE -> it to Manifest.permission.RECORD_AUDIO; PermissionRequest.RESOURCE_VIDEO_CAPTURE -> it to Manifest.permission.CAMERA; else -> null }
            }
            if (BuildConfig.TV || needed.isEmpty() || request.origin.authority != origin.authority) { request.deny(); return@runOnUiThread }
            val grant = { request.grant(needed.map { it.first }.toTypedArray()) }
            if (needed.all { checkSelfPermission(it.second) == PackageManager.PERMISSION_GRANTED }) grant()
            else askPermissions(needed.map { it.second }.toTypedArray()) { if (it) grant() else request.deny() }
        }
        override fun getDefaultVideoPoster(): android.graphics.Bitmap = android.graphics.Bitmap.createBitmap(1, 1, android.graphics.Bitmap.Config.ARGB_8888)
    }
}
