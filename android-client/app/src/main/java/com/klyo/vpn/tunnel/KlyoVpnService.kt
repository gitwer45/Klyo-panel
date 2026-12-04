package com.klyo.vpn.tunnel

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Intent
import android.net.VpnService
import android.os.Build
import android.os.ParcelFileDescriptor
import android.system.OsConstants
import com.jcraft.jsch.ChannelDirectTCPIP
import com.jcraft.jsch.HostKey
import com.jcraft.jsch.HostKeyRepository
import com.jcraft.jsch.JSch
import com.jcraft.jsch.Session
import com.jcraft.jsch.UIKeyboardInteractive
import com.jcraft.jsch.UserInfo
import com.klyo.vpn.api.KlyoPanelClient
import com.klyo.vpn.api.TunnelProfileConfig
import com.klyo.vpn.api.VpsNodeConfig
import hev.htproxy.TProxyService
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import java.io.DataInputStream
import java.io.File
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.Socket
import java.security.MessageDigest
import java.util.Base64
import java.util.UUID
import java.util.concurrent.atomic.AtomicLong

data class LiveTunnelStatus(
    val state: State = State.DISCONNECTED,
    val bytesUp: Long = 0L,
    val bytesDown: Long = 0L,
    val errorMessage: String? = null
) {
    enum class State {
        DISCONNECTED,
        VALIDATING_TOKEN,
        FETCHING_CONFIGURATION,
        CONNECTING_PROXY,
        CONNECTING_SSH,
        ESTABLISHING_TUN,
        CONNECTED,
        RECONNECTING,
        ERROR,
        STOPPING
    }
}

object TunnelStateBus {
    private val _status = MutableStateFlow(LiveTunnelStatus())
    val status = _status.asStateFlow()

    fun publish(newStatus: LiveTunnelStatus) {
        _status.value = newStatus
    }
}

class KlyoVpnService : VpnService() {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val panelClient = KlyoPanelClient()

    private var tunInterface: ParcelFileDescriptor? = null
    private var sshSession: Session? = null
    private var socksServer: LocalSocks5Server? = null
    private var tunnelJob: Job? = null
    private var activeSessionToken: String = ""
    private var activeTunnelId: String = ""

