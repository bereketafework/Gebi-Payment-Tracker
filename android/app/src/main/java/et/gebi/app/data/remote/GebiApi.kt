package et.gebi.app.data.remote

import kotlinx.serialization.json.JsonObject
import retrofit2.Response
import retrofit2.http.Body
import retrofit2.http.DELETE
import retrofit2.http.GET
import retrofit2.http.Header
import retrofit2.http.PATCH
import retrofit2.http.POST
import retrofit2.http.PUT
import retrofit2.http.Path
import retrofit2.http.Query
import retrofit2.http.QueryMap

/** REST surface of docs/api-contract.md §4 (base `/api/v1/`). */
interface GebiApi {
    // ---- 4.1 auth & profile
    @POST("auth/register") suspend fun register(@Body body: RegisterRequest): AuthResponse
    @POST("auth/login") suspend fun login(@Body body: LoginRequest): AuthResponse
    @POST("auth/logout") suspend fun logout(@Body body: RefreshRequest): Response<Unit>
    @GET("me") suspend fun me(): User
    @PATCH("me") suspend fun updateMe(@Body body: JsonObject): User
    @POST("me/password") suspend fun changePassword(@Body body: PasswordChangeRequest): Response<Unit>
    @GET("users/search") suspend fun searchUsers(@Query("q") q: String): List<PublicUser>

    // ---- 4.2 devices
    @POST("devices") suspend fun registerDevice(@Body body: RegisterDeviceRequest): Device
    @GET("devices") suspend fun myDevices(): List<Device>
    @PATCH("devices/{id}") suspend fun updateDevice(@Path("id") id: String, @Body body: JsonObject): Device
    @DELETE("devices/{id}") suspend fun deleteDevice(@Path("id") id: String): Response<Unit>
    @POST("devices/{id}/heartbeat") suspend fun heartbeat(@Path("id") id: String, @Body body: DeviceHealth): HeartbeatResponse
    @POST("devices/{id}/sms-jobs/{jobId}/result")
    suspend fun smsJobResult(@Path("id") id: String, @Path("jobId") jobId: String, @Body body: SmsJobResult): Response<Unit>

    // ---- 4.3 shops, members, rules, accounts
    @POST("shops") suspend fun createShop(@Body body: CreateShopRequest): Shop
    @GET("shops") suspend fun shops(): List<Shop>
    @GET("shops/{shopId}") suspend fun shop(@Path("shopId") shopId: String): Shop
    @PATCH("shops/{shopId}") suspend fun updateShop(@Path("shopId") shopId: String, @Body body: JsonObject): Shop
    @DELETE("shops/{shopId}") suspend fun deleteShop(@Path("shopId") shopId: String): Response<Unit>
    @GET("shops/{shopId}/members") suspend fun members(@Path("shopId") shopId: String): List<Member>
    @POST("shops/{shopId}/members") suspend fun inviteMember(@Path("shopId") shopId: String, @Body body: InviteMemberRequest): Member
    @PATCH("shops/{shopId}/members/{memberId}")
    suspend fun updateMember(@Path("shopId") shopId: String, @Path("memberId") memberId: String, @Body body: JsonObject): Member
    @DELETE("shops/{shopId}/members/{memberId}")
    suspend fun removeMember(@Path("shopId") shopId: String, @Path("memberId") memberId: String): Response<Unit>
    @GET("shops/{shopId}/members/{memberId}/rule")
    suspend fun memberRule(@Path("shopId") shopId: String, @Path("memberId") memberId: String): ShareRule
    @PUT("shops/{shopId}/members/{memberId}/rule")
    suspend fun putMemberRule(@Path("shopId") shopId: String, @Path("memberId") memberId: String, @Body body: ShareRule): ShareRule
    @GET("me/invitations") suspend fun invitations(): List<Member>
    @POST("invitations/{memberId}/accept") suspend fun acceptInvitation(@Path("memberId") memberId: String): Member
    @POST("invitations/{memberId}/decline") suspend fun declineInvitation(@Path("memberId") memberId: String): Response<Unit>
    @GET("shops/{shopId}/accounts") suspend fun accounts(@Path("shopId") shopId: String): List<ShopAccount>
    @POST("shops/{shopId}/accounts") suspend fun createAccount(@Path("shopId") shopId: String, @Body body: AccountRequest): ShopAccount
    @PATCH("shops/{shopId}/accounts/{accountId}")
    suspend fun updateAccount(@Path("shopId") shopId: String, @Path("accountId") accountId: String, @Body body: AccountRequest): ShopAccount
    @DELETE("shops/{shopId}/accounts/{accountId}")
    suspend fun deleteAccount(@Path("shopId") shopId: String, @Path("accountId") accountId: String): Response<Unit>
    @GET("shops/{shopId}/capture-config") suspend fun captureConfig(@Path("shopId") shopId: String): CaptureConfig
    @GET("shops/{shopId}/devices") suspend fun shopDevices(@Path("shopId") shopId: String): List<Device>
    @GET("shops/{shopId}/stats")
    suspend fun shopStats(@Path("shopId") shopId: String, @Query("from") from: String?, @Query("to") to: String?): ShopStats

