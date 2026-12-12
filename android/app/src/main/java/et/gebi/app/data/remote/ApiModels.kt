@file:OptIn(kotlinx.serialization.ExperimentalSerializationApi::class)

package et.gebi.app.data.remote

import kotlinx.serialization.EncodeDefault
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement

// DTOs mirror docs/api-contract.md (v1). Money is always a decimal string; times are ISO-8601 UTC strings.

// ---- 3.1 / 3.2 users & tokens -------------------------------------------------------------------
@Serializable
data class User(
    val id: String,
    val fullName: String,
    val username: String? = null,
    val phone: String? = null,
    val email: String? = null,
    val isAdmin: Boolean = false,
    val locale: String = "en",
    val createdAt: String? = null
)

@Serializable
data class PublicUser(
    val id: String,
    val fullName: String,
    val username: String? = null,
    val phoneMasked: String? = null
)

@Serializable
data class Tokens(val accessToken: String, val refreshToken: String, val expiresIn: Long = 900)

@Serializable
data class AuthResponse(val user: User, val tokens: Tokens)

@Serializable
data class TokensResponse(val tokens: Tokens)

@Serializable
data class RegisterRequest(
    val fullName: String,
    val phone: String,
    val password: String,
    @EncodeDefault(EncodeDefault.Mode.NEVER) val email: String? = null,
    @EncodeDefault(EncodeDefault.Mode.NEVER) val username: String? = null
)

@Serializable
data class LoginRequest(val identifier: String, val password: String)

@Serializable
data class RefreshRequest(val refreshToken: String)

@Serializable
data class PasswordChangeRequest(val currentPassword: String, val newPassword: String)

// ---- 3.3 / 3.4 shops ----------------------------------------------------------------------------
@Serializable
data class Shop(
    val id: String,
    val name: String,
    val description: String? = null,
    val myRole: String = "VIEWER",
    val createdAt: String? = null,
    val settings: ShopSettings = ShopSettings()
)

@Serializable
data class ShopSettings(
    val timezone: String = "Africa/Addis_Ababa",
    val currency: String = "ETB",
    val escalation: Escalation = Escalation(),
    val smsFallback: SmsFallback = SmsFallback(),
    val smsTemplate: String = DEFAULT_SMS_TEMPLATE,
    val verification: VerificationSettings = VerificationSettings(),
    val capture: CaptureSettings = CaptureSettings(),
    val fraud: FraudSettings = FraudSettings(),
    /** Shop-wide ceiling over members' rules (owners exempt). Never sent when unknown (older server). */
    @EncodeDefault(EncodeDefault.Mode.NEVER) val sharing: SharingPolicy? = null
)

/** Rules for everyone in a shop except owners: members' own rules can only narrow it (server enforces). */
@Serializable
data class SharingPolicy(
    val directions: List<String> = listOf("CREDIT", "DEBIT"),
    /** Provider keys members may see; empty = every bank and wallet. */
    val providers: List<String> = emptyList(),
    val minAmount: String? = null,
    val maxAmount: String? = null,
    val fields: PolicyFields = PolicyFields()
) {
    val isOpen: Boolean
        get() = directions.size == 2 && providers.isEmpty() && minAmount == null && maxAmount == null &&
            fields == PolicyFields()
}

@Serializable
data class PolicyFields(
    val showBalance: Boolean = true,
    val showCounterparty: Boolean = true,
    val showReason: Boolean = true,
    val showReference: Boolean = true,
    val showAccount: Boolean = true,
    val showFee: Boolean = true
)

const val DEFAULT_SMS_TEMPLATE =
    "{dirSign}{amount} {currency} {bank} {fromTo} {counterparty}. Ref {reference}. {verification}{balanceText}"

@Serializable
data class Escalation(
    val smsAfterSeconds: Int = 45,
    val emailAfterSeconds: Int = 300,
    val smsImmediatelyWhenOffline: Boolean = true
)

@Serializable
data class SmsFallback(val mode: String = "DEVICE_THEN_GATEWAY", val maxPerDay: Int = 200)

@Serializable
data class VerificationSettings(
    val auto: Boolean = true,
    val requireForNotify: Boolean = false,
    val amountTolerance: String = "0.00"
)

