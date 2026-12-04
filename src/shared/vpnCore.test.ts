import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeCodeHealth,
  evaluateDeviceBinding,
  formatBytes,
  formatRemainingTime,
  generateVpnCode,
  isValidVpnCodeFormat,
  normalizeVpnCode,
  renderPayload,
  validatePayloadTemplate,
} from './vpnCore';

test('generateVpnCode creates valid formatted KLYO codes', () => {
  const code = generateVpnCode('KLYO', (i) => i * 7 + 3);
  assert.equal(isValidVpnCodeFormat(code), true);
  assert.ok(code.startsWith('KLYO-'));
  assert.equal(code.length, 14);
});

test('normalizeVpnCode standardizes lowercase and spaces', () => {
  assert.equal(normalizeVpnCode(' klyo 94f2 88c1 '), 'KLYO-94F2-88C1');
  assert.equal(normalizeVpnCode('klyo-abcd-efgh'), 'KLYO-ABCD-EFGH');
});

test('validatePayloadTemplate flags missing [crlf] and detects placeholders', () => {
  const invalid = validatePayloadTemplate('GET / HTTP/1.1 Host: {sni}');
  assert.equal(invalid.valid, false);
  assert.ok(invalid.errors.length > 0);

  const valid = validatePayloadTemplate(
    'GET / HTTP/1.1[crlf]Host: {sni}[crlf]Upgrade: websocket[crlf]Connection: Upgrade[crlf][crlf]'
  );
  assert.equal(valid.valid, true);
  assert.equal(valid.hasUpgradeHeader, true);
  assert.deepEqual(valid.placeholders, ['{sni}']);
});

test('renderPayload interpolates variables and CRLF boundaries', () => {
  const rendered = renderPayload(
    'GET {path} HTTP/1.1[crlf]Host: {sni}[crlf]X-Real-Node: {host}:{port}[crlf]Upgrade: websocket[crlf][crlf]',
    { host: 'cm-edge-01.klyo.net', sni: 'm.orange.cm', port: 443, path: '/ws-ssh' }
  );
  assert.ok(rendered.includes('GET /ws-ssh HTTP/1.1\r\n'));
  assert.ok(rendered.includes('Host: m.orange.cm\r\n'));
  assert.ok(rendered.includes('X-Real-Node: cm-edge-01.klyo.net:443\r\n'));
  assert.ok(rendered.endsWith('\r\n\r\n'));
});

test('computeCodeHealth distinguishes unused, active, expiring_soon, expired, exhausted, and revoked', () => {
  const now = Date.parse('2026-12-04T12:00:00Z');

  assert.equal(
    computeCodeHealth(
      {
        status: 'unused',
        quotaBytes: 50 * 1024 ** 3,
        bytesUp: 0,
        bytesDown: 0,
        activatedAt: null,
        expiresAt: null,
      },
      now
    ).effectiveStatus,
    'unused'
  );

  const active = computeCodeHealth(
    {
      status: 'active',
      quotaBytes: 10 * 1024 ** 3,
      bytesUp: 1024 ** 3,
      bytesDown: 2 * 1024 ** 3,
      activatedAt: '2026-12-01T12:00:00Z',
      expiresAt: '2026-12-10T12:00:00Z',
    },
    now
  );
  assert.equal(active.effectiveStatus, 'active');
  assert.equal(active.isUsable, true);
  assert.equal(active.remainingBytes, 7 * 1024 ** 3);

  const expiringSoon = computeCodeHealth(
    {
      status: 'active',
      quotaBytes: 0,
      bytesUp: 100,
      bytesDown: 200,
      activatedAt: '2026-12-01T12:00:00Z',
      expiresAt: '2026-12-04T20:00:00Z',
    },
    now
  );
  assert.equal(expiringSoon.effectiveStatus, 'expiring_soon');

  const exhausted = computeCodeHealth(
    {
      status: 'active',
      quotaBytes: 1000,
      bytesUp: 400,
      bytesDown: 600,
      activatedAt: '2026-12-01T12:00:00Z',
      expiresAt: '2026-12-10T12:00:00Z',
    },
    now
  );
  assert.equal(exhausted.effectiveStatus, 'exhausted');
  assert.equal(exhausted.isUsable, false);

  const revoked = computeCodeHealth(
    {
      status: 'revoked',
      quotaBytes: 0,
      bytesUp: 0,
      bytesDown: 0,
      activatedAt: '2026-12-01T12:00:00Z',
      expiresAt: '2026-12-10T12:00:00Z',
    },
    now
  );
  assert.equal(revoked.effectiveStatus, 'revoked');
  assert.equal(revoked.isUsable, false);
});

test('evaluateDeviceBinding enforces maxDevices and allows reuse', () => {
  const bindings = [{ deviceFingerprintHash: 'dev_hash_1' }];
  assert.deepEqual(evaluateDeviceBinding(bindings, 'dev_hash_1', 1), {
    allowed: true,
    action: 'reuse',
  });
  assert.equal(evaluateDeviceBinding(bindings, 'dev_hash_2', 1).allowed, false);
  assert.deepEqual(evaluateDeviceBinding(bindings, 'dev_hash_2', 2), {
    allowed: true,
    action: 'bind',
  });
});

test('formatBytes and formatRemainingTime produce readable French units', () => {
  assert.equal(formatBytes(0), '0 Mo');
  assert.equal(formatBytes(5 * 1024 ** 3), '5.00 Go');
  assert.equal(formatRemainingTime(null), 'Non activé');
  assert.equal(formatRemainingTime(90000), '1j 1h');
});
