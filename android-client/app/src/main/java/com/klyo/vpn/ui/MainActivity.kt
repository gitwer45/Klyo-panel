package com.klyo.vpn.ui

import android.content.Intent
import android.net.Uri
import android.net.VpnService
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import com.klyo.vpn.BuildConfig
import com.klyo.vpn.api.BootstrapSession
import com.klyo.vpn.api.KlyoPanelClient
import com.klyo.vpn.tunnel.KlyoVpnService
import com.klyo.vpn.tunnel.LiveTunnelStatus
import com.klyo.vpn.tunnel.TunnelStateBus
import kotlinx.coroutines.launch
import java.util.UUID

class MainActivity : ComponentActivity() {
    private val client = KlyoPanelClient()
    private var pendingStartIntent: Intent? = null

    private val vpnPermissionLauncher =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
            if (result.resultCode == RESULT_OK) {
                pendingStartIntent?.let { startForegroundServiceCompat(it) }
            }
            pendingStartIntent = null
        }

    private fun getOrCreateInstallationId(): String {
        val prefs = getSharedPreferences("klyo_prefs", MODE_PRIVATE)
        val existing = prefs.getString("installation_id", null)
        if (!existing.isNullOrBlank()) return existing
        val created = UUID.randomUUID().toString()
        prefs.edit().putString("installation_id", created).apply()
        return created
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val installationId = getOrCreateInstallationId()

        setContent {
            MaterialTheme {
                val tunnelStatus by TunnelStateBus.status.collectAsState()
                KlyoClientScreen(
                    tunnelStatus = tunnelStatus,
                    onBootstrap = { code ->
                        TunnelStateBus.publish(LiveTunnelStatus(state = LiveTunnelStatus.State.VALIDATING_TOKEN))
                        runCatching {
                            client.activate(code, installationId, "${Build.MANUFACTURER} ${Build.MODEL}")
                        }.onFailure { err ->
                            TunnelStateBus.publish(
                                LiveTunnelStatus(
                                    state = LiveTunnelStatus.State.ERROR,
                                    errorMessage = err.message
                                )
                            )
                        }.getOrThrow()
                    },
                    onConnect = { session, nodeIdx, profileIdx ->
                        val assigned = session.assignedConfig
                        val node = session.nodes.getOrNull(nodeIdx)
                        val profile = session.profiles.getOrNull(profileIdx)
                        val svcIntent = Intent(this, KlyoVpnService::class.java).apply {
                            putExtra(KlyoVpnService.EXTRA_SESSION_TOKEN, session.sessionToken)
                            if (assigned != null) {
                                putExtra(KlyoVpnService.EXTRA_SSH_CONFIG_ID, assigned.id)
                                putExtra(KlyoVpnService.EXTRA_USERNAME, assigned.username)
                                putExtra(KlyoVpnService.EXTRA_SECRET, assigned.password)
                                putExtra(KlyoVpnService.EXTRA_NODE_HOST, assigned.host)
                                putExtra(KlyoVpnService.EXTRA_SSH_PORT, assigned.port)
                                putExtra(KlyoVpnService.EXTRA_PROXY_HOST, assigned.proxyHost)
                                putExtra(KlyoVpnService.EXTRA_HTTP_PORT, assigned.proxyPort)
                                putExtra(KlyoVpnService.EXTRA_HTTP_METHOD, assigned.httpMethod)
                                putExtra(KlyoVpnService.EXTRA_MODE, assigned.transport)
                                putExtra(KlyoVpnService.EXTRA_SNI, assigned.sniHost)
                                putExtra(KlyoVpnService.EXTRA_PAYLOAD, assigned.payloadTemplate)
                                putExtra(KlyoVpnService.EXTRA_SHA256_FP, assigned.hostKeyFingerprintSha256)
                                putExtra(KlyoVpnService.EXTRA_MD5_FP, assigned.hostKeyFingerprintMd5)
                                putExtra(KlyoVpnService.EXTRA_UDPGW_PORT, assigned.udpgwPort ?: 0)
                                putStringArrayListExtra(KlyoVpnService.EXTRA_DNS_LIST, ArrayList(assigned.dnsServers))
                            } else if (node != null && profile != null) {
                                putExtra(KlyoVpnService.EXTRA_NODE_ID, node.id)
                                putExtra(KlyoVpnService.EXTRA_PROFILE_ID, profile.id)
                                putExtra(KlyoVpnService.EXTRA_USERNAME, session.tunnelUsername)
                                putExtra(KlyoVpnService.EXTRA_SECRET, session.ephemeralToken)
                                putExtra(KlyoVpnService.EXTRA_NODE_HOST, node.host)
                                putExtra(KlyoVpnService.EXTRA_HTTP_PORT, node.httpPort)
                                putExtra(KlyoVpnService.EXTRA_TLS_PORT, node.tlsPort)
                                putExtra(KlyoVpnService.EXTRA_MODE, profile.mode)
                                putExtra(KlyoVpnService.EXTRA_SNI, profile.sniHost)
                                putExtra(KlyoVpnService.EXTRA_PAYLOAD, profile.payloadTemplate)
                                putExtra(KlyoVpnService.EXTRA_SHA256_FP, node.sshFingerprintSha256)
                                putExtra(KlyoVpnService.EXTRA_MD5_FP, node.sshFingerprintMd5)
                            }
                        }
                        val prepare = VpnService.prepare(this)
                        if (prepare != null) {
                            pendingStartIntent = svcIntent
                            vpnPermissionLauncher.launch(prepare)
                        } else {
                            startForegroundServiceCompat(svcIntent)
                        }
                    },
                    onDisconnect = {
                        val stopIntent = Intent(this, KlyoVpnService::class.java).apply {
                            action = KlyoVpnService.ACTION_DISCONNECT
                        }
                        startService(stopIntent)
                    },
                    onOpenUpdateUrl = { url ->
                        if (url.startsWith("https://")) {
                            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
                        }
                    }
                )
            }
        }
    }

    private fun startForegroundServiceCompat(intent: Intent) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            startForegroundService(intent)
        } else {
            startService(intent)
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun KlyoClientScreen(
    tunnelStatus: LiveTunnelStatus,
    onBootstrap: suspend (String) -> BootstrapSession,
    onConnect: (BootstrapSession, Int, Int) -> Unit,
    onDisconnect: () -> Unit,
    onOpenUpdateUrl: (String) -> Unit
) {
    val scope = rememberCoroutineScope()
    var vpnCode by remember { mutableStateOf("") }
    var session by remember { mutableStateOf<BootstrapSession?>(null) }
    var selectedNodeIdx by remember { mutableIntStateOf(0) }
    var selectedProfileIdx by remember { mutableIntStateOf(0) }
    var nodeMenuExpanded by remember { mutableStateOf(false) }
    var profileMenuExpanded by remember { mutableStateOf(false) }
    var errorMsg by remember { mutableStateOf<String?>(null) }

    val isConnected = tunnelStatus.state == LiveTunnelStatus.State.CONNECTED
    val isBusy = tunnelStatus.state in setOf(
        LiveTunnelStatus.State.VALIDATING_TOKEN,
        LiveTunnelStatus.State.FETCHING_CONFIGURATION,
        LiveTunnelStatus.State.CONNECTING_PROXY,
        LiveTunnelStatus.State.CONNECTING_SSH,
        LiveTunnelStatus.State.ESTABLISHING_TUN,
        LiveTunnelStatus.State.RECONNECTING,
        LiveTunnelStatus.State.STOPPING
    )

    val stateLabel = when (tunnelStatus.state) {
        LiveTunnelStatus.State.DISCONNECTED -> "Déconnecté"
        LiveTunnelStatus.State.VALIDATING_TOKEN -> "Validation du code..."
        LiveTunnelStatus.State.FETCHING_CONFIGURATION -> "Récupération config..."
        LiveTunnelStatus.State.CONNECTING_PROXY -> "Connexion proxy HTTP..."
        LiveTunnelStatus.State.CONNECTING_SSH -> "Handshake SSH sécurisé..."
        LiveTunnelStatus.State.ESTABLISHING_TUN -> "Montage interface TUN..."
        LiveTunnelStatus.State.CONNECTED -> "Tunnel connecté"
        LiveTunnelStatus.State.RECONNECTING -> "Reconnexion en cours..."
        LiveTunnelStatus.State.ERROR -> "Erreur tunnel"
        LiveTunnelStatus.State.STOPPING -> "Arrêt du tunnel..."
    }

    val updateRequired = session?.let { s ->
        s.appPolicy.forceUpdate && BuildConfig.VERSION_NAME != s.appPolicy.latestVersion
    } ?: false

    if (updateRequired && session != null) {
        AlertDialog(
            onDismissRequest = {},
            title = { Text("Mise à jour requise (${session!!.appPolicy.latestVersion})") },
            text = { Text(session!!.appPolicy.announcement.ifBlank { "Téléchargez la dernière version KLYO VPN." }) },
            confirmButton = {
                Button(onClick = { onOpenUpdateUrl(session!!.appPolicy.apkDownloadUrl) }) {
                    Text("Mettre à jour")
                }
            }
        )
    }

    Surface(modifier = Modifier.fillMaxSize()) {
        Column(
            modifier = Modifier.fillMaxSize().padding(24.dp),
            verticalArrangement = Arrangement.SpaceBetween
        ) {
            Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
                Text("KLYO VPN", style = MaterialTheme.typography.headlineSmall)
                Text(stateLabel, style = MaterialTheme.typography.labelLarge)

                OutlinedTextField(
                    value = vpnCode,
                    onValueChange = { vpnCode = it.uppercase() },
                    label = { Text("Code VPN unique") },
                    placeholder = { Text("KLYO-94F2-88C1") },
                    enabled = !isConnected && !isBusy,
                    singleLine = true,
                    textStyle = LocalTextStyle.current.copy(fontFamily = FontFamily.Monospace),
                    modifier = Modifier.fillMaxWidth()
                )

                session?.let { s ->
                    ExposedDropdownMenuBox(
                        expanded = nodeMenuExpanded,
                        onExpandedChange = { if (!isConnected && !isBusy) nodeMenuExpanded = !nodeMenuExpanded }
                    ) {
                        OutlinedTextField(
                            value = s.nodes.getOrNull(selectedNodeIdx)?.let { "${it.name} · ${it.latencyMs} ms" } ?: "",
                            onValueChange = {},
                            readOnly = true,
                            label = { Text("Serveur VPS") },
                            modifier = Modifier.menuAnchor().fillMaxWidth()
                        )
                        ExposedDropdownMenu(
                            expanded = nodeMenuExpanded,
                            onDismissRequest = { nodeMenuExpanded = false }
                        ) {
                            s.nodes.forEachIndexed { idx, node ->
                                DropdownMenuItem(
                                    text = { Text("${node.name} (${node.city}) · ${node.latencyMs} ms") },
                                    onClick = {
                                        selectedNodeIdx = idx
                                        nodeMenuExpanded = false
                                    }
                                )
                            }
                        }
                    }

                    ExposedDropdownMenuBox(
                        expanded = profileMenuExpanded,
                        onExpandedChange = { if (!isConnected && !isBusy) profileMenuExpanded = !profileMenuExpanded }
                    ) {
                        OutlinedTextField(
                            value = s.profiles.getOrNull(selectedProfileIdx)?.name ?: "",
                            onValueChange = {},
                            readOnly = true,
                            label = { Text("Profil opérateur (Payload)") },
                            modifier = Modifier.menuAnchor().fillMaxWidth()
                        )
                        ExposedDropdownMenu(
                            expanded = profileMenuExpanded,
                            onDismissRequest = { profileMenuExpanded = false }
                        ) {
                            s.profiles.forEachIndexed { idx, prof ->
                                DropdownMenuItem(
                                    text = { Text(prof.name) },
                                    onClick = {
                                        selectedProfileIdx = idx
                                        profileMenuExpanded = false
                                    }
                                )
                            }
                        }
                    }

                    Text("Forfait : ${s.planName} · Appareils : ${s.boundDevicesCount}/${s.maxDevices}")
                    if (isConnected) {
                        Text(
                            "Tunnel actif · ↑ ${tunnelStatus.bytesUp / 1024} Ko · ↓ ${tunnelStatus.bytesDown / 1024} Ko",
                            fontFamily = FontFamily.Monospace
                        )
                    }
                }

                (errorMsg ?: tunnelStatus.errorMessage)?.let {
                    Text(it, color = MaterialTheme.colorScheme.error)
                }
            }

            Button(
                onClick = {
                    if (isConnected || isBusy) {
                        onDisconnect()
                    } else {
                        scope.launch {
                            errorMsg = null
                            runCatching { onBootstrap(vpnCode) }
                                .onSuccess {
                                    session = it
                                    selectedNodeIdx = 0
                                    selectedProfileIdx = 0
                                    onConnect(it, 0, 0)
                                }
                                .onFailure { errorMsg = it.message }
                        }
                    }
                },
                modifier = Modifier.fillMaxWidth().height(56.dp)
            ) {
                Text(
                    when {
                        isBusy -> stateLabel
                        isConnected -> "Déconnecter"
                        else -> "Connecter"
                    }
                )
            }
        }
    }
}
