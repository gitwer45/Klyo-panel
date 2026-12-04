package com.klyo.vpn.tunnel

import android.net.VpnService
import com.klyo.vpn.api.TunnelProfileConfig
import com.klyo.vpn.api.VpsNodeConfig
import java.io.BufferedInputStream
import java.io.IOException
import java.net.InetSocketAddress
import java.net.Socket
import java.nio.charset.StandardCharsets
import javax.net.ssl.SNIHostName
import javax.net.ssl.SSLSocket
import javax.net.ssl.SSLSocketFactory

/**
 * Ouvre une socket TCP (port 80) ou TLS/SNI (port 443),
 * injecte le Payload HTTP dynamique du panel et vérifie le statut 101 Switching Protocols.
 */
class PayloadSocketFactory(
    private val vpnService: VpnService
) {
    fun openUpgradedTunnelSocket(
        node: VpsNodeConfig,
        profile: TunnelProfileConfig
    ): Socket {
        val port = if (profile.mode == "ws_tls") node.tlsPort else node.httpPort
        val baseSocket = Socket()
        vpnService.protect(baseSocket)
        baseSocket.tcpNoDelay = true
        baseSocket.connect(InetSocketAddress(node.host, port), 10_000)

        val transportSocket: Socket = if (profile.mode == "ws_tls") {
            val sslFactory = SSLSocketFactory.getDefault() as SSLSocketFactory
            val sslSocket = sslFactory.createSocket(baseSocket, node.host, port, true) as SSLSocket
            val params = sslSocket.sslParameters
            if (profile.sniHost.isNotBlank()) {
                params.serverNames = listOf(SNIHostName(profile.sniHost))
            }
            sslSocket.sslParameters = params
            sslSocket.startHandshake()
            sslSocket
        } else {
            baseSocket
        }

        val renderedPayload = renderPayload(
            template = profile.payloadTemplate,
            host = node.host,
            sni = profile.sniHost.ifBlank { node.host },
            port = port
        )

        val out = transportSocket.getOutputStream()
        out.write(renderedPayload.toByteArray(StandardCharsets.ISO_8859_1))
        out.flush()

        val responseHead = readHttpHeader(BufferedInputStream(transportSocket.getInputStream()))
        if (!responseHead.contains("101")) {
            transportSocket.close()
            throw IOException("Échec handshake WebSocket Reverse Proxy: $responseHead")
        }

        return transportSocket
    }

    private fun renderPayload(template: String, host: String, sni: String, port: Int): String {
        return template
            .replace("{host}", host, ignoreCase = true)
            .replace("{sni}", sni, ignoreCase = true)
            .replace("{port}", port.toString(), ignoreCase = true)
            .replace("{path}", "/", ignoreCase = true)
            .replace("[crlf]", "\r\n", ignoreCase = true)
            .replace("[lf]", "\n", ignoreCase = true)
            .replace("[cr]", "\r", ignoreCase = true)
    }

    private fun readHttpHeader(input: BufferedInputStream): String {
        val sb = StringBuilder()
        var prev = -1
        var curr: Int
        while (input.read().also { curr = it } != -1) {
            sb.append(curr.toChar())
            if (sb.endsWith("\r\n\r\n") || sb.length > 4096) break
            prev = curr
        }
        return sb.toString().trim()
    }
}
