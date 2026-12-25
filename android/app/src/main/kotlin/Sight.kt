package top.argoai.dive

import android.accessibilityservice.AccessibilityService
import android.graphics.Bitmap
import android.graphics.Rect
import android.os.Build
import android.os.SystemClock
import android.util.Base64
import android.view.Display
import android.view.WindowManager
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityWindowInfo
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.util.concurrent.CompletableFuture
import java.util.concurrent.TimeUnit
import kotlin.math.roundToInt

private const val MOST_THINGS = 1_500
private const val DEEPEST = 60
private const val LONGEST = 2_000
/** Numbers from this many looks back can still be used. */
private const val LOOKS = 4
private const val SIDE = 1_280
private const val QUALITY = 70
/** Android takes no more than about three pictures a second. */
private const val PICTURE_AGAIN_MS = 340L
private const val PICTURE_TRIES = 4
/** An app that has just been opened shows an empty page first. */
private const val EMPTY_MS = 2_500L
private const val LOOK_AGAIN_MS = 100L

class Gone(why: String) : Exception(why)

/** What is on the screen now, as a list and as a picture. */
class Sight(private val hands: AccessibilityService) {
    private val looks = ArrayDeque<Map<Int, AccessibilityNodeInfo>>()
    private var last = 0
    /** The window that is worked in, for its picture. */
    private var front: AccessibilityWindowInfo? = null
    private val screen get() = hands.getSystemService(WindowManager::class.java).maximumWindowMetrics.bounds

    /** The windows that can be used now, the topmost first. What a dialog covers is not one of them. */
    private fun windows(): List<AccessibilityWindowInfo> {
        val whole = screen
        val covers = { window: AccessibilityWindowInfo -> Rect().also(window::getBoundsInScreen).let { it.width().toLong() * it.height() > whole.width().toLong() * whole.height() * 8 / 10 } }
        val all = hands.windows.sortedByDescending { it.layer }
        // Notifications and quick settings, when they are pulled down.
        all.firstOrNull { it.type == AccessibilityWindowInfo.TYPE_SYSTEM && (it.isFocused || it.isActive) && covers(it) }?.let { return listOf(it) }
        val open = all.filter { it.type == AccessibilityWindowInfo.TYPE_APPLICATION }
        val last = open.indexOfFirst { it.isFocused || covers(it) }
        return if (last < 0) open else open.take(last + 1)
    }

    fun look(apps: Apps): JSONObject {
        val until = SystemClock.uptimeMillis() + EMPTY_MS
        while (true) {
            val seen = mutableMapOf<Int, AccessibilityNodeInfo>()
            val shown = see(apps, seen)
            if (SystemClock.uptimeMillis() > until || seen.values.any { it.isClickable || !it.text.isNullOrBlank() || !it.contentDescription.isNullOrBlank() }) {
                looks.addLast(seen)
                while (looks.size > LOOKS) looks.removeFirst()
                return shown
            }
            Thread.sleep(LOOK_AGAIN_MS)
        }
    }

    private fun see(apps: Apps, seen: MutableMap<Int, AccessibilityNodeInfo>): JSONObject {
        val whole = screen
        val used = windows()
        front = used.lastOrNull()
        val things = JSONArray()
        var owner = ""
        for (window in used) {
            val root = (if (Build.VERSION.SDK_INT >= 33) window.getRoot(AccessibilityNodeInfo.FLAG_PREFETCH_DESCENDANTS_HYBRID) else window.root) ?: continue
            owner = root.packageName?.toString().orEmpty()
            list(root, 0, seen, things)
        }
        return JSONObject()
            .put("id", if (owner.isEmpty()) 0 else apps.number(owner))
            .put("app", apps.name(owner))
            .put("title", front?.title?.toString().orEmpty())
            .put("w", whole.width()).put("h", whole.height())
            .put("things", things)
    }

    private fun list(node: AccessibilityNodeInfo, deep: Int, seen: MutableMap<Int, AccessibilityNodeInfo>, into: JSONArray) {
        if (into.length() >= MOST_THINGS || deep > DEEPEST || !node.isVisibleToUser) return
        val at = Rect().also(node::getBoundsInScreen)
        if (at.width() > 0 && at.height() > 0) {
            val id = ++last
            seen[id] = node
            into.put(thing(node, id, deep, at))
        }
        for (i in 0 until node.childCount) node.getChild(i)?.let { list(it, deep + 1, seen, into) }
    }

