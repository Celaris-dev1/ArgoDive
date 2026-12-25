package top.argoai.dive

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.Settings
import org.json.JSONObject

/** Addresses that only show something: a message to look over, a number to call, a place on the map. */
private val LINKS = setOf("https", "http", "sms", "smsto", "mailto", "geo", "tel")
/** What people call an app when they mean the one they use for it. */
private val USUAL = mapOf(
    "browser" to Intent.CATEGORY_APP_BROWSER, "internet" to Intent.CATEGORY_APP_BROWSER,
    "messages" to Intent.CATEGORY_APP_MESSAGING, "sms" to Intent.CATEGORY_APP_MESSAGING, "texts" to Intent.CATEGORY_APP_MESSAGING,
    "email" to Intent.CATEGORY_APP_EMAIL, "mail" to Intent.CATEGORY_APP_EMAIL,
    "calendar" to Intent.CATEGORY_APP_CALENDAR, "contacts" to Intent.CATEGORY_APP_CONTACTS, "maps" to Intent.CATEGORY_APP_MAPS,
    "music" to Intent.CATEGORY_APP_MUSIC, "photos" to Intent.CATEGORY_APP_GALLERY, "gallery" to Intent.CATEGORY_APP_GALLERY,
    "calculator" to Intent.CATEGORY_APP_CALCULATOR,
)

/** The apps on this phone, by the names they go by. */
class Apps(private val context: Context) {
    private val numbers = mutableMapOf<String, Int>()
    fun number(owner: String): Int = numbers.getOrPut(owner) { numbers.size + 1 }

    private val names = mutableMapOf<String, String>()
    fun name(owner: String): String = names.getOrPut(owner) {
        try {
            context.packageManager.run { getApplicationLabel(getApplicationInfo(owner, 0)).toString() }
        } catch (_: PackageManager.NameNotFoundException) {
            owner
        }
    }

    fun open(what: JSONObject): JSONObject {
        val name = what.optString("url").ifEmpty { what.getString("name") }.trim()
        val scheme = name.substringBefore(':', "").lowercase()
        val intent = if (scheme in LINKS) link(name, scheme) else app(name)
        try {
            context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED))
        } catch (_: ActivityNotFoundException) {
            throw Gone("Nothing on this phone opens that.")
        }
        val owner = intent.component?.packageName ?: intent.resolveActivity(context.packageManager)?.packageName
        // Android itself asks which app to use when several can.
        return JSONObject().put("id", if (owner == null || owner == "android") 0 else number(owner))
    }

    // A number is only shown, never called.
    private fun link(address: String, scheme: String) = Intent(if (scheme == "tel") Intent.ACTION_DIAL else Intent.ACTION_VIEW, Uri.parse(address))

    private fun app(name: String): Intent {
        val wanted = plain(name)
        val all = context.packageManager.queryIntentActivities(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER), 0)
        val labels = all.map { it to plain(it.loadLabel(context.packageManager).toString()) }
        val found = labels.firstOrNull { it.second == wanted } ?: labels.firstOrNull { it.second.startsWith(wanted) } ?: labels.firstOrNull { wanted.length > 2 && wanted in it.second }
        if (found != null) return Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER).setClassName(found.first.activityInfo.packageName, found.first.activityInfo.name)
        if (wanted == "settings") return Intent(Settings.ACTION_SETTINGS)
        USUAL[wanted]?.let { return Intent.makeMainSelectorActivity(Intent.ACTION_MAIN, it) }
        throw Gone("There is no app called $name on this phone.")
    }

    private fun plain(name: String) = name.lowercase().filter { it.isLetterOrDigit() }
}
