package top.argoai.dive

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.AccessibilityService.GestureResultCallback
import android.accessibilityservice.GestureDescription
import android.graphics.Path
import android.graphics.Rect
import android.graphics.RectF
import android.os.Bundle
import android.view.ViewConfiguration
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityNodeInfo.AccessibilityAction
import org.json.JSONObject
import java.util.concurrent.CompletableFuture
import java.util.concurrent.TimeUnit

private const val TAP_MS = 40L
private const val BETWEEN_TAPS_MS = 90L
private const val SWIPE_MS = 260L

/** Does one thing on the screen, and says so in words when it did not work. */
class Touch(private val hands: Hands, private val sight: Sight, private val bar: Bar) {
    fun act(what: JSONObject) {
        when (what.getString("do")) {
            "press" -> press(sight.find(what.getInt("i")), what.getBoolean("long"), what.getInt("times"))
            "tap" -> tap(what.getDouble("x").toFloat(), what.getDouble("y").toFloat(), what.getBoolean("long"), what.getInt("times"))
            "write" -> write(if (what.has("i")) sight.find(what.getInt("i")) else sight.field(), what.getString("text"), what.getBoolean("add"))
            "scroll" -> scroll(if (what.has("i")) sight.find(what.getInt("i")) else sight.mover(), what.getString("to"), what.getInt("pages"))
            "key" -> key(what.getString("key"))
        }
    }

    private fun press(node: AccessibilityNodeInfo, long: Boolean, times: Int) {
        if (!node.isEnabled) throw Gone("That is switched off now.")
        if (long && node.performAction(AccessibilityNodeInfo.ACTION_LONG_CLICK)) return
        if (!long && times == 1 && node.isClickable && node.performAction(AccessibilityNodeInfo.ACTION_CLICK)) return
        val at = Rect().also(node::getBoundsInScreen)
        tap(at.exactCenterX(), at.exactCenterY(), long, times)
    }

    private fun tap(x: Float, y: Float, long: Boolean, times: Int) {
        val spot = Path().apply { moveTo(x, y) }
        val ms = if (long) ViewConfiguration.getLongPressTimeout() + 200L else TAP_MS
        gesture(List(times) { GestureDescription.StrokeDescription(spot, it * (ms + BETWEEN_TAPS_MS), ms) })
    }

    private fun gesture(strokes: List<GestureDescription.StrokeDescription>) = bar.through(room(strokes)) {
        val done = CompletableFuture<Boolean>()
        val sent = hands.dispatchGesture(
            GestureDescription.Builder().apply { strokes.forEach(::addStroke) }.build(),
            object : GestureResultCallback() {
                override fun onCompleted(gesture: GestureDescription?) {
                    done.complete(true)
                }

                override fun onCancelled(gesture: GestureDescription?) {
                    done.complete(false)
                }
            },
            null,
        )
        if (!sent || !done.get(5, TimeUnit.SECONDS)) throw Gone("Something else touched the screen meanwhile.")
    }

    /** What the fingers touch on their way. */
    private fun room(strokes: List<GestureDescription.StrokeDescription>): Rect {
        val all = RectF()
        for (stroke in strokes) RectF().also { stroke.path.computeBounds(it, true) }.let { if (all.isEmpty) all.set(it) else all.union(it) }
        return Rect().also(all::roundOut).apply { inset(-1, -1) }
    }

    private fun write(node: AccessibilityNodeInfo, text: String, add: Boolean) {
        if (!node.isFocused && !node.performAction(AccessibilityNodeInfo.ACTION_FOCUS)) press(node, false, 1)
        val (old, from, to) = if (add) chosen(node) else Triple("", 0, 0)
        put(node, old.replaceRange(from, to, text), from + text.length)
    }

    /** What is in the field, and which part of it is chosen; the end when nothing is known. */
    private fun chosen(node: AccessibilityNodeInfo): Triple<String, Int, Int> {
        val text = node.text?.toString().takeUnless { node.isShowingHintText }.orEmpty()
        val (a, b) = node.textSelectionStart to node.textSelectionEnd
        return if (a in 0..text.length && b in 0..text.length) Triple(text, minOf(a, b), maxOf(a, b)) else Triple(text, text.length, text.length)
    }