@Serializable
data class CaptureSettings(
    val silentAlertMinutes: Int = 120,
    val storeRawSms: Boolean = false,
    val lateCaptureMinutes: Int = 10
)

@Serializable
data class FraudSettings(val rejectNumericSenders: Boolean = true, val flagDuplicateReference: Boolean = true)

@Serializable
data class CreateShopRequest(val name: String, @EncodeDefault(EncodeDefault.Mode.NEVER) val description: String? = null)

// ---- 3.5 members & rules ----------------------------------------------------------------------
@Serializable
data class Member(
    val id: String,
    val shopId: String,
    val user: PublicUser,
    val role: String,
    val status: String,
    val invitedBy: String? = null,
    val createdAt: String? = null,
    val rule: ShareRule? = null,
    val shop: Shop? = null
)

@Serializable
data class ShareRule(
    val enabled: Boolean = true,
    val directions: List<String> = listOf("CREDIT"),
    val minAmount: String? = null,
    val maxAmount: String? = null,
    val providers: List<String> = emptyList(),
    val accountIds: List<String> = emptyList(),
    val fields: RuleFields = RuleFields(),
    val channels: RuleChannels = RuleChannels(),
    val smsPhone: String? = null,
    val email: String? = null,
    val quietHours: QuietHours? = null
)

@Serializable
data class RuleFields(
    val showBalance: Boolean = false,
    val showCounterparty: Boolean = true,
    val showReason: Boolean = true,
    val showReference: Boolean = true,
    val showAccount: Boolean = false,
    val showFee: Boolean = false
)

@Serializable
data class RuleChannels(
    @SerialName("REALTIME") val realtime: Boolean = true,
    @SerialName("PUSH") val push: Boolean = true,
    @SerialName("SMS") val sms: Boolean = true,
    @SerialName("EMAIL") val email: Boolean = false
)

@Serializable
data class QuietHours(val start: String, val end: String)

@Serializable
data class InviteMemberRequest(val userId: String, val role: String, @EncodeDefault(EncodeDefault.Mode.NEVER) val rule: ShareRule? = null)

// ---- 3.6 accounts -------------------------------------------------------------------------------
@Serializable
data class ShopAccount(
    val id: String,
    val provider: String,
    val label: String? = null,
    val accountSuffix: String? = null,
    val holderName: String? = null,
    val active: Boolean = true
)

@Serializable
data class AccountRequest(
    val provider: String,
    @EncodeDefault(EncodeDefault.Mode.NEVER) val label: String? = null,
    @EncodeDefault(EncodeDefault.Mode.NEVER) val accountSuffix: String? = null,
    @EncodeDefault(EncodeDefault.Mode.NEVER) val holderName: String? = null,
    val active: Boolean = true
)

// ---- capture config (offline fallback) ----------------------------------------------------------
@Serializable
data class CaptureConfig(
    val shopId: String,
    val shopName: String? = null,
    val settings: ShopSettings = ShopSettings(),
    val accounts: List<ShopAccount> = emptyList(),
    val recipients: List<CaptureRecipient> = emptyList(),
    val ruleBundleVersion: Int? = null,
    val updatedAt: String? = null
)

@Serializable
data class CaptureRecipient(
    val userId: String,
    val fullName: String? = null,
    val role: String? = null,
    val smsPhone: String? = null,
    val rule: ShareRule = ShareRule()
)

// ---- 3.7 devices ----------------------------------------------------------------------------------
@Serializable
data class Device(
    val id: String,
    val installationId: String? = null,
    val platform: String = "ANDROID",
    val name: String? = null,
    val model: String? = null,
    val osVersion: String? = null,
    val appVersion: String? = null,
    val pushProvider: String? = null,
    val hasPushToken: Boolean = false,
    val captureShopId: String? = null,
    val capabilities: DeviceCapabilities = DeviceCapabilities(),
    val health: DeviceHealth? = null,
    val lastSeenAt: String? = null
)

@Serializable
data class DeviceCapabilities(val smsCapture: Boolean = false, val smsSend: Boolean = false)

