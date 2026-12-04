import net from 'node:net';
import tls from 'node:tls';
import { resolveAndValidatePublicHost } from './sshProbe';

export interface NodeProbeReport {
  nodeId: string;
  targetHost: string;
  tcp80Ok: boolean;
  handshake101Ok: boolean;
  tls443Ok: boolean;
  latencyMs: number;
  status: 'online' | 'degraded' | 'offline';
  diagnostic: string;
  checkedAt: string;
}

function probeHttpWs80(host: string, port: number, sni: string, timeoutMs = 2200): Promise<{ ok: boolean; upgraded101: boolean; rttMs: number }> {
  return new Promise((resolve) => {
    const start = Date.now();
    let settled = false;
    const finish = (ok: boolean, upgraded101: boolean) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve({ ok, upgraded101, rttMs: Math.max(1, Date.now() - start) });
    };

    const socket = net.createConnection({ host, port });
    socket.setTimeout(timeoutMs);

    socket.on('connect', () => {
      const req =
        `GET / HTTP/1.1\r\n` +
        `Host: ${sni || host}\r\n` +
        `Upgrade: websocket\r\n` +
        `Connection: Upgrade\r\n\r\n`;
      socket.write(req);
    });

    socket.on('data', (buf) => {
      const text = buf.toString('latin1');
      const upgraded = /HTTP\/1\.[01]\s+101/i.test(text);
      finish(true, upgraded);
    });

    socket.on('timeout', () => finish(false, false));
    socket.on('error', () => finish(false, false));
  });
}

function probeTls443(host: string, port: number, sni: string, timeoutMs = 2200): Promise<{ ok: boolean; rttMs: number }> {
  return new Promise((resolve) => {
    const start = Date.now();
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve({ ok, rttMs: Math.max(1, Date.now() - start) });
    };

    const socket = tls.connect({
      host,
      port,
      servername: sni || host,
      rejectUnauthorized: false,
      timeout: timeoutMs,
    });

    socket.on('secureConnect', () => finish(true));
    socket.on('timeout', () => finish(false));
    socket.on('error', () => finish(false));
  });
}

export async function probeVpsNode(params: {
  id: string;
  host: string;
  ipAddress: string;
  sniDomain: string;
  httpPort: number;
  tlsPort: number;
}): Promise<NodeProbeReport> {
  const target = params.ipAddress || params.host;
  const checkedAt = new Date().toISOString();

  const resolvedTarget = await resolveAndValidatePublicHost(target);
  if (!resolvedTarget.ok) {
    return {
      nodeId: params.id,
      targetHost: target,
      tcp80Ok: false,
      handshake101Ok: false,
      tls443Ok: false,
      latencyMs: 0,
      status: 'offline',
      diagnostic: resolvedTarget.reason,
      checkedAt,
    };
  }

  const [wsRes, tlsRes] = await Promise.all([
    probeHttpWs80(resolvedTarget.resolvedIp, params.httpPort, params.sniDomain || params.host),
    probeTls443(resolvedTarget.resolvedIp, params.tlsPort, params.sniDomain || params.host),
  ]);

  const samples: number[] = [];
  if (wsRes.ok) samples.push(wsRes.rttMs);
  if (tlsRes.ok) samples.push(tlsRes.rttMs);
  const latencyMs = samples.length
    ? Math.round(samples.reduce((a, b) => a + b, 0) / samples.length)
    : 0;

  let status: 'online' | 'degraded' | 'offline' = 'offline';
  let diagnostic = `Aucun port proxy joignable sur ${target}:${params.httpPort}/${params.tlsPort}. Vérifiez l’exécution du script VPS.`;

  if (wsRes.ok && tlsRes.ok) {
    status = wsRes.upgraded101 ? 'online' : 'degraded';
    diagnostic = wsRes.upgraded101
      ? `Ports ${params.httpPort} (101 Upgrade) et ${params.tlsPort} (TLS) opérationnels (${latencyMs} ms).`
      : `Ports ${params.httpPort} et ${params.tlsPort} ouverts, mais réponse non-101 sur le port HTTP.`;
  } else if (wsRes.ok || tlsRes.ok) {
    status = 'degraded';
    diagnostic = `Connectivité partielle : HTTP ${params.httpPort}=${wsRes.ok ? 'OK' : 'KO'}, TLS ${params.tlsPort}=${tlsRes.ok ? 'OK' : 'KO'}.`;
  }

  return {
    nodeId: params.id,
    targetHost: target,
    tcp80Ok: wsRes.ok,
    handshake101Ok: wsRes.upgraded101,
    tls443Ok: tlsRes.ok,
    latencyMs,
    status,
    diagnostic,
    checkedAt,
  };
}