    private val txBytes = AtomicLong(0)
    private val rxBytes = AtomicLong(0)

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_DISCONNECT) {
            disconnectTunnel()
            stopSelf()
            return START_NOT_STICKY
        }

        val sessionToken = intent?.getStringExtra(EXTRA_SESSION_TOKEN).orEmpty()
        val username = intent?.getStringExtra(EXTRA_USERNAME).orEmpty()
        val secret = intent?.getStringExtra(EXTRA_SECRET).orEmpty()
        val nodeHost = intent?.getStringExtra(EXTRA_NODE_HOST).orEmpty()
        val sshPort = intent?.getIntExtra(EXTRA_SSH_PORT, 22) ?: 22
        val proxyHost = intent?.getStringExtra(EXTRA_PROXY_HOST).orEmpty()
        val httpPort = intent?.getIntExtra(EXTRA_HTTP_PORT, 80) ?: 80
        val tlsPort = intent?.getIntExtra(EXTRA_TLS_PORT, 443) ?: 443
        val httpMethod = intent?.getStringExtra(EXTRA_HTTP_METHOD) ?: "GET"
        val mode = intent?.getStringExtra(EXTRA_MODE) ?: "DIRECT_TARGET"
        val sniHost = intent?.getStringExtra(EXTRA_SNI).orEmpty()
        val payload = intent?.getStringExtra(EXTRA_PAYLOAD).orEmpty()
        val expectedSha256 = intent?.getStringExtra(EXTRA_SHA256_FP).orEmpty()
        val expectedMd5 = intent?.getStringExtra(EXTRA_MD5_FP).orEmpty()
        val udpgwPort = intent?.getIntExtra(EXTRA_UDPGW_PORT, 0) ?: 0
        val sshConfigId = intent?.getStringExtra(EXTRA_SSH_CONFIG_ID).orEmpty()
        val nodeId = intent?.getStringExtra(EXTRA_NODE_ID).orEmpty()
        val profileId = intent?.getStringExtra(EXTRA_PROFILE_ID).orEmpty()
        val dnsServers = intent?.getStringArrayListExtra(EXTRA_DNS_LIST) ?: arrayListOf("1.1.1.1", "8.8.8.8")

        activeSessionToken = sessionToken
        txBytes.set(0)
        rxBytes.set(0)

        if (udpgwPort > 0) {
            disconnectTunnel("Configuration bloquée : le relais UDPGW (port $udpgwPort) n'est pas encore supporté.")
            stopSelf()
            return START_NOT_STICKY
        }

        TunnelStateBus.publish(LiveTunnelStatus(state = LiveTunnelStatus.State.CONNECTING_PROXY))
        startForeground(NOTIFICATION_ID, buildNotification("Initialisation tunnel KLYO..."))

        tunnelJob?.cancel()
        tunnelJob = scope.launch {
            runCatching {
                val clientUuid = UUID.randomUUID().toString()
                val jsch = JSch()

                val isDirectSsh = mode == "DIRECT_TARGET"
                val preSocket: Socket = when {
                    isDirectSsh -> {
                        TunnelStateBus.publish(LiveTunnelStatus(state = LiveTunnelStatus.State.CONNECTING_SSH))
                        val s = Socket()
                        protect(s)
                        s.tcpNoDelay = true
                        s.connect(InetSocketAddress(nodeHost, sshPort), 10_000)
                        s
                    }
                    mode == "HTTP_PROXY" -> {
                        TunnelStateBus.publish(LiveTunnelStatus(state = LiveTunnelStatus.State.CONNECTING_PROXY))
                        PayloadSocketFactory(this@KlyoVpnService).openHttpProxyTunnelSocket(
                            proxyHost = proxyHost.ifBlank { nodeHost },
                            proxyPort = httpPort,
                            targetHost = nodeHost,
                            targetPort = sshPort,
                            httpMethod = httpMethod,
                            sniHost = sniHost,
                            payloadTemplate = payload
                        )
                    }
                    else -> {
                        TunnelStateBus.publish(LiveTunnelStatus(state = LiveTunnelStatus.State.CONNECTING_PROXY))
                        val node = VpsNodeConfig("active", nodeHost, "", "", nodeHost, httpPort, tlsPort, 0)
                        val profile = TunnelProfileConfig("active", "", "", mode, sniHost, httpPort, payload)
                        PayloadSocketFactory(this@KlyoVpnService).openUpgradedTunnelSocket(node, profile)
                    }
                }

                // Vérification stricte de clé hôte SSH (SHA-256 ou MD5) sur tous les modes
                if (expectedSha256.isBlank() && expectedMd5.isBlank()) {
                    preSocket.close()
                    error("Empreinte clé hôte SSH manquante. Connexion refusée par sécurité.")
                }

                TunnelStateBus.publish(LiveTunnelStatus(state = LiveTunnelStatus.State.CONNECTING_SSH))
                updateNotification("Authentification SSH...")
                jsch.hostKeyRepository = HostKeyPinningRepository(expectedSha256, expectedMd5)

                val session = jsch.getSession(username, nodeHost, sshPort)
                session.setPassword(secret)
                session.userInfo = KlyoSshUserInfo(secret)
                session.setConfig("StrictHostKeyChecking", "yes")
                session.setConfig("PreferredAuthentications", "password,keyboard-interactive")
                session.setSocketFactory(WrappedSocketFactory(preSocket))
                session.connect(12_000)
                sshSession = session

                TunnelStateBus.publish(LiveTunnelStatus(state = LiveTunnelStatus.State.ESTABLISHING_TUN))
                updateNotification("Montage interface TUN...")

                val socksSrv = LocalSocks5Server(0, session, txBytes, rxBytes).also {
                    it.start(scope)
                }
                socksServer = socksSrv
                val socksPort = socksSrv.boundPort

                val builder = Builder()
                    .setSession("KLYO VPN")
                    .setMtu(1500)
                    .addAddress("10.8.0.2", 32)
                    .addRoute("0.0.0.0", 0)
                    .addAddress("fd00:4b4c::2", 128)
                    .addRoute("::", 0)
                    .addDisallowedApplication(packageName)

                dnsServers.forEach { dns ->
                    if (dns.isNotBlank()) builder.addDnsServer(dns)
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    builder.setMetered(false)
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                    builder.allowFamily(OsConstants.AF_INET)
                }

                tunInterface = builder.establish()
                val tunFd = tunInterface?.fd ?: error("Échec ouverture interface TUN")
                startTun2SocksBridge(tunFd, socksPort)

                // Enregistrement de la session côté panel uniquement après montage effectif du tunnel (retry idempotent)
                activeTunnelId = startSessionWithRetry(
                    sessionToken = sessionToken,
                    clientSessionUuid = clientUuid,
                    sshConfigId = sshConfigId.ifBlank { null },
                    nodeId = nodeId.ifBlank { null },
                    profileId = profileId.ifBlank { null }
                )

                TunnelStateBus.publish(LiveTunnelStatus(state = LiveTunnelStatus.State.CONNECTED))
                updateNotification("Connecté · $nodeHost ($mode)")

                var lastPanelTx = 0L
                var lastPanelRx = 0L
                var lastHeartbeatAtMs = System.currentTimeMillis()

                while (isActive && session.isConnected) {
                    delay(2_000)
                    val nativeStats = TProxyService.getStats()
                    val curTx = maxOf(txBytes.get(), nativeStats?.getOrNull(1) ?: 0L)
                    val curRx = maxOf(rxBytes.get(), nativeStats?.getOrNull(3) ?: 0L)

                    TunnelStateBus.publish(
                        LiveTunnelStatus(
                            state = LiveTunnelStatus.State.CONNECTED,
                            bytesUp = curTx,
                            bytesDown = curRx
                        )
                    )

                    val nowMs = System.currentTimeMillis()
                    if (nowMs - lastHeartbeatAtMs >= HEARTBEAT_INTERVAL_MS) {
                        lastHeartbeatAtMs = nowMs
                        val deltaTx = (curTx - lastPanelTx).coerceAtLeast(0L)
                        val deltaRx = (curRx - lastPanelRx).coerceAtLeast(0L)
                        lastPanelTx = curTx
                        lastPanelRx = curRx

                        val hb = panelClient.sendHeartbeat(
                            sessionToken = sessionToken,
                            tunnelId = activeTunnelId,
                            bytesUp = deltaTx,
                            bytesDown = deltaRx
                        )
                        if (!hb.authorized) {
                            disconnectTunnel(hb.reason ?: "Session fermée : quota ou validité expirée.")
                            stopSelf()
                            break
                        }
                    }
                }
            }.onFailure { err ->
                disconnectTunnel(err.message ?: "Erreur de connexion tunnel.")
                stopSelf()
            }
        }

        return START_STICKY
    }

    private suspend fun startSessionWithRetry(
        sessionToken: String,
        clientSessionUuid: String,
        sshConfigId: String?,
        nodeId: String?,
        profileId: String?
    ): String {
        var lastError: Throwable? = null
        val backoffs = listOf(500L, 1200L)
        for (attempt in 0..2) {
            val res = runCatching {
                panelClient.startSession(
                    sessionToken = sessionToken,
                    clientSessionUuid = clientSessionUuid,
                    sshConfigId = sshConfigId,
                    nodeId = nodeId,
                    profileId = profileId
                )
            }
            if (res.isSuccess) return res.getOrThrow()
            lastError = res.exceptionOrNull()
            if (attempt < backoffs.size) {
                delay(backoffs[attempt])
            }
        }
        throw lastError ?: IllegalStateException("Impossible d'enregistrer la session tunnel.")
    }

    /**
     * Démarre le pont natif hev-socks5-tunnel (JNI hev.htproxy.TProxyService) sur le descripteur TUN.
     * Lève UnsatisfiedLinkError explicite si libhev-socks5-tunnel.so n'est pas compilée dans jniLibs.
     */
    private fun startTun2SocksBridge(tunFd: Int, socksPort: Int) {
        check(tunFd >= 0) { "Descripteur TUN invalide" }
        val confFile = File(cacheDir, "hev-socks5-tunnel.yml")
        confFile.writeText(
            """
            tunnel:
              mtu: 1500
              ipv4: 10.8.0.2
              ipv6: fd00:4b4c::2
            socks5:
              port: $socksPort
              address: 127.0.0.1
              udp: tcp
            misc:
              task-stack-size: 81920
            """.trimIndent()
        )
        TProxyService.startTunnel(confFile.absolutePath, tunFd)
    }

    private fun disconnectTunnel(errorMsg: String? = null) {
        TunnelStateBus.publish(
            LiveTunnelStatus(
                state = if (errorMsg != null) LiveTunnelStatus.State.ERROR else LiveTunnelStatus.State.STOPPING,
                errorMessage = errorMsg
            )
        )
        tunnelJob?.cancel()
        TProxyService.stopTunnel()

        val tok = activeSessionToken
        val tid = activeTunnelId
        if (tok.isNotBlank() && tid.isNotBlank()) {
            scope.launch {
                panelClient.disconnectSession(tok, tid, errorMsg ?: "user_disconnect")
            }
        }
        activeTunnelId = ""
        runCatching { socksServer?.close() }
        runCatching { sshSession?.disconnect() }
        runCatching { tunInterface?.close() }
        socksServer = null
        sshSession = null
        tunInterface = null
        TunnelStateBus.publish(
            LiveTunnelStatus(
                state = if (errorMsg != null) LiveTunnelStatus.State.ERROR else LiveTunnelStatus.State.DISCONNECTED,
                errorMessage = errorMsg
            )
        )
    }

    override fun onDestroy() {
        disconnectTunnel()
        scope.cancel()
        super.onDestroy()
    }

    private fun buildNotification(statusText: String): Notification {
        val channelId = "klyo_vpn_tunnel"
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(NotificationManager::class.java)
            nm.createNotificationChannel(
                NotificationChannel(channelId, "Tunnel VPN KLYO", NotificationManager.IMPORTANCE_LOW)
            )
        }
        return Notification.Builder(this, channelId)
            .setContentTitle("KLYO VPN")
            .setContentText(statusText)
            .setSmallIcon(android.R.drawable.ic_lock_lock)
            .setOngoing(true)
            .build()
    }

    private fun updateNotification(statusText: String) {
        val nm = getSystemService(NotificationManager::class.java)
        nm.notify(NOTIFICATION_ID, buildNotification(statusText))
    }

    private class HostKeyPinningRepository(
        private val expectedSha256: String,
        private val expectedMd5: String
    ) : HostKeyRepository {
        override fun check(host: String?, key: ByteArray?): Int {
            if (key == null) return HostKeyRepository.NOT_INCLUDED
            val shaBytes = MessageDigest.getInstance("SHA-256").digest(key)
            val actualSha256 = "SHA256:" + Base64.getEncoder().withoutPadding().encodeToString(shaBytes)
            val md5Bytes = MessageDigest.getInstance("MD5").digest(key)
            val actualMd5 = "MD5:" + md5Bytes.joinToString(":") { "%02x".format(it) }

            val shaMatches = expectedSha256.isNotBlank() && actualSha256.equals(expectedSha256.trim(), ignoreCase = false)
            val md5Matches = expectedMd5.isNotBlank() && actualMd5.equals(expectedMd5.trim(), ignoreCase = true)
            return if (shaMatches || md5Matches) HostKeyRepository.OK else HostKeyRepository.CHANGED
        }

        override fun add(hostkey: HostKey?, ui: UserInfo?) {}
        override fun remove(host: String?, type: String?) {}
        override fun remove(host: String?, type: String?, key: ByteArray?) {}
        override fun getKnownHostsRepositoryID(): String = "klyo-memory-pin"
        override fun getHostKey(): Array<HostKey> = emptyArray()
        override fun getHostKey(host: String?, type: String?): Array<HostKey> = emptyArray()
    }

    private class KlyoSshUserInfo(private val sshPassword: String) : UserInfo, UIKeyboardInteractive {
        override fun getPassphrase(): String? = null
        override fun getPassword(): String = sshPassword
        override fun promptPassword(message: String?): Boolean = true
        override fun promptPassphrase(message: String?): Boolean = false
        override fun promptYesNo(message: String?): Boolean = false
        override fun showMessage(message: String?) {}
        override fun promptKeyboardInteractive(
            destination: String?,
            name: String?,
            instruction: String?,
            prompt: Array<out String>?,
            echo: BooleanArray?
        ): Array<String> {
            val count = prompt?.size ?: 1
            return Array(count) { sshPassword }
        }
    }

    private class WrappedSocketFactory(private val preConnected: Socket) : com.jcraft.jsch.SocketFactory {
        override fun createSocket(host: String?, port: Int): Socket = preConnected
        override fun getInputStream(socket: Socket) = socket.getInputStream()
        override fun getOutputStream(socket: Socket) = socket.getOutputStream()
    }

    companion object {
        const val NOTIFICATION_ID = 4041
        const val HEARTBEAT_INTERVAL_MS = 30_000L
        const val ACTION_DISCONNECT = "com.klyo.vpn.DISCONNECT"
        const val EXTRA_SESSION_TOKEN = "session_token"
        const val EXTRA_USERNAME = "username"
        const val EXTRA_SECRET = "secret"
        const val EXTRA_NODE_HOST = "node_host"
        const val EXTRA_SSH_PORT = "ssh_port"
        const val EXTRA_PROXY_HOST = "proxy_host"
        const val EXTRA_HTTP_PORT = "http_port"
        const val EXTRA_TLS_PORT = "tls_port"
        const val EXTRA_HTTP_METHOD = "http_method"
        const val EXTRA_MODE = "mode"
        const val EXTRA_SNI = "sni"
        const val EXTRA_PAYLOAD = "payload"
        const val EXTRA_SHA256_FP = "sha256_fp"
        const val EXTRA_MD5_FP = "md5_fp"
        const val EXTRA_UDPGW_PORT = "udpgw_port"
        const val EXTRA_SSH_CONFIG_ID = "ssh_config_id"
        const val EXTRA_NODE_ID = "node_id"
        const val EXTRA_PROFILE_ID = "profile_id"
        const val EXTRA_DNS_LIST = "dns_list"
    }
}

