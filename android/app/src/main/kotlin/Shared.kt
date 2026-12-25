package top.argoai.dive

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.InetSocketAddress
import java.net.Socket
import java.net.URL
import java.security.GeneralSecurityException
import java.security.KeyStore
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Executors
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

private const val REACH_MS = 5_000
private const val ANSWER_MS = 180_000
private const val SECRET = "dive"

/** What both pages may ask for: the internet, the line to the computer, and what is kept. */
class Shared private constructor(private val context: Context) {
    val pages = CopyOnWriteArrayList<Page>()
    private val workers = Executors.newCachedThreadPool()
    private val requests = ConcurrentHashMap<Int, HttpURLConnection>()
    private val wires = ConcurrentHashMap<Pair<Page, Int>, Wire>()
    private val ears = ConcurrentHashMap<Page, Ears>()
    private val mouth by lazy { Mouth(context) }
    val update by lazy { Update(context) }

    /** False when this is for the page's own surroundings to answer. */
    fun answer(ask: Ask, page: Page): Boolean {
        val with = ask.with
        when (ask.name) {
            "send" -> work(ask) { fetch(with) }
            // Closing waits for the network, which the screen must not.
            "unsend" -> work(ask) { requests.remove(with.getInt("key"))?.disconnect() }
            "dial" -> {
                val key = with.getInt("key")
                wires[page to key] = Wire(with.getString("host"), with.getInt("port"), ask, { page.tell("came", JSONObject().put("key", key).put("data", it)) }) {
                    wires.remove(page to key)
                    page.tell("gone", JSONObject().put("key", key))
                }
            }
            "write" -> {
                wires[page to with.getInt("key")]?.write(Base64.decode(with.getString("data"), Base64.DEFAULT))
                ask.done()
            }
            "hang" -> {
                wires.remove(page to with.getInt("key"))?.close()
                ask.done()
            }
            "load" -> {
                hearing(page)
                work(ask) { load() }
            }
            "save" -> work(ask) {
                save(with.getString("text"))
                for (other in pages) if (other !== page) other.tell("changed")
            }
            "version" -> ask.done(BuildConfig.VERSION_NAME)
            "update" -> work(ask) { update.install(with.getString("url"), with.getBoolean("asked")) { Hands.now?.resting != false && !Home.shown } }
            "listen" -> ask.done(hearing(page).start())
            "unlisten" -> ask.done(ears[page]?.stop())
            "say" -> ask.done(mouth.say(with.getString("text")) { page.tell("said") })
            "hush" -> ask.done(mouth.hush())
            "browse" -> {
                try {
                    context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(with.getString("url"))).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                    ask.done()
                } catch (error: ActivityNotFoundException) {
                    ask.failed(error)
                }
            }
            else -> return false
        }
        return true
    }

    private fun hearing(page: Page): Ears = ears.getOrPut(page) { Ears(context, page::tell) }

    fun leave(page: Page) {
        pages -= page
        ears.remove(page)?.stop()
        for ((key, wire) in wires) if (key.first === page) wire.close()
    }

    fun work(ask: Ask, job: () -> Any?) {
        workers.execute {
            try {
                ask.done(job().takeUnless { it == Unit })
            } catch (error: Exception) {
                ask.failed(error)
            }
        }
    }

    private fun fetch(with: JSONObject): JSONObject {
        val url = URL(with.getString("url"))
        // An AI may run on the phone itself, and nothing leaves it on the way there.
        if (url.protocol != "https" && url.host != "127.0.0.1") throw IOException("Only encrypted addresses can be used.")
        val key = with.getInt("key")
        val request = url.openConnection() as HttpURLConnection
        requests[key] = request
        try {
            request.connectTimeout = REACH_MS
            request.readTimeout = ANSWER_MS
            // A key must not follow to another address.
            request.instanceFollowRedirects = false
            request.requestMethod = with.getString("method")
            val headers = with.getJSONObject("headers")
            for (name in headers.keys()) request.setRequestProperty(name, headers.getString(name))
            if (!with.isNull("body")) {
                request.doOutput = true
                val body = with.getString("body").toByteArray()
                request.setFixedLengthStreamingMode(body.size)
                request.outputStream.use { it.write(body) }
            }
            val status = request.responseCode
            // Reading to the end keeps the connection open for the next question.
            val answer = (if (status < 400) request.inputStream else request.errorStream)?.use { it.readBytes().decodeToString() }
            return JSONObject().put("status", status).put("body", answer.orEmpty())
        } finally {
            requests.remove(key)
        }
    }

    private val kept = context.getSharedPreferences("kept", Context.MODE_PRIVATE)
    private fun secret(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(SECRET, null) as? SecretKey)?.let { return it }
        val how = KeyGenParameterSpec.Builder(SECRET, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .build()
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").apply { init(how) }.generateKey()
    }

    @Synchronized
    private fun save(text: String) {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, secret()) }
        val sealed = cipher.iv + cipher.doFinal(text.toByteArray())
        kept.edit().putString("all", Base64.encodeToString(sealed, Base64.NO_WRAP)).commit()
    }

    @Synchronized
    private fun load(): String {
        val sealed = Base64.decode(kept.getString("all", null) ?: return "", Base64.DEFAULT)
        return try {
            val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.DECRYPT_MODE, secret(), GCMParameterSpec(128, sealed, 0, 12)) }
            cipher.doFinal(sealed, 12, sealed.size - 12).decodeToString()
        } catch (_: GeneralSecurityException) {
            // Its key is gone, as after moving to a new phone. Everything is asked for again.
            ""
        }
    }

    companion object {
        private var only: Shared? = null
        fun of(context: Context): Shared = only ?: Shared(context.applicationContext).also { only = it }
    }
}

/** Carries bytes to the computer and back, without knowing what is in them. */
private class Wire(host: String, port: Int, dialled: Ask, came: (String) -> Unit, private val gone: () -> Unit) {
    private val socket = Socket()
    /** Everything goes out in order, and after the computer has answered. */
    private val out = Executors.newSingleThreadExecutor()

    init {
        out.execute {
            try {
                socket.tcpNoDelay = true
                socket.keepAlive = true
                socket.connect(InetSocketAddress(host, port), REACH_MS)
                dialled.done()
                Thread { read(came) }.start()
            } catch (error: IOException) {
                dialled.failed(error)
                close()
            }
        }
    }

    private fun read(came: (String) -> Unit) {
        val bytes = ByteArray(64 * 1024)
        try {
            while (true) {
                val count = socket.getInputStream().read(bytes)
                if (count < 0) break
                came(Base64.encodeToString(bytes, 0, count, Base64.NO_WRAP))
            }
        } catch (_: IOException) {
            // Closed from here or there, which is the same to the page.
        }
        close()
        gone()
    }

    fun write(bytes: ByteArray) {
        if (out.isShutdown) return
        out.execute {
            try {
                socket.getOutputStream().write(bytes)
            } catch (_: IOException) {
                close()
            }
        }
    }

    fun close() {
        out.shutdown()
        try {
            socket.close()
        } catch (_: IOException) {
            // It is of no more use either way.
        }
    }
}
