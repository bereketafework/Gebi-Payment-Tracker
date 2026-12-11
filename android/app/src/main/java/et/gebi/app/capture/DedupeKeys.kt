package et.gebi.app.capture

import java.security.MessageDigest
import java.util.Locale

/**
 * De-duplication keys for captured SMS.
 * - [dedupeKey]: sender + normalized body + 5-minute bucket. Suppresses the same SMS delivered twice
 *   (dual-SIM / duplicate broadcasts) without blocking a genuinely repeated identical transfer later.
 * - [bodyHash]: sender + normalized body, used with a ±10 min window when reconciling the inbox, because
 *   the inbox `date` and the PDU timestamp of the same SMS can fall into different buckets.
 */
object DedupeKeys {
    const val BUCKET_MS = 5 * 60 * 1000L
    const val RECONCILE_WINDOW_MS = 10 * 60 * 1000L

    fun normalizeSender(sender: String): String = sender.trim().uppercase(Locale.ROOT)
    fun normalizeBody(body: String): String = body.trim().replace(Regex("\\s+"), " ")

    fun dedupeKey(sender: String, body: String, timestampMillis: Long): String =
        sha256("${normalizeSender(sender)}|${normalizeBody(body)}|${timestampMillis / BUCKET_MS}")

    fun bodyHash(sender: String, body: String): String =
        sha256("${normalizeSender(sender)}|${normalizeBody(body)}")

    fun sha256(text: String): String =
        MessageDigest.getInstance("SHA-256").digest(text.toByteArray(Charsets.UTF_8)).joinToString("") { "%02x".format(it) }
}

/**
 * Builds an anonymized "skeleton" of an unknown SMS format (digits, amounts, names, links masked) so the
 * owner can — only with explicit consent — help improve parsing rules without uploading private content.
 */
object SmsSkeleton {
    private val URL = Regex("https?://\\S+", RegexOption.IGNORE_CASE)
    private val AMOUNT = Regex("\\b\\d{1,3}(?:,\\d{3})*(?:\\.\\d{1,2})?\\b|\\b\\d+\\.\\d{1,2}\\b")
    private val DIGITS = Regex("\\d+")
    private val MASKED_ACCOUNT = Regex("[0-9*xX]{4,}")
    private val NAME_AFTER = Regex("(?i)\\b(from|to|by)\\s+([A-Z][\\p{L}.'-]*(?:\\s+[A-Z][\\p{L}.'-]*){0,3})")
    private val FINANCIAL_HINT = Regex("(?i)\\b(?:ETB|Birr|credited|debited|balance|transferred|received|account)\\b")

    fun looksFinancial(body: String): Boolean = FINANCIAL_HINT.containsMatchIn(body)

    fun of(body: String): String = body
        .replace(URL, "<URL>")
        .replace(NAME_AFTER) { "${it.groupValues[1]} <NAME>" }
        .replace(MASKED_ACCOUNT) { if (it.value.any { c -> c == '*' || c == 'x' || c == 'X' }) "<ACCT>" else it.value }
        .replace(AMOUNT, "<AMT>")
        .replace(DIGITS, "<N>")
        .replace(Regex("\\s+"), " ")
        .trim()
}
