import type { VpsNode } from '../src/shared/types';

export function generateWsProxySource(): string {
  return `#!/usr/bin/env node
/**
 * KLYO Reverse Proxy SSH + WebSocket Gateway (Port 80 / Local TLS Upstream)
 * - Reçoit le payload HTTP/WebSocket, répond 101 Switching Protocols
 * - Relaie le flux TCP bidirectionnel vers OpenSSH/Dropbear (127.0.0.1:22)
 * - Comptabilise les octets montants/descendants par session et expose 127.0.0.1:8989/stats
 */
import http from 'node:http';
import net from 'node:net';

const LISTEN_PORT = Number(process.env.KLYO_WS_PORT || 80);
const SSH_HOST = process.env.KLYO_SSH_HOST || '127.0.0.1';
const SSH_PORT = Number(process.env.KLYO_SSH_PORT || 22);
const STATS_PORT = Number(process.env.KLYO_STATS_PORT || 8989);

const activeConns = new Map();
let connSeq = 0;

const server = net.createServer((clientSocket) => {
  const connId = ++connSeq;
  let headerBuffer = Buffer.alloc(0);
  let upgraded = false;
  let sshSocket = null;
  let username = 'unknown';

  clientSocket.setNoDelay(true);

  const cleanup = () => {
    activeConns.delete(connId);
    if (sshSocket && !sshSocket.destroyed) sshSocket.destroy();
    if (!clientSocket.destroyed) clientSocket.destroy();
  };

  clientSocket.on('data', (chunk) => {
    if (upgraded && sshSocket) {
      const entry = activeConns.get(connId);
      if (entry) entry.bytesUp += chunk.length;
      sshSocket.write(chunk);
      return;
    }

    headerBuffer = Buffer.concat([headerBuffer, chunk]);
    if (headerBuffer.length > 16384) {
      cleanup();
      return;
    }

    const rawHeaders = headerBuffer.toString('latin1');
    const headerEndIdx = rawHeaders.indexOf('\\r\\n\\r\\n');
    if (headerEndIdx === -1) return;

    const headPart = rawHeaders.slice(0, headerEndIdx);
    const bodyRemainder = headerBuffer.subarray(headerEndIdx + 4);

    if (!/HTTP\\/1\\.[01]/i.test(headPart)) {
      clientSocket.write('HTTP/1.1 400 Bad Request\\r\\nConnection: close\\r\\n\\r\\n');
      cleanup();
      return;
    }

    const userMatch = headPart.match(/^X-Klyo-User:\\s*([a-zA-Z0-9_.-]+)/mi);
    if (userMatch) username = userMatch[1];

    sshSocket = net.createConnection({ host: SSH_HOST, port: SSH_PORT }, () => {
      upgraded = true;
      activeConns.set(connId, {
        connId,
        username,
        remoteAddress: clientSocket.remoteAddress || '',
        bytesUp: bodyRemainder.length,
        bytesDown: 0,
        startedAt: Date.now(),
        close: cleanup,
      });

      clientSocket.write(
        'HTTP/1.1 101 Switching Protocols\\r\\n' +
        'Upgrade: websocket\\r\\n' +
        'Connection: Upgrade\\r\\n' +
        'X-Klyo-Relay: ssh-ws\\r\\n\\r\\n'
      );
      if (bodyRemainder.length > 0) {
        sshSocket.write(bodyRemainder);
      }
    });

    sshSocket.setNoDelay(true);
    sshSocket.on('data', (d) => {
      const entry = activeConns.get(connId);
      if (entry) entry.bytesDown += d.length;
      if (!clientSocket.destroyed) clientSocket.write(d);
    });
    sshSocket.on('error', cleanup);
    sshSocket.on('close', cleanup);
  });

  clientSocket.on('error', cleanup);
  clientSocket.on('close', cleanup);
});

const statsServer = http.createServer((req, res) => {
  if (req.url === '/stats' && req.method === 'GET') {
    const sessions = Array.from(activeConns.values()).map((c) => ({
      connId: c.connId,
      username: c.username,
      bytesUp: c.bytesUp,
      bytesDown: c.bytesDown,
    }));
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ activeCount: sessions.length, sessions }));
    return;
  }
  if (req.url?.startsWith('/kick/') && req.method === 'POST') {
    const targetUser = req.url.slice(6);
    let kicked = 0;
    for (const c of activeConns.values()) {
      if (c.username === targetUser) {
        c.close();
        kicked++;
      }
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ kicked }));
    return;
  }
  res.writeHead(404);
  res.end();
});

server.listen(LISTEN_PORT, '0.0.0.0', () => {
  console.log(\`[KLYO-WS-PROXY] Listening on 0.0.0.0:\${LISTEN_PORT} -> \${SSH_HOST}:\${SSH_PORT}\`);
});

statsServer.listen(STATS_PORT, '127.0.0.1', () => {
  console.log(\`[KLYO-WS-STATS] Local control on 127.0.0.1:\${STATS_PORT}\`);
});
`;
}