@Serializable
data class DeviceHealth(
    val smsPermission: Boolean = false,
    val notificationPermission: Boolean = false,
    val batteryOptimizationIgnored: Boolean = false,
    val notificationListener: Boolean = false,
    @EncodeDefault(EncodeDefault.Mode.NEVER) val lastSmsAt: String? = null,
    val pendingOutbox: Int = 0,
    val simCount: Int = 0,
    @EncodeDefault(EncodeDefault.Mode.NEVER) val oem: String? = null,
    @EncodeDefault(EncodeDefault.Mode.NEVER) val appVersion: String? = null,
    @EncodeDefault(EncodeDefault.Mode.NEVER) val appVersionCode: Int? = null,
    /** Banks this phone sends (UploadPolicy); null = every bank. Always sent, so switching back to all clears it. */
    @EncodeDefault(EncodeDefault.Mode.ALWAYS) val uploadProviders: List<String>? = null
)

@Serializable
data class RegisterDeviceRequest(
    val installationId: String,
    val platform: String = "ANDROID",
    @EncodeDefault(EncodeDefault.Mode.NEVER) val name: String? = null,
    @EncodeDefault(EncodeDefault.Mode.NEVER) val model: String? = null,
    @EncodeDefault(EncodeDefault.Mode.NEVER) val osVersion: String? = null,
    @EncodeDefault(EncodeDefault.Mode.NEVER) val appVersion: String? = null,
    @EncodeDefault(EncodeDefault.Mode.NEVER) val pushProvider: String? = null,
    @EncodeDefault(EncodeDefault.Mode.NEVER) val pushToken: String? = null,
    @EncodeDefault(EncodeDefault.Mode.NEVER) val capabilities: DeviceCapabilities? = null,
    @EncodeDefault(EncodeDefault.Mode.NEVER) val appVersionCode: Int? = null
)

@Serializable
data class HeartbeatResponse(
    val serverTime: String? = null,
    val ruleBundleVersion: Int? = null,
    val latestAppVersionCode: Int? = null
)

@Serializable
data class SmsJobResult(val status: String, @EncodeDefault(EncodeDefault.Mode.NEVER) val error: String? = null)

// ---- 3.8 transactions ---------------------------------------------------------------------------
@Serializable
data class TransactionView(
    val id: String,
    val shopId: String,
    val shopName: String? = null,
    val provider: String,
    val providerName: String? = null,
    val direction: String,
    val type: String = "TRANSFER",
    val amount: String,
    val currency: String = "ETB",
    val fee: String? = null,
    val counterparty: String? = null,
    val counterpartyAccount: String? = null,
    val reference: String? = null,
    val reason: String? = null,
    val balance: String? = null,
    val accountId: String? = null,
    val occurredAt: String? = null,
    val receivedAt: String? = null,
    val createdAt: String? = null,
    val parseSource: String? = null,
    val ruleVersion: Int? = null,
    val verification: VerificationSummary? = null,
    val flags: List<String> = emptyList(),
    val hidden: List<String> = emptyList(),
    val summary: String? = null,
    val capturedBy: CapturedBy? = null,
    val cursor: String? = null,
    val deliveries: List<Delivery>? = null
)

@Serializable
data class CapturedBy(val deviceId: String? = null, val deviceName: String? = null)

@Serializable
data class VerificationSummary(
    val status: String = "PENDING",
    val checkedAt: String? = null,
    val payerName: String? = null,
    val receiverName: String? = null,
    val verifiedAmount: String? = null,
    val sourceUrl: String? = null,
    val checks: List<VerificationCheck> = emptyList()
)

@Serializable
data class VerificationCheck(val name: String, val ok: Boolean, val detail: String? = null)

@Serializable
data class Delivery(
    val id: String,
    val transactionId: String? = null,
    val userId: String? = null,
    val channel: String,
    val status: String,
    val attempts: Int = 0,
    val provider: String? = null,
    val error: String? = null,
    val createdAt: String? = null,
    val updatedAt: String? = null
)

@Serializable
data class Page<T>(val items: List<T> = emptyList(), val nextCursor: String? = null)

