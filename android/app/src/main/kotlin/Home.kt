package top.argoai.dive

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.WindowInsets
import android.widget.FrameLayout
import android.window.OnBackInvokedDispatcher

/** The page behind the app's icon. */
class Home : Activity() {
    private lateinit var page: Page
    /** Who waits for an answer to a question Android asks the person. */
    private val waiting = mutableMapOf<Int, Ask>()

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        page = Page(this, "home", ::answer)
        val room = FrameLayout(this)
        room.setBackgroundColor(Color.WHITE)
        room.addView(page)
        // Keeps clear of the bars, the camera and the keyboard.
        room.setOnApplyWindowInsetsListener { view, insets ->
            val taken = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout() or WindowInsets.Type.ime())
            view.setPadding(taken.left, taken.top, taken.right, taken.bottom)
            WindowInsets.CONSUMED
        }
        setContentView(room)
        page.back = { page.tell("back") }
        if (Build.VERSION.SDK_INT >= 33) onBackInvokedDispatcher.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT) { page.tell("back") }
        asked(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        asked(intent)
    }

    /** The bar over other apps cannot ask for the microphone itself. */
    private fun asked(intent: Intent) {
        if (intent.getBooleanExtra(MIC, false)) requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), 0)
    }

    private fun answer(ask: Ask) {
        when (ask.name) {
            "used" -> ask.done(Hands.now != null)
            "leave" -> ask.done(moveTaskToBack(true))
            "allow" -> when (ask.with.getString("what")) {
                "camera" -> permit(Manifest.permission.CAMERA, ask)
                "mic" -> permit(Manifest.permission.RECORD_AUDIO, ask)
                "use" -> {
                    startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
                    ask.done()
                }
                "install" -> {
                    startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.fromParts("package", packageName, null)))
                    ask.done()
                }
                else -> {
                    startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null)))
                    ask.done()
                }
            }
            else -> ask.failed(IllegalArgumentException(ask.name))
        }
    }

    private fun permit(what: String, ask: Ask) {
        if (checkSelfPermission(what) == PackageManager.PERMISSION_GRANTED) return ask.done(true)
        val key = waiting.size + 1
        waiting[key] = ask
        requestPermissions(arrayOf(what), key)
    }

    override fun onRequestPermissionsResult(key: Int, names: Array<out String>, answers: IntArray) {
        super.onRequestPermissionsResult(key, names, answers)
        waiting.remove(key)?.done(answers.firstOrNull() == PackageManager.PERMISSION_GRANTED)
    }

    override fun onStart() {
        super.onStart()
        shown = true
    }

    override fun onStop() {
        shown = false
        super.onStop()
    }

    override fun onResume() {
        super.onResume()
        page.tell("shown")
    }

    override fun onDestroy() {
        page.destroy()
        super.onDestroy()
    }

    companion object {
        const val MIC = "mic"
        /** Whether the person is looking at it. */
        @Volatile
        var shown = false
            private set
    }
}
