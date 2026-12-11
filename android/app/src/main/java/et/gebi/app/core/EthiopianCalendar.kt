package et.gebi.app.core

import java.time.LocalDate

/** Ethiopian (Ge'ez) calendar date. Months 1..12 have 30 days; month 13 (Pagume) has 5 or 6. */
data class EthiopianDate(val year: Int, val month: Int, val day: Int)

/**
 * Gregorian ⇄ Ethiopian conversion via Julian Day Numbers (Amete Mihret era).
 * Reference point: 11 Sep 2024 (Gregorian) = 1 Meskerem 2017 (Ethiopian).
 */
object EthiopianCalendar {
    private const val JDN_OFFSET = 1723856

    private val MONTHS_EN = listOf(
        "Meskerem", "Tikimt", "Hidar", "Tahsas", "Tir", "Yekatit",
        "Megabit", "Miyazya", "Ginbot", "Sene", "Hamle", "Nehase", "Pagume"
    )
    private val MONTHS_AM = listOf(
        "መስከረም", "ጥቅምት", "ኅዳር", "ታኅሣሥ", "ጥር", "የካቲት",
        "መጋቢት", "ሚያዝያ", "ግንቦት", "ሰኔ", "ሐምሌ", "ነሐሴ", "ጳጉሜ"
    )

    fun gregorianToJdn(year: Int, month: Int, day: Int): Int {
        val a = (14 - month) / 12
        val y = year + 4800 - a
        val m = month + 12 * a - 3
        return day + (153 * m + 2) / 5 + 365 * y + y / 4 - y / 100 + y / 400 - 32045
    }

    fun toEthiopian(date: LocalDate): EthiopianDate {
        val jdn = gregorianToJdn(date.year, date.monthValue, date.dayOfMonth)
        val r = Math.floorMod(jdn - JDN_OFFSET, 1461)
        val n = r % 365 + 365 * (r / 1460)
        val year = 4 * Math.floorDiv(jdn - JDN_OFFSET, 1461) + r / 365 - r / 1460
        return EthiopianDate(year = year, month = n / 30 + 1, day = n % 30 + 1)
    }

    fun toGregorian(date: EthiopianDate): LocalDate {
        val jdn = (JDN_OFFSET + 365) + 365 * (date.year - 1) + date.year / 4 + 30 * (date.month - 1) + date.day - 1
        return LocalDate.ofEpochDay((jdn - 2440588).toLong())
    }

    fun monthName(month: Int, amharic: Boolean): String =
        (if (amharic) MONTHS_AM else MONTHS_EN).getOrElse(month - 1) { month.toString() }

    fun format(date: LocalDate, amharic: Boolean): String {
        val e = toEthiopian(date)
        return "${monthName(e.month, amharic)} ${e.day}, ${e.year}"
    }
}
