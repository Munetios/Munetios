package net.supervidplayer.app

import android.content.res.AssetManager
import android.net.Uri
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import java.io.IOException

/**
 * Serves the bundled web client on the site's own origin, so the app opens instantly (and offline) while the API,
 * cookies, sign-in and uploads work exactly as on the web. Anything that isn't bundled goes to the network.
 */
class WebBundle(private val assets: AssetManager, private val origin: Uri) {
    private val app = Regex("^/supervidplayer/(?!studio(?:/|$)|guidelines(?:/|$)|embed(?:/|$)|tv(?:/|$))[^.]*$|^/supervidplayer/@[^/]+/?$")

    fun respond(request: WebResourceRequest): WebResourceResponse? {
        if (request.method != "GET") return null
        val url = request.url
        if (url.toString().substringBefore('?') == "https://api.munetios.com/beautiful-css/beautiful.css") return open("beautiful.css")
        if (url.scheme != origin.scheme || url.authority != origin.authority) return null
        val path = url.path ?: return null
        if (path.startsWith("/api/") || path.contains("..")) return null
        val page = request.isForMainFrame || request.requestHeaders["Accept"]?.startsWith("text/html") == true
        return when {
            page && BuildConfig.TV && path.trimEnd('/') == "/supervidplayer/tv" -> open("supervidplayer/tv/index.html")
            page && !BuildConfig.TV && app.matches(path) -> open("supervidplayer/index.html")
            path.endsWith("/") -> open(path.drop(1) + "index.html")
            path.substringAfterLast('/').contains('.') -> open(path.drop(1))
            else -> null
        }
    }

    private fun open(file: String): WebResourceResponse? = try {
        val type = types[file.substringAfterLast('.').lowercase()] ?: "application/octet-stream"
        val charset = if (type.startsWith("text/") || type.endsWith("json") || type.endsWith("svg+xml")) "utf-8" else null
        val headers = mapOf("Cache-Control" to "no-cache", "X-Content-Type-Options" to "nosniff", "Access-Control-Allow-Origin" to "*")
        WebResourceResponse(type, charset, 200, "OK", headers, assets.open("web/$file"))
    } catch (_: IOException) { null }

    private companion object {
        val types = mapOf(
            "html" to "text/html", "js" to "text/javascript", "mjs" to "text/javascript", "css" to "text/css", "json" to "application/json",
            "svg" to "image/svg+xml", "png" to "image/png", "jpg" to "image/jpeg", "webp" to "image/webp", "ico" to "image/x-icon",
            "ttf" to "font/ttf", "woff2" to "font/woff2", "wasm" to "application/wasm", "txt" to "text/plain", "md" to "text/plain",
        )
    }
}
