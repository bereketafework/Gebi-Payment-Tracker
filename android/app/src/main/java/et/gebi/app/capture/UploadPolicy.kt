package et.gebi.app.capture

import et.gebi.app.data.prefs.AppPrefs

/**
 * Which banks' transactions leave this phone. Every SMS is still parsed and kept locally; a transaction
 * from a bank the user did not select stays on the phone only: it is never uploaded, never relayed to
 * staff by the offline SMS fallback, and never reported as an unknown format.
 *
 * Chosen on the phone (Settings → Banks to send), never by the server.
 */
object UploadPolicy {
    /** Saved on a transaction that was held back, and shown on its detail screen. */
    const val NOT_SELECTED = "Bank not selected for sending"

    /** [providerKey] is the parser's provider key; unrecognised senders use `RuleEngine.CUSTOM_KEY`. */
    fun allows(providerKey: String?, sendAll: Boolean, selected: Set<String>): Boolean =
        sendAll || (providerKey != null && providerKey in selected)

    fun allows(providerKey: String?, prefs: AppPrefs): Boolean =
        allows(providerKey, prefs.uploadAllProviders, prefs.uploadProviderKeys)

    /** Sent in the heartbeat so the shop sees what this phone shares: null = every bank. */
    fun reported(prefs: AppPrefs): List<String>? =
        if (prefs.uploadAllProviders) null else prefs.uploadProviderKeys.sorted()
}
