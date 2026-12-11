package et.gebi.app.data.db

import androidx.room.Entity
import androidx.room.Index
import androidx.room.PrimaryKey

/**
 * Raw SMS captured by the manifest receiver (or the inbox reconciler). Written IMMEDIATELY inside
 * `goAsync()` so nothing is lost if the process dies before parsing.
 */
@Entity(
    tableName = "sms_outbox",
    indices = [Index(value = ["dedupeKey"], unique = true), Index(value = ["clientId"], unique = true), Index("bodyHash")]
)
data class OutboxSmsEntity(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    val clientId: String,
    val sender: String,
    val body: String,
    /** SMS timestamp (PDU service-centre time) in epoch millis. */
    val receivedAtMillis: Long,
    val capturedAtMillis: Long,
    val subscriptionId: Int? = null,
    val simSlot: Int? = null,
    /** sha256(sender|body|5-minute bucket) – suppresses duplicate broadcasts. */
    val dedupeKey: String,
    /** sha256(sender|body) – used by the reconciler's time-window duplicate check. */
    val bodyHash: String,
    val source: String = SOURCE_BROADCAST,
    val state: String = STATE_RECEIVED,
    val error: String? = null
) {
    companion object {
        const val SOURCE_BROADCAST = "BROADCAST"
        const val SOURCE_RECONCILE = "RECONCILE"
        const val STATE_RECEIVED = "RECEIVED"
        const val STATE_PARSED = "PARSED"
        const val STATE_IGNORED = "IGNORED"
        const val STATE_FAILED = "FAILED"
    }
}

/**
 * Local ledger row. Holds both transactions captured on THIS phone (origin CAPTURED, uploaded to the
 * server) and transactions delivered to this user by the server (origin REMOTE). A captured row gains a
 * [serverId] after upload; the same server transaction arriving via feed/realtime then updates that row.
 */
@Entity(
    tableName = "transactions",
    indices = [
        Index(value = ["clientId"], unique = true),
        Index(value = ["serverId"], unique = true),
        Index("occurredAtMillis"),
        Index("shopId")
    ]
)
data class TransactionEntity(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    val clientId: String? = null,
    val serverId: String? = null,
    val origin: String,
    val shopId: String? = null,
    val shopName: String? = null,
    val providerKey: String,
    val providerName: String,
    val providerShortName: String? = null,
    val direction: String,
    val type: String,
    val amount: String,
    val currency: String = "ETB",
    val counterparty: String? = null,
    val counterpartyAccount: String? = null,
    val accountSuffix: String? = null,
    val accountId: String? = null,
    val reference: String? = null,
    val receiptUrl: String? = null,
    val reason: String? = null,
    val balance: String? = null,
    val fee: String? = null,
    val occurredAtMillis: Long,
    val receivedAtMillis: Long,
    val sender: String? = null,
    val rawBody: String? = null,
    val simSlot: Int? = null,
    val matchedBy: String? = null,
    val patternId: String? = null,
    val ruleVersion: Int? = null,
    /** Comma separated TxFlag values. */
    val flags: String = "",
    /** Comma separated hidden field names (server projection). */
    val hidden: String = "",
    val verificationStatus: String = "PENDING",
    /** JSON of VerificationSummary. */
    val verificationJson: String? = null,
    val summary: String? = null,
    val capturedByName: String? = null,
    val deliveryId: String? = null,
    val uploadState: String = UPLOAD_NOT_REQUIRED,
    val uploadAttempts: Int = 0,
    val lastUploadError: String? = null,
    val fallbackState: String = FALLBACK_NONE,
    val seen: Boolean = false,
    val serverCursor: String? = null,
    val updatedAtMillis: Long = System.currentTimeMillis()
) {
    val flagSet: Set<String> get() = flags.split(',').filter { it.isNotBlank() }.toSet()
    val hiddenSet: Set<String> get() = hidden.split(',').filter { it.isNotBlank() }.toSet()

    companion object {
        const val ORIGIN_CAPTURED = "CAPTURED"
        const val ORIGIN_REMOTE = "REMOTE"

        const val UPLOAD_NOT_REQUIRED = "NOT_REQUIRED"
        const val UPLOAD_PENDING = "PENDING"
        const val UPLOAD_UPLOADING = "UPLOADING"
        const val UPLOAD_UPLOADED = "UPLOADED"
        const val UPLOAD_DUPLICATE = "DUPLICATE"
        const val UPLOAD_FAILED = "FAILED"

        const val FALLBACK_NONE = "NONE"
        const val FALLBACK_SENDING = "SENDING"
        const val FALLBACK_SENT = "SENT"
        const val FALLBACK_SKIPPED = "SKIPPED"
    }
}

/** An SMS the capture phone itself sent to a recipient while the server was unreachable. */
@Entity(
    tableName = "device_deliveries",
    indices = [Index(value = ["clientId", "userId"], unique = true)]
)
data class DeviceDeliveryEntity(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    val clientId: String,
    val userId: String,
    val phone: String,
    val channel: String = "SMS",
    val status: String,
    val error: String? = null,
    val atMillis: Long
)

/** Delivery acknowledgement waiting to be sent over HTTP (socket ack failed or arrived via push). */
@Entity(tableName = "pending_acks")
data class PendingAckEntity(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    val deliveryId: String? = null,
    val transactionId: String? = null,
    val state: String,
    val channel: String,
    val createdAtMillis: Long = System.currentTimeMillis()
)

/** `device.sms.send` command from the server (device-as-SMS-gateway). jobId de-duplicates socket + push copies. */
@Entity(tableName = "gateway_sms_jobs")
data class GatewaySmsJobEntity(
    @PrimaryKey val jobId: String,
    val to: String,
    val body: String,
    val deliveryId: String? = null,
    val status: String = STATUS_PENDING,
    val error: String? = null,
    val reported: Boolean = false,
    val createdAtMillis: Long = System.currentTimeMillis()
) {
    companion object {
        const val STATUS_PENDING = "PENDING"
        const val STATUS_SENT = "SENT"
        const val STATUS_FAILED = "FAILED"
    }
}
