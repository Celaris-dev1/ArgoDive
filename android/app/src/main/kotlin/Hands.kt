package top.argoai.dive

import android.accessibilityservice.AccessibilityService
import android.content.Intent
import android.content.res.Configuration
import android.os.SystemClock
import android.view.accessibility.AccessibilityEvent
import java.util.concurrent.Executors

/** The screen is still once nothing has moved for this long. It gets a moment to begin, and is not waited for forever. */
private const val STILL_MS = 120L
private const val BEGIN_MS = 80L
private const val MOST_MS = 1_200L

/** Dive over every other app: its bar, and what it uses the phone with. Android runs this for as long as the person lets it. */
class Hands : AccessibilityService() {
    /** One thing after the other, away from the screen's own thread. */
    private val work = Executors.newSingleThreadExecutor()
    private val sight = Sight(this)
    private val apps by lazy { Apps(this) }
    private var bar: Bar? = null
    @Volatile
    private var moved = 0L

    override fun onServiceConnected() {
        now = this
        bar?.close()
        bar = Bar(this, ::answer)
        if (Shared.of(this).update.waited()) startActivity(Intent(this, Home::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }

    val resting get() = bar?.resting != false

    private fun answer(ask: Ask) {
        val bar = bar ?: return ask.failed(IllegalStateException("Dive is off."))
        val with = ask.with
        when (ask.name) {
            "area" -> ask.done(bar.area(with.getDouble("x"), with.getDouble("y"), with.getDouble("w"), with.getDouble("h")))
            "mode" -> ask.done(bar.mode(with.getString("mode"), with.getBoolean("typing")))
            "typing" -> ask.done(bar.typing(true))
            "home" -> ask.done(startActivity(Intent(this, Home::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)))
            "allow" -> ask.done(startActivity(Intent(this, Home::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK).putExtra(Home.MIC, true)))
            "look" -> does(ask) { sight.look(apps) }
            "picture" -> does(ask) { sight.picture() }
            "act" -> does(ask) { Touch(this, sight, bar).act(with) }
            "open" -> does(ask) { apps.open(with) }
            "settle" -> does(ask) { settle() }
            else -> ask.failed(IllegalArgumentException(ask.name))
        }
    }

    private fun does(ask: Ask, job: () -> Any?) {
        work.execute {
            try {
                ask.done(job().takeUnless { it == Unit })
            } catch (error: Exception) {
                ask.failed(error)
            }
        }
    }

    fun settle() {
        val from = SystemClock.uptimeMillis()
        Thread.sleep(BEGIN_MS)
        while (SystemClock.uptimeMillis() - from < MOST_MS) {
            val still = SystemClock.uptimeMillis() - maxOf(moved, from)
            if (still >= STILL_MS) return
            Thread.sleep(STILL_MS - still)
        }
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent) {
        // Dive's own bar moves all the time.
        if (event.packageName != packageName) moved = SystemClock.uptimeMillis()
        if (event.eventType == AccessibilityEvent.TYPE_WINDOWS_CHANGED) bar?.place()
    }

    override fun onConfigurationChanged(new: Configuration) {
        super.onConfigurationChanged(new)
        bar?.place()
    }

    override fun onInterrupt() = Unit

    override fun onUnbind(intent: Intent?): Boolean {
        now = null
        bar?.close()
        bar = null
        return super.onUnbind(intent)
    }

    override fun onDestroy() {
        work.shutdownNow()
        super.onDestroy()
    }

    companion object {
        /** The one that runs, while the person lets it. */
        var now: Hands? = null
            private set
    }
}
