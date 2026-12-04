package com.klyo.vpn.ui

import android.content.Intent
import android.net.VpnService
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import com.klyo.vpn.api.BootstrapSession
import com.klyo.vpn.api.KlyoPanelClient
import com.klyo.vpn.tunnel.KlyoVpnService
import kotlinx.coroutines.launch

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

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val deviceId = Settings.Secure.getString(contentResolver, Settings.Secure.ANDROID_ID)

        setContent {
            MaterialTheme {
                KlyoClientScreen(
                    onBootstrap = { code ->
                        client.bootstrap(code, deviceId, "${Build.MANUFACTURER} ${Build.MODEL}")
                    },
                    onConnect = { session, nodeIdx, profileIdx ->
                        val node = session.nodes[nodeIdx]
                        val profile = session.profiles[profileIdx]
                        val svcIntent = Intent(this, KlyoVpnService::class.java).apply {
                            putExtra(KlyoVpnService.EXTRA_SESSION_TOKEN, session.sessionToken)
                            putExtra(KlyoVpnService.EXTRA_USERNAME, session.tunnelUsername)
                            putExtra(KlyoVpnService.EXTRA_SECRET, session.ephemeralToken)
                            putExtra(KlyoVpnService.EXTRA_NODE_HOST, node.host)
                            putExtra(KlyoVpnService.EXTRA_HTTP_PORT, node.httpPort)
                            putExtra(KlyoVpnService.EXTRA_TLS_PORT, node.tlsPort)
                            putExtra(KlyoVpnService.EXTRA_MODE, profile.mode)
                            putExtra(KlyoVpnService.EXTRA_SNI, profile.sniHost)
                            putExtra(KlyoVpnService.EXTRA_PAYLOAD, profile.payloadTemplate)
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

@Composable
fun KlyoClientScreen(
    onBootstrap: suspend (String) -> BootstrapSession,
    onConnect: (BootstrapSession, Int, Int) -> Unit,
    onDisconnect: () -> Unit
) {
    val scope = rememberCoroutineScope()
    var vpnCode by remember { mutableStateOf("") }
    var session by remember { mutableStateOf<BootstrapSession?>(null) }
    var connected by remember { mutableStateOf(false) }
    var errorMsg by remember { mutableStateOf<String?>(null) }

    Surface(modifier = Modifier.fillMaxSize()) {
        Column(
            modifier = Modifier.fillMaxSize().padding(24.dp),
            verticalArrangement = Arrangement.SpaceBetween
        ) {
            Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
                Text("KLYO VPN", style = MaterialTheme.typography.headlineSmall)
                OutlinedTextField(
                    value = vpnCode,
                    onValueChange = { vpnCode = it.uppercase() },
                    label = { Text("Code VPN unique") },
                    placeholder = { Text("KLYO-94F2-88C1") },
                    singleLine = true,
                    textStyle = LocalTextStyle.current.copy(fontFamily = FontFamily.Monospace),
                    modifier = Modifier.fillMaxWidth()
                )
                errorMsg?.let { Text(it, color = MaterialTheme.colorScheme.error) }
                session?.let { s ->
                    Text("Forfait : ${s.planName}")
                    Text("Nœud : ${s.nodes.firstOrNull()?.name ?: "-"}")
                    Text("Profil : ${s.profiles.firstOrNull()?.name ?: "-"}")
                }
            }

            Button(
                onClick = {
                    if (connected) {
                        onDisconnect()
                        connected = false
                    } else {
                        scope.launch {
                            errorMsg = null
                            runCatching { onBootstrap(vpnCode) }
                                .onSuccess {
                                    session = it
                                    onConnect(it, 0, 0)
                                    connected = true
                                }
                                .onFailure { errorMsg = it.message }
                        }
                    }
                },
                modifier = Modifier.fillMaxWidth().height(56.dp)
            ) {
                Text(if (connected) "Déconnecter" else "Connecter")
            }
        }
    }
}
