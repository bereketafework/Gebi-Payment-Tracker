package et.gebi.app.data.db

import androidx.room.Dao
import androidx.room.Database
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.Query
import androidx.room.RoomDatabase
import androidx.room.Update
import kotlinx.coroutines.flow.Flow

@Dao
interface OutboxDao {
    @Insert(onConflict = OnConflictStrategy.IGNORE)
    suspend fun insertIgnore(row: OutboxSmsEntity): Long

    @Query("SELECT * FROM sms_outbox WHERE id = :id")
    suspend fun getById(id: Long): OutboxSmsEntity?

    @Query("SELECT * FROM sms_outbox WHERE state = 'RECEIVED' ORDER BY id ASC LIMIT :limit")
    suspend fun pending(limit: Int = 50): List<OutboxSmsEntity>

    @Query("SELECT COUNT(*) FROM sms_outbox WHERE bodyHash = :bodyHash AND receivedAtMillis BETWEEN :from AND :to")
    suspend fun countByHashInWindow(bodyHash: String, from: Long, to: Long): Int

    @Query("UPDATE sms_outbox SET state = :state, error = :error WHERE id = :id")
    suspend fun setState(id: Long, state: String, error: String? = null)

    @Query("SELECT MAX(receivedAtMillis) FROM sms_outbox")
    suspend fun lastReceivedAt(): Long?

    @Query("DELETE FROM sms_outbox WHERE capturedAtMillis < :before AND state != 'RECEIVED'")
    suspend fun prune(before: Long): Int
}

@Dao
interface TransactionDao {
    @Insert(onConflict = OnConflictStrategy.IGNORE)
    suspend fun insertIgnore(row: TransactionEntity): Long

    @Update
    suspend fun update(row: TransactionEntity)

    @Query("SELECT * FROM transactions WHERE id = :id")
    suspend fun getById(id: Long): TransactionEntity?

    @Query("SELECT * FROM transactions WHERE id = :id")
    fun observeById(id: Long): Flow<TransactionEntity?>

    @Query("SELECT * FROM transactions WHERE clientId = :clientId")
    suspend fun getByClientId(clientId: String): TransactionEntity?

    @Query("SELECT * FROM transactions WHERE serverId = :serverId")
    suspend fun getByServerId(serverId: String): TransactionEntity?

    @Query(
        """SELECT * FROM transactions
           WHERE (:shopId IS NULL OR shopId = :shopId)
             AND (:direction IS NULL OR direction = :direction)
           ORDER BY occurredAtMillis DESC, id DESC LIMIT :limit"""
    )
    fun observeFeed(shopId: String?, direction: String?, limit: Int = 300): Flow<List<TransactionEntity>>

    @Query("SELECT * FROM transactions WHERE uploadState = 'PENDING' ORDER BY id ASC")
    suspend fun pendingUploads(): List<TransactionEntity>

    @Query("SELECT COUNT(*) FROM transactions WHERE uploadState IN ('PENDING','UPLOADING')")
    suspend fun countPendingUploads(): Int

    @Query("SELECT clientId FROM transactions WHERE uploadState IN ('PENDING','UPLOADING') AND clientId IS NOT NULL")
    suspend fun pendingUploadClientIds(): List<String>

    @Query("UPDATE transactions SET uploadState = 'PENDING', lastUploadError = NULL WHERE uploadState = 'FAILED'")
    suspend fun resetFailedUploads(): Int

    @Query("SELECT COUNT(*) FROM transactions WHERE uploadState = 'FAILED'")
    fun observeFailedUploads(): Flow<Int>

    @Query("SELECT COUNT(*) FROM transactions WHERE uploadState IN ('PENDING','UPLOADING')")
    fun observePendingUploads(): Flow<Int>

    /** CAS: claim the upload unless the offline fallback is currently sending SMS. */
    @Query(
        """UPDATE transactions SET uploadState = 'UPLOADING', uploadAttempts = uploadAttempts + 1
           WHERE clientId = :clientId AND uploadState IN ('PENDING','UPLOADING','FAILED') AND fallbackState != 'SENDING'"""
    )
    suspend fun claimUpload(clientId: String): Int

    @Query("UPDATE transactions SET uploadState = :state, lastUploadError = :error, updatedAtMillis = :now WHERE clientId = :clientId")
    suspend fun setUploadState(clientId: String, state: String, error: String?, now: Long = System.currentTimeMillis())

    @Query(
        """UPDATE transactions SET uploadState = :state, serverId = :serverId, verificationStatus = :verification,
           flags = :flags, lastUploadError = NULL, updatedAtMillis = :now WHERE clientId = :clientId"""
    )
    suspend fun markUploaded(clientId: String, state: String, serverId: String, verification: String, flags: String, now: Long = System.currentTimeMillis())

