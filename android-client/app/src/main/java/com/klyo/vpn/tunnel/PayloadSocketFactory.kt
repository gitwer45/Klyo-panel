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
 * Ouvre une socket TCP (port 80), TLS/SNI (port 443) ou HTTP Proxy vers le serveur SSH cible,
 * injecte le Payload HTTP dynamique (tokens {host}, [method], [host_port], [crlf], [split]...)
 * et vérifie une réponse HTTP 101 ou 200.
 */
class PayloadSocketFactory(
    private val vpnService: VpnService
) {
    private val okStatusRegex = Regex("""^HTTP/\d\.\d\s+(101|200)\b""", RegexOption.IGNORE_CASE)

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
            sslSocket.soTimeout = 12_000
            sslSocket.startHandshake()
            sslSocket
        } else {
            baseSocket.soTimeout = 12_000
            baseSocket
        }

        val renderedPayload = renderPayload(
            template = profile.payloadTemplate,
            targetHost = node.host,
            targetPort = port,
            sni = profile.sniHost.ifBlank { node.host },
            method = "GET"
        )

        writeSplitPayload(transportSocket, renderedPayload)
        verifyProxyUpgradeResponse(transportSocket, "WebSocket Reverse Proxy")
        transportSocket.soTimeout = 0
        return transportSocket
    }

    fun openHttpProxyTunnelSocket(
        proxyHost: String,
        proxyPort: Int,
        targetHost: String,
        targetPort: Int,
        httpMethod: String = "GET",
        sniHost: String = "",
        payloadTemplate: String = ""
    ): Socket {
        val effectiveProxyHost = proxyHost.ifBlank { targetHost }
        val baseSocket = Socket()
        vpnService.protect(baseSocket)
        baseSocket.tcpNoDelay = true
        baseSocket.soTimeout = 12_000
        baseSocket.connect(InetSocketAddress(effectiveProxyHost, proxyPort), 10_000)

        val effectiveTemplate = payloadTemplate.ifBlank {
            "CONNECT $targetHost:$targetPort HTTP/1.1[crlf]Host: ${sniHost.ifBlank { targetHost }}[crlf][crlf]"
        }
        val renderedPayload = renderPayload(
            template = effectiveTemplate,
            targetHost = targetHost,
            targetPort = targetPort,
            sni = sniHost.ifBlank { targetHost },
            method = httpMethod.ifBlank { "CONNECT" }
        )

        writeSplitPayload(baseSocket, renderedPayload)
        verifyProxyUpgradeResponse(baseSocket, "HTTP Proxy ($effectiveProxyHost:$proxyPort)")
        baseSocket.soTimeout = 0
        return baseSocket
    }

    private fun writeSplitPayload(socket: Socket, payload: String) {
        val out = socket.getOutputStream()
        val segments = payload.split("[split]", ignoreCase = true)
        segments.forEachIndexed { idx, chunk ->
            if (chunk.isNotEmpty()) {
                out.write(chunk.toByteArray(StandardCharsets.ISO_8859_1))
                out.flush()
            }
            if (idx < segments.lastIndex) {
                Thread.sleep(25)
            }
        }
    }

    private fun verifyProxyUpgradeResponse(socket: Socket, label: String) {
        val responseHead = readHttpHeader(BufferedInputStream(socket.getInputStream()))
        val firstLine = responseHead.lineSequence().firstOrNull().orEmpty().trim()
        if (!okStatusRegex.containsMatchIn(firstLine)) {
            runCatching { socket.close() }
            throw IOException("Échec handshake $label : ${firstLine.ifBlank { "réponse vide ou expirée" }}")
        }
    }

    private fun renderPayload(
        template: String,
        targetHost: String,
        targetPort: Int,
        sni: String,
        method: String
    ): String {
        val hostPort = "$targetHost:$targetPort"
        return template
            .replace("[method]", method, ignoreCase = true)
            .replace("[host_port]", hostPort, ignoreCase = true)
            .replace("[host]", targetHost, ignoreCase = true)
            .replace("[port]", targetPort.toString(), ignoreCase = true)
            .replace("[protocol]", "HTTP/1.1", ignoreCase = true)
            .replace("{target_host}", targetHost, ignoreCase = true)
            .replace("{target_port}", targetPort.toString(), ignoreCase = true)
            .replace("{host}", targetHost, ignoreCase = true)
            .replace("{sni}", sni, ignoreCase = true)
            .replace("{port}", targetPort.toString(), ignoreCase = true)
            .replace("{path}", "/", ignoreCase = true)
            .replace("[crlf]", "\r\n", ignoreCase = true)
            .replace("[lf]", "\n", ignoreCase = true)
            .replace("[cr]", "\r", ignoreCase = true)
    }

    private fun readHttpHeader(input: BufferedInputStream): String {
        val sb = StringBuilder()
        var curr: Int
        while (input.read().also { curr = it } != -1) {
            sb.append(curr.toChar())
            if (sb.endsWith("\r\n\r\n") || sb.length > 4096) break
        }
        return sb.toString().trim()
    }
}
