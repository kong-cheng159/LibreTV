package app.libretv.data

import android.content.Context
import androidx.room.Dao
import androidx.room.Database
import androidx.room.Entity
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.PrimaryKey
import androidx.room.Query
import androidx.room.Room
import androidx.room.RoomDatabase
import androidx.room.Update

/** 表结构先固定。界面仍使用内存状态，接到这里之后才能在重启后读回。 */
@Entity(tableName = "sources")
data class SourceEntity(
    @PrimaryKey val sourceId: String,
    val name: String,
    val protocol: String,
    val apiUrl: String,
    val enabled: Boolean,
    val detailUrl: String?,
    val allowCleartext: Boolean,
    val isAdult: Boolean,
    val tvBoxJson: String? = null,
)

@Entity(tableName = "progress")
data class ProgressEntity(
    @PrimaryKey val progressKey: String,
    val sourceId: String,
    val vodId: String,
    val lineKey: String,
    val episodeKey: String,
    val positionMs: Long,
    val durationMs: Long?,
    val completed: Boolean,
    val updatedAtMs: Long,
)

@Entity(tableName = "favorites")
data class FavoriteEntity(
    @PrimaryKey val favoriteKey: String,
    val sourceId: String,
    val sourceName: String,
    val vodId: String,
    val title: String,
    val cover: String?,
)

@Entity(tableName = "history")
data class HistoryEntity(
    @PrimaryKey val historyKey: String,
    val sourceId: String,
    val sourceName: String,
    val vodId: String,
    val title: String,
    val cover: String?,
    val lineKey: String,
    val episodeKey: String,
    val episodeTitle: String,
    val positionMs: Long,
    val durationMs: Long?,
    val completed: Boolean,
    val updatedAtMs: Long,
)

@Entity(tableName = "downloads")
data class DownloadEntity(
    @PrimaryKey val id: String,
    val sourceId: String,
    val vodId: String,
    val lineKey: String,
    val episodeKey: String,
    val quality: String,
    val seriesTitle: String,
    val episodeTitle: String,
    val status: String,
    val pausedByUser: Boolean,
    val bytesDone: Long,
    val bytesExpected: Long?,
    val integrityVerified: Boolean,
    val failureReason: String?,
    val mediaUrl: String?,
    val localPath: String?,
)

@Dao
interface SourceDao {
    @Query("SELECT * FROM sources ORDER BY name")
    suspend fun all(): List<SourceEntity>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun insert(entity: SourceEntity)

    @Update
    suspend fun update(entity: SourceEntity)

    @Query("DELETE FROM sources WHERE sourceId = :sourceId")
    suspend fun delete(sourceId: String)

    @Query("DELETE FROM sources")
    suspend fun deleteAll()
}

@Dao
interface ProgressDao {
    @Query("SELECT * FROM progress")
    suspend fun all(): List<ProgressEntity>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(entity: ProgressEntity)
}

@Dao
interface FavoriteDao {
    @Query("SELECT * FROM favorites")
    suspend fun all(): List<FavoriteEntity>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(entity: FavoriteEntity)

    @Query("DELETE FROM favorites WHERE favoriteKey = :key")
    suspend fun delete(key: String)

    @Query("DELETE FROM favorites")
    suspend fun deleteAll()
}

@Dao
interface HistoryDao {
    @Query("SELECT * FROM history ORDER BY updatedAtMs DESC")
    suspend fun all(): List<HistoryEntity>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(entity: HistoryEntity)

    @Query("DELETE FROM history")
    suspend fun deleteAll()
}

@Dao
interface DownloadDao {
    @Query("SELECT * FROM downloads")
    suspend fun all(): List<DownloadEntity>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(entity: DownloadEntity)

    @Query("DELETE FROM downloads WHERE id = :id")
    suspend fun delete(id: String)

    @Query("DELETE FROM downloads")
    suspend fun deleteAll()
}

@Database(
    entities = [
        SourceEntity::class,
        ProgressEntity::class,
        FavoriteEntity::class,
        HistoryEntity::class,
        DownloadEntity::class,
    ],
    version = 3,
    exportSchema = true,
)
abstract class LibreDatabase : RoomDatabase() {
    abstract fun sources(): SourceDao
    abstract fun progress(): ProgressDao
    abstract fun favorites(): FavoriteDao
    abstract fun history(): HistoryDao
    abstract fun downloads(): DownloadDao
}

fun openDatabase(context: Context): LibreDatabase =
    Room.databaseBuilder(context, LibreDatabase::class.java, "libretv.db")
        .addMigrations(
            androidx.room.migration.Migration(1, 2) { database ->
                database.execSQL("ALTER TABLE downloads ADD COLUMN mediaUrl TEXT")
                database.execSQL("ALTER TABLE downloads ADD COLUMN localPath TEXT")
            },
            androidx.room.migration.Migration(2, 3) { database ->
                database.execSQL("ALTER TABLE sources ADD COLUMN tvBoxJson TEXT")
            },
        )
        .fallbackToDestructiveMigrationOnDowngrade()
        .build()
