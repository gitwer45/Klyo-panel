import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import type { SshTransportMode } from '../src/shared/types';

export interface SshFingerprintProbeResult {
  reachable: boolean;
  proxyReachable?: boolean;
  banner: string;
  keyType: string;
  sha256Fingerprint: string;
  md5Fingerprint: string;
  latencyMs: number;
  diagnostic: string;
  checkedAt: string;
}

export function isBlockedIpAddress(rawIp: string): boolean {
  let ip = rawIp.trim().toLowerCase();
  if (!ip) return true;
  if (ip.startsWith('::ffff:')) {
    ip = ip.slice('::ffff:'.length);
  }
  const ipVer = net.isIP(ip);
  if (ipVer === 4) {
    const octets = ip.split('.').map(Number);
    if (octets.length !== 4 || octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return true;
    }
    const [a, b] = octets;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT RFC 6598
    if (a >= 224) return true; // multicast / reserved
    return false;
  }
  if (ipVer === 6) {
    if (ip === '::1' || ip === '::') return true;
    if (ip.startsWith('fc') || ip.startsWith('fd') || ip.startsWith('fe80:') || ip.startsWith('ff')) {
      return true;
    }
    return false;
  }
  return true;
}

export function isBlockedSshTarget(host: string): boolean {
  const lower = host.trim().toLowerCase();
  if (
    !lower ||
    lower === 'localhost' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal')
  ) {
    return true;
  }
  if (net.isIP(lower)) {
    return isBlockedIpAddress(lower);
  }
  return false;
}

export async function resolveAndValidatePublicHost(
  host: string
): Promise<{ ok: true; resolvedIp: string } | { ok: false; reason: string }> {
  const trimmed = host.trim();
  if (isBlockedSshTarget(trimmed)) {
    return { ok: false, reason: 'Cible locale, privée ou réservée bloquée par la politique SSRF.' };
  }
  if (net.isIP(trimmed)) {
    return { ok: true, resolvedIp: trimmed };
  }
  try {
    const records = await dns.lookup(trimmed, { all: true });
    if (!records.length) {
      return { ok: false, reason: `Résolution DNS vide pour ${trimmed}.` };
    }
    for (const rec of records) {
      if (isBlockedIpAddress(rec.address)) {
        return {
          ok: false,
          reason: `Résolution DNS vers une adresse interne bloquée (${rec.address}).`,
        };
      }
    }
    return { ok: true, resolvedIp: records[0].address };
  } catch (err) {
    return {
      ok: false,
      reason: `Résolution DNS impossible pour ${trimmed} (${err instanceof Error ? err.message : 'erreur DNS'}).`,
    };
  }
}

function encodeSshString(val: Buffer | string): Buffer {
  const data = typeof val === 'string' ? Buffer.from(val, 'utf8') : val;
  const out = Buffer.alloc(4 + data.length);
  out.writeUInt32BE(data.length, 0);
  data.copy(out, 4);
  return out;
}

export function buildSshPacket(payload: Buffer): Buffer {
  const blockSize = 8;
  const minPad = 4;
  const unpaddedLen = 4 + 1 + payload.length;
  let padLen = blockSize - (unpaddedLen % blockSize);
  if (padLen < minPad) padLen += blockSize;
  const packetLength = 1 + payload.length + padLen;
  const out = Buffer.alloc(4 + packetLength);
  out.writeUInt32BE(packetLength, 0);
  out[4] = padLen;
  payload.copy(out, 5);
  crypto.randomBytes(padLen).copy(out, 5 + payload.length);
  return out;
}

export function parseKexInitAlgorithms(payload: Buffer): {
  kexAlgorithms: string[];
  hostKeyAlgorithms: string[];
} {
  if (payload.length < 17 || payload[0] !== 20) {
    return { kexAlgorithms: [], hostKeyAlgorithms: [] };
  }
  let offset = 17; // 1 byte msg + 16 bytes cookie
  const readNameList = (): string[] => {
    if (offset + 4 > payload.length) return [];
    const len = payload.readUInt32BE(offset);
    offset += 4;
    if (offset + len > payload.length) return [];
    const str = payload.subarray(offset, offset + len).toString('utf8');
    offset += len;
    return str ? str.split(',').filter(Boolean) : [];
  };
  const kexAlgorithms = readNameList();
  const hostKeyAlgorithms = readNameList();
  return { kexAlgorithms, hostKeyAlgorithms };
}

