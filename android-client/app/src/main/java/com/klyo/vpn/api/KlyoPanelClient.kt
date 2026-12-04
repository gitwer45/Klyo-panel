package com.klyo.vpn.api

import com.klyo.vpn.BuildConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.util.UUID
import java.util.concurrent.TimeUnit

data class VpsNodeConfig(
    val id: String,
    val name: String,
    val country: String,
    val city: String,
    val host: String,
    val httpPort: Int,
    val tlsPort: Int,
    val latencyMs: Int,
    val sshFingerprintSha256: String = "",
    val sshFingerprintMd5: String = ""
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

data class AssignedSshConfig(
    val id: String,
    val name: String,
    val assignmentMode: String, // "single"
    val transport: String, // "DIRECT_TARGET" ou "HTTP_PROXY"
    val host: String,
    val port: Int,
    val authMethods: List<String>,
    val username: String,
    val password: String,
    val proxyHost: String,
    val proxyPort: Int,
    val httpMethod: String,
    val payloadTemplate: String,
    val sniHost: String,
    val hostKeyFingerprintSha256: String,
    val hostKeyFingerprintMd5: String,
    val dnsServers: List<String>,
    val udpgwPort: Int? = null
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
    val assignedConfig: AssignedSshConfig?,
    val nodes: List<VpsNodeConfig>,
    val profiles: List<TunnelProfileConfig>,
    val appPolicy: AppPolicyConfig
)

data class HeartbeatResult(
    val authorized: Boolean,
    val reason: String? = null,
    val remainingBytes: Long? = null,
    val remainingSeconds: Long? = null
)

class KlyoPanelClient(
    private val baseUrl: String = BuildConfig.PANEL_BASE_URL
) {
    private val http = OkHttpClient.Builder()
        .connectTimeout(12, TimeUnit.SECONDS)
        .readTimeout(15, TimeUnit.SECONDS)
        .build()

    private val jsonType = "application/json; charset=utf-8".toMediaType()

    suspend fun fetchAppPolicy(): AppPolicyConfig = withContext(Dispatchers.IO) {
        val req = Request.Builder()
            .url("${baseUrl.trimEnd('/')}/api/v1/client/update")
            .get()
            .build()
        http.newCall(req).execute().use { res ->
            val raw = res.body?.string().orEmpty()
            if (!res.isSuccessful) {
                throw IllegalStateException("Vérification mise à jour impossible (${res.code})")
            }
            val policyObj = JSONObject(raw).getJSONObject("appPolicy")
            AppPolicyConfig(
                minSupportedVersion = policyObj.optString("minSupportedVersion", "1.0.0"),
                latestVersion = policyObj.optString("latestVersion", BuildConfig.VERSION_NAME),
                apkDownloadUrl = policyObj.optString("apkDownloadUrl", ""),
                forceUpdate = policyObj.optBoolean("forceUpdate", false),
                announcement = policyObj.optString("announcement", "")
            )
        }
    }

    /**
     * Appelle POST /api/v1/client/activate (contrat v2.1 compatible avec l'ancien bootstrap).
     * N'ouvre pas encore de session tunnel active : celle-ci démarre après handshake via startSession().
     */
    suspend fun bootstrap(
        vpnCode: String,
        installationId: String,
        deviceModel: String
    ): BootstrapSession = activate(vpnCode, installationId, deviceModel)

    suspend fun activate(
        vpnCode: String,
        installationId: String,
        deviceModel: String
    ): BootstrapSession = withContext(Dispatchers.IO) {
        val body = JSONObject().apply {
            put("code", vpnCode.trim().uppercase())
            put("installation_id", installationId)
            put("device_id", installationId)
            put("device_model", deviceModel)
            put("app_version", BuildConfig.VERSION_NAME)
            put("schema_version", 3)
        }

        val req = Request.Builder()
            .url("${baseUrl.trimEnd('/')}/api/v1/client/activate")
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

            val assignedObj = json.optJSONObject("assignedConfig")
            val assignedConfig = assignedObj?.let { cfg ->
                val f = cfg.getJSONObject("fields")
                val authArr = f.optJSONArray("authMethods")
                val dnsArr = f.optJSONArray("dnsServers")
                val udpgw = if (f.has("udpgwPort") && !f.isNull("udpgwPort")) {
                    f.optInt("udpgwPort", 0).takeIf { it > 0 }
                } else {
                    null
                }
                AssignedSshConfig(
                    id = cfg.getString("id"),
                    name = cfg.getString("name"),
                    assignmentMode = cfg.optString("assignmentMode", "single"),
                    transport = cfg.optString("transport", "DIRECT_TARGET"),
                    host = f.getString("host"),
                    port = f.getInt("port"),
                    authMethods = buildList {
                        if (authArr != null) {
                            for (i in 0 until authArr.length()) add(authArr.getString(i))
                        }
                    }.ifEmpty { listOf("password", "keyboard-interactive") },
                    username = f.getString("username"),
                    password = f.optString("password", ""),
                    proxyHost = f.optString("proxyHost", ""),
                    proxyPort = f.optInt("proxyPort", 80),
                    httpMethod = f.optString("httpMethod", "GET"),
                    payloadTemplate = f.optString("payloadTemplate", ""),
                    sniHost = f.optString("sniHost", ""),
                    hostKeyFingerprintSha256 = f.optString("hostKeyFingerprintSha256", ""),
                    hostKeyFingerprintMd5 = f.optString("hostKeyFingerprintMd5", ""),
                    dnsServers = buildList {
                        if (dnsArr != null) {
                            for (i in 0 until dnsArr.length()) add(dnsArr.getString(i))
                        }
                    }.ifEmpty { listOf("1.1.1.1", "8.8.8.8") },
                    udpgwPort = udpgw
                )
            }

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
                            latencyMs = n.optInt("latencyMs", 45),
                            sshFingerprintSha256 = n.optString("sshFingerprintSha256", ""),
                            sshFingerprintMd5 = n.optString("sshFingerprintMd5", "")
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
                assignedConfig = assignedConfig,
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

    suspend fun startSession(
        sessionToken: String,
        clientSessionUuid: String,
        sshConfigId: String? = null,
        nodeId: String? = null,
        profileId: String? = null
    ): String = withContext(Dispatchers.IO) {
        val body = JSONObject().apply {
            put("session_token", sessionToken)
            put("client_session_uuid", clientSessionUuid)
            if (!sshConfigId.isNullOrBlank()) put("ssh_config_id", sshConfigId)
            if (!nodeId.isNullOrBlank()) put("node_id", nodeId)
            if (!profileId.isNullOrBlank()) put("profile_id", profileId)
        }
        val req = Request.Builder()
            .url("${baseUrl.trimEnd('/')}/api/v1/client/session/start")
            .header("Authorization", "Bearer $sessionToken")
            .post(body.toString().toRequestBody(jsonType))
            .build()

        http.newCall(req).execute().use { res ->
            val raw = res.body?.string().orEmpty()
            val json = JSONObject(raw)
            if (!res.isSuccessful) {
                throw IllegalStateException(json.optString("error", "Échec ouverture session"))
            }
            json.getString("tunnelId")
        }
    }

    suspend fun sendHeartbeat(
        sessionToken: String,
        tunnelId: String,
        bytesUp: Long,
        bytesDown: Long,
        heartbeatId: String = UUID.randomUUID().toString()
    ): HeartbeatResult = withContext(Dispatchers.IO) {
        val body = JSONObject().apply {
            put("session_token", sessionToken)
            put("tunnel_id", tunnelId)
            put("heartbeat_id", heartbeatId)
            put("bytes_up", bytesUp)
            put("bytes_down", bytesDown)
        }
        val req = Request.Builder()
            .url("${baseUrl.trimEnd('/')}/api/v1/client/heartbeat")
            .header("Authorization", "Bearer $sessionToken")
            .post(body.toString().toRequestBody(jsonType))
            .build()

        http.newCall(req).execute().use { res ->
            val raw = res.body?.string().orEmpty()
            val json = runCatching { JSONObject(raw) }.getOrNull()
            if (!res.isSuccessful) {
                HeartbeatResult(
                    authorized = false,
                    reason = json?.optString("reason")
                        ?.takeIf { it.isNotBlank() }
                        ?: json?.optString("error")?.takeIf { it.isNotBlank() }
                        ?: "Session terminée par le serveur."
                )
            } else {
                HeartbeatResult(
                    authorized = json?.optBoolean("authorized", true) ?: true,
                    reason = json?.optString("reason")?.takeIf { it.isNotBlank() },
                    remainingBytes = if (json != null && !json.isNull("remainingBytes")) json.optLong("remainingBytes") else null,
                    remainingSeconds = if (json != null && !json.isNull("remainingSeconds")) json.optLong("remainingSeconds") else null
                )
            }
        }
    }

    suspend fun disconnectSession(
        sessionToken: String,
        tunnelId: String,
        reason: String = "user_disconnect"
    ) = withContext(Dispatchers.IO) {
        val body = JSONObject().apply {
            put("session_token", sessionToken)
            put("tunnel_id", tunnelId)
            put("reason", reason)
        }
        val req = Request.Builder()
            .url("${baseUrl.trimEnd('/')}/api/v1/client/disconnect")
            .header("Authorization", "Bearer $sessionToken")
            .post(body.toString().toRequestBody(jsonType))
            .build()

        runCatching { http.newCall(req).execute().close() }
    }
}
