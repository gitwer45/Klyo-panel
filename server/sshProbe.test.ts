import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import {
  buildSshPacket,
  extractHostKeyFromKexReplyPayload,
  isBlockedIpAddress,
  isBlockedSshTarget,
  parseKexInitAlgorithms,
  resolveAndValidatePublicHost,
} from './sshProbe';

function encodeSshStr(bufOrStr: Buffer | string): Buffer {
  const b = typeof bufOrStr === 'string' ? Buffer.from(bufOrStr, 'utf8') : bufOrStr;
  const out = Buffer.alloc(4 + b.length);
  out.writeUInt32BE(b.length, 0);
  b.copy(out, 4);
  return out;
}

test('extractHostKeyFromKexReplyPayload computes standard OpenSSH SHA256 and MD5 fingerprints', () => {
  const fakeEd25519Key = crypto.randomBytes(32);
  const hostKeyBlob = Buffer.concat([encodeSshStr('ssh-ed25519'), encodeSshStr(fakeEd25519Key)]);
  const replyPayload = Buffer.concat([
    Buffer.from([31]),
    encodeSshStr(hostKeyBlob),
    encodeSshStr(crypto.randomBytes(32)),
    encodeSshStr(crypto.randomBytes(64)),
  ]);

  const parsed = extractHostKeyFromKexReplyPayload(replyPayload);
  const expectedSha256 =
    'SHA256:' + crypto.createHash('sha256').update(hostKeyBlob).digest('base64').replace(/=+$/g, '');
  const expectedMd5 =
    'MD5:' + (crypto.createHash('md5').update(hostKeyBlob).digest('hex').match(/.{2}/g) || []).join(':');

  assert.equal(parsed.keyType, 'ssh-ed25519');
  assert.equal(parsed.sha256Fingerprint, expectedSha256);
  assert.equal(parsed.md5Fingerprint, expectedMd5);
});

test('parseKexInitAlgorithms extracts KEX and host key lists from SSH_MSG_KEXINIT', () => {
  const kexPayload = Buffer.concat([
    Buffer.from([20]),
    crypto.randomBytes(16),
    encodeSshStr('curve25519-sha256,ecdh-sha2-nistp256'),
    encodeSshStr('ssh-ed25519,rsa-sha2-512'),
  ]);

  const parsed = parseKexInitAlgorithms(kexPayload);
  assert.deepEqual(parsed.kexAlgorithms, ['curve25519-sha256', 'ecdh-sha2-nistp256']);
  assert.deepEqual(parsed.hostKeyAlgorithms, ['ssh-ed25519', 'rsa-sha2-512']);

  const pkt = buildSshPacket(kexPayload);
  assert.equal((pkt.length) % 8, 0);
});

test('isBlockedSshTarget prevents probing loopback or RFC1918 private addresses', () => {
  assert.equal(isBlockedSshTarget('127.0.0.1'), true);
  assert.equal(isBlockedSshTarget('localhost'), true);
  assert.equal(isBlockedSshTarget('printer.local'), true);
  assert.equal(isBlockedSshTarget('metadata.internal'), true);
  assert.equal(isBlockedSshTarget('10.0.0.5'), true);
  assert.equal(isBlockedSshTarget('192.168.1.10'), true);
  assert.equal(isBlockedSshTarget('172.16.4.2'), true);
  assert.equal(isBlockedSshTarget('100.64.1.2'), true);
  assert.equal(isBlockedSshTarget('169.254.169.254'), true);
  assert.equal(isBlockedIpAddress('::1'), true);
  assert.equal(isBlockedIpAddress('fc00::1'), true);
  assert.equal(isBlockedIpAddress('fe80::1'), true);
  assert.equal(isBlockedIpAddress('::ffff:127.0.0.1'), true);
  assert.equal(isBlockedIpAddress('224.0.0.1'), true);
  assert.equal(isBlockedIpAddress('8.8.8.8'), false);
  assert.equal(isBlockedSshTarget('cm1.klyo-edge.net'), false);
});

test('resolveAndValidatePublicHost rejects loopback and literal private IPs without probing', async () => {
  const resLocal = await resolveAndValidatePublicHost('localhost');
  assert.equal(resLocal.ok, false);
  const resMapped = await resolveAndValidatePublicHost('::ffff:127.0.0.1');
  assert.equal(resMapped.ok, false);
  const resPublicIp = await resolveAndValidatePublicHost('8.8.8.8');
  assert.equal(resPublicIp.ok, true);
  if (resPublicIp.ok) {
    assert.equal(resPublicIp.resolvedIp, '8.8.8.8');
  }
});
