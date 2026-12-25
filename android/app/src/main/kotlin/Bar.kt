package top.argoai.dive

import android.annotation.SuppressLint
import android.graphics.PixelFormat
import android.graphics.Rect
import android.view.Gravity
import android.view.MotionEvent
import android.view.ViewConfiguration
import android.view.WindowInsets
import android.view.WindowManager
import android.view.accessibility.AccessibilityWindowInfo
import android.view.inputmethod.InputMethodManager
import android.widget.FrameLayout
import kotlin.math.abs
import kotlin.math.roundToInt

/** As much room as the bar ever takes. */
private const val ROOM_DP = 440
/** Where the eyes wait at first, counted from below, out of the way of thumbs and buttons. */
private const val WAITS_AT = 0.38f

/** Dive's bar over the other apps. Its window is never larger than what can be seen of it, so everything else can still be touched. */
class Bar(private val hands: Hands, answer: (Ask) -> Unit) {
    private val windows = hands.getSystemService(WindowManager::class.java)
    private val density get() = hands.resources.displayMetrics.density
    private val page = Page(hands, "bar", answer)
    private val frame = Frame()
    private val how = WindowManager.LayoutParams(
        1, 1, WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
        WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS or WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED,
        PixelFormat.TRANSLUCENT,
    ).apply {
        gravity = Gravity.TOP or Gravity.LEFT
        layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
        title = "Argo Dive"
    }
    /** What can be seen, inside the room. */
    private var seen = Rect(0, 0, 1, 1)
    private var resting = true
    private var waits = WAITS_AT

    init {
        frame.addView(page)
        page.back = { page.tell("close") }
        windows.addView(frame, how)
        place()
    }

    fun close() {
        windows.removeViewImmediate(frame)
        page.destroy()
    }

    fun area(x: Double, y: Double, w: Double, h: Double) {
        val px = { value: Double -> (value * density).roundToInt() }
        seen = Rect(px(x), px(y), px(x + w), px(y + h))
        place()
    }

    fun mode(mode: String, typing: Boolean) {
        resting = mode == "rest"
        if (!typing) typing(false)
        place()
    }

    /** Only while the person writes to Dive does the keyboard belong to the bar. */
    fun typing(on: Boolean) {
        val was = how.flags
        how.flags = if (on) was and WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE.inv() else was or WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
        if (how.flags == was) return
        windows.updateViewLayout(frame, how)
        if (on) page.post {
            page.requestFocus()
            hands.getSystemService(InputMethodManager::class.java).showSoftInput(page, 0)
        }
    }

    /** While Dive touches the screen, the bar must not be what it touches. */
    fun through(touch: () -> Unit) {
        val set = { on: Boolean ->
            frame.post {
                how.flags = if (on) how.flags or WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE else how.flags and WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE.inv()
                if (frame.isAttachedToWindow) windows.updateViewLayout(frame, how)
            }
        }
        set(true)
        // The window takes a moment to change.
        Thread.sleep(40)
        try {
            touch()
        } finally {
            set(false)
        }
    }

    fun place() {
        val metrics = windows.maximumWindowMetrics
        val screen = metrics.bounds
        val edge = metrics.windowInsets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
        val (width, height) = screen.width() - edge.left - edge.right to minOf((ROOM_DP * density).toInt(), screen.height() - edge.top - edge.bottom)
        val keyboard = hands.windows.firstOrNull { it.type == AccessibilityWindowInfo.TYPE_INPUT_METHOD }?.let { Rect().also(it::getBoundsInScreen).top }
        val floor = when {
            resting -> screen.height() - (screen.height() * waits).roundToInt()
            else -> minOf(screen.height() - edge.bottom, keyboard ?: Int.MAX_VALUE)
        }
        val top = maxOf(floor - height, 0)
        val part = Rect(seen).apply { if (!intersect(0, 0, width, height)) set(0, height - 1, 1, height) }
        val size = page.layoutParams as FrameLayout.LayoutParams
        if (size.width != width || size.height != height) page.layoutParams = FrameLayout.LayoutParams(width, height)
        page.translationX = -part.left.toFloat()
        page.translationY = -part.top.toFloat()
        val next = Rect(edge.left + part.left, top + part.top, part.width(), part.height())
        if (next == Rect(how.x, how.y, how.width, how.height)) return
        how.x = next.left
        how.y = next.top
        how.width = next.right
        how.height = next.bottom
        windows.updateViewLayout(frame, how)
    }

    /** The eyes can be moved up and down along their edge. */
    @SuppressLint("ViewConstructor")
    private inner class Frame : FrameLayout(hands) {
        private var from = 0f
        private var began = 0f
        private val slop = ViewConfiguration.get(hands).scaledTouchSlop

        override fun onInterceptTouchEvent(event: MotionEvent): Boolean {
            if (event.action == MotionEvent.ACTION_DOWN) {
                from = event.rawY
                began = waits
            }
            return resting && event.action == MotionEvent.ACTION_MOVE && abs(event.rawY - from) > slop
        }

        @SuppressLint("ClickableViewAccessibility")
        override fun onTouchEvent(event: MotionEvent): Boolean {
            if (event.action != MotionEvent.ACTION_MOVE) return true
            waits = (began - (event.rawY - from) / windows.maximumWindowMetrics.bounds.height()).coerceIn(0.08f, 0.85f)
            place()
            return true
        }
    }
}
