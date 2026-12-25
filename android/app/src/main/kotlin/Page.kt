package top.argoai.dive

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Color
import android.net.Uri
import android.view.KeyEvent
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.IOException

/** Reserved for pages that an app carries itself, so nothing on the internet is ever behind it. */
private const val HOST = "appassets.androidplatform.net"
private val KINDS = mapOf("html" to "text/html", "js" to "text/javascript", "css" to "text/css", "woff2" to "font/woff2")

/** A page asks for something: `done` takes the answer, once. */
class Ask(val name: String, val with: JSONObject, private val answer: (Result<Any?>) -> Unit) {
    fun done(value: Any? = null) = answer(Result.success(value))
    fun failed(why: Throwable) = answer(Result.failure(why))
}

/** One of the app's own pages. It can show nothing else, and only it can ask for things. */
@SuppressLint("SetJavaScriptEnabled", "ViewConstructor")
class Page(context: Context, part: String, private val answer: (Ask) -> Unit) : WebView(context) {
    private val shared = Shared.of(context)
    var back: () -> Unit = {}

    init {
        setBackgroundColor(Color.TRANSPARENT)
        overScrollMode = OVER_SCROLL_NEVER
        settings.javaScriptEnabled = true
        settings.allowFileAccess = false
        settings.allowContentAccess = false
        settings.mediaPlaybackRequiresUserGesture = false
        setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
        webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = true
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest) = file(request.url)
        }
        webChromeClient = object : WebChromeClient() {
            override fun onPermissionRequest(request: PermissionRequest) {
                if (request.origin.host == HOST) request.grant(arrayOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE)) else request.deny()
            }
        }
        addJavascriptInterface(this, "android")
        shared.pages += this
        loadUrl("https://$HOST/page.html#$part")
    }

    private fun file(url: Uri): WebResourceResponse {
        val name = url.lastPathSegment.orEmpty()
        val missing = WebResourceResponse("text/plain", "utf-8", 404, "Not here", emptyMap(), ByteArrayInputStream(ByteArray(0)))
        if (url.host != HOST) return missing
        return try {
            WebResourceResponse(KINDS[name.substringAfterLast('.')] ?: return missing, "utf-8", context.assets.open(name))
        } catch (_: IOException) {
            missing
        }
    }

    @JavascriptInterface
    fun call(id: Int, name: String, args: String) {
        val ask = Ask(name, JSONObject(args)) { result ->
            say(JSONObject().put("id", id).put("ok", result.isSuccess).put("value", result.getOrElse { it.message ?: "It did not work." } ?: JSONObject.NULL))
        }
        post { if (!shared.answer(ask, this)) answer(ask) }
    }

    /** News nobody asked for. */
    fun tell(event: String, value: Any? = null) = say(JSONObject().put("event", event).put("value", value ?: JSONObject.NULL))

    private fun say(news: JSONObject) {
        post { evaluateJavascript("window.fromAndroid?.($news)", null) }
    }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (event.keyCode != KeyEvent.KEYCODE_BACK) return super.dispatchKeyEvent(event)
        if (event.action == KeyEvent.ACTION_UP) back()
        return true
    }

    override fun destroy() {
        shared.leave(this)
        super.destroy()
    }
}
