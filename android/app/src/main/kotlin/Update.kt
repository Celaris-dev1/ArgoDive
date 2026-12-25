package top.argoai.dive

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.os.Build
import java.net.HttpURLConnection
import java.net.URL

private const val ASKED = "asked"
private const val REACH_MS = 20_000

/**
 * Brings a newer Dive onto the phone. Android only takes one that is signed with Dive's own key, so it does not matter where the file came from.
 */
class Update(private val context: Context) {
    private val notes = context.getSharedPreferences("update", Context.MODE_PRIVATE)
    private val packages = context.packageManager

    /** Whether the person lets Dive install its new versions. */
    val allowed get() = packages.canRequestPackageInstalls()

    /** `asked` when the person is waiting for it; otherwise it only happens where nobody notices. */
    fun install(url: String, asked: Boolean, quiet: () -> Boolean) {
        if (!allowed) throw IllegalStateException("blocked")
        if (!asked && Build.VERSION.SDK_INT < 31) return
        val installer = packages.packageInstaller
        for (old in installer.mySessions) installer.abandonSession(old.sessionId)
        val wanted = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
        wanted.setAppPackageName(context.packageName)
        if (Build.VERSION.SDK_INT >= 31) wanted.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
        val id = installer.createSession(wanted)
        try {
            installer.openSession(id).use { session ->
                val line = URL(url).openConnection() as HttpURLConnection
                line.connectTimeout = REACH_MS
                line.readTimeout = REACH_MS
                try {
                    if (line.responseCode != 200) throw IllegalStateException("Answered ${line.responseCode}")
                    session.openWrite("dive", 0, line.contentLengthLong).use { to ->
                        line.inputStream.use { it.copyTo(to) }
                        session.fsync(to)
                    }
                } finally {
                    line.disconnect()
                }
                if (!asked && !quiet()) return installer.abandonSession(id)
                notes.edit().putBoolean(ASKED, asked).commit()
                val told = Intent(context, Installed::class.java).putExtra(ASKED, asked)
                session.commit(PendingIntent.getBroadcast(context, id, told, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE).intentSender)
            }
        } catch (error: Exception) {
            runCatching { installer.abandonSession(id) }
            throw error
        }
    }

    /** True once after an update the person was waiting for: Android closes the app for it and does not open it again. */
    fun waited(): Boolean {
        val waited = notes.getBoolean(ASKED, false)
        if (waited) notes.edit().clear().apply()
        return waited
    }

    /** What Android says about it. */
    class Installed : BroadcastReceiver() {
        override fun onReceive(context: Context, news: Intent) {
            val asked = news.getBooleanExtra(ASKED, false)
            when (news.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)) {
                PackageInstaller.STATUS_SUCCESS -> Unit
                PackageInstaller.STATUS_PENDING_USER_ACTION -> {
                    @Suppress("DEPRECATION")
                    val question = news.getParcelableExtra<Intent>(Intent.EXTRA_INTENT)
                    if (asked && question != null) context.startActivity(question.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                }
                else -> Shared.of(context).pages.forEach { it.tell("unchanged") }
            }
        }
    }
}
