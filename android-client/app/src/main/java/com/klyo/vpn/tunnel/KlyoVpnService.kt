package com.klyo.vpn.tunnel

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Intent
import android.net.VpnService
import android.os.Build
import android.os.ParcelFileDescriptor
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
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import java.net.Socket

class KlyoVpnService : VpnService() {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val panelClient = KlyoPanelClient()

    private var tunInterface: ParcelFileDescriptor? = null
    private var sshSession: Session? = null
    private var tunnelJob: Job? = null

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

        startForeground(NOTIFICATION_ID, buildNotification("Connexion au tunnel KLYO..."))

        tunnelJob?.cancel()
        tunnelJob = scope.launch {
            runCatching {
                val node = VpsNodeConfig("active", nodeHost, "", nodeHost, httpPort, tlsPort, 0)
                val profile = TunnelProfileConfig("active", "", "", mode, sniHost, tlsPort, payload)
                val socketFactory = PayloadSocketFactory(this@KlyoVpnService)
                val upgradedSocket: Socket = socketFactory.openUpgradedTunnelSocket(node, profile)

                // Négociation SSH sur la socket déjà upgradée (101 Switching Protocols)
                val jsch = JSch()
                val session = jsch.getSession(username, nodeHost, 22)
                session.setPassword(ephemeralToken)
                session.setConfig("StrictHostKeyChecking", "no")
                session.setSocketFactory(WrappedSocketFactory(upgradedSocket))
                session.connect(12_000)
                sshSession = session

                // Forward SOCKS5 local pour tun2socks -> VpnService TUN
                val localSocksPort = 10808
                session.setPortForwardingL(localSocksPort, "127.0.0.1", localSocksPort)

                tunInterface = Builder()
                    .setSession("KLYO VPN")
                    .setMtu(1500)
                    .addAddress("10.8.0.2", 32)
                    .addRoute("0.0.0.0", 0)
                    .addDnsServer("1.1.1.1")
                    .addDisallowedApplication(packageName)
                    .establish()

                updateNotification("Connecté · $nodeHost (${mode.uppercase()})")

                while (isActive && session.isConnected) {
                    delay(30_000)
                    val stillAuthorized = panelClient.sendHeartbeat(sessionToken, 128_000L, 512_000L)
                    if (!stillAuthorized) {
                        disconnectTunnel()
                        stopSelf()
                        break
                    }
                }
            }.onFailure {
                disconnectTunnel()
                stopSelf()
            }
        }

        return START_STICKY
    }

    private fun disconnectTunnel() {
        tunnelJob?.cancel()
        runCatching { sshSession?.disconnect() }
        runCatching { tunInterface?.close() }
        sshSession = null
        tunInterface = null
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
                NotificationChannel(channelId, "Tunnel VPN", NotificationManager.IMPORTANCE_LOW)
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