private class LocalSocks5Server(
    requestedPort: Int,
    private val sshSession: Session,
    private val txBytes: AtomicLong,
    private val rxBytes: AtomicLong
) {
    private val serverSocket = ServerSocket(requestedPort, 64, InetAddress.getByName("127.0.0.1"))
    val boundPort: Int = serverSocket.localPort

    fun start(scope: CoroutineScope) {
        scope.launch(Dispatchers.IO) {
            while (!serverSocket.isClosed) {
                val client = runCatching { serverSocket.accept() }.getOrNull() ?: break
                launch { handleClient(client) }
            }
        }
    }

    private fun handleClient(client: Socket) {
        runCatching {
            val input = DataInputStream(client.getInputStream())
            val output = client.getOutputStream()

            val ver = input.readUnsignedByte()
            val nMethods = input.readUnsignedByte()
            input.readNBytes(nMethods)
            if (ver != 5) {
                client.close()
                return
            }
            output.write(byteArrayOf(0x05, 0x00))

            input.readUnsignedByte() // VER
            val cmd = input.readUnsignedByte()
            input.readUnsignedByte() // RSV
            val atyp = input.readUnsignedByte()
            if (cmd != 1) {
                client.close()
                return
            }

            val destHost = when (atyp) {
                1 -> InetAddress.getByAddress(input.readNBytes(4)).hostAddress ?: ""
                3 -> {
                    val len = input.readUnsignedByte()
                    String(input.readNBytes(len))
                }
                else -> {
                    client.close()
                    return
                }
            }
            val destPort = input.readUnsignedShort()

            val channel = sshSession.openChannel("direct-tcpip") as ChannelDirectTCPIP
            channel.setHost(destHost)
            channel.setPort(destPort)
            channel.connect(8_000)

            output.write(byteArrayOf(0x05, 0x00, 0x00, 0x01, 0, 0, 0, 0, 0, 0))
            output.flush()

            val chIn = channel.inputStream
            val chOut = channel.outputStream

            val upstream = Thread {
                runCatching {
                    val buf = ByteArray(16384)
                    while (true) {
                        val n = input.read(buf)
                        if (n <= 0) break
                        txBytes.addAndGet(n.toLong())
                        chOut.write(buf, 0, n)
                        chOut.flush()
                    }
                }
                runCatching { channel.disconnect() }
            }
            upstream.start()

            val buf = ByteArray(16384)
            while (true) {
                val n = chIn.read(buf)
                if (n <= 0) break
                rxBytes.addAndGet(n.toLong())
                output.write(buf, 0, n)
                output.flush()
            }
            upstream.interrupt()
            channel.disconnect()
            client.close()
        }.onFailure {
            runCatching { client.close() }
        }
    }

    fun close() {
        runCatching { serverSocket.close() }
    }
}