@Serializable
data class IngestTransaction(
    val clientId: String,
    val deviceId: String,
    val provider: String,
    val direction: String,
    val type: String,
    val amount: String,
    val currency: String = "ETB",
    @EncodeDefault(EncodeDefault.Mode.NEVER) val counterparty: String? = null,
    @EncodeDefault(EncodeDefault.Mode.NEVER) val counterpartyAccount: String? = null,
    @EncodeDefault(EncodeDefault.Mode.NEVER) val reference: String? = null,
    @EncodeDefault(EncodeDefault.Mode.NEVER) val receiptUrl: String? = null,
    @EncodeDefault(EncodeDefault.Mode.NEVER) val reason: String? = null,
    @EncodeDefault(EncodeDefault.Mode.NEVER) val balance: String? = null,
    @EncodeDefault(EncodeDefault.Mode.NEVER) val fee: String? = null,
    @EncodeDefault(EncodeDefault.Mode.NEVER) val accountSuffix: String? = null,
    val occurredAt: String,
    val receivedAt: String,
    val sender: String,
    @EncodeDefault(EncodeDefault.Mode.NEVER) val simSlot: Int? = null,
    @EncodeDefault(EncodeDefault.Mode.NEVER) val rawBody: String? = null,
    val parse: ParseInfo,
    val deviceFlags: List<String> = emptyList(),
    val deviceDeliveries: List<DeviceDeliveryDto> = emptyList()
)

@Serializable
data class ParseInfo(
    val source: String,
    val ruleVersion: Int,
    @EncodeDefault(EncodeDefault.Mode.NEVER) val patternId: String? = null,
    @EncodeDefault(EncodeDefault.Mode.NEVER) val confidence: Double? = null
)

@Serializable
data class DeviceDeliveryDto(
    val userId: String,
    val channel: String = "SMS",
    val status: String,
    val at: String,
    @EncodeDefault(EncodeDefault.Mode.NEVER) val error: String? = null
)

@Serializable
data class IngestResponse(
    val id: String,
    val duplicate: Boolean = false,
    val verificationStatus: String? = null,
    val flags: List<String> = emptyList()
)

@Serializable
data class ManualTransactionRequest(
    val provider: String,
    val direction: String,
    val amount: String,
    @EncodeDefault(EncodeDefault.Mode.NEVER) val reference: String? = null,
    @EncodeDefault(EncodeDefault.Mode.NEVER) val counterparty: String? = null,
    @EncodeDefault(EncodeDefault.Mode.NEVER) val reason: String? = null,
    @EncodeDefault(EncodeDefault.Mode.NEVER) val occurredAt: String? = null
)

@Serializable
data class AckItem(
    val deliveryId: String? = null,
    val transactionId: String? = null,
    val state: String,
    val channel: String
)

@Serializable
data class AckRequest(val acks: List<AckItem>)

@Serializable
data class ShopStats(
    val totals: StatTotals = StatTotals(),
    val byProvider: List<JsonElement> = emptyList(),
    val byDay: List<JsonElement> = emptyList(),
    val verification: JsonElement? = null
)

@Serializable
data class StatTotals(val credit: String = "0.00", val debit: String = "0.00", val count: Int = 0)

// ---- 4.5 verification ------------------------------------------------------------------------------
@Serializable
data class VerificationProvider(
    val id: String,
    val name: String,
    val type: String? = null,
    val status: String = "WORKING",
    val requiresAccount: Boolean = false,
    val accountDigits: Int? = null,
    val requiresPhone: Boolean = false,
    val inputHint: String? = null
)

@Serializable
data class VerifyRequest(
    @EncodeDefault(EncodeDefault.Mode.NEVER) val provider: String? = null,
    @EncodeDefault(EncodeDefault.Mode.NEVER) val reference: String? = null,
    @EncodeDefault(EncodeDefault.Mode.NEVER) val receiptUrl: String? = null,
    @EncodeDefault(EncodeDefault.Mode.NEVER) val qrData: String? = null,
    @EncodeDefault(EncodeDefault.Mode.NEVER) val accountSuffix: String? = null,
    @EncodeDefault(EncodeDefault.Mode.NEVER) val phoneNumber: String? = null,
    @EncodeDefault(EncodeDefault.Mode.NEVER) val shopId: String? = null,
    @EncodeDefault(EncodeDefault.Mode.NEVER) val expectedAmount: String? = null,
    /** For a payment from this phone's own SMS: which way the money went, and when (ISO-8601). */
    @EncodeDefault(EncodeDefault.Mode.NEVER) val direction: String? = null,
    @EncodeDefault(EncodeDefault.Mode.NEVER) val occurredAt: String? = null
)

