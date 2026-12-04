import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { decryptSecret, encryptSecret, signSessionToken, verifySessionToken } from './cryptoUtils';
import {
  appendAuditLog,
  closeStoreForTests,
  getDb,
  getMasterEncryptionSecret,
  initStore,
  saveDb,
} from './store';
import { buildOtpAuthUri, generateTotpSecret, generateTotpToken, verifyTotpCode } from './totp';

test('AES-256-GCM encrypts and decrypts secrets and rejects tampered payloads', () => {
  const key = 'master_test_secret_key_2026';
  const plaintext = 'SshP@ssword_Douala_2026!';
  const encrypted = encryptSecret(plaintext, key);

  assert.ok(encrypted.startsWith('enc:v1:'));
  assert.notEqual(encrypted.includes(plaintext), true);
  assert.equal(decryptSecret(encrypted, key), plaintext);

  assert.throws(() => decryptSecret(encrypted, 'wrong_key'));
  assert.throws(() => decryptSecret(`${encrypted}tamper`, key));
  assert.throws(() => decryptSecret('plaintext_legacy', key));
});

test('TOTP RFC 6238 generates valid 6-digit tokens and verifies ±1 time step', () => {
  const secret = generateTotpSecret();
  assert.ok(secret.length >= 24);

  const uri = buildOtpAuthUri({ secret, accountName: 'owner@klyo' });
  assert.ok(uri.startsWith('otpauth://totp/'));
  assert.ok(uri.includes(`secret=${secret}`));

  const nowMs = 1_765_000_000_000;
  const step = Math.floor(nowMs / 1000 / 30);
  const currentCode = generateTotpToken(secret, step);
  const prevCode = generateTotpToken(secret, step - 1);
  const farCode = generateTotpToken(secret, step - 5);

  assert.equal(currentCode.length, 6);
  assert.equal(verifyTotpCode(secret, currentCode, nowMs), true);
  assert.equal(verifyTotpCode(secret, prevCode, nowMs), true);
  assert.equal(verifyTotpCode(secret, farCode, nowMs), false);
  assert.equal(verifyTotpCode(secret, 'abcdef', nowMs), false);
});

test('Signed RBAC tokens preserve role and userId claims', () => {
  const secret = 'sess_secret_xyz';
  const token = signSessionToken(
    {
      sub: 'user_res_1',
      userId: 'user_res_1',
      username: 'revendeur_yaounde',
      role: 'reseller',
      stage: 'full',
      exp: Date.now() + 60_000,
    },
    secret
  );
  const parsed = verifySessionToken(token, secret);
  assert.ok(parsed);
  assert.equal(parsed?.role, 'reseller');
  assert.equal(parsed?.username, 'revendeur_yaounde');
  assert.equal(parsed?.userId, 'user_res_1');
});

test('SQLite store persists relational users, sshConfigs and audit logs without losing kv_state', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'klyo-sec-store-'));
  const dbPath = path.join(tmpDir, 'test.db');
  initStore(dbPath);

  const db = getDb();
  assert.ok(db.sshConfigs.length >= 2);
  assert.equal(db.sshConfigs[0].assignmentMode, 'single');
  assert.equal(db.sshConfigs[0].fields.fingerprintVerified, false);

  db.users.push({
    id: 'user_sup_1',
    username: 'support_test',
    displayName: 'Support Douala',
    role: 'support',
    passwordHash: 'salt:hash',
    totpSecretEncrypted: null,
    totpEnabled: false,
    creditBalanceXaf: 0,
    active: true,
    lastLoginAt: null,
    createdAt: new Date().toISOString(),
  });
  saveDb();

  appendAuditLog({
    actorUserId: 'user_owner_1',
    actorUsername: 'owner',
    actorRole: 'owner',
    action: 'user.created',
    targetType: 'user',
    targetId: 'user_sup_1',
    summary: 'Création compte support_test',
    ipAddress: '127.0.0.1',
  });

  closeStoreForTests();
  initStore(dbPath);
  const reloaded = getDb();
  assert.equal(reloaded.users.some((u) => u.username === 'support_test'), true);
  assert.equal(reloaded.auditLogs.some((a) => a.action === 'user.created'), true);
  assert.ok(reloaded.codes.length >= 4);

  closeStoreForTests();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('Persisted fallback .klyo-master.key remains stable across store restarts when env key is unset', () => {
  const prevEnc = process.env.PANEL_ENCRYPTION_KEY;
  const prevSess = process.env.SESSION_SECRET;
  delete process.env.PANEL_ENCRYPTION_KEY;
  delete process.env.SESSION_SECRET;

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'klyo-mk-test-'));
  const dbPath = path.join(tmpDir, 'panel.db');

  try {
    initStore(dbPath);
    const key1 = getMasterEncryptionSecret();
    assert.ok(key1.startsWith('klyo_mk_'));
    const keyFile = path.join(tmpDir, '.klyo-master.key');
    assert.equal(fs.existsSync(keyFile), true);

    closeStoreForTests();
    initStore(dbPath);
    const key2 = getMasterEncryptionSecret();
    assert.equal(key2, key1);
  } finally {
    closeStoreForTests();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    if (prevEnc !== undefined) process.env.PANEL_ENCRYPTION_KEY = prevEnc;
    if (prevSess !== undefined) process.env.SESSION_SECRET = prevSess;
  }
});