export function extractHostKeyFromKexReplyPayload(payload: Buffer): {
  keyType: string;
  sha256Fingerprint: string;
  md5Fingerprint: string;
} {
  if (payload.length < 5 || payload[0] !== 31) {
    throw new Error('Paquet SSH_MSG_KEX_ECDH_REPLY invalide.');
  }
  const ksLen = payload.readUInt32BE(1);
  if (5 + ksLen > payload.length || ksLen < 8) {
    throw new Error('Bloc K_S (clé hôte SSH) tronqué ou invalide.');
  }
  const hostKeyBlob = payload.subarray(5, 5 + ksLen);
  const keyTypeLen = hostKeyBlob.readUInt32BE(0);
  const keyType =
    4 + keyTypeLen <= hostKeyBlob.length
      ? hostKeyBlob.subarray(4, 4 + keyTypeLen).toString('ascii')
      : 'unknown';

  const sha256B64 = crypto
    .createHash('sha256')
    .update(hostKeyBlob)
    .digest('base64')
    .replace(/=+$/g, '');
  const md5Hex = crypto.createHash('md5').update(hostKeyBlob).digest('hex');
  const md5Colon = (md5Hex.match(/.{2}/g) || []).join(':');

  return {
    keyType,
    sha256Fingerprint: `SHA256:${sha256B64}`,
    md5Fingerprint: `MD5:${md5Colon}`,
  };
}

function buildClientKexInit(preferredKex: string): Buffer {
  const cookie = crypto.randomBytes(16);
  const parts = [
    Buffer.from([20]),
    cookie,
    encodeSshString(preferredKex),
    encodeSshString('ssh-ed25519,ecdsa-sha2-nistp256,rsa-sha2-512,rsa-sha2-256,ssh-rsa'),
    encodeSshString('aes128-gcm@openssh.com,chacha20-poly1305@openssh.com,aes128-ctr,aes256-ctr'),
    encodeSshString('aes128-gcm@openssh.com,chacha20-poly1305@openssh.com,aes128-ctr,aes256-ctr'),
    encodeSshString('hmac-sha2-256,hmac-sha2-512,hmac-sha1'),
    encodeSshString('hmac-sha2-256,hmac-sha2-512,hmac-sha1'),
    encodeSshString('none'),
    encodeSshString('none'),
    encodeSshString(''),
    encodeSshString(''),
    Buffer.from([0]), // first_kex_packet_follows = false
    Buffer.alloc(4, 0),
  ];
  return Buffer.concat(parts);
}

function buildKexEcdhInit(kexAlgo: string): Buffer {
  let ephPub: Buffer;
  if (kexAlgo === 'ecdh-sha2-nistp256') {
    const ecdh = crypto.createECDH('prime256v1');
    ecdh.generateKeys();
    ephPub = ecdh.getPublicKey();
  } else {
    const { publicKey } = crypto.generateKeyPairSync('x25519');
    const spki = publicKey.export({ format: 'der', type: 'spki' });
    ephPub = spki.subarray(spki.length - 32);
  }
  return Buffer.concat([Buffer.from([30]), encodeSshString(ephPub)]);
}

function testTcpEndpoint(host: string, port: number, timeoutMs = 2500): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(ok);
    };
    const socket = net.createConnection({ host, port });
    socket.setTimeout(timeoutMs);
    socket.on('connect', () => finish(true));
    socket.on('timeout', () => finish(false));
    socket.on('error', () => finish(false));
  });
}

