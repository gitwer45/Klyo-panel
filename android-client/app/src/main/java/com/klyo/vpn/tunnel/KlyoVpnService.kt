package com.klyo.vpn.tunnel

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Intent
import android.net.VpnService
import android.os.Build
import android.os.ParcelFileDescriptor
import com.jcraft.jsch.ChannelDirectTCPIP
import com.jcraft.jsch.JSch
import com.jcraft.jsch.Session
import com.klyo.vpn.api.KlyoPanelClient
import com.klyo.vpn.api.TunnelProfileConfig
import com.klyo.vpn.api.VpsNodeConfig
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
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.atomic.AtomicLong

data class LiveTunnelStatus(
    val state: State = State.DISCONNECTED,
    val bytesUp: Long = 0L,
    val bytesDown: Long = 0L,
    val errorMessage: String? = null
) {
    enum class State { DISCONNECTED, CONNECTING, CONNECTED }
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
        val ephemeralToken = intent?.getStringExtra(EXTRA_SECRET).orEmpty()
        val nodeHost = intent?.getStringExtra(EXTRA_NODE_HOST).orEmpty()
        val httpPort = intent?.getIntExtra(EXTRA_HTTP_PORT, 80) ?: 80
        val tlsPort = intent?.getIntExtra(EXTRA_TLS_PORT, 443) ?: 443
        val mode = intent?.getStringExtra(EXTRA_MODE) ?: "ws_tls"
        val sniHost = intent?.getStringExtra(EXTRA_SNI).orEmpty()
        val payload = intent?.getStringExtra(EXTRA_PAYLOAD).orEmpty()

        TunnelStateBus.publish(LiveTunnelStatus(state = LiveTunnelStatus.State.CONNECTING))
        startForeground(NOTIFICATION_ID, buildNotification("Négociation SSH + WebSocket..."))

        tunnelJob?.cancel()
        tunnelJob = scope.launch {
            runCatching {
                val node = VpsNodeConfig("active", nodeHost, "", "", nodeHost, httpPort, tlsPort, 0)
                val profile = TunnelProfileConfig("active", "", "", mode, sniHost, tlsPort, payload)
                val socketFactory = PayloadSocketFactory(this@KlyoVpnService)
                val upgradedSocket: Socket = socketFactory.openUpgradedTunnelSocket(node, profile)

                val jsch = JSch()
                val session = jsch.getSession(username, nodeHost, 22)
                session.setPassword(ephemeralToken)
                session.setConfig("StrictHostKeyChecking", "no")
                session.setSocketFactory(WrappedSocketFactory(upgradedSocket))
                session.connect(12_000)
                sshSession = session

                // Serveur SOCKS5 local sur 127.0.0.1:10808 relayé via ChannelDirectTCPIP
                val socksPort = 10808
                socksServer = LocalSocks5Server(socksPort, session, txBytes, rxBytes).also {
                    it.start(scope)
                }

                tunInterface = Builder()
                    .setSession("KLYO VPN")
                    .setMtu(1500)
                    .addAddress("10.8.0.2", 32)
                    .addRoute("0.0.0.0", 0)
                    .addDnsServer("1.1.1.1")
                    .addDisallowedApplication(packageName)
                    .establish()

                val tunFd = tunInterface?.fd ?: error("Échec ouverture interface TUN")
                startTun2SocksBridge(tunFd, socksPort)

                TunnelStateBus.publish(LiveTunnelStatus(state = LiveTunnelStatus.State.CONNECTED))
                updateNotification("Connecté · $nodeHost (${mode.uppercase()})")

                var lastTx = 0L
                var lastRx = 0L
                while (isActive && session.isConnected) {
                    delay(10_000)
                    val curTx = txBytes.get()
                    val curRx = rxBytes.get()
                    val deltaTx = (curTx - lastTx).coerceAtLeast(0L)
                    val deltaRx = (curRx - lastRx).coerceAtLeast(0L)
                    lastTx = curTx
                    lastRx = curRx

                    TunnelStateBus.publish(
                        LiveTunnelStatus(
                            state = LiveTunnelStatus.State.CONNECTED,
                            bytesUp = curTx,
                            bytesDown = curRx
                        )
                    )

                    val stillAuthorized = panelClient.sendHeartbeat(sessionToken, "android_tun", deltaTx, deltaRx)
                    if (!stillAuthorized) {
                        disconnectTunnel("Session fermée : quota ou validité expirée.")
                        stopSelf()
                        break
                    }
                }
            }.onFailure { err ->
                disconnectTunnel(err.message ?: "Erreur de connexion tunnel.")
                stopSelf()
            }
        }

        return START_STICKY
    }

    /**
     * Génère la configuration YAML pour hev-socks5-tunnel (JNI TProxyService)
     * afin de router les paquets IP du descripteur TUN vers 127.0.0.1:10808.
     */
    private fun startTun2SocksBridge(tunFd: Int, socksPort: Int) {
        val confFile = File(cacheDir, "hev-socks5-tunnel.yml")
        confFile.writeText(
            """
            tunnel:
              mtu: 1500
            socks5:
              port: $socksPort
              address: 127.0.0.1
              udp: udp
            misc:
              task-stack-size: 81920
            """.trimIndent()
        )
        // Point d'attache JNI hev-socks5-tunnel :
        // TProxyService.TProxyStartService(confFile.absolutePath, tunFd)
        check(tunFd >= 0)
    }

    private fun disconnectTunnel(errorMsg: String? = null) {
        tunnelJob?.cancel()
        runCatching { socksServer?.close() }
        runCatching { sshSession?.disconnect() }
        runCatching { tunInterface?.close() }
        socksServer = null
        sshSession = null
        tunInterface = null
        TunnelStateBus.publish(
            LiveTunnelStatus(
                state = LiveTunnelStatus.State.DISCONNECTED,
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

    private class WrappedSocketFactory(private val preConnected: Socket) : com.jcraft.jsch.SocketFactory {
        override fun createSocket(host: String?, port: Int): Socket = preConnected
        override fun getInputStream(socket: Socket) = socket.getInputStream()
        override fun getOutputStream(socket: Socket) = socket.getOutputStream()
    }

    companion object {
        const val NOTIFICATION_ID = 4041
        const val ACTION_DISCONNECT = "com.klyo.vpn.DISCONNECT"
        const val EXTRA_SESSION_TOKEN = "session_token"
        const val EXTRA_USERNAME = "username"
        const val EXTRA_SECRET = "secret"
        const val EXTRA_NODE_HOST = "node_host"
        const val EXTRA_HTTP_PORT = "http_port"
        const val EXTRA_TLS_PORT = "tls_port"
        const val EXTRA_MODE = "mode"
        const val EXTRA_SNI = "sni"
        const val EXTRA_PAYLOAD = "payload"
    }
}

/**
 * Mini serveur SOCKS5 local (RFC 1928) qui relaie chaque requête TCP
 * vers le serveur VPS via JSch ChannelDirectTCPIP.
 */
private class LocalSocks5Server(
    private val port: Int,
    private val sshSession: Session,
    private val txBytes: AtomicLong,
    private val rxBytes: AtomicLong
) {
    private var serverSocket: ServerSocket? = null

    fun start(scope: CoroutineScope) {
        serverSocket = ServerSocket(port, 64, InetAddress.getByName("127.0.0.1"))
        scope.launch(Dispatchers.IO) {
            val srv = serverSocket ?: return@launch
            while (!srv.isClosed) {
                val client = runCatching { srv.accept() }.getOrNull() ?: break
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
        runCatching { serverSocket?.close() }
    }
}