    // ---- 4.4 transactions
    @POST("shops/{shopId}/transactions/ingest")
    suspend fun ingest(
        @Path("shopId") shopId: String,
        @Header("Idempotency-Key") idempotencyKey: String,
        @Body body: IngestTransaction
    ): IngestResponse
    @GET("shops/{shopId}/transactions")
    suspend fun shopTransactions(@Path("shopId") shopId: String, @QueryMap filters: Map<String, String>): Page<TransactionView>
    @GET("shops/{shopId}/transactions/{id}")
    suspend fun transaction(@Path("shopId") shopId: String, @Path("id") id: String): TransactionView
    @POST("shops/{shopId}/transactions/{id}/verify")
    suspend fun reverify(@Path("shopId") shopId: String, @Path("id") id: String): TransactionView
    @POST("shops/{shopId}/transactions/manual")
    suspend fun manualTransaction(@Path("shopId") shopId: String, @Body body: ManualTransactionRequest): TransactionView
    @GET("feed") suspend fun feed(@Query("cursor") cursor: String?, @Query("limit") limit: Int = 50): Page<TransactionView>
    @POST("deliveries/ack") suspend fun ack(@Body body: AckRequest): Response<Unit>

    // ---- 4.5 verification
    @GET("verification/providers") suspend fun verificationProviders(): List<VerificationProvider>
    @POST("verification/verify") suspend fun verify(@Body body: VerifyRequest): VerificationResult

    // ---- 4.6 expected payments
    @POST("shops/{shopId}/expected-payments")
    suspend fun createExpected(@Path("shopId") shopId: String, @Body body: CreateExpectedRequest): ExpectedPayment
    @GET("shops/{shopId}/expected-payments")
    suspend fun expectedPayments(@Path("shopId") shopId: String, @Query("status") status: String?): List<ExpectedPayment>
    @DELETE("shops/{shopId}/expected-payments/{id}")
    suspend fun cancelExpected(@Path("shopId") shopId: String, @Path("id") id: String): Response<Unit>

    // ---- 4.7 rules
    @GET("rules/bundle") suspend fun ruleBundle(@Query("currentVersion") currentVersion: Int): Response<RuleBundleResponse>
    @GET("rules/public-key") suspend fun rulesPublicKey(): PublicKeyResponse
    @POST("rules/unknown") suspend fun reportUnknown(@Body body: UnknownFormatReport): Response<Unit>

    // ---- 4.8 app updates / 4.9 ops
    @GET("app/android/latest") suspend fun latestAndroid(): Response<AppRelease>
    @GET("health/live") suspend fun healthLive(): Response<Unit>
}