    /** CAS: claim the offline fallback only if the transaction is not uploaded/uploading. */
    @Query(
        """UPDATE transactions SET fallbackState = 'SENDING'
           WHERE clientId = :clientId AND fallbackState = 'NONE' AND uploadState IN ('PENDING','FAILED','NOT_REQUIRED')"""
    )
    suspend fun claimFallback(clientId: String): Int

    @Query("UPDATE transactions SET fallbackState = :state WHERE clientId = :clientId")
    suspend fun setFallbackState(clientId: String, state: String)

    @Query("UPDATE transactions SET seen = 1 WHERE id = :id")
    suspend fun markSeen(id: Long)

    @Query("SELECT * FROM transactions WHERE seen = 0")
    suspend fun unseen(): List<TransactionEntity>

    @Query("UPDATE transactions SET seen = 1 WHERE id IN (:ids)")
    suspend fun markSeen(ids: List<Long>)

    /** Result of verifying a payment that never went to a shop (checked from this phone). */
    @Query("UPDATE transactions SET verificationStatus = :status, verificationJson = :json, updatedAtMillis = :now WHERE id = :id")
    suspend fun setVerification(id: Long, status: String, json: String?, now: Long = System.currentTimeMillis())

    /** Mirrors the server dedupe key `ref:{provider}:{direction}:{reference}` (reference compared as parsed). */
    @Query("SELECT COUNT(*) FROM transactions WHERE shopId = :shopId AND providerKey = :providerKey AND direction = :direction AND reference = :reference")
    suspend fun countReference(shopId: String, providerKey: String, direction: String, reference: String): Int

    @Query(
        """SELECT * FROM transactions WHERE serverId IS NULL AND origin = 'CAPTURED'
           AND shopId = :shopId AND providerKey = :providerKey AND direction = :direction AND reference = :reference LIMIT 1"""
    )
    suspend fun findUnlinkedCaptured(shopId: String, providerKey: String, direction: String, reference: String): TransactionEntity?

    @Query("DELETE FROM transactions WHERE id = :id")
    suspend fun deleteById(id: Long)

    @Query("SELECT MAX(occurredAtMillis) FROM transactions WHERE origin = 'CAPTURED'")
    suspend fun lastCapturedAt(): Long?

    @Query("DELETE FROM transactions WHERE origin = 'REMOTE'")
    suspend fun clearRemote()

    @Query("DELETE FROM transactions")
    suspend fun clearAll()
}

@Dao
interface DeviceDeliveryDao {
    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(row: DeviceDeliveryEntity): Long

    @Query("SELECT * FROM device_deliveries WHERE clientId = :clientId")
    suspend fun forTransaction(clientId: String): List<DeviceDeliveryEntity>

    @Query("SELECT COUNT(*) FROM device_deliveries WHERE status = 'SENT' AND atMillis >= :since")
    suspend fun countSentSince(since: Long): Int
}

@Dao
interface PendingAckDao {
    @Insert
    suspend fun insert(row: PendingAckEntity): Long

    @Query("SELECT * FROM pending_acks ORDER BY id ASC LIMIT :limit")
    suspend fun batch(limit: Int = 100): List<PendingAckEntity>

    @Query("DELETE FROM pending_acks WHERE id IN (:ids)")
    suspend fun delete(ids: List<Long>)
}

@Dao
interface GatewayJobDao {
    @Insert(onConflict = OnConflictStrategy.IGNORE)
    suspend fun insertIgnore(row: GatewaySmsJobEntity): Long

    @Query("SELECT * FROM gateway_sms_jobs WHERE jobId = :jobId")
    suspend fun get(jobId: String): GatewaySmsJobEntity?

    @Query("UPDATE gateway_sms_jobs SET status = :status, error = :error WHERE jobId = :jobId")
    suspend fun setStatus(jobId: String, status: String, error: String?)

    @Query("UPDATE gateway_sms_jobs SET reported = 1 WHERE jobId = :jobId")
    suspend fun markReported(jobId: String)

    @Query("SELECT COUNT(*) FROM gateway_sms_jobs WHERE status = 'SENT' AND createdAtMillis >= :since")
    suspend fun countSentSince(since: Long): Int
}

@Database(
    entities = [
        OutboxSmsEntity::class,
        TransactionEntity::class,
        DeviceDeliveryEntity::class,
        PendingAckEntity::class,
        GatewaySmsJobEntity::class
    ],
    version = 1,
    exportSchema = false
)
abstract class AppDatabase : RoomDatabase() {
    abstract fun outboxDao(): OutboxDao
    abstract fun transactionDao(): TransactionDao
    abstract fun deviceDeliveryDao(): DeviceDeliveryDao
    abstract fun pendingAckDao(): PendingAckDao
    abstract fun gatewayJobDao(): GatewayJobDao
}