    private fun put(node: AccessibilityNodeInfo, text: String, cursor: Int) {
        val with = Bundle().apply { putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text) }
        if (!node.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, with)) throw Gone("That field does not take text.")
        choose(node, cursor, cursor)
    }

    private fun choose(node: AccessibilityNodeInfo, from: Int, to: Int): Boolean {
        val with = Bundle().apply {
            putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_START_INT, from)
            putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_END_INT, to)
        }
        return node.performAction(AccessibilityNodeInfo.ACTION_SET_SELECTION, with)
    }

    private fun key(name: String) {
        val done = when (name) {
            "back" -> hands.performGlobalAction(AccessibilityService.GLOBAL_ACTION_BACK)
            "home" -> hands.performGlobalAction(AccessibilityService.GLOBAL_ACTION_HOME)
            "recents" -> hands.performGlobalAction(AccessibilityService.GLOBAL_ACTION_RECENTS)
            "notifications" -> hands.performGlobalAction(AccessibilityService.GLOBAL_ACTION_NOTIFICATIONS)
            "quicksettings" -> hands.performGlobalAction(AccessibilityService.GLOBAL_ACTION_QUICK_SETTINGS)
            "enter" -> sight.field().performAction(AccessibilityAction.ACTION_IME_ENTER.id)
            "copy" -> sight.field().performAction(AccessibilityNodeInfo.ACTION_COPY)
            "cut" -> sight.field().performAction(AccessibilityNodeInfo.ACTION_CUT)
            "paste" -> sight.field().performAction(AccessibilityNodeInfo.ACTION_PASTE)
            "all" -> sight.field().let { choose(it, 0, it.text?.length ?: 0) }
            else -> {
                val field = sight.field()
                val (text, from, to) = chosen(field)
                val start = if (from == to) maxOf(0, from - 1) else from
                put(field, text.removeRange(start, to), start)
                true
            }
        }
        if (!done) throw Gone("$name does nothing here.")
    }

    private fun scroll(node: AccessibilityNodeInfo?, to: String, pages: Int) {
        val (sure, usual) = when (to) {
            "up" -> AccessibilityAction.ACTION_SCROLL_UP to AccessibilityAction.ACTION_SCROLL_BACKWARD
            "left" -> AccessibilityAction.ACTION_SCROLL_LEFT to AccessibilityAction.ACTION_SCROLL_BACKWARD
            "right" -> AccessibilityAction.ACTION_SCROLL_RIGHT to AccessibilityAction.ACTION_SCROLL_FORWARD
            else -> AccessibilityAction.ACTION_SCROLL_DOWN to AccessibilityAction.ACTION_SCROLL_FORWARD
        }
        for (page in 1..minOf(pages, 10)) {
            val can = node?.takeIf { it.refresh() }?.actionList.orEmpty()
            val action = if (sure in can) sure else usual.takeIf { it in can && to != "left" && to != "right" }
            if (action != null) {
                // At the end there is nothing left to do.
                if (node?.performAction(action.id) != true) return
            } else {
                // Not every app says that it can be scrolled.
                if (page > 1 && node != null) return
                swipe(node, to)
            }
            hands.settle()
        }
    }

    private fun swipe(node: AccessibilityNodeInfo?, to: String) {
        val room = Rect()
        if (node != null) node.getBoundsInScreen(room) else room.set(hands.resources.displayMetrics.let { Rect(0, 0, it.widthPixels, it.heightPixels) })
        val (x, y) = room.exactCenterX() to room.exactCenterY()
        val (far, high) = room.width() * 0.3f to room.height() * 0.3f
        val path = Path()
        when (to) {
            "up" -> path.apply { moveTo(x, y - high) }.lineTo(x, y + high)
            "left" -> path.apply { moveTo(x - far, y) }.lineTo(x + far, y)
            "right" -> path.apply { moveTo(x + far, y) }.lineTo(x - far, y)
            else -> path.apply { moveTo(x, y + high) }.lineTo(x, y - high)
        }
        gesture(listOf(GestureDescription.StrokeDescription(path, 0, SWIPE_MS)))
    }
}
