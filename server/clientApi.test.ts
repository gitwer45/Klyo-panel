import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createKlyoApp } from './app';
import { closeStoreForTests, getDb, initStore } from './store';
import { generateTotpToken } from './totp';

async function startTestServer() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'klyo-api-test-'));
  const dbPath = path.join(tmpDir, 'panel.db');
  initStore(dbPath);
  const app = createKlyoApp('test_session_secret_2026');
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  return {
    baseUrl,
    cleanup: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      closeStoreForTests();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    },
  };
}

async function apiJson(
  baseUrl: string,
  urlPath: string,
  opts: { method?: string; token?: string; body?: unknown } = {}
) {
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method: opts.method || 'GET',
    headers: {
      ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
      ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
    },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

test('RBAC, Reseller isolation, 2FA TOTP, SSH Configs, Client v1 lifecycle & ZIP export', async () => {
  const { baseUrl, cleanup } = await startTestServer();
  try {
    // 1. Health (legacy + v1), Update Policy & OpenAPI 2.1.0
    const health = await apiJson(baseUrl, '/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.data.vpnProtocolsInstalled, false);
    assert.equal(health.data.udpgwSupported, false);
    assert.equal(health.data.version, '2.1.0');

    const healthV1 = await apiJson(baseUrl, '/api/v1/health');
    assert.equal(healthV1.status, 200);
    assert.equal(healthV1.data.version, '2.1.0');

    const updatePolicy = await apiJson(baseUrl, '/api/v1/client/update');
    assert.equal(updatePolicy.status, 200);
    assert.ok(updatePolicy.data.appPolicy.latestVersion);

    const openapi = await apiJson(baseUrl, '/api/openapi.json');
    assert.equal(openapi.status, 200);
    assert.equal(openapi.data.info.version, '2.1.0');
    assert.ok(openapi.data.paths['/api/v1/client/activate']);
    assert.ok(openapi.data.paths['/api/v1/client/update']);

    // 2. Claim owner
    const claim = await apiJson(baseUrl, '/api/admin/auth/claim', {
      method: 'POST',
      body: { password: 'OwnerSecret2026!', username: 'owner' },
    });
    assert.equal(claim.status, 200);
    const ownerToken = claim.data.token as string;
    assert.ok(ownerToken);

    // 3. Setup & confirm 2FA for owner
    const setup2fa = await apiJson(baseUrl, '/api/admin/auth/2fa/setup', {
      method: 'POST',
      token: ownerToken,
    });
    assert.equal(setup2fa.status, 200);
    assert.ok(setup2fa.data.qrDataUrl.startsWith('data:image/png;base64,'));
    const validOtp = generateTotpToken(setup2fa.data.secret, Math.floor(Date.now() / 1000 / 30));

    const confirm2fa = await apiJson(baseUrl, '/api/admin/auth/2fa/confirm', {
      method: 'POST',
      token: ownerToken,
      body: { setupToken: setup2fa.data.setupToken, totpCode: validOtp },
    });
    assert.equal(confirm2fa.status, 200);
    assert.equal(confirm2fa.data.user.totpEnabled, true);

    // Login challenge flow
    const step1 = await apiJson(baseUrl, '/api/admin/auth/login', {
      method: 'POST',
      body: { username: 'owner', password: 'OwnerSecret2026!' },
    });
    assert.equal(step1.data.requires2fa, true);
    const step2 = await apiJson(baseUrl, '/api/admin/auth/login', {
      method: 'POST',
      body: { challengeToken: step1.data.challengeToken, totpCode: validOtp },
    });
    assert.equal(step2.status, 200);
    assert.ok(step2.data.token);

    // 4. Create reseller with 2,500 XAF credits
    const createReseller = await apiJson(baseUrl, '/api/admin/users', {
      method: 'POST',
      token: ownerToken,
      body: {
        username: 'reseller_dla',
        displayName: 'Boutique Akwa',
        password: 'Reseller2026!',
        role: 'reseller',
        creditBalanceXaf: 2500,
      },
    });
    assert.equal(createReseller.status, 201);

    const resellerLogin = await apiJson(baseUrl, '/api/admin/auth/login', {
      method: 'POST',
      body: { username: 'reseller_dla', password: 'Reseller2026!' },
    });
    const resellerToken = resellerLogin.data.token as string;

    // Reseller forbidden from nodes / ssh-configs / backup
    const forbiddenNodes = await apiJson(baseUrl, '/api/admin/nodes', { token: resellerToken });
    assert.equal(forbiddenNodes.status, 403);
    const forbiddenBackup = await apiJson(baseUrl, '/api/admin/backup/sqlite', { token: resellerToken });
    assert.equal(forbiddenBackup.status, 403);

    // Reseller generates 1 code for plan_day_24h (wholesale 200 XAF -> balance 2300 XAF)
    const genResellerCode = await apiJson(baseUrl, '/api/admin/codes', {
      method: 'POST',
      token: resellerToken,
      body: { planId: 'plan_day_24h', quantity: 1 },
    });
    assert.equal(genResellerCode.status, 201);
    assert.equal(genResellerCode.data.resellerCreditBalanceXaf, 2300);
    const resellerCode = genResellerCode.data.created[0].code as string;

    // Reseller only sees their 1 code (not owner's 4 seeded codes)
    const resellerCodes = await apiJson(baseUrl, '/api/admin/codes', { token: resellerToken });
    assert.equal(resellerCodes.data.codes.length, 1);
    assert.equal(resellerCodes.data.codes[0].code, resellerCode);

    // 5. SSH Config without fingerprint refuses activation & toggle
    const createNoFp = await apiJson(baseUrl, '/api/admin/ssh-configs', {
      method: 'POST',
      token: ownerToken,
      body: {
        name: 'Direct Test NoFP',
        transport: 'DIRECT_TARGET',
        active: true,
        fields: { host: 'ssh.example.net', port: 22, username: 'u1', password: 'p1' },
      },
    });
    assert.equal(createNoFp.status, 422);

    // Create SSH Config with real fingerprint & encrypted password
    const createWithFp = await apiJson(baseUrl, '/api/admin/ssh-configs', {
      method: 'POST',
      token: ownerToken,
      body: {
        name: 'Direct Douala Verified',
        transport: 'DIRECT_TARGET',
        active: true,
        fields: {
          host: 'ssh-cm.klyo-edge.net',
          port: 22,
          authMethods: ['password', 'keyboard-interactive'],
          username: 'klyo_ssh',
          password: 'SuperSshSecret_2026!',
          hostKeyFingerprintSha256: 'SHA256:47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU',
        },
      },
    });
    assert.equal(createWithFp.status, 201);
    assert.equal(createWithFp.data.config.fields.passwordMasked, '••••••••••••');
    assert.equal(createWithFp.data.config.assignmentMode, 'single');

    // 5b. SSH Config with udpgwPort > 0 refuses activation (422)
    const createUdpgw = await apiJson(baseUrl, '/api/admin/ssh-configs', {
      method: 'POST',
      token: ownerToken,
      body: {
        name: 'UDPGW Blocked Config',
        transport: 'DIRECT_TARGET',
        active: true,
        fields: {
          host: 'ssh-udpgw.klyo-edge.net',
          port: 22,
          username: 'u1',
          password: 'p1',
          hostKeyFingerprintSha256: 'SHA256:47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU',
          udpgwPort: 7300,
        },
      },
    });
    assert.equal(createUdpgw.status, 422);

    // Verify encrypted at rest
    const storedCfg = getDb().sshConfigs.find((c) => c.id === createWithFp.data.config.id);
    assert.ok(storedCfg?.fields.passwordEncrypted.startsWith('enc:v1:'));

    // 6. Client v1 lifecycle: activate via installation_id does NOT create active session
    const sessionsBefore = getDb().sessions.filter((s) => s.code === resellerCode).length;
    assert.equal(sessionsBefore, 0);

    const activate = await apiJson(baseUrl, '/api/v1/client/activate', {
      method: 'POST',
      body: {
        code: resellerCode,
        installation_id: 'install-uuid-pixel8-v1',
        device_model: 'Pixel 8',
      },
    });
    assert.equal(activate.status, 200);
    assert.equal(activate.data.assignedConfig.assignmentMode, 'single');
    assert.equal(activate.data.assignedConfig.fields.password, 'SuperSshSecret_2026!');
    assert.equal(activate.data.clientCapabilities.schemaVersion, 3);
    assert.equal(activate.data.clientCapabilities.udpgwSupported, false);
    assert.equal(
      getDb().sessions.filter((s) => s.code === resellerCode).length,
      0,
      'activate must NOT create a TunnelSession before session/start'
    );

    // session/start opens session (and is idempotent on client_session_uuid)
    const clientToken = activate.data.sessionToken as string;
    const start1 = await apiJson(baseUrl, '/api/v1/client/session/start', {
      method: 'POST',
      token: clientToken,
      body: {
        ssh_config_id: createWithFp.data.config.id,
        client_session_uuid: 'uuid-abc-123',
      },
    });
    assert.equal(start1.status, 200);

    const start2 = await apiJson(baseUrl, '/api/v1/client/session/start', {
      method: 'POST',
      token: clientToken,
      body: {
        ssh_config_id: createWithFp.data.config.id,
        client_session_uuid: 'uuid-abc-123',
      },
    });
    assert.equal(start2.data.idempotentReplay, true);
    assert.equal(start2.data.tunnelId, start1.data.tunnelId);

    const hb = await apiJson(baseUrl, '/api/v1/client/heartbeat', {
      method: 'POST',
      token: clientToken,
      body: {
        client_session_uuid: 'uuid-abc-123',
        heartbeat_id: 'hb-001',
        bytes_up: 1024,
        bytes_down: 4096,
      },
    });
    assert.equal(hb.status, 200);
    assert.equal(hb.data.usedBytes, 5120);

    // Duplicate heartbeat_id must be idempotent (no double-counting)
    const hbReplay = await apiJson(baseUrl, '/api/v1/client/heartbeat', {
      method: 'POST',
      token: clientToken,
      body: {
        client_session_uuid: 'uuid-abc-123',
        heartbeat_id: 'hb-001',
        bytes_up: 1024,
        bytes_down: 4096,
      },
    });
    assert.equal(hbReplay.status, 200);
    assert.equal(hbReplay.data.idempotentReplay, true);
    assert.equal(hbReplay.data.usedBytes, 5120);

    // Starting a second session on same device auto-closes the first as replaced_by_new_session
    const startReplacement = await apiJson(baseUrl, '/api/v1/client/session/start', {
      method: 'POST',
      token: clientToken,
      body: {
        ssh_config_id: createWithFp.data.config.id,
        client_session_uuid: 'uuid-def-456',
      },
    });
    assert.equal(startReplacement.status, 200);
    const firstSession = getDb().sessions.find((s) => s.id === start1.data.tunnelId);
    assert.equal(firstSession?.status, 'disconnected');
    assert.equal(firstSession?.closeReason, 'replaced_by_new_session');

    // Deleting SSH config with active connected session must return 409 Conflict
    const delConflict = await apiJson(
      baseUrl,
      `/api/admin/ssh-configs/${createWithFp.data.config.id}`,
      { method: 'DELETE', token: ownerToken }
    );
    assert.equal(delConflict.status, 409);

    const disc = await apiJson(baseUrl, '/api/v1/client/disconnect', {
      method: 'POST',
      token: clientToken,
      body: { client_session_uuid: 'uuid-def-456', reason: 'user_toggle' },
    });
    assert.equal(disc.status, 200);

    const hist = await apiJson(baseUrl, '/api/v1/client/sessions', {
      method: 'GET',
      token: clientToken,
    });
    assert.equal(hist.status, 200);
    assert.equal(hist.data.sessions.length, 2);
    assert.equal(hist.data.sessions[0].closeReason, 'user_toggle');

    // After disconnecting, deletion succeeds if no codes explicitly bind to it
    const delUnused = await apiJson(
      baseUrl,
      `/api/admin/ssh-configs/${createWithFp.data.config.id}`,
      { method: 'DELETE', token: ownerToken }
    );
    assert.equal(delUnused.status, 200);

    // 7. Android ZIP Export rejects preview/local URL and succeeds with HTTPS URL + JNI & Gradle wrapper files
    const badZipRes = await fetch(
      `${baseUrl}/api/admin/android-kit/export.zip?apiUrl=${encodeURIComponent('http://localhost:3000')}`,
      { headers: { Authorization: `Bearer ${ownerToken}` } }
    );
    assert.equal(badZipRes.status, 400);

    const goodZipRes = await fetch(`${baseUrl}/api/admin/android-kit/export.zip`, {
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    assert.equal(goodZipRes.status, 200);
    const zipBuf = Buffer.from(await goodZipRes.arrayBuffer());
    assert.equal(zipBuf.readUInt32LE(0), 0x04034b50);
    const zipText = zipBuf.toString('latin1');
    assert.ok(zipText.includes('TProxyService.kt'));
    assert.ok(zipText.includes('gradle-wrapper.properties'));
  } finally {
    await cleanup();
  }
});
