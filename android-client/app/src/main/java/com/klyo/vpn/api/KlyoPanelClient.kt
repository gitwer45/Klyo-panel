package com.klyo.vpn.api

import com.klyo.vpn.BuildConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.util.concurrent.TimeUnit

data class VpsNodeConfig(
    val id: String,
    val name: String,
    val country: String,
    val city: String,
    val host: String,
    val httpPort: Int,
    val tlsPort: Int,
    val latencyMs: Int
)

data class TunnelProfileConfig(
    val id: String,
    val name: String,
    val operator: String,
    val mode: String, // "ws_http" ou "ws_tls"
    val sniHost: String,
    val targetPort: Int,
    val payloadTemplate: String
)

data class AppPolicyConfig(
    val minSupportedVersion: String,
    val latestVersion: String,
    val apkDownloadUrl: String,
    val forceUpdate: Boolean,
    val announcement: String
)

data class BootstrapSession(
    val sessionToken: String,
    val planName: String,
    val expiresAt: String,
    val remainingSeconds: Long,
    val quotaBytes: Long,
    val usedBytes: Long,
    val maxDevices: Int,
    val boundDevicesCount: Int,
    val tunnelUsername: String,
    val ephemeralToken: String,
    val nodes: List<VpsNodeConfig>,
    val profiles: List<TunnelProfileConfig>,
    val appPolicy: AppPolicyConfig
)

class KlyoPanelClient(
    private val baseUrl: String = BuildConfig.PANEL_BASE_URL
) {
    private val http = OkHttpClient.Builder()
        .connectTimeout(12, TimeUnit.SECONDS)
        .readTimeout(15, TimeUnit.SECONDS)
        .build()

    private val jsonType = "application/json; charset=utf-8".toMediaType()

    suspend fun bootstrap(
        vpnCode: String,
        deviceId: String,
        deviceModel: String
    ): BootstrapSession = withContext(Dispatchers.IO) {
        val body = JSONObject().apply {
            put("code", vpnCode.trim().uppercase())
            put("device_id", deviceId)
            put("device_model", deviceModel)
            put("app_version", BuildConfig.VERSION_NAME)
        }

        val req = Request.Builder()
            .url("${baseUrl.trimEnd('/')}/api/client/bootstrap")
            .post(body.toString().toRequestBody(jsonType))
            .build()

        http.newCall(req).execute().use { res ->
            val raw = res.body?.string().orEmpty()
            val json = JSONObject(raw)
            if (!res.isSuccessful) {
                throw IllegalStateException(json.optString("error", "Code VPN invalide"))
            }

            val account = json.getJSONObject("tunnelAccount")
            val nodesArr = json.getJSONArray("nodes")
            val profilesArr = json.getJSONArray("profiles")
            val policyObj = json.getJSONObject("appPolicy")

            val nodes = buildList {
                for (i in 0 until nodesArr.length()) {
                    val n = nodesArr.getJSONObject(i)
                    add(
                        VpsNodeConfig(
                            id = n.getString("id"),
                            name = n.getString("name"),
                            country = n.getString("country"),
                            city = n.optString("city", ""),
                            host = n.getString("host"),
                            httpPort = n.getInt("httpPort"),
                            tlsPort = n.getInt("tlsPort"),
                            latencyMs = n.optInt("latencyMs", 45)
                        )
                    )
                }
            }

            val profiles = buildList {
                for (i in 0 until profilesArr.length()) {
                    val p = profilesArr.getJSONObject(i)
                    add(
                        TunnelProfileConfig(
                            id = p.getString("id"),
                            name = p.getString("name"),
                            operator = p.getString("operator"),
                            mode = p.getString("mode"),
                            sniHost = p.getString("sniHost"),
                            targetPort = p.getInt("targetPort"),
                            payloadTemplate = p.getString("payloadTemplate")
                        )
                    )
                }
            }

            BootstrapSession(
                sessionToken = json.getString("sessionToken"),
                planName = json.getString("planName"),
                expiresAt = json.getString("expiresAt"),
                remainingSeconds = json.getLong("remainingSeconds"),
                quotaBytes = json.getLong("quotaBytes"),
                usedBytes = json.getLong("usedBytes"),
                maxDevices = json.optInt("maxDevices", 1),
                boundDevicesCount = json.optInt("boundDevicesCount", 1),
                tunnelUsername = account.getString("username"),
                ephemeralToken = account.getString("ephemeralToken"),
                nodes = nodes,
                profiles = profiles,
                appPolicy = AppPolicyConfig(
                    minSupportedVersion = policyObj.optString("minSupportedVersion", "1.0.0"),
                    latestVersion = policyObj.optString("latestVersion", BuildConfig.VERSION_NAME),
                    apkDownloadUrl = policyObj.optString("apkDownloadUrl", ""),
                    forceUpdate = policyObj.optBoolean("forceUpdate", false),
                    announcement = policyObj.optString("announcement", "")
                )
            )
        }
    }

    suspend fun sendHeartbeat(
        sessionToken: String,
        tunnelId: String,
        bytesUp: Long,
        bytesDown: Long
    ): Boolean = withContext(Dispatchers.IO) {
        val body = JSONObject().apply {
            put("session_token", sessionToken)
            put("tunnel_id", tunnelId)
            put("bytes_up", bytesUp)
            put("bytes_down", bytesDown)
        }
        val req = Request.Builder()
            .url("${baseUrl.trimEnd('/')}/api/client/session/heartbeat")
            .post(body.toString().toRequestBody(jsonType))
            .build()

        http.newCall(req).execute().use { res -> res.isSuccessful }
    }
}