export async function probeSshHostFingerprint(params: {
  host: string;
  port: number;
  transport?: SshTransportMode;
  proxyHost?: string;
  proxyPort?: number;
  timeoutMs?: number;
}): Promise<SshFingerprintProbeResult> {
  const checkedAt = new Date().toISOString();
  const targetHost = params.host.trim();
  const targetPort = Math.max(1, Math.min(65535, Number(params.port || 22)));
  const timeoutMs = params.timeoutMs ?? 4500;

  const targetCheck = await resolveAndValidatePublicHost(targetHost);
  if (!targetCheck.ok) {
    return {
      reachable: false,
      banner: '',
      keyType: '',
      sha256Fingerprint: '',
      md5Fingerprint: '',
      latencyMs: 0,
      diagnostic: targetCheck.reason,
      checkedAt,
    };
  }

  let proxyReachable: boolean | undefined;
  if (params.transport === 'HTTP_PROXY' && params.proxyHost?.trim()) {
    const pHost = params.proxyHost.trim();
    const proxyCheck = await resolveAndValidatePublicHost(pHost);
    if (!proxyCheck.ok) {
      return {
        reachable: false,
        proxyReachable: false,
        banner: '',
        keyType: '',
        sha256Fingerprint: '',
        md5Fingerprint: '',
        latencyMs: 0,
        diagnostic: `Proxy refusé : ${proxyCheck.reason}`,
        checkedAt,
      };
    }
    proxyReachable = await testTcpEndpoint(proxyCheck.resolvedIp, Number(params.proxyPort || 80), 2200);
  }

  return new Promise((resolve) => {
    const start = Date.now();
    let settled = false;
    let buffer = Buffer.alloc(0);
    let banner = '';
    let sentKex = false;

    const socket = net.createConnection({ host: targetCheck.resolvedIp, port: targetPort });
    socket.setTimeout(timeoutMs);

    const finish = (result: Omit<SshFingerprintProbeResult, 'checkedAt' | 'proxyReachable'>) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve({
        ...result,
        proxyReachable,
        checkedAt,
      });
    };

    socket.on('connect', () => {
      socket.write('SSH-2.0-KLYO_FingerprintProbe_1.0\r\n');
    });

    socket.on('data', (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);

      if (!banner) {
        const nlIdx = buffer.indexOf('\n');
        if (nlIdx === -1) return;
        banner = buffer.subarray(0, nlIdx + 1).toString('utf8').trim();
        buffer = buffer.subarray(nlIdx + 1);
        if (!banner.startsWith('SSH-')) {
          finish({
            reachable: true,
            banner,
            keyType: '',
            sha256Fingerprint: '',
            md5Fingerprint: '',
            latencyMs: Math.max(1, Date.now() - start),
            diagnostic: `Port ${targetPort} ouvert mais bannière non-SSH reçue (${banner.slice(0, 48)}).`,
          });
          return;
        }
      }

      while (buffer.length >= 5) {
        const pktLen = buffer.readUInt32BE(0);
        if (pktLen < 2 || pktLen > 65536) {
          finish({
            reachable: true,
            banner,
            keyType: '',
            sha256Fingerprint: '',
            md5Fingerprint: '',
            latencyMs: Math.max(1, Date.now() - start),
            diagnostic: 'Trame SSH2 hors gabarit reçue lors du sondage.',
          });
          return;
        }
        if (buffer.length < 4 + pktLen) break;
        const padLen = buffer[4];
        const payload = buffer.subarray(5, 4 + pktLen - padLen);
        buffer = buffer.subarray(4 + pktLen);

        if (payload.length === 0) continue;
        const msgCode = payload[0];

        if (msgCode === 20 && !sentKex) {
          sentKex = true;
          const { kexAlgorithms } = parseKexInitAlgorithms(payload);
          const supportedOrder = [
            'curve25519-sha256',
            'curve25519-sha256@libssh.org',
            'ecdh-sha2-nistp256',
          ];
          const chosenKex =
            supportedOrder.find((alg) => kexAlgorithms.includes(alg)) || 'curve25519-sha256';
          socket.write(buildSshPacket(buildClientKexInit(chosenKex)));
          socket.write(buildSshPacket(buildKexEcdhInit(chosenKex)));
        } else if (msgCode === 31) {
          try {
            const parsed = extractHostKeyFromKexReplyPayload(payload);
            const latencyMs = Math.max(1, Date.now() - start);
            finish({
              reachable: true,
              banner,
              keyType: parsed.keyType,
              sha256Fingerprint: parsed.sha256Fingerprint,
              md5Fingerprint: parsed.md5Fingerprint,
              latencyMs,
              diagnostic: `Empreinte ${parsed.keyType} récupérée en ${latencyMs} ms (${parsed.sha256Fingerprint}).`,
            });
          } catch (err) {
            finish({
              reachable: true,
              banner,
              keyType: '',
              sha256Fingerprint: '',
              md5Fingerprint: '',
              latencyMs: Math.max(1, Date.now() - start),
              diagnostic: err instanceof Error ? err.message : 'Erreur lecture K_S SSH.',
            });
          }
          return;
        }
      }
    });

    socket.on('timeout', () => {
      finish({
        reachable: Boolean(banner),
        banner,
        keyType: '',
        sha256Fingerprint: '',
        md5Fingerprint: '',
        latencyMs: 0,
        diagnostic: `Délai dépassé sur ${targetHost}:${targetPort} lors du sondage SSH.`,
      });
    });

    socket.on('error', (err) => {
      finish({
        reachable: false,
        banner,
        keyType: '',
        sha256Fingerprint: '',
        md5Fingerprint: '',
        latencyMs: 0,
        diagnostic: `Connexion SSH impossible vers ${targetHost}:${targetPort} (${err.message}).`,
      });
    });
  });
}
