package et.gebi.app.core

import java.math.BigDecimal
import java.math.RoundingMode
import java.text.DecimalFormat
import java.text.DecimalFormatSymbols
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

val EAT: ZoneId = ZoneId.of("Africa/Addis_Ababa")

object Money {
    private val symbols = DecimalFormatSymbols(Locale.US)

    /** "1500" → "1,500.00". Invalid input is returned unchanged. */
    fun format(amount: String?): String {
        val value = amount?.toBigDecimalOrNull() ?: return amount.orEmpty()
        return format(value)
    }

    fun format(value: BigDecimal): String =
        DecimalFormat("#,##0.00", symbols).format(value.setScale(2, RoundingMode.HALF_UP))

    /** Parses user input like "1,500" / "1500.5" into a 2-dp decimal string, or null. */
    fun normalize(input: String?): String? {
        val cleaned = input?.replace(",", "")?.replace(" ", "")?.trim().orEmpty()
        if (cleaned.isEmpty()) return null
        val value = cleaned.toBigDecimalOrNull() ?: return null
        if (value.signum() < 0) return null
        return value.setScale(2, RoundingMode.HALF_UP).toPlainString()
    }

    fun signed(direction: String, amount: String?, currency: String = "ETB"): String {
        val sign = if (direction == "DEBIT") "−" else "+"
        return "$sign${format(amount)} $currency"
    }
}

object Times {
    private val time = DateTimeFormatter.ofPattern("HH:mm", Locale.US)
    private val dateTime = DateTimeFormatter.ofPattern("d MMM yyyy, HH:mm", Locale.US)

    fun parseIso(iso: String?): Instant? = iso?.let { runCatching { Instant.parse(it) }.getOrNull() }

    fun toIso(millis: Long): String = Instant.ofEpochMilli(millis).toString()

    /** Formats an instant in EAT; optionally with the Ethiopian calendar date. */
    fun format(instant: Instant?, ethiopian: Boolean, amharic: Boolean = false): String {
        if (instant == null) return ""
        val zoned = instant.atZone(EAT)
        return if (ethiopian) {
            EthiopianCalendar.format(zoned.toLocalDate(), amharic) + " · " + time.format(zoned)
        } else {
            dateTime.format(zoned)
        }
    }

    fun formatMillis(millis: Long, ethiopian: Boolean, amharic: Boolean = false): String =
        format(Instant.ofEpochMilli(millis), ethiopian, amharic)

    fun todayEat(): LocalDate = LocalDate.now(EAT)

    fun relative(instant: Instant?, now: Instant = Instant.now()): String {
        if (instant == null) return ""
        val secs = (now.epochSecond - instant.epochSecond).coerceAtLeast(0)
        return when {
            secs < 60 -> "just now"
            secs < 3600 -> "${secs / 60} min ago"
            secs < 86400 -> "${secs / 3600} h ago"
            else -> "${secs / 86400} d ago"
        }
    }
}

object PhoneNumbers {
    /** Normalizes Ethiopian numbers to E.164: 0911…, 911…, 251911… → +251911…; other "+…" kept. */
    fun normalize(input: String?): String? {
        val digits = input?.trim()?.replace(Regex("[\\s()-]"), "").orEmpty()
        if (digits.isEmpty()) return null
        return when {
            digits.startsWith("+") && digits.drop(1).all(Char::isDigit) && digits.length in 10..16 -> digits
            digits.startsWith("251") && digits.length == 12 && digits.all(Char::isDigit) -> "+$digits"
            digits.startsWith("0") && digits.length == 10 && digits.all(Char::isDigit) -> "+251" + digits.drop(1)
            (digits.startsWith("9") || digits.startsWith("7")) && digits.length == 9 && digits.all(Char::isDigit) -> "+251$digits"
            else -> null
        }
    }

    fun isValid(input: String?): Boolean = normalize(input) != null
}
