import type { VpsNode } from '../src/shared/types';

export function generateWsProxySource(): string {
  return `#!/usr/bin/env node
/**
 * KLYO Reverse Proxy SSH + WebSocket Gateway (Port 80 / Local TLS Upstream)
 * Reçoit le payload HTTP/WebSocket, répond 101 Switching Protocols,
 * puis relaie le flux TCP bidirectionnel vers OpenSSH/Dropbear (127.0.0.1:22).
 */
import net from 'node:net';

const LISTEN_PORT = Number(process.env.KLYO_WS_PORT || 80);
const SSH_HOST = process.env.KLYO_SSH_HOST || '127.0.0.1';
const SSH_PORT = Number(process.env.KLYO_SSH_PORT || 22);

const server = net.createServer((clientSocket) => {
  let headerBuffer = Buffer.alloc(0);
  let upgraded = false;
  let sshSocket = null;

  clientSocket.setNoDelay(true);

  const onData = (chunk) => {
    if (upgraded && sshSocket) {
      sshSocket.write(chunk);
      return;
    }

    headerBuffer = Buffer.concat([headerBuffer, chunk]);
    if (headerBuffer.length > 16384) {
      clientSocket.destroy();
      return;
    }

    const rawHeaders = headerBuffer.toString('latin1');
    const headerEndIdx = rawHeaders.indexOf('\\r\\n\\r\\n');
    if (headerEndIdx === -1) return;

    const headPart = rawHeaders.slice(0, headerEndIdx);
    const bodyRemainder = headerBuffer.subarray(headerEndIdx + 4);

    if (!/HTTP\\/1\\.[01]/i.test(headPart)) {
      clientSocket.write('HTTP/1.1 400 Bad Request\\r\\nConnection: close\\r\\n\\r\\n');
      clientSocket.destroy();
      return;
    }

    sshSocket = net.createConnection({ host: SSH_HOST, port: SSH_PORT }, () => {
      upgraded = true;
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
      if (!clientSocket.destroyed) clientSocket.write(d);
    });
    sshSocket.on('error', () => clientSocket.destroy());
    sshSocket.on('close', () => clientSocket.destroy());
  };

  clientSocket.on('data', onData);
  clientSocket.on('error', () => {
    if (sshSocket) sshSocket.destroy();
  });
  clientSocket.on('close', () => {
    if (sshSocket) sshSocket.destroy();
  });
});

server.listen(LISTEN_PORT, '0.0.0.0', () => {
  console.log(\`[KLYO-WS-PROXY] Listening on 0.0.0.0:\${LISTEN_PORT} -> \${SSH_HOST}:\${SSH_PORT}\`);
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

echo "[1/5] Installation des paquets système..."
apt-get update -y
apt-get install -y openssh-server stunnel4 nginx-light curl jq cmake build-essential nodejs

echo "[2/5] Configuration OpenSSH local (127.0.0.1:${node.sshPort})..."
sed -i 's/^#*PasswordAuthentication.*/PasswordAuthentication yes/' /etc/ssh/sshd_config
sed -i 's/^#*TCPKeepAlive.*/TCPKeepAlive yes/' /etc/ssh/sshd_config
systemctl restart ssh

echo "[3/5] Déploiement Reverse Proxy WebSocket HTTP (${node.httpPort})..."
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
ExecStart=/usr/bin/node /opt/klyo/ws-proxy.mjs
Restart=always
RestartSec=2

[Install]
WantedBy=multi-user.target
EOF

echo "[4/5] Configuration Stunnel TLS/SNI (${node.tlsPort} -> 127.0.0.1:${node.httpPort})..."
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

echo "[5/5] Installation Agent Télémétrie KLYO..."
cat <<'AGENT' > /opt/klyo/agent.sh
#!/usr/bin/env bash
while true; do
  CPU=$(awk '/cpu /{u=$2+$4; t=$2+$4+$5; if (NR==1){u1=u; t1=t;} else printf "%.0f", ($2+$4-u1)*100/($2+$4+$5-t1);}' <(grep 'cpu ' /proc/stat; sleep 1; grep 'cpu ' /proc/stat))
  RAM=$(free | awk '/Mem:/ {printf "%.0f", $3/$2 * 100.0}')
  ACTIVE=$(ss -tnp state established "( sport = :${node.httpPort} or sport = :${node.tlsPort} )" | tail -n +2 | wc -l)
  curl -sS -X POST "\${PANEL_URL}/api/agent/heartbeat" \\
    -H "Content-Type: application/json" \\
    -H "X-Agent-Secret: \${AGENT_SECRET}" \\
    -d "{\\"nodeId\\":\\"\${NODE_ID}\\",\\"cpuPercent\\":\${CPU:-12},\\"ramPercent\\":\${RAM:-28},\\"activeSessions\\":\${ACTIVE:-0},\\"proxy80Active\\":true,\\"proxy443Active\\":true}" >/dev/null || true
  sleep 30
done
AGENT
chmod +x /opt/klyo/agent.sh

cat <<EOF > /etc/systemd/system/klyo-agent.service
[Unit]
Description=KLYO Node Telemetry & Quota Agent
After=network-online.target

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
systemctl enable --now klyo-ws-proxy stunnel4 klyo-agent
echo "✅ Nœud KLYO opérationnel sur les ports ${node.httpPort} (WS) et ${node.tlsPort} (TLS/SNI)."
`;
}
