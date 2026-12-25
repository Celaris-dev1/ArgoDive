package top.argoai.dive

import android.Manifest
import android.annotation.TargetApi
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.RecognitionListener
import android.speech.RecognitionSupport
import android.speech.RecognitionSupportCallback
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import java.util.Locale

/** Something may go wrong this often in a row before the person is told that nothing can be heard. */
private const val MOST_ERRORS = 4
private const val AGAIN_MS = 150L

/** Listens until it is told to stop, and says what it hears while it is being said. */
class Ears(private val context: Context, private val tell: (String, Any?) -> Unit) : RecognitionListener {
    private val main = Handler(Looper.getMainLooper())
    private var listener: SpeechRecognizer? = null
    private var on = false
    private var errors = 0
    /** Whether the phone hears by itself, without the internet. */
    private var here = false
    /** Whether it knows the language for that. Finding out only when somebody talks would cost their first words. */
    private var knows = false
    private val wanted = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
        .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
        .putExtra(RecognizerIntent.EXTRA_LANGUAGE, Locale.getDefault().toLanguageTag())
        .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)

    init {
        if (Build.VERSION.SDK_INT >= 33 && SpeechRecognizer.isOnDeviceRecognitionAvailable(context)) learn()
    }

    @TargetApi(33)
    private fun learn() {
        val asked = SpeechRecognizer.createOnDeviceSpeechRecognizer(context)
        asked.checkRecognitionSupport(wanted, context.mainExecutor, object : RecognitionSupportCallback {
            override fun onSupportResult(support: RecognitionSupport) {
                knows = Locale.getDefault().toLanguageTag() in support.installedOnDeviceLanguages
                asked.destroy()
            }

            override fun onError(error: Int) = asked.destroy()
        })
    }

    /** Why it cannot listen, or nothing. */
    fun start(): String? {
        if (context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) return "blocked"
        val online = SpeechRecognizer.isRecognitionAvailable(context)
        here = Build.VERSION.SDK_INT >= 31 && (knows || !online) && SpeechRecognizer.isOnDeviceRecognitionAvailable(context)
        if (!here && !online) return "missing"
        on = true
        errors = 0
        listen()
        return null
    }

    private fun listen() {
        if (!on) return
        val ears = listener ?: (if (here && Build.VERSION.SDK_INT >= 31) SpeechRecognizer.createOnDeviceSpeechRecognizer(context) else SpeechRecognizer.createSpeechRecognizer(context)).also {
            it.setRecognitionListener(this)
            listener = it
        }
        ears.startListening(wanted)
    }

    fun stop() {
        on = false
        main.removeCallbacksAndMessages(null)
        listener?.destroy()
        listener = null
    }

    private fun words(results: Bundle?): String = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull().orEmpty()
    override fun onPartialResults(results: Bundle?) {
        val words = words(results)
        if (on && words.isNotBlank()) tell("words", words)
    }

    override fun onResults(results: Bundle?) {
        if (!on) return
        errors = 0
        val words = words(results)
        if (words.isNotBlank()) {
            tell("words", words)
            tell("over", null)
        }
        again()
    }

    override fun onError(error: Int) {
        if (!on) return
        when (error) {
            // Nobody has said anything yet.
            SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> again()
            SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> give("blocked")
            else -> {
                errors += 1
                if (errors > MOST_ERRORS) return give("missing")
                // The last one may still be closing.
                if (here && error != SpeechRecognizer.ERROR_RECOGNIZER_BUSY && SpeechRecognizer.isRecognitionAvailable(context)) {
                    here = false
                    knows = false
                }
                listener?.destroy()
                listener = null
                again()
            }
        }
    }

    private fun give(why: String) {
        stop()
        tell("deaf", why)
    }

    private fun again() {
        main.postDelayed(::listen, AGAIN_MS * (errors + 1))
    }

    override fun onRmsChanged(loud: Float) {
        if (on) tell("level", ((loud + 2) / 12).coerceIn(0f, 1f).toDouble())
    }

    override fun onReadyForSpeech(params: Bundle?) {
        if (on) tell("ready", null)
    }

    override fun onBeginningOfSpeech() = Unit
    override fun onBufferReceived(buffer: ByteArray?) = Unit
    override fun onEndOfSpeech() = Unit
    override fun onEvent(type: Int, params: Bundle?) = Unit
}

/** Says things out loud with the phone's own voice. */
class Mouth(context: Context) {
    private var ready = false
    private var first: String? = null
    private var over: () -> Unit = {}
    private val voice: TextToSpeech = TextToSpeech(context) { how -> begin(how) }

    private fun begin(how: Int) {
        ready = how == TextToSpeech.SUCCESS
        val waiting = first ?: return
        first = null
        if (ready) speak(waiting) else over()
    }

    fun say(text: String, over: () -> Unit) {
        this.over = over
        if (ready) speak(text) else first = text
    }

    private fun speak(text: String) {
        voice.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
            override fun onStart(id: String?) = Unit
            override fun onDone(id: String?) = over()
            @Deprecated("Android still calls it.")
            override fun onError(id: String?) = over()
        })
        voice.speak(text, TextToSpeech.QUEUE_FLUSH, null, "dive")
    }

    fun hush() {
        first = null
        if (ready) voice.stop()
    }
}