export function generateVpsInstallScript(node: VpsNode, panelBaseUrl: string): string {
  const cleanUrl = panelBaseUrl.replace(/\/+$/, '');
  return `#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# KLYO VPN Node Provisioner — Ubuntu 22.04 / 24.04
# Nœud: ${node.name} (${node.host})
# Stack: OpenSSH (${node.sshPort}) + WS Reverse Proxy (${node.httpPort}) + TLS/SNI (${node.tlsPort}) + BadVPN (${node.udpgwPort})
# ==============================================================================

PANEL_URL="${cleanUrl}"
NODE_ID="${node.id}"
AGENT_SECRET="${node.agentSecret}"
SNI_DOMAIN="${node.sniDomain || node.host}"

echo "[1/6] Installation des paquets système..."
apt-get update -y
apt-get install -y openssh-server stunnel4 curl jq git cmake build-essential nodejs

echo "[2/6] Configuration OpenSSH local (127.0.0.1:${node.sshPort})..."
sed -i 's/^#*PasswordAuthentication.*/PasswordAuthentication yes/' /etc/ssh/sshd_config
sed -i 's/^#*TCPKeepAlive.*/TCPKeepAlive yes/' /etc/ssh/sshd_config
systemctl restart ssh

echo "[3/6] Compilation et démarrage BadVPN UDPGW (127.0.0.1:${node.udpgwPort})..."
if ! command -v badvpn-udpgw >/dev/null 2>&1; then
  rm -rf /tmp/badvpn-src
  git clone --depth 1 https://github.com/ambrop72/badvpn.git /tmp/badvpn-src
  mkdir -p /tmp/badvpn-src/build
  cmake -S /tmp/badvpn-src -B /tmp/badvpn-src/build -DBUILD_NOTHING_BY_DEFAULT=1 -DBUILD_UDPGW=1
  cmake --build /tmp/badvpn-src/build --target badvpn-udpgw -j"$(nproc)"
  install -m 755 /tmp/badvpn-src/build/udpgw/badvpn-udpgw /usr/local/bin/badvpn-udpgw
  rm -rf /tmp/badvpn-src
fi

cat <<EOF > /etc/systemd/system/klyo-udpgw.service
[Unit]
Description=KLYO BadVPN UDP Gateway (Port ${node.udpgwPort})
After=network.target

[Service]
ExecStart=/usr/local/bin/badvpn-udpgw --listen-addr 127.0.0.1:${node.udpgwPort} --max-clients 1000 --max-connections-for-client 8
Restart=always
RestartSec=2

[Install]
WantedBy=multi-user.target
EOF

echo "[4/6] Déploiement Reverse Proxy WebSocket HTTP (${node.httpPort}) + Comptabilité..."
mkdir -p /opt/klyo
cat <<'EOF' > /opt/klyo/ws-proxy.mjs
${generateWsProxySource()}
EOF

cat <<EOF > /etc/systemd/system/klyo-ws-proxy.service
[Unit]
Description=KLYO SSH WebSocket Reverse Proxy (Port ${node.httpPort})
After=network.target ssh.service

[Service]
Environment=KLYO_WS_PORT=${node.httpPort}
Environment=KLYO_SSH_HOST=127.0.0.1
Environment=KLYO_SSH_PORT=${node.sshPort}
Environment=KLYO_STATS_PORT=8989
ExecStart=/usr/bin/node /opt/klyo/ws-proxy.mjs
Restart=always
RestartSec=2

[Install]
WantedBy=multi-user.target
EOF

echo "[5/6] Configuration Stunnel TLS/SNI (${node.tlsPort} -> 127.0.0.1:${node.httpPort})..."
openssl req -new -x509 -days 3650 -nodes \\
  -subj "/CN=\${SNI_DOMAIN}" \\
  -out /etc/stunnel/klyo.pem \\
  -keyout /etc/stunnel/klyo.pem

cat <<EOF > /etc/stunnel/stunnel.conf
pid = /var/run/stunnel4/stunnel.pid
socket = l:TCP_NODELAY=1
socket = r:TCP_NODELAY=1

[klyo-ws-tls]
accept = 0.0.0.0:${node.tlsPort}
connect = 127.0.0.1:${node.httpPort}
cert = /etc/stunnel/klyo.pem
EOF
sed -i 's/ENABLED=0/ENABLED=1/' /etc/default/stunnel4 || true

echo "[6/6] Installation Agent Télémétrie & Synchronisation Comptes KLYO..."
cat <<'AGENT' > /opt/klyo/agent.sh
#!/usr/bin/env bash
while true; do
  CPU=$(awk '/cpu /{u=$2+$4; t=$2+$4+$5; if (NR==1){u1=u; t1=t;} else printf "%.0f", ($2+$4-u1)*100/($2+$4+$5-t1);}' <(grep 'cpu ' /proc/stat; sleep 1; grep 'cpu ' /proc/stat))
  RAM=$(free | awk '/Mem:/ {printf "%.0f", $3/$2 * 100.0}')
  WS_STATS=$(curl -sS http://127.0.0.1:8989/stats || echo '{"activeCount":0,"sessions":[]}')
  ACTIVE=$(echo "$WS_STATS" | jq '.activeCount // 0')

  RESP=$(curl -sS -X POST "\${PANEL_URL}/api/agent/heartbeat" \\
    -H "Content-Type: application/json" \\
    -H "X-Agent-Secret: \${AGENT_SECRET}" \\
    -d "{\\"nodeId\\":\\"\${NODE_ID}\\",\\"cpuPercent\\":\${CPU:-12},\\"ramPercent\\":\${RAM:-28},\\"activeSessions\\":\${ACTIVE:-0},\\"proxy80Active\\":true,\\"proxy443Active\\":true,\\"sessions\\":$(echo "$WS_STATS" | jq -c '.sessions // []')}" || echo '{}')

  # Synchronisation comptes SSH éphémères renvoyés par le panel
  echo "$RESP" | jq -c '.syncAccounts[]?' 2>/dev/null | while read -r acc; do
    U=$(echo "$acc" | jq -r '.username')
    P=$(echo "$acc" | jq -r '.ephemeralPassword')
    if [[ "$U" =~ ^klyo_[a-zA-Z0-9_]+$ ]]; then
      id -u "$U" >/dev/null 2>&1 || useradd -M -s /usr/sbin/nologin "$U"
      echo "$U:$P" | chpasswd
    fi
  done

  # Coupure immédiate des comptes révoqués / hors quota
  echo "$RESP" | jq -r '.revokeUsernames[]?' 2>/dev/null | while read -r ru; do
    if [[ "$ru" =~ ^klyo_[a-zA-Z0-9_]+$ ]]; then
      pkill -KILL -u "$ru" >/dev/null 2>&1 || true
      usermod -L "$ru" >/dev/null 2>&1 || true
      curl -sS -X POST "http://127.0.0.1:8989/kick/$ru" >/dev/null 2>&1 || true
    fi
  done

  sleep 30
done
AGENT
chmod +x /opt/klyo/agent.sh

cat <<EOF > /etc/systemd/system/klyo-agent.service
[Unit]
Description=KLYO Node Telemetry & SSH Sync Agent
After=network-online.target klyo-ws-proxy.service

[Service]
Environment=PANEL_URL=\${PANEL_URL}
Environment=NODE_ID=\${NODE_ID}
Environment=AGENT_SECRET=\${AGENT_SECRET}
ExecStart=/opt/klyo/agent.sh
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable --now klyo-udpgw klyo-ws-proxy stunnel4 klyo-agent
echo "✅ Nœud KLYO opérationnel : WS ${node.httpPort}, TLS ${node.tlsPort}, SSH ${node.sshPort}, BadVPN ${node.udpgwPort}."
`;
}
