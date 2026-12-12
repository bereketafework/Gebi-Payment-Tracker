package et.gebi.app.data.repo

import et.gebi.app.core.Money
import et.gebi.app.core.PhoneNumbers
import et.gebi.app.data.db.TransactionEntity
import et.gebi.app.data.remote.ApiClient
import et.gebi.app.data.remote.CreateExpectedRequest
import et.gebi.app.data.remote.ExpectedPayment
import et.gebi.app.data.remote.VerificationProvider
import et.gebi.app.data.remote.VerificationResult
import et.gebi.app.data.remote.VerifyRequest
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import java.time.Instant
import javax.inject.Inject
import javax.inject.Singleton

/** Manual receipt verification (§4.5) and "waiting for payment" expected payments (§4.6). */
@Singleton
class VerificationRepository @Inject constructor(private val api: ApiClient) {

    @Volatile private var providersCache: List<VerificationProvider>? = null

    /** Emitted when the server reports an expected payment as matched (realtime `expected.matched`). */
    private val _matched = MutableSharedFlow<ExpectedPayment>(extraBufferCapacity = 8)
    val matched: SharedFlow<ExpectedPayment> = _matched

    fun emitMatched(e: ExpectedPayment) { _matched.tryEmit(e) }

    suspend fun providers(force: Boolean = false): Result<List<VerificationProvider>> {
        if (!force) providersCache?.let { return Result.success(it) }
        return api.call { verificationProviders() }.onSuccess { providersCache = it }
    }

    /**
     * Verifies a receipt. Input may be a reference (+ account suffix / phone), an official receipt link or
     * raw QR text. Links/QR are classified locally; the server never fetches user URLs (it rebuilds them).
     */
    suspend fun verify(
        provider: String?,
        input: String,
        accountSuffix: String?,
        phone: String?,
        shopId: String?,
        expectedAmount: String?
    ): Result<VerificationResult> {
        val text = input.trim()
        val isUrl = text.startsWith("http://", true) || text.startsWith("https://", true)
        val looksLikeQr = !isUrl && (text.length > 40 || text.contains('|') || text.contains('='))
        val req = VerifyRequest(
            provider = provider?.ifBlank { null },
            reference = text.takeIf { !isUrl && !looksLikeQr && it.isNotEmpty() },
            receiptUrl = text.takeIf { isUrl },
            qrData = text.takeIf { looksLikeQr },
            accountSuffix = accountSuffix?.filter { it.isDigit() }?.ifBlank { null },
            phoneNumber = phone?.let { PhoneNumbers.normalize(it) ?: it.trim() }?.ifBlank { null },
            shopId = shopId,
            expectedAmount = Money.normalize(expectedAmount)
        )
        return api.call { verify(req) }
    }

    /**
     * Checks a payment from this phone's own SMS with the bank (personal use, or a bank kept on this phone).
     * The server learns only what verification needs; the payment itself is not uploaded to any shop.
     */
    suspend fun verifyOwnPayment(e: TransactionEntity): Result<VerificationResult> {
        if (e.reference.isNullOrBlank() && e.receiptUrl.isNullOrBlank()) {
            return Result.failure(IllegalStateException("This SMS has no reference or receipt link to check"))
        }
        val req = VerifyRequest(
            provider = e.providerKey,
            reference = e.reference?.ifBlank { null },
            receiptUrl = e.receiptUrl?.ifBlank { null },
            phoneNumber = e.counterpartyAccount?.let { PhoneNumbers.normalize(it) },
            expectedAmount = Money.normalize(e.amount),
            direction = e.direction,
            occurredAt = Instant.ofEpochMilli(e.occurredAtMillis).toString()
        )
        return api.call { verify(req) }
    }

    suspend fun createExpected(shopId: String, amount: String, tolerance: String?, provider: String?, note: String?, expiresIn: Int?): Result<ExpectedPayment> {
        val normalized = Money.normalize(amount) ?: return Result.failure(IllegalArgumentException("Enter a valid amount"))
        return api.call {
            createExpected(
                shopId,
                CreateExpectedRequest(
                    amount = normalized,
                    tolerance = Money.normalize(tolerance),
                    provider = provider?.ifBlank { null },
                    note = note?.trim()?.ifBlank { null },
                    expiresInMinutes = expiresIn
                )
            )
        }
    }

    suspend fun expected(shopId: String, status: String? = null): Result<List<ExpectedPayment>> =
        api.call { expectedPayments(shopId, status) }

    suspend fun cancelExpected(shopId: String, id: String): Result<Unit> = api.callUnit { cancelExpected(shopId, id) }
}