@Serializable
data class VerificationResult(
    val id: String? = null,
    val status: String,
    val provider: String? = null,
    val reference: String? = null,
    val amount: String? = null,
    val currency: String? = null,
    val payerName: String? = null,
    val payerAccount: String? = null,
    val receiverName: String? = null,
    val receiverAccount: String? = null,
    val date: String? = null,
    val reason: String? = null,
    val sourceUrl: String? = null,
    val receiptSha256: String? = null,
    val cached: Boolean = false,
    val durationMs: Long? = null,
    val checks: List<VerificationCheck> = emptyList(),
    val error: String? = null,
    val createdAt: String? = null
)

// ---- 4.6 expected payments ------------------------------------------------------------------------
@Serializable
data class ExpectedPayment(
    val id: String,
    val shopId: String,
    val amount: String,
    val tolerance: String? = null,
    val provider: String? = null,
    val note: String? = null,
    val status: String = "OPEN",
    val createdBy: String? = null,
    val matchedTransactionId: String? = null,
    val expiresAt: String? = null,
    val createdAt: String? = null
)

@Serializable
data class CreateExpectedRequest(
    val amount: String,
    @EncodeDefault(EncodeDefault.Mode.NEVER) val tolerance: String? = null,
    @EncodeDefault(EncodeDefault.Mode.NEVER) val provider: String? = null,
    @EncodeDefault(EncodeDefault.Mode.NEVER) val note: String? = null,
    @EncodeDefault(EncodeDefault.Mode.NEVER) val expiresInMinutes: Int? = null
)

// ---- 4.7 rules --------------------------------------------------------------------------------------
@Serializable
data class RuleBundleResponse(
    val version: Int,
    val minAppVersion: Int = 1,
    val createdAt: String? = null,
    val expiresAt: String? = null,
    val keyId: String,
    val bundle: String,
    val signature: String
)

@Serializable
data class PublicKeyResponse(val keyId: String, val algorithm: String = "Ed25519", val publicKey: String)

@Serializable
data class UnknownFormatReport(
    val sender: String,
    val skeleton: String,
    val skeletonHash: String,
    @EncodeDefault(EncodeDefault.Mode.NEVER) val providerGuess: String? = null
)

// ---- 4.8 app updates --------------------------------------------------------------------------------
@Serializable
data class AppRelease(
    val versionCode: Int,
    val versionName: String,
    val url: String,
    val sha256: String,
    val sizeBytes: Long? = null,
    val minSupportedVersionCode: Int? = null,
    val changelog: String? = null,
    val publishedAt: String? = null
)

// ---- realtime / push payloads ------------------------------------------------------------------------
@Serializable
data class TransactionNewEvent(val deliveryId: String? = null, val transaction: TransactionView)

@Serializable
data class TransactionUpdatedEvent(val transaction: TransactionView)

@Serializable
data class ExpectedMatchedEvent(val expectedPayment: ExpectedPayment, val transaction: TransactionView)

@Serializable
data class MemberInvitedEvent(val member: Member, val shop: Shop? = null)

@Serializable
data class SmsSendCommand(val jobId: String, val to: String, val body: String, val deliveryId: String? = null)

@Serializable
data class DeviceAlertEvent(val shopId: String? = null, val deviceId: String? = null, val type: String, val detail: String? = null)

@Serializable
data class RulesUpdatedEvent(val version: Int)

// ---- 1.2 errors -------------------------------------------------------------------------------------
@Serializable
data class ApiErrorBody(val error: ApiErrorDetail? = null, val requestId: String? = null)

@Serializable
data class ApiErrorDetail(val code: String = "INTERNAL", val message: String = "", val details: List<JsonElement>? = null)
