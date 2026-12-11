package et.gebi.app.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.time.LocalDate

class FormattersTest {

    @Test
    fun `ethiopian phone numbers normalize to E164`() {
        assertEquals("+251911223344", PhoneNumbers.normalize("0911223344"))
        assertEquals("+251911223344", PhoneNumbers.normalize("0911 22 33 44"))
        assertEquals("+251911223344", PhoneNumbers.normalize("911223344"))
        assertEquals("+251711223344", PhoneNumbers.normalize("711223344"))
        assertEquals("+251911223344", PhoneNumbers.normalize("251911223344"))
        assertEquals("+251911223344", PhoneNumbers.normalize("+251911223344"))
        assertEquals("+14155550100", PhoneNumbers.normalize("+1 (415) 555-0100"))
        assertNull(PhoneNumbers.normalize("12345"))
        assertNull(PhoneNumbers.normalize(""))
        assertNull(PhoneNumbers.normalize(null))
    }

    @Test
    fun `money formatting`() {
        assertEquals("1,500.00", Money.format("1500"))
        assertEquals("0.50", Money.format("0.5"))
        assertEquals("abc", Money.format("abc"))
        assertEquals("+1,500.00 ETB", Money.signed("CREDIT", "1500.00"))
        assertEquals("−20.00 USD", Money.signed("DEBIT", "20", "USD"))
        assertNull(Money.normalize("-5"))
    }

    @Test
    fun `ethiopian calendar known dates`() {
        // Enkutatash (New Year) 2019 E.C. and Genna (Christmas) 2018 E.C.
        assertEquals(EthiopianDate(2019, 1, 1), EthiopianCalendar.toEthiopian(LocalDate.of(2026, 9, 11)))
        assertEquals(EthiopianDate(2018, 4, 29), EthiopianCalendar.toEthiopian(LocalDate.of(2026, 1, 7)))
        // Pagume 6 exists in the leap year 2015 E.C. (Sept 11, 2023), New Year 2016 on Sept 12, 2023.
        assertEquals(EthiopianDate(2015, 13, 6), EthiopianCalendar.toEthiopian(LocalDate.of(2023, 9, 11)))
        assertEquals(EthiopianDate(2016, 1, 1), EthiopianCalendar.toEthiopian(LocalDate.of(2023, 9, 12)))
        assertEquals("Meskerem 1, 2019", EthiopianCalendar.format(LocalDate.of(2026, 9, 11), amharic = false))
        assertEquals("መስከረም 1, 2019", EthiopianCalendar.format(LocalDate.of(2026, 9, 11), amharic = true))
    }

    @Test
    fun `ethiopian calendar round-trips every day for a decade`() {
        var d = LocalDate.of(2020, 1, 1)
        while (d.year < 2031) {
            assertEquals(d, EthiopianCalendar.toGregorian(EthiopianCalendar.toEthiopian(d)))
            d = d.plusDays(1)
        }
    }
}