    private fun thing(node: AccessibilityNodeInfo, id: Int, deep: Int, at: Rect): JSONObject {
        val hint = node.hintText?.toString()
        val text = node.text?.toString()?.takeUnless { node.isShowingHintText || node.isPassword }
        val can = buildList {
            if (node.isClickable || node.isLongClickable) add("press")
            if (node.isEditable) add("write")
            if (node.isScrollable) add("scroll")
            if (node.isCheckable) add("check")
        }
        val states = buildList {
            if (node.isChecked) add("checked")
            if (node.isFocused) add("focused")
            if (node.isSelected) add("selected")
            if (!node.isEnabled) add("off")
            if (node.isPassword) add("secret")
        }
        var about = node.contentDescription?.toString()?.ifBlank { null } ?: if (node.isEditable) hint else null
        // Buttons without a word on them often still have one in the app's own code.
        if (about == null && can.isNotEmpty() && (node.isEditable || (node.childCount == 0 && text.isNullOrBlank())))
            about = node.viewIdResourceName?.substringAfterLast('/')?.replace('_', ' ')
        val kind = node.extras.getCharSequence("AccessibilityNodeInfo.roleDescription") ?: node.className ?: ""
        val thing = JSONObject().put("i", id).put("deep", deep).put("kind", kind.toString()).put("at", JSONArray(listOf(at.left, at.top, at.width(), at.height())))
        if (!text.isNullOrBlank()) thing.put("text", text.take(LONGEST))
        if (about != null) thing.put("about", about)
        if (can.isNotEmpty()) thing.put("can", JSONArray(can))
        if (states.isNotEmpty()) thing.put("is", JSONArray(states))
        return thing
    }

    /** What a number stands for, if it is still there. */
    fun find(id: Int): AccessibilityNodeInfo {
        val node = looks.firstNotNullOfOrNull { it[id] }
        if (node == null || !node.refresh()) throw Gone("That is no longer on the screen.")
        return node
    }

    /** The field that is written in now. */
    fun field(): AccessibilityNodeInfo =
        windows().firstNotNullOfOrNull { it.root?.findFocus(AccessibilityNodeInfo.FOCUS_INPUT)?.takeIf(AccessibilityNodeInfo::isEditable) }
            ?: throw Gone("No field is chosen. Press one first.")

    /** The largest thing that moves under a finger. */
    fun mover(): AccessibilityNodeInfo? =
        looks.lastOrNull()?.values?.filter { it.isScrollable }?.maxByOrNull { node -> Rect().also(node::getBoundsInScreen).let { it.width().toLong() * it.height() } }

    fun picture(): JSONObject {
        for (attempt in 1..PICTURE_TRIES) {
            val taken = CompletableFuture<Bitmap?>()
            val on = object : AccessibilityService.TakeScreenshotCallback {
                override fun onSuccess(shot: AccessibilityService.ScreenshotResult) {
                    shot.hardwareBuffer.use { buffer -> taken.complete(Bitmap.wrapHardwareBuffer(buffer, shot.colorSpace)?.copy(Bitmap.Config.ARGB_8888, false)) }
                }

                override fun onFailure(why: Int) {
                    if (why == AccessibilityService.ERROR_TAKE_SCREENSHOT_INTERVAL_TIME_SHORT) taken.complete(null) else taken.completeExceptionally(Gone("This app does not let anybody take its picture."))
                }
            }
            val window = front
            val at = Rect(screen)
            // A window by itself comes without Dive's own bar on top of it.
            if (window != null && Build.VERSION.SDK_INT >= 34) {
                window.getBoundsInScreen(at)
                hands.takeScreenshotOfWindow(window.id, hands.mainExecutor, on)
            } else {
                hands.takeScreenshot(Display.DEFAULT_DISPLAY, hands.mainExecutor, on)
            }
            val whole = try {
                taken.get(3, TimeUnit.SECONDS)
            } catch (error: java.util.concurrent.ExecutionException) {
                throw error.cause ?: error
            }
            if (whole != null) return drawn(whole, at)
            Thread.sleep(PICTURE_AGAIN_MS)
        }
        throw Gone("Android gave no picture.")
    }

    private fun drawn(whole: Bitmap, at: Rect): JSONObject {
        val part = minOf(1f, SIDE.toFloat() / maxOf(whole.width, whole.height))
        val small = Bitmap.createScaledBitmap(whole, (whole.width * part).roundToInt(), (whole.height * part).roundToInt(), true)
        val bytes = ByteArrayOutputStream().also { small.compress(Bitmap.CompressFormat.JPEG, QUALITY, it) }.toByteArray()
        return JSONObject()
            .put("data", Base64.encodeToString(bytes, Base64.NO_WRAP))
            .put("width", small.width).put("height", small.height)
            .put("x", at.left).put("y", at.top).put("w", at.width()).put("h", at.height())
    }
}
