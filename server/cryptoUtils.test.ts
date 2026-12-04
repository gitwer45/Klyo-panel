import test from 'node:test';
import assert from 'node:assert/strict';
import {
  hashPassword,
  signHmacWebhook,
  signSessionToken,
  verifyHmacWebhook,
  verifyPassword,
  verifySessionToken,
} from './cryptoUtils';

test('hashPassword and verifyPassword validate matching passwords via scrypt', () => {
  const hash = hashPassword('KlyoAdmin!2026');
  assert.equal(verifyPassword('KlyoAdmin!2026', hash), true);
  assert.equal(verifyPassword('WrongPass', hash), false);
});

test('HMAC webhook signing and verification succeed on untampered payload', () => {
  const secret = 'whsec_test_123';
  const ts = '1764840000';
  const body = JSON.stringify({ event: 'code.created', code: 'KLYO-94F2-88C1' });
  const sig = signHmacWebhook(secret, ts, body);

  assert.equal(verifyHmacWebhook(secret, ts, body, sig), true);
  assert.equal(verifyHmacWebhook(secret, ts, body + ' ', sig), false);
});

test('session token signing enforces expiration and integrity', () => {
  const secret = 'server_secret_xyz';
  const now = 1_764_840_000_000;
  const token = signSessionToken(
    { sub: 'admin', role: 'admin', exp: now + 60_000 },
    secret
  );

  const valid = verifySessionToken(token, secret, now + 10_000);
  assert.equal(valid?.role, 'admin');

  const expired = verifySessionToken(token, secret, now + 120_000);
  assert.equal(expired, null);

  const tampered = verifySessionToken(token + 'a', secret, now + 10_000);
  assert.equal(tampered, null);
});
