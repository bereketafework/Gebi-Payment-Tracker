package et.gebi.app.data.repo

import et.gebi.app.data.prefs.SettingsStore
import et.gebi.app.data.remote.AccountRequest
import et.gebi.app.data.remote.ApiClient
import et.gebi.app.data.remote.CaptureConfig
import et.gebi.app.data.remote.CreateShopRequest
import et.gebi.app.data.remote.Device
import et.gebi.app.data.remote.InviteMemberRequest
import et.gebi.app.data.remote.Member
import et.gebi.app.data.remote.PublicUser
import et.gebi.app.data.remote.ShareRule
import et.gebi.app.data.remote.Shop
import et.gebi.app.data.remote.ShopAccount
import et.gebi.app.data.remote.ShopSettings
import et.gebi.app.data.remote.ShopStats
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import javax.inject.Inject
import javax.inject.Singleton

/** Shops, members, share rules, accounts, invitations and the capture-config cache (contract §4.3). */
@Singleton
class ShopRepository @Inject constructor(
    private val api: ApiClient,
    private val settings: SettingsStore,
    private val json: Json
) {
    private val _shops = MutableStateFlow<List<Shop>>(emptyList())
    val shops: StateFlow<List<Shop>> = _shops

    suspend fun refreshShops(): Result<List<Shop>> = api.call { shops() }.onSuccess { list ->
        _shops.value = list
        val selected = settings.snapshot().selectedShopId
        if (selected == null || list.none { it.id == selected }) settings.setSelectedShopId(list.firstOrNull()?.id)
    }

    suspend fun shop(id: String): Result<Shop> = api.call { shop(id) }

    suspend fun create(name: String, description: String?): Result<Shop> =
        api.call { createShop(CreateShopRequest(name.trim(), description?.trim()?.ifBlank { null })) }
            .onSuccess { refreshShops(); settings.setSelectedShopId(it.id) }

    suspend fun updateDetails(shopId: String, name: String, description: String?): Result<Shop> {
        val body = buildJsonObject {
            put("name", name.trim())
            put("description", JsonPrimitive(description?.trim()?.ifBlank { null }))
        }
        return api.call { updateShop(shopId, body) }.onSuccess { refreshShops() }
    }

    /** PATCHes the complete settings object (server deep-merges). */
    suspend fun updateSettings(shopId: String, newSettings: ShopSettings): Result<Shop> {
        val body = buildJsonObject { put("settings", json.encodeToJsonElement(ShopSettings.serializer(), newSettings)) }
        return api.call { updateShop(shopId, body) }.onSuccess { refreshShops() }
    }

    suspend fun delete(shopId: String): Result<Unit> = api.callUnit { deleteShop(shopId) }.onSuccess { refreshShops() }

    suspend fun members(shopId: String): Result<List<Member>> = api.call { members(shopId) }

    suspend fun searchUsers(q: String): Result<List<PublicUser>> = api.call { searchUsers(q.trim()) }

    suspend fun invite(shopId: String, userId: String, role: String, rule: ShareRule?): Result<Member> =
        api.call { inviteMember(shopId, InviteMemberRequest(userId, role, rule)) }

    suspend fun changeRole(shopId: String, memberId: String, role: String): Result<Member> =
        api.call { updateMember(shopId, memberId, buildJsonObject { put("role", role) }) }

    suspend fun removeMember(shopId: String, memberId: String): Result<Unit> = api.callUnit { removeMember(shopId, memberId) }

    suspend fun rule(shopId: String, memberId: String): Result<ShareRule> = api.call { memberRule(shopId, memberId) }

    suspend fun saveRule(shopId: String, memberId: String, rule: ShareRule): Result<ShareRule> =
        api.call { putMemberRule(shopId, memberId, rule) }

    suspend fun invitations(): Result<List<Member>> = api.call { invitations() }

    suspend fun accept(memberId: String): Result<Member> = api.call { acceptInvitation(memberId) }.onSuccess { refreshShops() }

    suspend fun decline(memberId: String): Result<Unit> = api.callUnit { declineInvitation(memberId) }

    suspend fun accounts(shopId: String): Result<List<ShopAccount>> = api.call { accounts(shopId) }

    suspend fun saveAccount(shopId: String, accountId: String?, req: AccountRequest): Result<ShopAccount> =
        if (accountId == null) api.call { createAccount(shopId, req) } else api.call { updateAccount(shopId, accountId, req) }

    suspend fun deleteAccount(shopId: String, accountId: String): Result<Unit> = api.callUnit { deleteAccount(shopId, accountId) }

    suspend fun shopDevices(shopId: String): Result<List<Device>> = api.call { shopDevices(shopId) }

    suspend fun stats(shopId: String, from: String?, to: String?): Result<ShopStats> = api.call { shopStats(shopId, from, to) }

    // ---- capture config cache (offline SMS fallback on the capture phone) ---------------------------------
    suspend fun refreshCaptureConfig(): Result<CaptureConfig?> {
        val shopId = settings.snapshot().captureShopId ?: return Result.success(null)
        return api.call { captureConfig(shopId) }.onSuccess {
            settings.setCaptureConfigJson(json.encodeToString(CaptureConfig.serializer(), it))
        }.map { it }
    }

    suspend fun cachedCaptureConfig(): CaptureConfig? =
        settings.snapshot().captureConfigJson?.let { runCatching { json.decodeFromString(CaptureConfig.serializer(), it) }.getOrNull() }
}
