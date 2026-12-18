package app.libretv.data

import android.content.Context
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.intPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map

private val Context.settingsStore by preferencesDataStore(name = "libretv_settings")

/** 偏好键已定义。当前界面把偏好放在内存状态里，重启后的读写还没接到这个仓库。 */
class SettingsStore(private val context: Context) {
    val prefs: Flow<UserPrefs> = context.settingsStore.data.map { stored ->
        UserPrefs(
            downloadConcurrency = stored[CONCURRENCY] ?: 2,
            wifiOnly = stored[WIFI_ONLY] ?: true,
        )
    }

    suspend fun setConcurrency(value: Int) {
        context.settingsStore.edit { it[CONCURRENCY] = value.coerceIn(1, 3) }
    }

    suspend fun setWifiOnly(enabled: Boolean) {
        context.settingsStore.edit { it[WIFI_ONLY] = enabled }
    }

    private companion object {
        val CONCURRENCY = intPreferencesKey("download_concurrency")
        val WIFI_ONLY = booleanPreferencesKey("wifi_only")
    }
}
