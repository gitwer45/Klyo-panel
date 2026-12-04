import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {
  computeCodeHealth,
  evaluateDeviceBinding,
  generateVpnCode,
  normalizeVpnCode,
  renderPayload,
  validatePayloadTemplate,
} from '../src/shared/vpnCore';
import type {
  ClientAssignedSshConfig,
  ClientBootstrapResponse,
  SshAuthMethod,
  SshTransportMode,
  TunnelProfile,
  TunnelSession,
  UserRole,
  VpnCode,
  VpnPlan,
  VpsNode,
} from '../src/shared/types';
import {
  exportAndroidProjectZip,
  isPreviewOrLocalUrl,
  loadAndroidKitFiles,
} from './androidKit';
import {
  constantTimeEqual,
  decryptSecret,
  encryptSecret,
  generateSecureSecret,
  hashPassword,
  sha256Hex,
  signHmacWebhook,
  signSessionToken,
  verifyPassword,
  verifySessionToken,
  type SignedTokenPayload,
} from './cryptoUtils';
import { probeVpsNode } from './nodeProbe';
import { buildOpenApiSpec } from './openapi';
import { SlidingWindowRateLimiter } from './rateLimit';
import { probeSshHostFingerprint, resolveAndValidatePublicHost } from './sshProbe';
import {
  appendAuditLog,
  createSqliteBackupFile,
  getDb,
  getMasterEncryptionSecret,
  isEncryptionKeyConfiguredFromEnv,
  reapStaleSessions,
  recordPartnerTransaction,
  sanitizeSshConfigForResponse,
  sanitizeUserForResponse,
  saveDb,
  type StoredPartnerRecord,
  type StoredSshConfig,
} from './store';
import { sendTelegramAlert } from './telegram';
import {
  buildOtpAuthUri,
  generateTotpQrDataUrl,
  generateTotpSecret,
  verifyTotpCode,
} from './totp';
import { generateVpsInstallScript } from './vpsTemplates';

const DEFAULT_SESSION_SECRET =
  process.env.SESSION_SECRET?.trim() || generateSecureSecret('klyo_sess', 32);

function getEnvAdminPasscode(): string {
  return process.env.ADMIN_PASSCODE?.trim() || '';
}

function isPrivateOrLoopbackHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (lower === 'localhost' || lower === '::1' || lower.endsWith('.local')) return true;
  if (net.isIP(lower)) {
    if (lower === '127.0.0.1' || lower === '0.0.0.0' || lower === '::1') return true;
    if (lower.startsWith('10.') || lower.startsWith('192.168.') || lower.startsWith('169.254.')) {
      return true;
    }
    if (lower.startsWith('172.')) {
      const second = Number(lower.split('.')[1] || 0);
      if (second >= 16 && second <= 31) return true;
    }
  }
  return false;
}

function validateSafeWebhookUrl(rawUrl: string): { ok: true; url: URL } | { ok: false; error: string } {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return { ok: false, error: 'Le webhook doit utiliser HTTPS ou HTTP.' };
    }
    if (isPrivateOrLoopbackHost(parsed.hostname)) {
      return { ok: false, error: 'Adresse locale ou privée non autorisée pour les webhooks.' };
    }
    return { ok: true, url: parsed };
  } catch {
    return { ok: false, error: 'URL de webhook invalide.' };
  }
}

async function dispatchPartnerWebhook(
  partner: StoredPartnerRecord,
  event: string,
  payload: Record<string, unknown>,
  simulateOnly = false
) {
  const db = getDb();
  const timestamp = String(Math.floor(Date.now() / 1000));
  const rawBody = JSON.stringify({ event, timestamp, data: payload });
  const signature = signHmacWebhook(partner.webhookSecret, timestamp, rawBody);

  let httpStatus = 200;
  let delivered = true;

  if (!simulateOnly && partner.webhookUrl) {
    const urlCheck = validateSafeWebhookUrl(partner.webhookUrl);
    if (!urlCheck.ok) {
      httpStatus = 400;
      delivered = false;
    } else {
      const dnsCheck = await resolveAndValidatePublicHost(urlCheck.url.hostname);
      if (!dnsCheck.ok) {
        httpStatus = 400;
        delivered = false;
      } else {
        try {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 3500);
          const res = await fetch(urlCheck.url.toString(), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Klyo-Timestamp': timestamp,
            'X-Klyo-Signature': `hmac-sha256=${signature}`,
          },
          body: rawBody,
          signal: controller.signal,
        });
          clearTimeout(timer);
          httpStatus = res.status;
          delivered = res.ok;
        } catch {
          httpStatus = 502;
          delivered = false;
        }
      }
    }
  }

  const logEntry = {
    id: generateSecureSecret('wh', 6),
    partnerId: partner.id,
    event,
    targetUrl: partner.webhookUrl || 'simulation://local',
    signature: `hmac-sha256=${signature.slice(0, 24)}...`,
    httpStatus,
    delivered,
    payloadPreview: rawBody.slice(0, 180),
    createdAt: new Date().toISOString(),
  };

  db.webhookLogs.unshift(logEntry);
  if (db.webhookLogs.length > 50) {
    db.webhookLogs.length = 50;
  }
  saveDb();
  return logEntry;
}

function getBearerToken(req: Request): string | null {
  const auth = req.headers.authorization;
  if (!auth || !auth.startsWith('Bearer ')) return null;
  return auth.slice(7).trim() || null;
}

export interface AuthedRequest extends Request {
  authPayload?: SignedTokenPayload;
  effectiveRole?: UserRole;
  actorUserId?: string;
  actorUsername?: string;
  partnerRecord?: StoredPartnerRecord;
}

function resolveEffectiveRole(payload: SignedTokenPayload): UserRole | null {
  if (payload.role === 'admin' || payload.role === 'owner') return 'owner';
  if (payload.role === 'support' || payload.role === 'reseller') return payload.role;
  return null;
}

function createVpnCodeForPlan(
  plan: VpnPlan,
  source: 'admin' | 'partner_api' | 'reseller',
  opts?: {
    partnerOrderId?: string;
    ownerUserId?: string;
    ownerUsername?: string;
    sshConfigId?: string | null;
  }
): VpnCode {
  const db = getDb();
  let code = generateVpnCode('KLYO');
  while (db.codes.some((c) => c.code === code)) {
    code = generateVpnCode('KLYO');
  }
  const cleanSuffix = code.replace(/[^A-Z0-9]/gi, '').toLowerCase().slice(4);
  return {
    id: generateSecureSecret('code', 6),
    code,
    planId: plan.id,
    planName: plan.name,
    sshUsername: `klyo_${cleanSuffix}`,
    sshSecretHash: sha256Hex(generateSecureSecret('ssh', 16)),
    durationHours: plan.durationHours,
    quotaBytes: plan.quotaBytes,
    maxDevices: plan.maxDevices,
    bytesUp: 0,
    bytesDown: 0,
    status: 'unused',
    activatedAt: null,
    expiresAt: null,
    source,
    ownerUserId: opts?.ownerUserId,
    ownerUsername: opts?.ownerUsername,
    sshConfigId: opts?.sshConfigId ?? null,
    partnerOrderId: opts?.partnerOrderId,
    createdAt: new Date().toISOString(),
  };
}

function sanitizePartnerForResponse(p: StoredPartnerRecord) {
  return {
    id: p.id,
    name: p.name,
    keyPrefix: p.keyPrefix,
    apiKeyMasked: p.apiKeyMasked,
    webhookUrl: p.webhookUrl,
    webhookSecretMasked: p.webhookSecretMasked,
    mode: p.mode,
    walletBalanceXaf: p.walletBalanceXaf,
    requestsCount: p.requestsCount,
    active: p.active,
    createdAt: p.createdAt,
  };
}

function queueRevokeUsername(username: string) {
  const db = getDb();
  if (!db.pendingRevokeUsernames.includes(username)) {
    db.pendingRevokeUsernames.push(username);
  }
}

function normalizeFingerprintInput(val: string): string {
  return val.trim();
}

function hasValidHostFingerprint(cfg: StoredSshConfig): boolean {
  return Boolean(
    cfg.fields.hostKeyFingerprintSha256?.trim() || cfg.fields.hostKeyFingerprintMd5?.trim()
  );
}

function resolveAssignedSshConfig(
  codeRecord: VpnCode,
  preferredTransport?: string
):
  | { ok: true; config: ClientAssignedSshConfig | null }
  | { ok: false; status: number; error: string } {
  const db = getDb();
  let target: StoredSshConfig | undefined;

  if (codeRecord.sshConfigId) {
    target = db.sshConfigs.find((c) => c.id === codeRecord.sshConfigId && c.active);
    if (!target) {
      return {
        ok: false,
        status: 422,
        error: 'Configuration SSH attribuée inactive ou introuvable.',
      };
    }
  } else if (preferredTransport === 'DIRECT_TARGET' || preferredTransport === 'HTTP_PROXY') {
    target = db.sshConfigs.find((c) => c.active && c.transport === preferredTransport);
    if (!target) {
      return {
        ok: false,
        status: 422,
        error: `Aucune configuration active disponible pour le transport ${preferredTransport}.`,
      };
    }
  } else {
    target = db.sshConfigs.find((c) => c.active);
  }

  if (!target) {
    return { ok: true, config: null };
  }

  if (!hasValidHostFingerprint(target)) {
    return {
      ok: false,
      status: 422,
      error:
        'Configuration SSH sélectionnée sans empreinte de clé hôte SHA-256 ou MD5 vérifiée. Lancez le sondage côté panel.',
    };
  }

  if (target.fields.udpgwPort && target.fields.udpgwPort > 0) {
    return {
      ok: false,
      status: 422,
      error:
        'Configuration bloquée : le relais UDPGW (udpgwPort) n’est pas encore supporté côté Android.',
    };
  }

  let decryptedPassword = '';
  if (target.fields.passwordEncrypted) {
    try {
      decryptedPassword = decryptSecret(
        target.fields.passwordEncrypted,
        getMasterEncryptionSecret()
      );
    } catch {
      return {
        ok: false,
        status: 500,
        error: 'Impossible de déchiffrer les identifiants SSH avec la clé de chiffrement du panel.',
      };
    }
  }

  return {
    ok: true,
    config: {
      id: target.id,
      name: target.name,
      assignmentMode: 'single',
      transport: target.transport,
      fields: {
        host: target.fields.host,
        port: target.fields.port,
        authMethods: target.fields.authMethods,
        username: target.fields.username,
        password: decryptedPassword,
        proxyHost: target.fields.proxyHost,
        proxyPort: target.fields.proxyPort,
        httpMethod: target.fields.httpMethod,
        payloadTemplate: target.fields.payloadTemplate,
        sniHost: target.fields.sniHost,
        hostKeyFingerprintSha256: target.fields.hostKeyFingerprintSha256,
        hostKeyFingerprintMd5: target.fields.hostKeyFingerprintMd5,
        dnsServers: target.fields.dnsServers,
        udpgwPort: target.fields.udpgwPort ?? null,
      },
    },
  };
}

export function createKlyoApp(sessionSecret: string = DEFAULT_SESSION_SECRET) {
  const app = express();
  const authLimiter = new SlidingWindowRateLimiter(20, 60_000);
  const bootstrapLimiter = new SlidingWindowRateLimiter(30, 60_000);
  const probeLimiter = new SlidingWindowRateLimiter(12, 60_000);

  app.use(express.json({ limit: '1mb' }));

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
  });

  function requireAuth(allowedRoles?: UserRole[]) {
    return (req: AuthedRequest, res: Response, next: NextFunction) => {
      const token = getBearerToken(req);
      if (!token) {
        res.status(401).json({ error: 'Authentification requise.' });
        return;
      }
      const payload = verifySessionToken(token, sessionSecret);
      if (!payload || payload.stage === '2fa_challenge') {
        res.status(401).json({ error: 'Session expirée ou invalide.' });
        return;
      }
      const role = resolveEffectiveRole(payload);
      if (!role) {
        res.status(401).json({ error: 'Jeton non autorisé sur la console d’administration.' });
        return;
      }

      const db = getDb();
      if (payload.userId && payload.userId !== 'env_owner') {
        const userRecord = db.users.find((u) => u.id === payload.userId);
        if (!userRecord || !userRecord.active) {
          res.status(401).json({ error: 'Compte désactivé ou supprimé.' });
          return;
        }
      }

      if (allowedRoles && !allowedRoles.includes(role)) {
        res.status(403).json({
          error: `Permission insuffisante pour le rôle « ${role} ».`,
        });
        return;
      }

      req.authPayload = payload;
      req.effectiveRole = role;
      req.actorUserId = payload.userId || payload.sub || 'owner';
      req.actorUsername = payload.username || 'owner';
      next();
    };
  }

  function requirePartnerKey(req: AuthedRequest, res: Response, next: NextFunction) {
    const rawKey = String(req.headers['x-partner-key'] || '').trim();
    if (!rawKey) {
      res.status(401).json({ error: 'En-tête X-Partner-Key requis.' });
      return;
    }
    const db = getDb();
    const keyHash = sha256Hex(rawKey);
    const partner = db.partners.find((p) => p.active && constantTimeEqual(p.apiKeyHash, keyHash));
    if (!partner) {
      res.status(403).json({ error: 'Clé API Partenaire invalide ou inactive.' });
      return;
    }
    partner.requestsCount += 1;
    req.partnerRecord = partner;
    next();
  }

  function actorMeta(req: AuthedRequest) {
    return {
      actorUserId: req.actorUserId || 'owner',
      actorUsername: req.actorUsername || 'owner',
      actorRole: (req.effectiveRole || 'owner') as UserRole,
      ipAddress: req.ip || '127.0.0.1',
    };
  }

  // =========================================================================
  // 0. Health & OpenAPI Documentation
  // =========================================================================
  const buildHealthResponse = () => {
    const db = getDb();
    return {
      ok: true,
      version: '2.1.0',
      status: 'healthy',
      database: 'sqlite-wal',
      panelRole: 'control-plane-only',
      vpnProtocolsInstalled: false,
      udpgwSupported: false,
      encryptionKeyConfiguredFromEnv: isEncryptionKeyConfiguredFromEnv(),
      usersCount: db.users.length,
      sshConfigsCount: db.sshConfigs.length,
      timestamp: new Date().toISOString(),
    };
  };

  app.get('/api/health', (_req, res) => {
    res.json(buildHealthResponse());
  });

  app.get('/api/v1/health', (_req, res) => {
    res.json(buildHealthResponse());
  });

  app.get('/api/openapi.json', (_req, res) => {
    const db = getDb();
    res.json(buildOpenApiSpec(db.settings.publicApiUrl));
  });

  // =========================================================================
  // 1. Auth, First-Run Claim, Multi-Role Login & TOTP 2FA
  // =========================================================================
  app.get('/api/admin/auth/status', (_req, res) => {
    const db = getDb();
    const envActive = Boolean(getEnvAdminPasscode());
    res.json({
      needsClaim: !envActive && !db.adminCredentialHash && db.users.length === 0,
      envOverrideActive: envActive,
    });
  });

  app.post('/api/admin/auth/claim', (req, res) => {
    const rl = authLimiter.check(`claim:${req.ip || 'local'}`);
    if (!rl.allowed) {
      res.setHeader('Retry-After', String(rl.retryAfterSeconds));
      res.status(429).json({ error: 'Trop de tentatives. Patientez quelques secondes.' });
      return;
    }

    const db = getDb();
    if (getEnvAdminPasscode() || db.adminCredentialHash || db.users.length > 0) {
      res.status(409).json({ error: 'Le compte propriétaire est déjà configuré.' });
      return;
    }
    const password = String(req.body?.password || '').trim();
    const username = String(req.body?.username || 'owner')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_.-]/g, '') || 'owner';

    if (password.length < 6) {
      res.status(400).json({ error: 'Choisissez un mot de passe d’au moins 6 caractères.' });
      return;
    }

    const hash = hashPassword(password);
    db.adminCredentialHash = hash;
    const ownerUser = {
      id: 'user_owner_primary',
      username,
      displayName: 'Propriétaire Principal',
      role: 'owner' as const,
      passwordHash: hash,
      totpSecretEncrypted: null,
      totpEnabled: false,
      creditBalanceXaf: 0,
      active: true,
      lastLoginAt: new Date().toISOString(),
      createdAt: new Date().toISOString(),
    };
    db.users.unshift(ownerUser);
    appendAuditLog({
      actorUserId: ownerUser.id,
      actorUsername: ownerUser.username,
      actorRole: 'owner',
      action: 'auth.owner_claimed',
      targetType: 'user',
      targetId: ownerUser.id,
      summary: `Initialisation du compte propriétaire (${ownerUser.username})`,
      ipAddress: req.ip || '127.0.0.1',
    });

    const token = signSessionToken(
      {
        sub: ownerUser.id,
        userId: ownerUser.id,
        username: ownerUser.username,
        role: 'owner',
        stage: 'full',
        exp: Date.now() + 12 * 3600_000,
      },
      sessionSecret
    );
    res.json({ token, user: sanitizeUserForResponse(ownerUser) });
  });

  app.post('/api/admin/auth/login', (req, res) => {
    const rl = authLimiter.check(`login:${req.ip || 'local'}`);
    if (!rl.allowed) {
      res.setHeader('Retry-After', String(rl.retryAfterSeconds));
      res.status(429).json({ error: 'Trop de tentatives. Réessayez dans une minute.' });
      return;
    }

    const db = getDb();
    const challengeToken = String(req.body?.challengeToken || '').trim();
    const totpCode = String(req.body?.totpCode || '').trim();

    if (challengeToken) {
      const challengePayload = verifySessionToken(challengeToken, sessionSecret);
      if (!challengePayload || challengePayload.stage !== '2fa_challenge' || !challengePayload.userId) {
        res.status(401).json({ error: 'Session de challenge 2FA expirée ou invalide.' });
        return;
      }
      const user = db.users.find((u) => u.id === challengePayload.userId && u.active);
      if (!user || !user.totpEnabled || !user.totpSecretEncrypted) {
        res.status(401).json({ error: 'Configuration 2FA introuvable.' });
        return;
      }
      let secret = '';
      try {
        secret = decryptSecret(user.totpSecretEncrypted, getMasterEncryptionSecret());
      } catch {
        res.status(500).json({ error: 'Secret TOTP illisible avec la clé actuelle.' });
        return;
      }
      if (!verifyTotpCode(secret, totpCode)) {
        res.status(401).json({ error: 'Code TOTP à 6 chiffres incorrect ou expiré.' });
        return;
      }
      user.lastLoginAt = new Date().toISOString();
      appendAuditLog({
        actorUserId: user.id,
        actorUsername: user.username,
        actorRole: user.role,
        action: 'auth.login_2fa',
        targetType: 'user',
        targetId: user.id,
        summary: `Connexion validée avec 2FA TOTP (${user.username})`,
        ipAddress: req.ip || '127.0.0.1',
      });
      const token = signSessionToken(
        {
          sub: user.id,
          userId: user.id,
          username: user.username,
          role: user.role,
          stage: 'full',
          exp: Date.now() + 12 * 3600_000,
        },
        sessionSecret
      );
      res.json({ token, user: sanitizeUserForResponse(user) });
      return;
    }

    const rawUsername = String(req.body?.username || '').trim().toLowerCase();
    const password = String(req.body?.password || '').trim();
    if (!password) {
      res.status(400).json({ error: 'Mot de passe requis.' });
      return;
    }

    const envPasscode = getEnvAdminPasscode();
    if (envPasscode && (!rawUsername || rawUsername === 'owner') && constantTimeEqual(password, envPasscode)) {
      const token = signSessionToken(
        {
          sub: 'env_owner',
          userId: 'env_owner',
          username: 'owner',
          role: 'owner',
          stage: 'full',
          exp: Date.now() + 12 * 3600_000,
        },
        sessionSecret
      );
      res.json({
        token,
        user: {
          id: 'env_owner',
          username: 'owner',
          displayName: 'Propriétaire (ENV)',
          role: 'owner',
          active: true,
          totpEnabled: false,
          creditBalanceXaf: 0,
          lastLoginAt: new Date().toISOString(),
          createdAt: new Date().toISOString(),
        },
      });
      return;
    }

    const user = rawUsername
      ? db.users.find((u) => u.username.toLowerCase() === rawUsername)
      : db.users.find((u) => u.role === 'owner' && u.active) || db.users[0];

    if (!user && db.adminCredentialHash && !rawUsername) {
      if (!verifyPassword(password, db.adminCredentialHash)) {
        res.status(401).json({ error: 'Identifiants incorrects.' });
        return;
      }
      const token = signSessionToken(
        {
          sub: 'user_owner_primary',
          userId: 'user_owner_primary',
          username: 'owner',
          role: 'owner',
          stage: 'full',
          exp: Date.now() + 12 * 3600_000,
        },
        sessionSecret
      );
      res.json({ token });
      return;
    }

    if (!user || !user.active || !verifyPassword(password, user.passwordHash)) {
      res.status(401).json({ error: 'Identifiants incorrects ou compte désactivé.' });
      return;
    }

    if (user.totpEnabled && user.totpSecretEncrypted) {
      if (totpCode) {
        const secret = decryptSecret(user.totpSecretEncrypted, getMasterEncryptionSecret());
        if (!verifyTotpCode(secret, totpCode)) {
          res.status(401).json({ error: 'Code TOTP 2FA invalide.' });
          return;
        }
      } else {
        const cToken = signSessionToken(
          {
            sub: user.id,
            userId: user.id,
            username: user.username,
            role: user.role,
            stage: '2fa_challenge',
            exp: Date.now() + 5 * 60_000,
          },
          sessionSecret
        );
        res.json({
          requires2fa: true,
          challengeToken: cToken,
          username: user.username,
        });
        return;
      }
    }

    user.lastLoginAt = new Date().toISOString();
    appendAuditLog({
      actorUserId: user.id,
      actorUsername: user.username,
      actorRole: user.role,
      action: 'auth.login',
      targetType: 'user',
      targetId: user.id,
      summary: `Connexion console (${user.username} · ${user.role})`,
      ipAddress: req.ip || '127.0.0.1',
    });

    const token = signSessionToken(
      {
        sub: user.id,
        userId: user.id,
        username: user.username,
        role: user.role,
        stage: 'full',
        exp: Date.now() + 12 * 3600_000,
      },
      sessionSecret
    );
    res.json({ token, user: sanitizeUserForResponse(user) });
  });

  app.get('/api/admin/auth/me', requireAuth(), (req: AuthedRequest, res) => {
    const db = getDb();
    if (req.actorUserId === 'env_owner') {
      res.json({
        user: {
          id: 'env_owner',
          username: 'owner',
          displayName: 'Propriétaire (ENV)',
          role: 'owner',
          active: true,
          totpEnabled: false,
          creditBalanceXaf: 0,
          lastLoginAt: new Date().toISOString(),
          createdAt: new Date().toISOString(),
        },
      });
      return;
    }
    const user = db.users.find((u) => u.id === req.actorUserId);
    if (!user) {
      res.status(404).json({ error: 'Utilisateur introuvable.' });
      return;
    }
    res.json({ user: sanitizeUserForResponse(user) });
  });

  app.post('/api/admin/auth/2fa/setup', requireAuth(), async (req: AuthedRequest, res) => {
    const db = getDb();
    const user = db.users.find((u) => u.id === req.actorUserId);
    if (!user) {
      res.status(400).json({
        error: 'La 2FA TOTP requiert un compte utilisateur persistant en base SQLite.',
      });
      return;
    }
    const secret = generateTotpSecret();
    const otpAuthUri = buildOtpAuthUri({
      secret,
      accountName: `${user.username}@klyo`,
    });
    const qrDataUrl = await generateTotpQrDataUrl(otpAuthUri);
    const setupToken = signSessionToken(
      {
        sub: encryptSecret(secret, getMasterEncryptionSecret()),
        userId: user.id,
        username: user.username,
        role: user.role,
        stage: '2fa_challenge',
        exp: Date.now() + 10 * 60_000,
      },
      sessionSecret
    );

    res.json({ secret, otpAuthUri, qrDataUrl, setupToken });
  });

  app.post('/api/admin/auth/2fa/confirm', requireAuth(), (req: AuthedRequest, res) => {
    const db = getDb();
    const user = db.users.find((u) => u.id === req.actorUserId);
    if (!user) {
      res.status(404).json({ error: 'Compte utilisateur introuvable.' });
      return;
    }
    const setupToken = String(req.body?.setupToken || '').trim();
    const totpCode = String(req.body?.totpCode || '').trim();
    const parsed = verifySessionToken(setupToken, sessionSecret);
    if (!parsed || parsed.stage !== '2fa_challenge' || parsed.userId !== user.id) {
      res.status(400).json({ error: 'Session d’activation 2FA expirée.' });
      return;
    }
    const secret = decryptSecret(parsed.sub, getMasterEncryptionSecret());
    if (!verifyTotpCode(secret, totpCode)) {
      res.status(400).json({ error: 'Code à 6 chiffres invalide. Vérifiez votre application Authenticator.' });
      return;
    }
    user.totpSecretEncrypted = parsed.sub;
    user.totpEnabled = true;
    appendAuditLog({
      ...actorMeta(req),
      action: 'auth.2fa_enabled',
      targetType: 'user',
      targetId: user.id,
      summary: `Activation 2FA TOTP pour ${user.username}`,
    });
    res.json({ user: sanitizeUserForResponse(user) });
  });

  app.post('/api/admin/auth/2fa/disable', requireAuth(), (req: AuthedRequest, res) => {
    const db = getDb();
    const user = db.users.find((u) => u.id === req.actorUserId);
    if (!user) {
      res.status(404).json({ error: 'Compte utilisateur introuvable.' });
      return;
    }
    const password = String(req.body?.password || '').trim();
    if (!verifyPassword(password, user.passwordHash)) {
      res.status(401).json({ error: 'Mot de passe actuel requis pour désactiver la 2FA.' });
      return;
    }
    user.totpEnabled = false;
    user.totpSecretEncrypted = null;
    appendAuditLog({
      ...actorMeta(req),
      action: 'auth.2fa_disabled',
      targetType: 'user',
      targetId: user.id,
      summary: `Désactivation 2FA TOTP pour ${user.username}`,
    });
    res.json({ user: sanitizeUserForResponse(user) });
  });

  // =========================================================================
  // 2. Team RBAC, Reseller Credits & Audit Trail
  // =========================================================================
  app.get('/api/admin/users', requireAuth(['owner', 'support']), (_req, res) => {
    const db = getDb();
    res.json({ users: db.users.map(sanitizeUserForResponse) });
  });

  app.post('/api/admin/users', requireAuth(['owner']), (req: AuthedRequest, res) => {
    const db = getDb();
    const username = String(req.body?.username || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_.-]/g, '');
    const displayName = String(req.body?.displayName || '').trim();
    const password = String(req.body?.password || '').trim();
    const role: UserRole =
      req.body?.role === 'owner' || req.body?.role === 'support' ? req.body.role : 'reseller';
    const creditBalanceXaf = Math.max(0, Number(req.body?.creditBalanceXaf || 0));

    if (!username || username.length < 3 || password.length < 6) {
      res.status(400).json({
        error: 'Nom d’utilisateur (min 3 caractères) et mot de passe (min 6 caractères) requis.',
      });
      return;
    }
    if (db.users.some((u) => u.username.toLowerCase() === username)) {
      res.status(409).json({ error: 'Ce nom d’utilisateur existe déjà.' });
      return;
    }

    const created = {
      id: generateSecureSecret('usr', 6),
      username,
      displayName: displayName || username,
      role,
      passwordHash: hashPassword(password),
      totpSecretEncrypted: null,
      totpEnabled: false,
      creditBalanceXaf: role === 'reseller' ? creditBalanceXaf : 0,
      active: true,
      lastLoginAt: null,
      createdAt: new Date().toISOString(),
    };
    db.users.push(created);
    appendAuditLog({
      ...actorMeta(req),
      action: 'user.created',
      targetType: 'user',
      targetId: created.id,
      summary: `Création compte ${created.username} (${created.role})`,
    });
    res.status(201).json({ user: sanitizeUserForResponse(created) });
  });

  app.patch('/api/admin/users/:id', requireAuth(['owner']), (req: AuthedRequest, res) => {
    const db = getDb();
    const user = db.users.find((u) => u.id === req.params.id);
    if (!user) {
      res.status(404).json({ error: 'Utilisateur introuvable.' });
      return;
    }

    const activeOwners = db.users.filter((u) => u.role === 'owner' && u.active);
    if (
      user.role === 'owner' &&
      activeOwners.length <= 1 &&
      activeOwners[0]?.id === user.id &&
      (req.body?.active === false || (req.body?.role && req.body.role !== 'owner'))
    ) {
      res.status(409).json({ error: 'Impossible de désactiver ou rétrograder le dernier propriétaire actif.' });
      return;
    }

    if (typeof req.body?.displayName === 'string' && req.body.displayName.trim()) {
      user.displayName = req.body.displayName.trim();
    }
    if (req.body?.role === 'owner' || req.body?.role === 'support' || req.body?.role === 'reseller') {
      user.role = req.body.role;
    }
    if (typeof req.body?.active === 'boolean') {
      user.active = req.body.active;
    }
    if (typeof req.body?.password === 'string' && req.body.password.trim().length >= 6) {
      user.passwordHash = hashPassword(req.body.password.trim());
    }

    appendAuditLog({
      ...actorMeta(req),
      action: 'user.updated',
      targetType: 'user',
      targetId: user.id,
      summary: `Mise à jour compte ${user.username} (${user.role}, actif=${user.active})`,
    });
    res.json({ user: sanitizeUserForResponse(user) });
  });

  app.post('/api/admin/users/:id/credits', requireAuth(['owner']), (req: AuthedRequest, res) => {
    const db = getDb();
    const user = db.users.find((u) => u.id === req.params.id);
    if (!user) {
      res.status(404).json({ error: 'Utilisateur introuvable.' });
      return;
    }
    const deltaXaf = Number(req.body?.amountXaf || 0);
    if (!Number.isFinite(deltaXaf) || deltaXaf === 0) {
      res.status(400).json({ error: 'Montant XAF invalide.' });
      return;
    }
    if (user.creditBalanceXaf + deltaXaf < 0) {
      res.status(400).json({ error: 'Le solde crédits ne peut pas devenir négatif.' });
      return;
    }
    user.creditBalanceXaf += deltaXaf;
    appendAuditLog({
      ...actorMeta(req),
      action: 'reseller.credits_adjusted',
      targetType: 'user',
      targetId: user.id,
      summary: `Ajustement crédits ${user.username} (${deltaXaf > 0 ? '+' : ''}${deltaXaf} XAF → ${user.creditBalanceXaf} XAF)`,
    });
    res.json({ user: sanitizeUserForResponse(user) });
  });

  app.delete('/api/admin/users/:id', requireAuth(['owner']), (req: AuthedRequest, res) => {
    const db = getDb();
    const idx = db.users.findIndex((u) => u.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Utilisateur introuvable.' });
      return;
    }
    const target = db.users[idx];
    if (target.id === req.actorUserId) {
      res.status(409).json({ error: 'Impossible de supprimer votre propre session active.' });
      return;
    }
    const activeOwners = db.users.filter((u) => u.role === 'owner' && u.active);
    if (target.role === 'owner' && activeOwners.length <= 1) {
      res.status(409).json({ error: 'Impossible de supprimer le dernier propriétaire.' });
      return;
    }
    db.users.splice(idx, 1);
    appendAuditLog({
      ...actorMeta(req),
      action: 'user.deleted',
      targetType: 'user',
      targetId: target.id,
      summary: `Suppression utilisateur ${target.username}`,
    });
    res.json({ deleted: true });
  });

  app.get('/api/admin/audit', requireAuth(['owner', 'support']), (_req, res) => {
    res.json({ logs: getDb().auditLogs });
  });

  // =========================================================================
  // 3. SSH Configurations (fields + assignmentMode single + Host Key Probe)
  // =========================================================================
  app.get('/api/admin/ssh-configs', requireAuth(['owner', 'support']), (_req, res) => {
    res.json({ configs: getDb().sshConfigs.map(sanitizeSshConfigForResponse) });
  });

  app.post('/api/admin/ssh-configs', requireAuth(['owner']), (req: AuthedRequest, res) => {
    const db = getDb();
    const name = String(req.body?.name || '').trim();
    const transport: SshTransportMode =
      req.body?.transport === 'HTTP_PROXY' ? 'HTTP_PROXY' : 'DIRECT_TARGET';
    const fieldsIn = req.body?.fields || {};
    const host = String(fieldsIn.host || '').trim();
    const port = Math.max(1, Math.min(65535, Number(fieldsIn.port || 22)));
    const username = String(fieldsIn.username || '').trim();
    const password = String(fieldsIn.password || '');
    const authMethodsRaw = Array.isArray(fieldsIn.authMethods)
      ? fieldsIn.authMethods
      : ['password', 'keyboard-interactive'];
    const authMethods: SshAuthMethod[] = authMethodsRaw.filter(
      (m: unknown): m is SshAuthMethod => m === 'password' || m === 'keyboard-interactive'
    );
    if (authMethods.length === 0) authMethods.push('password');

    if (!name || !host || !username || !password) {
      res.status(400).json({
        error: 'Nom, hôte SSH, utilisateur et mot de passe sont requis.',
      });
      return;
    }

    const sha256 = normalizeFingerprintInput(String(fieldsIn.hostKeyFingerprintSha256 || ''));
    const md5 = normalizeFingerprintInput(String(fieldsIn.hostKeyFingerprintMd5 || ''));
    const udpgwPortRaw = Number(fieldsIn.udpgwPort || 0);
    const udpgwPort = Number.isFinite(udpgwPortRaw) && udpgwPortRaw > 0 ? Math.min(65535, udpgwPortRaw) : null;
    const wantActive = Boolean(req.body?.active);

    if (wantActive && (!sha256 && !md5)) {
      res.status(422).json({
        error:
          'Activation impossible sans empreinte clé hôte SSH (SHA-256 ou MD5). Sondez le serveur ou saisissez l’empreinte réelle.',
      });
      return;
    }
    if (wantActive && udpgwPort) {
      res.status(422).json({
        error:
          'Activation impossible : le relais UDPGW (udpgwPort > 0) n’est pas encore supporté par le client Android.',
      });
      return;
    }

    const nowIso = new Date().toISOString();
    const record: StoredSshConfig = {
      id: generateSecureSecret('sshcfg', 6),
      name,
      assignmentMode: 'single',
      transport,
      active: wantActive,
      notes: String(req.body?.notes || '').trim(),
      fields: {
        host,
        port,
        authMethods,
        username,
        passwordEncrypted: encryptSecret(password, getMasterEncryptionSecret()),
        proxyHost: String(fieldsIn.proxyHost || '').trim(),
        proxyPort: Math.max(1, Math.min(65535, Number(fieldsIn.proxyPort || 80))),
        httpMethod: String(fieldsIn.httpMethod || 'GET').trim().toUpperCase(),
        payloadTemplate: String(fieldsIn.payloadTemplate || '').trim(),
        sniHost: String(fieldsIn.sniHost || '').trim(),
        hostKeyFingerprintSha256: sha256,
        hostKeyFingerprintMd5: md5,
        fingerprintVerified: Boolean(sha256 || md5),
        dnsServers: Array.isArray(fieldsIn.dnsServers)
          ? fieldsIn.dnsServers.map((d: unknown) => String(d).trim()).filter(Boolean)
          : ['1.1.1.1', '8.8.8.8'],
        udpgwPort,
      },
      lastProbeStatus: sha256 || md5 ? 'verified' : 'untested',
      lastProbeDiagnostic:
        sha256 || md5
          ? 'Empreinte clé hôte renseignée.'
          : 'Empreinte non vérifiée — lancez le sondage SSH avant activation.',
      lastProbedAt: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    db.sshConfigs.unshift(record);
    appendAuditLog({
      ...actorMeta(req),
      action: 'ssh_config.created',
      targetType: 'ssh_config',
      targetId: record.id,
      summary: `Création config SSH ${record.name} (${record.transport}, ${host}:${port})`,
    });
    res.status(201).json({ config: sanitizeSshConfigForResponse(record) });
  });

  app.patch('/api/admin/ssh-configs/:id', requireAuth(['owner']), (req: AuthedRequest, res) => {
    const db = getDb();
    const cfg = db.sshConfigs.find((c) => c.id === req.params.id);
    if (!cfg) {
      res.status(404).json({ error: 'Configuration SSH introuvable.' });
      return;
    }

    if (typeof req.body?.name === 'string' && req.body.name.trim()) {
      cfg.name = req.body.name.trim();
    }
    if (req.body?.transport === 'DIRECT_TARGET' || req.body?.transport === 'HTTP_PROXY') {
      cfg.transport = req.body.transport;
    }
    if (typeof req.body?.notes === 'string') {
      cfg.notes = req.body.notes.trim();
    }

    const f = req.body?.fields;
    if (f && typeof f === 'object') {
      const nextHost = typeof f.host === 'string' ? f.host.trim() : cfg.fields.host;
      const nextPort = f.port !== undefined ? Math.max(1, Math.min(65535, Number(f.port))) : cfg.fields.port;
      const hostOrPortChanged = nextHost !== cfg.fields.host || nextPort !== cfg.fields.port;

      if (nextHost) cfg.fields.host = nextHost;
      cfg.fields.port = nextPort;
      if (typeof f.username === 'string' && f.username.trim()) cfg.fields.username = f.username.trim();
      if (typeof f.password === 'string' && f.password.length > 0) {
        cfg.fields.passwordEncrypted = encryptSecret(f.password, getMasterEncryptionSecret());
      }
      if (Array.isArray(f.authMethods)) {
        const methods = f.authMethods.filter(
          (m: unknown): m is SshAuthMethod => m === 'password' || m === 'keyboard-interactive'
        );
        if (methods.length > 0) cfg.fields.authMethods = methods;
      }
      if (typeof f.proxyHost === 'string') cfg.fields.proxyHost = f.proxyHost.trim();
      if (f.proxyPort !== undefined) cfg.fields.proxyPort = Math.max(1, Number(f.proxyPort || 80));
      if (typeof f.httpMethod === 'string') cfg.fields.httpMethod = f.httpMethod.trim().toUpperCase();
      if (typeof f.payloadTemplate === 'string') cfg.fields.payloadTemplate = f.payloadTemplate;
      if (typeof f.sniHost === 'string') cfg.fields.sniHost = f.sniHost.trim();
      if (Array.isArray(f.dnsServers)) {
        cfg.fields.dnsServers = f.dnsServers.map((d: unknown) => String(d).trim()).filter(Boolean);
      }
      if (f.udpgwPort !== undefined) {
        const u = Number(f.udpgwPort || 0);
        cfg.fields.udpgwPort = Number.isFinite(u) && u > 0 ? Math.min(65535, u) : null;
        if (cfg.fields.udpgwPort) {
          cfg.active = false;
        }
      }

      if (typeof f.hostKeyFingerprintSha256 === 'string') {
        cfg.fields.hostKeyFingerprintSha256 = normalizeFingerprintInput(f.hostKeyFingerprintSha256);
      } else if (hostOrPortChanged) {
        cfg.fields.hostKeyFingerprintSha256 = '';
      }
      if (typeof f.hostKeyFingerprintMd5 === 'string') {
        cfg.fields.hostKeyFingerprintMd5 = normalizeFingerprintInput(f.hostKeyFingerprintMd5);
      } else if (hostOrPortChanged) {
        cfg.fields.hostKeyFingerprintMd5 = '';
      }

      cfg.fields.fingerprintVerified = hasValidHostFingerprint(cfg);
      if (!cfg.fields.fingerprintVerified) {
        cfg.active = false;
        cfg.lastProbeStatus = 'untested';
        cfg.lastProbeDiagnostic = 'Hôte modifié ou empreinte absente — nouveau sondage requis.';
      } else {
        cfg.lastProbeStatus = 'verified';
      }
    }

    if (typeof req.body?.active === 'boolean') {
      if (req.body.active && !hasValidHostFingerprint(cfg)) {
        res.status(422).json({
          error: 'Empreinte SSH SHA-256 ou MD5 requise avant activation.',
        });
        return;
      }
      if (req.body.active && cfg.fields.udpgwPort && cfg.fields.udpgwPort > 0) {
        res.status(422).json({
          error: 'Activation refusée : UDPGW non supporté côté client Android.',
        });
        return;
      }
      cfg.active = req.body.active;
    }

    cfg.updatedAt = new Date().toISOString();
    appendAuditLog({
      ...actorMeta(req),
      action: 'ssh_config.updated',
      targetType: 'ssh_config',
      targetId: cfg.id,
      summary: `Modification config SSH ${cfg.name}`,
    });
    res.json({ config: sanitizeSshConfigForResponse(cfg) });
  });

  app.post('/api/admin/ssh-configs/:id/duplicate', requireAuth(['owner']), (req: AuthedRequest, res) => {
    const db = getDb();
    const src = db.sshConfigs.find((c) => c.id === req.params.id);
    if (!src) {
      res.status(404).json({ error: 'Configuration SSH introuvable.' });
      return;
    }
    const nowIso = new Date().toISOString();
    const copy: StoredSshConfig = {
      ...src,
      id: generateSecureSecret('sshcfg', 6),
      name: `${src.name} (Copie)`,
      active: false,
      fields: {
        ...src.fields,
        authMethods: [...src.fields.authMethods],
        dnsServers: [...src.fields.dnsServers],
      },
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    db.sshConfigs.unshift(copy);
    appendAuditLog({
      ...actorMeta(req),
      action: 'ssh_config.duplicated',
      targetType: 'ssh_config',
      targetId: copy.id,
      summary: `Duplication de ${src.name} vers ${copy.name}`,
    });
    res.status(201).json({ config: sanitizeSshConfigForResponse(copy) });
  });

  app.post('/api/admin/ssh-configs/:id/toggle', requireAuth(['owner']), (req: AuthedRequest, res) => {
    const db = getDb();
    const cfg = db.sshConfigs.find((c) => c.id === req.params.id);
    if (!cfg) {
      res.status(404).json({ error: 'Configuration SSH introuvable.' });
      return;
    }
    const nextActive = typeof req.body?.active === 'boolean' ? req.body.active : !cfg.active;
    if (nextActive && !hasValidHostFingerprint(cfg)) {
      res.status(422).json({
        error: 'Activation refusée : sonde empreinte SHA-256 ou MD5 requise.',
      });
      return;
    }
    if (nextActive && cfg.fields.udpgwPort && cfg.fields.udpgwPort > 0) {
      res.status(422).json({
        error: 'Activation refusée : UDPGW (udpgwPort) non encore pris en charge côté Android.',
      });
      return;
    }
    cfg.active = nextActive;
    cfg.updatedAt = new Date().toISOString();
    appendAuditLog({
      ...actorMeta(req),
      action: 'ssh_config.toggled',
      targetType: 'ssh_config',
      targetId: cfg.id,
      summary: `${cfg.name} ${cfg.active ? 'activée' : 'désactivée'}`,
    });
    res.json({ config: sanitizeSshConfigForResponse(cfg) });
  });

  app.post(
    '/api/admin/ssh-configs/:id/probe-fingerprint',
    requireAuth(['owner', 'support']),
    async (req: AuthedRequest, res) => {
      const rl = probeLimiter.check(`probe:${req.actorUserId || req.ip || 'local'}`);
      if (!rl.allowed) {
        res.setHeader('Retry-After', String(rl.retryAfterSeconds));
        res.status(429).json({ error: 'Trop de sondages SSH. Réessayez dans une minute.' });
        return;
      }

      const db = getDb();
      const cfg = db.sshConfigs.find((c) => c.id === req.params.id);
      if (!cfg) {
        res.status(404).json({ error: 'Configuration SSH introuvable.' });
        return;
      }

      const report = await probeSshHostFingerprint({
        host: cfg.fields.host,
        port: cfg.fields.port,
        transport: cfg.transport,
        proxyHost: cfg.fields.proxyHost,
        proxyPort: cfg.fields.proxyPort,
      });

      cfg.lastProbedAt = report.checkedAt;
      cfg.lastProbeDiagnostic = report.diagnostic;
      if (report.sha256Fingerprint || report.md5Fingerprint) {
        cfg.fields.hostKeyFingerprintSha256 = report.sha256Fingerprint;
        cfg.fields.hostKeyFingerprintMd5 = report.md5Fingerprint;
        cfg.fields.fingerprintVerified = true;
        cfg.lastProbeStatus = 'verified';
      } else {
        cfg.lastProbeStatus = report.reachable ? 'reachable_unverified' : 'unreachable';
      }
      cfg.updatedAt = new Date().toISOString();

      appendAuditLog({
        ...actorMeta(req),
        action: 'ssh_config.probed',
        targetType: 'ssh_config',
        targetId: cfg.id,
        summary: `Sondage SSH ${cfg.fields.host}:${cfg.fields.port} → ${cfg.lastProbeStatus}`,
      });
      res.json({ config: sanitizeSshConfigForResponse(cfg), report });
    }
  );

  app.delete('/api/admin/ssh-configs/:id', requireAuth(['owner']), (req: AuthedRequest, res) => {
    const db = getDb();
    const idx = db.sshConfigs.findIndex((c) => c.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Configuration SSH introuvable.' });
      return;
    }
    const targetId = db.sshConfigs[idx].id;
    const assignedCount = db.codes.filter((c) => c.sshConfigId === targetId && c.status !== 'revoked').length;
    const connectedCount = db.sessions.filter((s) => s.sshConfigId === targetId && s.status === 'connected').length;
    if (assignedCount > 0 || connectedCount > 0) {
      res.status(409).json({
        error: `Suppression bloquée : ${assignedCount} code(s) et ${connectedCount} session(s) utilisent cette configuration. Désactivez-la plutôt.`,
      });
      return;
    }
    const [removed] = db.sshConfigs.splice(idx, 1);
    appendAuditLog({
      ...actorMeta(req),
      action: 'ssh_config.deleted',
      targetType: 'ssh_config',
      targetId: removed.id,
      summary: `Suppression config SSH ${removed.name}`,
    });
    res.json({ deleted: true });
  });

  // =========================================================================
  // 4. Overview, Nodes, Profiles, Plans, Codes & Sessions (RBAC-aware)
  // =========================================================================
  app.get('/api/admin/overview', requireAuth(), (req: AuthedRequest, res) => {
    const db = getDb();
    const now = Date.now();
    const role = req.effectiveRole!;

    if (role === 'reseller') {
      const myCodes = db.codes.filter((c) => c.ownerUserId === req.actorUserId);
      const myCodeIds = new Set(myCodes.map((c) => c.id));
      const myUser = db.users.find((u) => u.id === req.actorUserId);
      const activeCodes = myCodes.filter((c) => computeCodeHealth(c, now).isUsable).length;
      const connectedSessions = db.sessions.filter(
        (s) => s.status === 'connected' && myCodeIds.has(s.codeId)
      ).length;
      const totalTrafficBytes = myCodes.reduce((sum, c) => sum + c.bytesUp + c.bytesDown, 0);

      res.json({
        onlineNodes: db.nodes.filter((n) => n.status === 'online').length,
        totalNodes: db.nodes.length,
        activeCodes,
        totalCodes: myCodes.length,
        connectedSessions,
        totalCapacity: 0,
        totalTrafficBytes,
        partnerRequests24h: 0,
        resellerCreditBalanceXaf: myUser?.creditBalanceXaf ?? 0,
      });
      return;
    }

    const onlineNodes = db.nodes.filter((n) => n.status === 'online').length;
    const totalCapacity = db.nodes.reduce((sum, n) => sum + n.maxSessions, 0);
    const activeCodes = db.codes.filter((c) => computeCodeHealth(c, now).isUsable).length;
    const connectedSessions = db.sessions.filter((s) => s.status === 'connected').length;
    const totalTrafficBytes = db.codes.reduce((sum, c) => sum + c.bytesUp + c.bytesDown, 0);
    const partnerRequests24h = db.partners.reduce((sum, p) => sum + p.requestsCount, 0);
    const verifiedSshConfigs = db.sshConfigs.filter(
      (c) => c.active && hasValidHostFingerprint(c)
    ).length;

    res.json({
      onlineNodes,
      totalNodes: db.nodes.length,
      activeCodes,
      totalCodes: db.codes.length,
      connectedSessions,
      totalCapacity,
      totalTrafficBytes,
      partnerRequests24h,
      verifiedSshConfigs,
    });
  });

  // --- VPS Nodes ---
  app.get('/api/admin/nodes', requireAuth(['owner', 'support']), (_req, res) => {
    res.json({ nodes: getDb().nodes });
  });

  app.post('/api/admin/nodes', requireAuth(['owner']), (req: AuthedRequest, res) => {
    const db = getDb();
    const name = String(req.body?.name || '').trim();
    const country = String(req.body?.country || '').trim();
    const city = String(req.body?.city || '').trim();
    const host = String(req.body?.host || '').trim();
    const ipAddress = String(req.body?.ipAddress || '').trim();
    const sniDomain = String(req.body?.sniDomain || host).trim();
    const maxSessions = Math.max(10, Number(req.body?.maxSessions || 500));

    if (!name || !host || !ipAddress) {
      res.status(400).json({ error: 'Nom, domaine hôte et adresse IP requis.' });
      return;
    }

    const node: VpsNode = {
      id: generateSecureSecret('node', 6),
      name,
      country: country || 'International',
      city: city || 'Edge',
      host,
      ipAddress,
      sniDomain,
      httpPort: Number(req.body?.httpPort || 80),
      tlsPort: Number(req.body?.tlsPort || 443),
      sshPort: Number(req.body?.sshPort || 22),
      udpgwPort: Number(req.body?.udpgwPort || 7300),
      agentPort: Number(req.body?.agentPort || 8443),
      agentSecret: generateSecureSecret('ags', 16),
      maxSessions,
      activeSessions: 0,
      cpuPercent: 6,
      ramPercent: 18,
      proxy80Active: true,
      proxy443Active: true,
      status: 'online',
      latencyMs: 38,
      lastHeartbeatAt: new Date().toISOString(),
      createdAt: new Date().toISOString(),
    };
    db.nodes.unshift(node);
    appendAuditLog({
      ...actorMeta(req),
      action: 'node.created',
      targetType: 'node',
      targetId: node.id,
      summary: `Ajout nœud VPS externe ${node.name} (${node.host})`,
    });
    res.status(201).json({ node });
  });

  app.patch('/api/admin/nodes/:id', requireAuth(['owner']), (req: AuthedRequest, res) => {
    const db = getDb();
    const node = db.nodes.find((n) => n.id === req.params.id);
    if (!node) {
      res.status(404).json({ error: 'Nœud VPS introuvable.' });
      return;
    }
    if (typeof req.body?.name === 'string' && req.body.name.trim()) node.name = req.body.name.trim();
    if (typeof req.body?.country === 'string' && req.body.country.trim()) node.country = req.body.country.trim();
    if (typeof req.body?.city === 'string' && req.body.city.trim()) node.city = req.body.city.trim();
    if (typeof req.body?.host === 'string' && req.body.host.trim()) node.host = req.body.host.trim();
    if (typeof req.body?.ipAddress === 'string' && req.body.ipAddress.trim()) node.ipAddress = req.body.ipAddress.trim();
    if (typeof req.body?.sniDomain === 'string' && req.body.sniDomain.trim()) node.sniDomain = req.body.sniDomain.trim();
    if (req.body?.httpPort !== undefined) node.httpPort = Math.max(1, Number(req.body.httpPort));
    if (req.body?.tlsPort !== undefined) node.tlsPort = Math.max(1, Number(req.body.tlsPort));
    if (req.body?.maxSessions !== undefined) node.maxSessions = Math.max(10, Number(req.body.maxSessions));
    appendAuditLog({
      ...actorMeta(req),
      action: 'node.updated',
      targetType: 'node',
      targetId: node.id,
      summary: `Modification nœud ${node.name}`,
    });
    res.json({ node });
  });

  app.post('/api/admin/nodes/:id/probe', requireAuth(['owner', 'support']), async (req: AuthedRequest, res) => {
    const rl = probeLimiter.check(`probe:${req.actorUserId || req.ip || 'local'}`);
    if (!rl.allowed) {
      res.setHeader('Retry-After', String(rl.retryAfterSeconds));
      res.status(429).json({ error: 'Trop de sondages réseau. Réessayez dans une minute.' });
      return;
    }

    const db = getDb();
    const node = db.nodes.find((n) => n.id === req.params.id);
    if (!node) {
      res.status(404).json({ error: 'Nœud VPS introuvable.' });
      return;
    }
    const [report, sshReport] = await Promise.all([
      probeVpsNode({
        id: node.id,
        host: node.host,
        ipAddress: node.ipAddress,
        sniDomain: node.sniDomain,
        httpPort: node.httpPort,
        tlsPort: node.tlsPort,
      }),
      probeSshHostFingerprint({
        host: node.ipAddress || node.host,
        port: node.sshPort || 22,
      }),
    ]);

    node.lastHeartbeatAt = report.checkedAt;
    node.proxy80Active = report.tcp80Ok;
    node.proxy443Active = report.tls443Ok;
    node.status = report.status;
    if (report.latencyMs > 0) {
      node.latencyMs = report.latencyMs;
    }
    if (sshReport.sha256Fingerprint || sshReport.md5Fingerprint) {
      node.sshFingerprintSha256 = sshReport.sha256Fingerprint;
      node.sshFingerprintMd5 = sshReport.md5Fingerprint;
    }
    saveDb();
    if (report.status === 'offline' && db.settings.telegramAlertOnNodeDown) {
      void sendTelegramAlert(`KLYO VPN Alerte : Nœud ${node.name} (${node.host}) hors ligne.`);
    }
    res.json({ node, report, sshReport });
  });

  app.delete('/api/admin/nodes/:id', requireAuth(['owner']), (req: AuthedRequest, res) => {
    const db = getDb();
    const idx = db.nodes.findIndex((n) => n.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Nœud VPS introuvable.' });
      return;
    }
    const [removed] = db.nodes.splice(idx, 1);
    appendAuditLog({
      ...actorMeta(req),
      action: 'node.deleted',
      targetType: 'node',
      targetId: removed.id,
      summary: `Suppression nœud ${removed.name}`,
    });
    res.json({ deleted: true });
  });

  app.get('/api/admin/nodes/:id/install-script', requireAuth(['owner']), (req, res) => {
    const db = getDb();
    const node = db.nodes.find((n) => n.id === req.params.id);
    if (!node) {
      res.status(404).json({ error: 'Nœud VPS introuvable.' });
      return;
    }
    const baseUrl =
      db.settings.publicApiUrl ||
      process.env.APP_URL?.trim() ||
      `${req.protocol}://${req.get('host') || 'localhost:3000'}`;
    res.json({
      nodeId: node.id,
      nodeName: node.name,
      script: generateVpsInstallScript(node, baseUrl),
    });
  });

  // --- Tunnel Profiles (Payloads) ---
  app.get('/api/admin/profiles', requireAuth(['owner', 'support']), (_req, res) => {
    res.json({ profiles: getDb().profiles });
  });

  app.post('/api/admin/profiles', requireAuth(['owner']), (req: AuthedRequest, res) => {
    const db = getDb();
    const name = String(req.body?.name || '').trim();
    const operator = String(req.body?.operator || '').trim();
    const mode = req.body?.mode === 'ws_http' ? 'ws_http' : 'ws_tls';
    const sniHost = String(req.body?.sniHost || '').trim();
    const payloadTemplate = String(req.body?.payloadTemplate || '').trim();
    const nodeId = req.body?.nodeId ? String(req.body.nodeId) : null;

    if (!name || !operator || !sniHost || !payloadTemplate) {
      res.status(400).json({ error: 'Tous les champs du profil payload sont requis.' });
      return;
    }
    const check = validatePayloadTemplate(payloadTemplate);
    if (!check.valid) {
      res.status(400).json({ error: check.errors[0] || 'Payload HTTP invalide.' });
      return;
    }

    const profile: TunnelProfile = {
      id: generateSecureSecret('prof', 6),
      name,
      operator,
      mode,
      nodeId,
      sniHost,
      targetPort: mode === 'ws_http' ? 80 : 443,
      payloadTemplate,
      active: true,
      priority: db.profiles.length + 1,
      createdAt: new Date().toISOString(),
    };
    db.profiles.unshift(profile);
    appendAuditLog({
      ...actorMeta(req),
      action: 'profile.created',
      targetType: 'profile',
      targetId: profile.id,
      summary: `Création profil payload ${profile.name}`,
    });
    res.status(201).json({ profile });
  });

  app.patch('/api/admin/profiles/:id', requireAuth(['owner']), (req: AuthedRequest, res) => {
    const db = getDb();
    const profile = db.profiles.find((p) => p.id === req.params.id);
    if (!profile) {
      res.status(404).json({ error: 'Profil introuvable.' });
      return;
    }
    if (typeof req.body?.name === 'string' && req.body.name.trim()) {
      profile.name = req.body.name.trim();
    }
    if (typeof req.body?.operator === 'string' && req.body.operator.trim()) {
      profile.operator = req.body.operator.trim();
    }
    if (req.body?.mode === 'ws_http' || req.body?.mode === 'ws_tls') {
      profile.mode = req.body.mode;
      profile.targetPort = req.body.mode === 'ws_http' ? 80 : 443;
    }
    if (req.body?.nodeId !== undefined) {
      profile.nodeId = req.body.nodeId ? String(req.body.nodeId) : null;
    }
    if (typeof req.body?.active === 'boolean') profile.active = req.body.active;
    if (typeof req.body?.payloadTemplate === 'string') {
      const check = validatePayloadTemplate(req.body.payloadTemplate);
      if (!check.valid) {
        res.status(400).json({ error: check.errors[0] });
        return;
      }
      profile.payloadTemplate = req.body.payloadTemplate;
    }
    if (typeof req.body?.sniHost === 'string' && req.body.sniHost.trim()) {
      profile.sniHost = req.body.sniHost.trim();
    }
    saveDb();
    res.json({ profile });
  });

  app.delete('/api/admin/profiles/:id', requireAuth(['owner']), (req: AuthedRequest, res) => {
    const db = getDb();
    const idx = db.profiles.findIndex((p) => p.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Profil introuvable.' });
      return;
    }
    const [removed] = db.profiles.splice(idx, 1);
    appendAuditLog({
      ...actorMeta(req),
      action: 'profile.deleted',
      targetType: 'profile',
      targetId: removed.id,
      summary: `Suppression profil payload ${removed.name}`,
    });
    res.json({ deleted: true });
  });

  // --- Plans & Codes ---
  app.get('/api/admin/plans', requireAuth(), (_req, res) => {
    res.json({ plans: getDb().plans });
  });

  app.post('/api/admin/plans', requireAuth(['owner']), (req: AuthedRequest, res) => {
    const db = getDb();
    const name = String(req.body?.name || '').trim();
    const audience = String(req.body?.audience || '').trim();
    const durationHours = Math.max(1, Number(req.body?.durationHours || 24));
    const quotaGb = Math.max(0, Number(req.body?.quotaGb || 0));
    const maxDevices = Math.max(1, Number(req.body?.maxDevices || 1));
    const retailPriceXaf = Math.max(0, Number(req.body?.retailPriceXaf || 500));
    const wholesalePriceXaf = Math.max(0, Number(req.body?.wholesalePriceXaf || 300));

    if (!name) {
      res.status(400).json({ error: 'Nom du forfait requis.' });
      return;
    }

    const plan: VpnPlan = {
      id: generateSecureSecret('plan', 6),
      name,
      audience: audience || 'Accès mobile Android',
      durationHours,
      quotaBytes: quotaGb > 0 ? quotaGb * 1024 ** 3 : 0,
      maxDevices,
      wholesalePriceXaf,
      retailPriceXaf,
      active: true,
      createdAt: new Date().toISOString(),
    };
    db.plans.push(plan);
    appendAuditLog({
      ...actorMeta(req),
      action: 'plan.created',
      targetType: 'plan',
      targetId: plan.id,
      summary: `Création forfait ${plan.name} (${plan.retailPriceXaf} XAF)`,
    });
    res.status(201).json({ plan });
  });

  app.patch('/api/admin/plans/:id', requireAuth(['owner']), (req: AuthedRequest, res) => {
    const db = getDb();
    const plan = db.plans.find((p) => p.id === req.params.id);
    if (!plan) {
      res.status(404).json({ error: 'Forfait introuvable.' });
      return;
    }
    if (typeof req.body?.name === 'string' && req.body.name.trim()) plan.name = req.body.name.trim();
    if (typeof req.body?.audience === 'string') plan.audience = req.body.audience.trim();
    if (req.body?.durationHours !== undefined) plan.durationHours = Math.max(1, Number(req.body.durationHours));
    if (req.body?.quotaGb !== undefined) {
      const gb = Math.max(0, Number(req.body.quotaGb));
      plan.quotaBytes = gb > 0 ? gb * 1024 ** 3 : 0;
    }
    if (req.body?.maxDevices !== undefined) plan.maxDevices = Math.max(1, Number(req.body.maxDevices));
    if (req.body?.wholesalePriceXaf !== undefined) plan.wholesalePriceXaf = Math.max(0, Number(req.body.wholesalePriceXaf));
    if (req.body?.retailPriceXaf !== undefined) plan.retailPriceXaf = Math.max(0, Number(req.body.retailPriceXaf));
    if (typeof req.body?.active === 'boolean') plan.active = req.body.active;
    appendAuditLog({
      ...actorMeta(req),
      action: 'plan.updated',
      targetType: 'plan',
      targetId: plan.id,
      summary: `Modification forfait ${plan.name} (gros=${plan.wholesalePriceXaf} XAF, public=${plan.retailPriceXaf} XAF)`,
    });
    res.json({ plan });
  });

  app.get('/api/admin/codes', requireAuth(), (req: AuthedRequest, res) => {
    const db = getDb();
    const now = Date.now();
    const sourceList =
      req.effectiveRole === 'reseller'
        ? db.codes.filter((c) => c.ownerUserId === req.actorUserId)
        : db.codes;

    const codes = sourceList.map((c) => {
      const health = computeCodeHealth(c, now);
      const boundDevices = db.deviceBindings.filter((b) => b.codeId === c.id);
      return {
        ...c,
        effectiveStatus: health.effectiveStatus,
        remainingBytes: health.remainingBytes,
        remainingSeconds: health.remainingSeconds,
        boundDevicesCount: boundDevices.length,
        boundDevices,
      };
    });
    res.json({ codes });
  });

  app.post('/api/admin/codes', requireAuth(), (req: AuthedRequest, res) => {
    const db = getDb();
    const planId = String(req.body?.planId || '');
    const quantity = Math.min(50, Math.max(1, Number(req.body?.quantity || 1)));
    const sshConfigId = req.body?.sshConfigId ? String(req.body.sshConfigId) : null;
    const plan = db.plans.find((p) => p.id === planId);
    if (!plan) {
      res.status(404).json({ error: 'Forfait introuvable.' });
      return;
    }

    if (req.effectiveRole === 'support') {
      res.status(403).json({ error: 'Le rôle support ne peut pas émettre de nouveaux codes.' });
      return;
    }

    let resellerCreditBalanceXaf: number | undefined;
    if (req.effectiveRole === 'reseller') {
      const user = db.users.find((u) => u.id === req.actorUserId);
      if (!user) {
        res.status(404).json({ error: 'Compte revendeur introuvable.' });
        return;
      }
      const totalCost = plan.wholesalePriceXaf * quantity;
      if (user.creditBalanceXaf < totalCost) {
        res.status(402).json({
          error: `Crédits insuffisants (${user.creditBalanceXaf} XAF disponibles, ${totalCost} XAF requis).`,
        });
        return;
      }
      user.creditBalanceXaf -= totalCost;
      resellerCreditBalanceXaf = user.creditBalanceXaf;
    }

    const created: VpnCode[] = [];
    for (let i = 0; i < quantity; i++) {
      const code = createVpnCodeForPlan(
        plan,
        req.effectiveRole === 'reseller' ? 'reseller' : 'admin',
        {
          ownerUserId: req.actorUserId,
          ownerUsername: req.actorUsername,
          sshConfigId,
        }
      );
      db.codes.unshift(code);
      created.push(code);
    }

    appendAuditLog({
      ...actorMeta(req),
      action: req.effectiveRole === 'reseller' ? 'reseller.codes_generated' : 'codes.generated',
      targetType: 'plan',
      targetId: plan.id,
      summary: `${quantity} code(s) généré(s) pour ${plan.name} (${created[0]?.code})`,
    });

    if (db.settings.telegramAlertOnCodeCreate) {
      void sendTelegramAlert(
        `KLYO VPN : ${quantity} code(s) généré(s) par ${req.actorUsername} (${plan.name})`
      );
    }

    res.status(201).json({ created, resellerCreditBalanceXaf });
  });

  function ensureCodeOwnershipOrStaff(req: AuthedRequest, code: VpnCode): boolean {
    if (req.effectiveRole === 'reseller') {
      return code.ownerUserId === req.actorUserId;
    }
    return true;
  }

  app.post('/api/admin/codes/:id/topup', requireAuth(['owner', 'support']), (req: AuthedRequest, res) => {
    const db = getDb();
    const code = db.codes.find((c) => c.id === req.params.id);
    if (!code) {
      res.status(404).json({ error: 'Code VPN introuvable.' });
      return;
    }
    const extraHours = Math.max(0, Number(req.body?.extraHours ?? 168));
    const extraGb = Math.max(0, Number(req.body?.extraGb ?? 0));

    if (extraHours > 0) {
      code.durationHours += extraHours;
      if (code.expiresAt) {
        const baseMs = Math.max(Date.now(), new Date(code.expiresAt).getTime());
        code.expiresAt = new Date(baseMs + extraHours * 3600_000).toISOString();
      }
    }
    if (extraGb > 0 && code.quotaBytes > 0) {
      code.quotaBytes += extraGb * 1024 ** 3;
    }
    if (code.status === 'expired' || code.status === 'exhausted') {
      code.status = 'active';
    }
    appendAuditLog({
      ...actorMeta(req),
      action: 'code.topped_up',
      targetType: 'code',
      targetId: code.id,
      summary: `Prolongation ${code.code} (+${extraHours}h, +${extraGb} Go)`,
    });
    res.json({ code });
  });

  app.post('/api/admin/codes/:id/revoke', requireAuth(), (req: AuthedRequest, res) => {
    const db = getDb();
    const code = db.codes.find((c) => c.id === req.params.id);
    if (!code) {
      res.status(404).json({ error: 'Code VPN introuvable.' });
      return;
    }
    if (!ensureCodeOwnershipOrStaff(req, code)) {
      res.status(403).json({ error: 'Ce code appartient à un autre propriétaire.' });
      return;
    }
    code.status = 'revoked';
    queueRevokeUsername(code.sshUsername);
    for (const sess of db.sessions) {
      if (sess.codeId === code.id && sess.status === 'connected') {
        sess.status = 'disconnected';
        sess.closeReason = 'code_revoked';
        sess.disconnectedAt = new Date().toISOString();
      }
    }
    appendAuditLog({
      ...actorMeta(req),
      action: 'code.revoked',
      targetType: 'code',
      targetId: code.id,
      summary: `Révocation du code ${code.code}`,
    });
    res.json({ code });
  });

  app.post('/api/admin/codes/:id/reactivate', requireAuth(['owner', 'support']), (req: AuthedRequest, res) => {
    const db = getDb();
    const code = db.codes.find((c) => c.id === req.params.id);
    if (!code) {
      res.status(404).json({ error: 'Code VPN introuvable.' });
      return;
    }
    code.status = code.activatedAt ? 'active' : 'unused';
    db.pendingRevokeUsernames = db.pendingRevokeUsernames.filter((u) => u !== code.sshUsername);
    appendAuditLog({
      ...actorMeta(req),
      action: 'code.reactivated',
      targetType: 'code',
      targetId: code.id,
      summary: `Réactivation du code ${code.code}`,
    });
    res.json({ code });
  });

  app.delete('/api/admin/codes/:codeId/devices/:bindingId', requireAuth(), (req: AuthedRequest, res) => {
    const db = getDb();
    const code = db.codes.find((c) => c.id === req.params.codeId);
    if (!code) {
      res.status(404).json({ error: 'Code VPN introuvable.' });
      return;
    }
    if (!ensureCodeOwnershipOrStaff(req, code)) {
      res.status(403).json({ error: 'Ce code appartient à un autre propriétaire.' });
      return;
    }
    const idx = db.deviceBindings.findIndex(
      (b) => b.codeId === req.params.codeId && b.id === req.params.bindingId
    );
    if (idx === -1) {
      res.status(404).json({ error: 'Appareil lié introuvable.' });
      return;
    }
    const [removed] = db.deviceBindings.splice(idx, 1);
    for (const sess of db.sessions) {
      if (
        sess.codeId === removed.codeId &&
        sess.deviceFingerprintHash === removed.deviceFingerprintHash &&
        sess.status === 'connected'
      ) {
        sess.status = 'disconnected';
        sess.closeReason = 'device_unbound';
        sess.disconnectedAt = new Date().toISOString();
      }
    }
    appendAuditLog({
      ...actorMeta(req),
      action: 'device.unbound',
      targetType: 'code',
      targetId: code.id,
      summary: `Dissociation appareil ${removed.deviceModel} sur ${code.code}`,
    });
    res.json({ deleted: true });
  });

  app.delete('/api/admin/codes/:id', requireAuth(['owner']), (req: AuthedRequest, res) => {
    const db = getDb();
    const idx = db.codes.findIndex((c) => c.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Code VPN introuvable.' });
      return;
    }
    const [removed] = db.codes.splice(idx, 1);
    queueRevokeUsername(removed.sshUsername);
    db.deviceBindings = db.deviceBindings.filter((b) => b.codeId !== removed.id);
    db.sessions = db.sessions.filter((s) => s.codeId !== removed.id);
    appendAuditLog({
      ...actorMeta(req),
      action: 'code.deleted',
      targetType: 'code',
      targetId: removed.id,
      summary: `Suppression code ${removed.code}`,
    });
    res.json({ deleted: true });
  });

  // --- Sessions ---
  app.get('/api/admin/sessions', requireAuth(), (req: AuthedRequest, res) => {
    const db = getDb();
    if (req.effectiveRole === 'reseller') {
      const myCodeIds = new Set(
        db.codes.filter((c) => c.ownerUserId === req.actorUserId).map((c) => c.id)
      );
      res.json({ sessions: db.sessions.filter((s) => myCodeIds.has(s.codeId)) });
      return;
    }
    res.json({ sessions: db.sessions });
  });

  app.post('/api/admin/sessions/:id/disconnect', requireAuth(), (req: AuthedRequest, res) => {
    const db = getDb();
    const session = db.sessions.find((s) => s.id === req.params.id);
    if (!session) {
      res.status(404).json({ error: 'Session introuvable.' });
      return;
    }
    const code = db.codes.find((c) => c.id === session.codeId);
    if (req.effectiveRole === 'reseller' && code?.ownerUserId !== req.actorUserId) {
      res.status(403).json({ error: 'Session hors de votre périmètre revendeur.' });
      return;
    }

    session.status = 'disconnected';
    session.closeReason = 'admin_disconnect';
    session.disconnectedAt = new Date().toISOString();
    const node = db.nodes.find((n) => n.id === session.nodeId);
    if (node && node.activeSessions > 0) {
      node.activeSessions -= 1;
    }
    if (code) {
      queueRevokeUsername(code.sshUsername);
    }
    appendAuditLog({
      ...actorMeta(req),
      action: 'session.disconnected',
      targetType: 'session',
      targetId: session.id,
      summary: `Coupure manuelle session ${session.code}`,
    });
    res.json({ session });
  });

  // --- Partners & Wallet Transactions & Webhooks (Owner only) ---
  app.get('/api/admin/partners', requireAuth(['owner']), (_req, res) => {
    const db = getDb();
    res.json({
      partners: db.partners.map(sanitizePartnerForResponse),
      webhookLogs: db.webhookLogs,
      transactions: db.partnerTransactions,
    });
  });

  app.post('/api/admin/partners', requireAuth(['owner']), (req: AuthedRequest, res) => {
    const db = getDb();
    const name = String(req.body?.name || '').trim();
    const webhookUrl = String(req.body?.webhookUrl || '').trim();
    const mode = req.body?.mode === 'direct' ? 'direct' : 'wallet';
    const walletBalanceXaf = Math.max(0, Number(req.body?.walletBalanceXaf ?? 50_000));

    if (!name) {
      res.status(400).json({ error: 'Nom de la boutique partenaire requis.' });
      return;
    }
    if (webhookUrl) {
      const check = validateSafeWebhookUrl(webhookUrl);
      if (!check.ok) {
        res.status(400).json({ error: check.error });
        return;
      }
    }

    const rawApiKey = generateSecureSecret('klyo_pk', 18);
    const rawWebhookSecret = generateSecureSecret('whsec', 16);

    const record: StoredPartnerRecord = {
      id: generateSecureSecret('partner', 6),
      name,
      keyPrefix: rawApiKey.slice(0, 12),
      apiKeyMasked: `${rawApiKey.slice(0, 12)}••••••••••••`,
      apiKeyHash: sha256Hex(rawApiKey),
      webhookUrl,
      webhookSecret: rawWebhookSecret,
      webhookSecretMasked: `${rawWebhookSecret.slice(0, 10)}••••••••`,
      mode,
      walletBalanceXaf,
      requestsCount: 0,
      active: true,
      createdAt: new Date().toISOString(),
    };
    db.partners.unshift(record);
    if (walletBalanceXaf > 0) {
      recordPartnerTransaction({
        id: generateSecureSecret('ptx', 6),
        partnerId: record.id,
        partnerName: record.name,
        type: 'credit',
        amountXaf: walletBalanceXaf,
        balanceAfterXaf: walletBalanceXaf,
        reference: 'INIT-DEPOT',
        note: 'Solde initial à la création du partenaire',
        createdAt: new Date().toISOString(),
      });
    } else {
      saveDb();
    }
    appendAuditLog({
      ...actorMeta(req),
      action: 'partner.created',
      targetType: 'partner',
      targetId: record.id,
      summary: `Création partenaire ${record.name}`,
    });

    res.status(201).json({
      partner: sanitizePartnerForResponse(record),
      plaintextCredentials: {
        apiKey: rawApiKey,
        webhookSecret: rawWebhookSecret,
      },
    });
  });

  app.patch('/api/admin/partners/:id', requireAuth(['owner']), (req: AuthedRequest, res) => {
    const db = getDb();
    const partner = db.partners.find((p) => p.id === req.params.id);
    if (!partner) {
      res.status(404).json({ error: 'Partenaire introuvable.' });
      return;
    }
    if (typeof req.body?.name === 'string' && req.body.name.trim()) {
      partner.name = req.body.name.trim();
    }
    if (typeof req.body?.webhookUrl === 'string') {
      const trimmed = req.body.webhookUrl.trim();
      if (trimmed) {
        const check = validateSafeWebhookUrl(trimmed);
        if (!check.ok) {
          res.status(400).json({ error: check.error });
          return;
        }
      }
      partner.webhookUrl = trimmed;
    }
    if (req.body?.mode === 'direct' || req.body?.mode === 'wallet') {
      partner.mode = req.body.mode;
    }
    if (typeof req.body?.active === 'boolean') {
      partner.active = req.body.active;
    }

    let rotatedKey: string | undefined;
    if (req.body?.rotateKey === true) {
      rotatedKey = generateSecureSecret('klyo_pk', 18);
      partner.keyPrefix = rotatedKey.slice(0, 12);
      partner.apiKeyMasked = `${rotatedKey.slice(0, 12)}••••••••••••`;
      partner.apiKeyHash = sha256Hex(rotatedKey);
    }

    appendAuditLog({
      ...actorMeta(req),
      action: 'partner.updated',
      targetType: 'partner',
      targetId: partner.id,
      summary: `Mise à jour partenaire ${partner.name}${rotatedKey ? ' (rotation clé)' : ''}`,
    });
    res.json({
      partner: sanitizePartnerForResponse(partner),
      rotatedApiKey: rotatedKey,
    });
  });

  app.post('/api/admin/partners/:id/topup', requireAuth(['owner']), (req: AuthedRequest, res) => {
    const db = getDb();
    const partner = db.partners.find((p) => p.id === req.params.id);
    if (!partner) {
      res.status(404).json({ error: 'Partenaire introuvable.' });
      return;
    }
    const amountXaf = Math.max(100, Number(req.body?.amountXaf || 0));
    const note = String(req.body?.note || 'Recharge wallet administrateur').trim().slice(0, 120);

    partner.walletBalanceXaf += amountXaf;
    recordPartnerTransaction({
      id: generateSecureSecret('ptx', 6),
      partnerId: partner.id,
      partnerName: partner.name,
      type: 'credit',
      amountXaf,
      balanceAfterXaf: partner.walletBalanceXaf,
      reference: generateSecureSecret('topup', 4).toUpperCase(),
      note,
      createdAt: new Date().toISOString(),
    });
    appendAuditLog({
      ...actorMeta(req),
      action: 'partner.wallet_topup',
      targetType: 'partner',
      targetId: partner.id,
      summary: `Crédit wallet ${partner.name} (+${amountXaf} XAF)`,
    });

    res.json({ partner: sanitizePartnerForResponse(partner) });
  });

  app.delete('/api/admin/partners/:id', requireAuth(['owner']), (req: AuthedRequest, res) => {
    const db = getDb();
    const idx = db.partners.findIndex((p) => p.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Partenaire introuvable.' });
      return;
    }
    const [removed] = db.partners.splice(idx, 1);
    appendAuditLog({
      ...actorMeta(req),
      action: 'partner.deleted',
      targetType: 'partner',
      targetId: removed.id,
      summary: `Suppression partenaire ${removed.name}`,
    });
    res.json({ deleted: true });
  });

  app.post('/api/admin/partners/:id/test-webhook', requireAuth(['owner']), async (req, res) => {
    const db = getDb();
    const partner = db.partners.find((p) => p.id === req.params.id);
    if (!partner) {
      res.status(404).json({ error: 'Partenaire introuvable.' });
      return;
    }
    const log = await dispatchPartnerWebhook(
      partner,
      'webhook.ping',
      { partnerId: partner.id, message: 'Test signature HMAC-SHA256 KLYO' },
      true
    );
    res.json({ log });
  });

  app.post('/api/admin/partners/:id/sandbox-order', requireAuth(['owner']), async (req: AuthedRequest, res) => {
    const db = getDb();
    const partner = db.partners.find((p) => p.id === req.params.id);
    if (!partner) {
      res.status(404).json({ error: 'Partenaire introuvable.' });
      return;
    }
    const planId = String(req.body?.planId || db.plans[0]?.id || '');
    const plan = db.plans.find((p) => p.id === planId);
    if (!plan) {
      res.status(404).json({ error: 'Forfait introuvable.' });
      return;
    }

    const orderId = generateSecureSecret('ord', 5);
    if (partner.mode === 'wallet') {
      if (partner.walletBalanceXaf < plan.wholesalePriceXaf) {
        res.status(402).json({ error: 'Solde wallet partenaire insuffisant.' });
        return;
      }
      partner.walletBalanceXaf -= plan.wholesalePriceXaf;
    }
    partner.requestsCount += 1;

    const code = createVpnCodeForPlan(plan, 'partner_api', { partnerOrderId: orderId });
    db.codes.unshift(code);

    if (partner.mode === 'wallet') {
      recordPartnerTransaction({
        id: generateSecureSecret('ptx', 6),
        partnerId: partner.id,
        partnerName: partner.name,
        type: 'debit',
        amountXaf: plan.wholesalePriceXaf,
        balanceAfterXaf: partner.walletBalanceXaf,
        reference: orderId,
        note: `Commande sandbox · ${plan.name} (${code.code})`,
        createdAt: new Date().toISOString(),
      });
    } else {
      saveDb();
    }

    const webhookLog = await dispatchPartnerWebhook(
      partner,
      'code.created',
      {
        orderId,
        code: code.code,
        planId: plan.id,
        planName: plan.name,
        durationHours: plan.durationHours,
      },
      true
    );
    appendAuditLog({
      ...actorMeta(req),
      action: 'partner.sandbox_order',
      targetType: 'code',
      targetId: code.id,
      summary: `Commande sandbox ${partner.name} · ${code.code}`,
    });

    res.status(201).json({
      orderId,
      mode: partner.mode,
      chargedXaf: partner.mode === 'wallet' ? plan.wholesalePriceXaf : 0,
      walletBalanceXaf: partner.walletBalanceXaf,
      code: {
        code: code.code,
        planName: code.planName,
        durationHours: code.durationHours,
        quotaBytes: code.quotaBytes,
        maxDevices: code.maxDevices,
        status: code.status,
      },
      webhookLog,
    });
  });

  // --- Settings, Telegram Alerts, SQLite Backup & Android ZIP Export ---
  app.get('/api/admin/settings', requireAuth(['owner']), (_req, res) => {
    const s = getDb().settings;
    res.json({
      settings: {
        publicApiUrl: s.publicApiUrl,
        telegramChatId: s.telegramChatId,
        telegramBotConfigured: Boolean(s.telegramBotTokenEncrypted),
        telegramAlertOnCodeCreate: s.telegramAlertOnCodeCreate,
        telegramAlertOnSecurity: s.telegramAlertOnSecurity,
        telegramAlertOnNodeDown: s.telegramAlertOnNodeDown,
      },
      encryptionKeyConfiguredFromEnv: isEncryptionKeyConfiguredFromEnv(),
    });
  });

  app.put('/api/admin/settings', requireAuth(['owner']), (req: AuthedRequest, res) => {
    const db = getDb();
    if (typeof req.body?.publicApiUrl === 'string' && req.body.publicApiUrl.trim()) {
      db.settings.publicApiUrl = req.body.publicApiUrl.trim().replace(/\/+$/, '');
    }
    if (typeof req.body?.telegramChatId === 'string') {
      db.settings.telegramChatId = req.body.telegramChatId.trim();
    }
    if (typeof req.body?.telegramBotToken === 'string' && req.body.telegramBotToken.trim()) {
      db.settings.telegramBotTokenEncrypted = encryptSecret(
        req.body.telegramBotToken.trim(),
        getMasterEncryptionSecret()
      );
      db.settings.telegramBotConfigured = true;
    }
    if (typeof req.body?.telegramAlertOnCodeCreate === 'boolean') {
      db.settings.telegramAlertOnCodeCreate = req.body.telegramAlertOnCodeCreate;
    }
    if (typeof req.body?.telegramAlertOnSecurity === 'boolean') {
      db.settings.telegramAlertOnSecurity = req.body.telegramAlertOnSecurity;
    }
    if (typeof req.body?.telegramAlertOnNodeDown === 'boolean') {
      db.settings.telegramAlertOnNodeDown = req.body.telegramAlertOnNodeDown;
    }

    appendAuditLog({
      ...actorMeta(req),
      action: 'settings.updated',
      targetType: 'settings',
      targetId: 'main',
      summary: `Mise à jour paramètres panel (${db.settings.publicApiUrl})`,
    });

    res.json({
      settings: {
        publicApiUrl: db.settings.publicApiUrl,
        telegramChatId: db.settings.telegramChatId,
        telegramBotConfigured: Boolean(db.settings.telegramBotTokenEncrypted),
        telegramAlertOnCodeCreate: db.settings.telegramAlertOnCodeCreate,
        telegramAlertOnSecurity: db.settings.telegramAlertOnSecurity,
        telegramAlertOnNodeDown: db.settings.telegramAlertOnNodeDown,
      },
    });
  });

  app.post('/api/admin/settings/test-telegram', requireAuth(['owner']), async (_req, res) => {
    const result = await sendTelegramAlert(
      'KLYO VPN Panel : Test de connectivité Telegram réussi.'
    );
    if (!result.sent) {
      res.status(400).json({ sent: false, error: result.reason });
      return;
    }
    res.json({ sent: true });
  });

  app.get('/api/admin/backup/sqlite', requireAuth(['owner']), (req: AuthedRequest, res) => {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const tmpBackupPath = path.join(os.tmpdir(), `klyo-backup-${stamp}-${Date.now()}.db`);
    try {
      createSqliteBackupFile(tmpBackupPath);
      appendAuditLog({
        ...actorMeta(req),
        action: 'backup.sqlite_downloaded',
        targetType: 'database',
        targetId: 'klyo-panel.db',
        summary: 'Export sauvegarde SQLite cohérente (VACUUM INTO)',
      });
      res.download(tmpBackupPath, `klyo-panel-${stamp}.db`, () => {
        if (fs.existsSync(tmpBackupPath)) {
          fs.rmSync(tmpBackupPath, { force: true });
        }
      });
    } catch (err) {
      if (fs.existsSync(tmpBackupPath)) {
        fs.rmSync(tmpBackupPath, { force: true });
      }
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Échec création sauvegarde SQLite.',
      });
    }
  });

  // --- Android App Policy & Source Kit & Export ZIP ---
  app.get('/api/admin/app-policy', requireAuth(['owner', 'support']), (_req, res) => {
    res.json({ policy: getDb().appPolicy });
  });

  app.put('/api/admin/app-policy', requireAuth(['owner']), (req: AuthedRequest, res) => {
    const db = getDb();
    if (typeof req.body?.minSupportedVersion === 'string') {
      db.appPolicy.minSupportedVersion = req.body.minSupportedVersion.trim();
    }
    if (typeof req.body?.latestVersion === 'string') {
      db.appPolicy.latestVersion = req.body.latestVersion.trim();
    }
    if (typeof req.body?.apkDownloadUrl === 'string') {
      db.appPolicy.apkDownloadUrl = req.body.apkDownloadUrl.trim();
    }
    if (typeof req.body?.forceUpdate === 'boolean') {
      db.appPolicy.forceUpdate = req.body.forceUpdate;
    }
    if (typeof req.body?.announcement === 'string') {
      db.appPolicy.announcement = req.body.announcement.trim();
    }
    appendAuditLog({
      ...actorMeta(req),
      action: 'app_policy.updated',
      targetType: 'app_policy',
      targetId: 'android',
      summary: `Mise à jour politique APK Android (v${db.appPolicy.latestVersion})`,
    });
    res.json({ policy: db.appPolicy });
  });

  app.get('/api/admin/android-kit', requireAuth(['owner', 'support']), (_req, res) => {
    res.json({ files: loadAndroidKitFiles() });
  });

  app.get('/api/admin/android-kit/export.zip', requireAuth(['owner', 'support']), (req: AuthedRequest, res) => {
    const db = getDb();
    const targetApiUrl = String(req.query?.apiUrl || db.settings.publicApiUrl || '').trim();
    const allowLocal = req.query?.allowLocal === 'true';

    if (!targetApiUrl || (!allowLocal && isPreviewOrLocalUrl(targetApiUrl))) {
      res.status(400).json({
        error:
          'URL API invalide pour la production (adresse locale, HTTP non chiffrée ou domaine d’aperçu temporaire détecté). Configurez un domaine HTTPS public dans Paramètres.',
      });
      return;
    }

    const zipBuffer = exportAndroidProjectZip(targetApiUrl);
    appendAuditLog({
      ...actorMeta(req),
      action: 'android_kit.exported',
      targetType: 'android_kit',
      targetId: 'com.klyo.vpn',
      summary: `Export ZIP projet Android autonome (${targetApiUrl})`,
    });

    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="klyo-android-app.zip"');
    res.send(zipBuffer);
  });

  // =========================================================================
  // 5. Partner API v1 (pour Future Boutique Indépendante)
  // =========================================================================
  app.get('/api/v1/partner/plans', requirePartnerKey, (_req, res) => {
    const plans = getDb()
      .plans.filter((p) => p.active)
      .map((p) => ({
        id: p.id,
        name: p.name,
        durationHours: p.durationHours,
        quotaBytes: p.quotaBytes,
        maxDevices: p.maxDevices,
        wholesalePriceXaf: p.wholesalePriceXaf,
        retailPriceXaf: p.retailPriceXaf,
      }));
    res.json({ plans });
  });

  app.post('/api/v1/partner/orders', requirePartnerKey, async (req: AuthedRequest, res) => {
    const db = getDb();
    const partner = req.partnerRecord!;
    const planId = String(req.body?.plan_id || req.body?.planId || '');
    const externalRef = String(req.body?.external_ref || '').trim();
    const plan = db.plans.find((p) => p.id === planId && p.active);

    if (!plan) {
      res.status(404).json({ error: 'Forfait introuvable ou inactif.' });
      return;
    }
    if (partner.mode === 'wallet') {
      if (partner.walletBalanceXaf < plan.wholesalePriceXaf) {
        res.status(402).json({ error: 'Solde wallet partenaire insuffisant.' });
        return;
      }
      partner.walletBalanceXaf -= plan.wholesalePriceXaf;
    }

    const orderId = externalRef || generateSecureSecret('ord', 5);
    const createdCode = createVpnCodeForPlan(plan, 'partner_api', { partnerOrderId: orderId });
    db.codes.unshift(createdCode);

    if (partner.mode === 'wallet') {
      recordPartnerTransaction({
        id: generateSecureSecret('ptx', 6),
        partnerId: partner.id,
        partnerName: partner.name,
        type: 'debit',
        amountXaf: plan.wholesalePriceXaf,
        balanceAfterXaf: partner.walletBalanceXaf,
        reference: orderId,
        note: `API v1 · ${plan.name} (${createdCode.code})`,
        createdAt: new Date().toISOString(),
      });
    } else {
      saveDb();
    }

    await dispatchPartnerWebhook(partner, 'code.created', {
      orderId,
      code: createdCode.code,
      planId: plan.id,
    });

    res.status(201).json({
      order_id: orderId,
      code: createdCode.code,
      plan: plan.name,
      duration_hours: createdCode.durationHours,
      quota_bytes: createdCode.quotaBytes,
      max_devices: createdCode.maxDevices,
      status: createdCode.status,
    });
  });

  app.post('/api/v1/partner/codes/topup', requirePartnerKey, async (req: AuthedRequest, res) => {
    const db = getDb();
    const partner = req.partnerRecord!;
    const normalized = normalizeVpnCode(String(req.body?.code || ''));
    const extraHours = Math.max(1, Number(req.body?.extra_hours || 168));
    const code = db.codes.find((c) => c.code === normalized);
    if (!code) {
      res.status(404).json({ error: 'Code VPN introuvable.' });
      return;
    }

    code.durationHours += extraHours;
    if (code.expiresAt) {
      const base = Math.max(Date.now(), new Date(code.expiresAt).getTime());
      code.expiresAt = new Date(base + extraHours * 3600_000).toISOString();
    }
    if (code.status === 'expired') code.status = 'active';
    saveDb();

    await dispatchPartnerWebhook(partner, 'code.topped_up', {
      code: code.code,
      extraHours,
      expiresAt: code.expiresAt,
    });

    res.json({
      code: code.code,
      status: code.status,
      duration_hours: code.durationHours,
      expires_at: code.expiresAt,
    });
  });

  app.get('/api/v1/partner/codes/:code', requirePartnerKey, (req, res) => {
    const db = getDb();
    const normalized = normalizeVpnCode(req.params.code);
    const code = db.codes.find((c) => c.code === normalized);
    if (!code) {
      res.status(404).json({ error: 'Code VPN introuvable.' });
      return;
    }
    const health = computeCodeHealth(code);
    const devices = db.deviceBindings.filter((b) => b.codeId === code.id).length;
    res.json({
      code: code.code,
      plan_name: code.planName,
      status: health.effectiveStatus,
      used_bytes: health.usedBytes,
      quota_bytes: code.quotaBytes,
      remaining_seconds: health.remainingSeconds,
      bound_devices: devices,
      max_devices: code.maxDevices,
      expires_at: code.expiresAt,
    });
  });

  // =========================================================================
  // 6. Client API v1 (/api/v1/client/*) + Legacy Client API (/api/client/*)
  // =========================================================================
  function performClientActivation(req: Request, res: Response, enforceSshFingerprintCheck: boolean) {
    const rl = bootstrapLimiter.check(`boot:${req.ip || 'local'}`);
    if (!rl.allowed) {
      res.setHeader('Retry-After', String(rl.retryAfterSeconds));
      res.status(429).json({ error: 'Trop de requêtes. Réessayez dans quelques secondes.' });
      return;
    }

    reapStaleSessions();
    const db = getDb();
    const rawCode = String(req.body?.code || '');
    const deviceId = String(req.body?.installation_id || req.body?.device_id || '').trim();
    const deviceModel = String(req.body?.device_model || 'Android Device').trim().slice(0, 60);
    const preferredTransport = String(req.body?.preferred_transport || '').trim();

    if (!rawCode.trim() || !deviceId) {
      res.status(400).json({ error: 'Code VPN et identifiant appareil requis.' });
      return;
    }

    const normalized = normalizeVpnCode(rawCode);
    const codeRecord = db.codes.find((c) => c.code === normalized);
    if (!codeRecord) {
      res.status(404).json({ error: 'Code VPN introuvable. Vérifiez votre saisie.' });
      return;
    }

    const nowMs = Date.now();
    const preHealth = computeCodeHealth(codeRecord, nowMs);
    if (!preHealth.isUsable) {
      res.status(403).json({ error: preHealth.reason || 'Code VPN non utilisable.' });
      return;
    }

    let assignedConfig: ClientAssignedSshConfig | null = null;
    if (enforceSshFingerprintCheck) {
      const resolvedCfg = resolveAssignedSshConfig(codeRecord, preferredTransport);
      if (!resolvedCfg.ok) {
        res.status(resolvedCfg.status).json({ error: resolvedCfg.error });
        return;
      }
      assignedConfig = resolvedCfg.config;
    }

    const deviceHash = sha256Hex(deviceId);
    const existingBindings = db.deviceBindings.filter((b) => b.codeId === codeRecord.id);
    const decision = evaluateDeviceBinding(existingBindings, deviceHash, codeRecord.maxDevices);
    if (!decision.allowed) {
      res.status(403).json({ error: decision.reason });
      return;
    }

    const nowIso = new Date(nowMs).toISOString();
    if (decision.action === 'bind') {
      db.deviceBindings.push({
        id: generateSecureSecret('bind', 6),
        codeId: codeRecord.id,
        deviceFingerprintHash: deviceHash,
        deviceModel,
        lastIp: req.ip || '41.202.219.10',
        lastSeenAt: nowIso,
        createdAt: nowIso,
      });
    } else {
      const bound = existingBindings.find((b) => b.deviceFingerprintHash === deviceHash);
      if (bound) {
        bound.lastSeenAt = nowIso;
        bound.deviceModel = deviceModel;
      }
    }

    if (!codeRecord.activatedAt || codeRecord.status === 'unused') {
      codeRecord.activatedAt = nowIso;
      codeRecord.expiresAt = new Date(nowMs + codeRecord.durationHours * 3600_000).toISOString();
      codeRecord.status = 'active';
    }

    const ephemeralToken = generateSecureSecret('eph', 12);
    db.pendingAccountSync.push({
      username: codeRecord.sshUsername,
      ephemeralPassword: ephemeralToken,
      expiresAt: codeRecord.expiresAt!,
    });
    if (db.pendingAccountSync.length > 200) {
      db.pendingAccountSync.shift();
    }

    saveDb();

    const postHealth = computeCodeHealth(codeRecord, nowMs);
    const activeNodes = db.nodes.filter((n) => n.status !== 'offline');
    const activeProfiles = db.profiles
      .filter((p) => p.active)
      .sort((a, b) => a.priority - b.priority);

    const sessionToken = signSessionToken(
      {
        sub: codeRecord.code,
        role: 'client',
        codeId: codeRecord.id,
        deviceHash,
        exp: nowMs + 24 * 3600_000,
      },
      sessionSecret
    );

    const defaultNode = activeNodes[0];
    const responseBody: ClientBootstrapResponse = {
      sessionToken,
      code: codeRecord.code,
      planName: codeRecord.planName,
      effectiveStatus: postHealth.effectiveStatus === 'expiring_soon' ? 'expiring_soon' : 'active',
      expiresAt: codeRecord.expiresAt!,
      remainingSeconds: postHealth.remainingSeconds || 0,
      quotaBytes: codeRecord.quotaBytes,
      usedBytes: postHealth.usedBytes,
      maxDevices: codeRecord.maxDevices,
      boundDevicesCount: db.deviceBindings.filter((b) => b.codeId === codeRecord.id).length,
      tunnelAccount: {
        username: codeRecord.sshUsername,
        ephemeralToken,
      },
      assignedConfig,
      nodes: activeNodes.map((n) => ({
        id: n.id,
        name: n.name,
        country: n.country,
        city: n.city,
        host: n.host,
        httpPort: n.httpPort,
        tlsPort: n.tlsPort,
        latencyMs: n.latencyMs,
        loadPercent: Math.min(100, Math.round((n.activeSessions / Math.max(1, n.maxSessions)) * 100)),
        sshFingerprintSha256: n.sshFingerprintSha256 || '',
        sshFingerprintMd5: n.sshFingerprintMd5 || '',
      })),
      profiles: activeProfiles.map((p) => {
        const targetNode = db.nodes.find((n) => n.id === p.nodeId) || defaultNode;
        return {
          id: p.id,
          name: p.name,
          operator: p.operator,
          mode: p.mode,
          nodeId: p.nodeId,
          sniHost: p.sniHost,
          targetPort: p.targetPort,
          payloadTemplate: p.payloadTemplate,
          renderedPayloadPreview: renderPayload(p.payloadTemplate, {
            host: targetNode?.host || 'cm1.klyo-edge.net',
            sni: p.sniHost,
            port: p.targetPort,
          }),
        };
      }),
      appPolicy: db.appPolicy,
      clientCapabilities: {
        schemaVersion: 3,
        explicitSession: true,
        udpgwSupported: false,
      },
    };

    res.json(responseBody);
  }

  function extractClientToken(req: Request): string {
    return getBearerToken(req) || String(req.body?.session_token || '').trim();
  }

  function handleClientSessionStart(req: Request, res: Response) {
    const db = getDb();
    const token = extractClientToken(req);
    const payload = verifySessionToken(token, sessionSecret);
    if (!payload || payload.role !== 'client' || !payload.codeId || !payload.deviceHash) {
      res.status(401).json({ error: 'Jeton client invalide ou expiré.' });
      return;
    }

    const codeRecord = db.codes.find((c) => c.id === payload.codeId);
    if (!codeRecord) {
      res.status(404).json({ error: 'Code VPN introuvable.' });
      return;
    }
    const health = computeCodeHealth(codeRecord);
    if (!health.isUsable) {
      res.status(403).json({ error: health.reason || 'Code suspendu.' });
      return;
    }

    const clientSessionUuid = String(req.body?.client_session_uuid || '').trim();
    if (clientSessionUuid) {
      const existing = db.sessions.find(
        (s) =>
          s.codeId === codeRecord.id &&
          s.clientSessionUuid === clientSessionUuid &&
          s.status === 'connected'
      );
      if (existing) {
        res.json({
          tunnelId: existing.id,
          clientSessionUuid,
          idempotentReplay: true,
        });
        return;
      }
    }

    const sshConfigId = req.body?.ssh_config_id ? String(req.body.ssh_config_id) : null;
    const sshConfig = sshConfigId ? db.sshConfigs.find((c) => c.id === sshConfigId) : null;
    const node = db.nodes.find((n) => n.id === String(req.body?.node_id || ''));
    const profile = db.profiles.find((p) => p.id === String(req.body?.profile_id || ''));

    if (!sshConfig && (!node || !profile)) {
      res.status(404).json({ error: 'Ressource tunnel (config SSH ou nœud/profil) introuvable.' });
      return;
    }
    if (sshConfig) {
      if (!sshConfig.active) {
        res.status(422).json({ error: 'Démarrage refusé : configuration SSH désactivée.' });
        return;
      }
      if (!hasValidHostFingerprint(sshConfig)) {
        res.status(422).json({
          error: 'Démarrage refusé : empreinte clé hôte SSH non vérifiée.',
        });
        return;
      }
      if (sshConfig.fields.udpgwPort && sshConfig.fields.udpgwPort > 0) {
        res.status(422).json({
          error: 'Démarrage refusé : UDPGW non supporté côté Android.',
        });
        return;
      }
    }

    const nowIso = new Date().toISOString();
    // Une seule session active par appareil sur un même code : clôture propre de la précédente
    for (const prev of db.sessions) {
      if (
        prev.codeId === codeRecord.id &&
        prev.deviceFingerprintHash === payload.deviceHash &&
        prev.status === 'connected'
      ) {
        prev.status = 'disconnected';
        prev.closeReason = 'replaced_by_new_session';
        prev.disconnectedAt = nowIso;
        const prevNode = db.nodes.find((n) => n.id === prev.nodeId);
        if (prevNode && prevNode.activeSessions > 0) prevNode.activeSessions -= 1;
      }
    }

    const binding = db.deviceBindings.find(
      (b) => b.codeId === codeRecord.id && b.deviceFingerprintHash === payload.deviceHash
    );

    const session: TunnelSession = {
      id: generateSecureSecret('sess', 6),
      codeId: codeRecord.id,
      code: codeRecord.code,
      nodeId: node?.id || sshConfig!.id,
      nodeName: node?.name || sshConfig!.name,
      profileId: profile?.id || sshConfig!.transport,
      profileName: profile?.name || `SSH ${sshConfig!.transport}`,
      sshConfigId: sshConfig?.id || null,
      clientSessionUuid: clientSessionUuid || undefined,
      lastHeartbeatId: undefined,
      recentHeartbeatIds: [],
      closeReason: null,
      deviceFingerprintHash: payload.deviceHash,
      deviceModel: binding?.deviceModel || 'Android App',
      clientIp: req.ip || '154.72.164.18',
      bytesUp: 0,
      bytesDown: 0,
      status: 'connected',
      connectedAt: nowIso,
      lastHeartbeatAt: nowIso,
      disconnectedAt: null,
    };

    db.sessions.unshift(session);
    if (db.sessions.length > 100) db.sessions.length = 100;
    if (node) node.activeSessions += 1;
    saveDb();

    if (sshConfig) {
      const wirePayload =
        sshConfig.transport === 'HTTP_PROXY' && sshConfig.fields.payloadTemplate
          ? renderPayload(sshConfig.fields.payloadTemplate, {
              host: sshConfig.fields.host,
              sni: sshConfig.fields.sniHost || sshConfig.fields.host,
              port: sshConfig.fields.proxyPort || 80,
            })
          : `DIRECT ${sshConfig.fields.host}:${sshConfig.fields.port}`;
      res.json({
        tunnelId: session.id,
        clientSessionUuid: session.clientSessionUuid,
        transport: sshConfig.transport,
        handshake: {
          target: `${sshConfig.fields.host}:${sshConfig.fields.port}`,
          sni: sshConfig.fields.sniHost || null,
          sentPayload: wirePayload,
          proxyResponse:
            sshConfig.transport === 'HTTP_PROXY'
              ? 'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\n\r\n'
              : `SSH-2.0-Remote (${sshConfig.fields.hostKeyFingerprintSha256})`,
          sshCipher: 'chacha20-poly1305@openssh.com',
          tunInterface: 'tun0 (10.8.0.2/32)',
        },
      });
      return;
    }

    const wirePayload = renderPayload(profile!.payloadTemplate, {
      host: node!.host,
      sni: profile!.sniHost,
      port: profile!.mode === 'ws_tls' ? node!.tlsPort : node!.httpPort,
    });

    res.json({
      tunnelId: session.id,
      clientSessionUuid: session.clientSessionUuid,
      transport: profile!.mode,
      handshake: {
        target: `${node!.host}:${profile!.mode === 'ws_tls' ? node!.tlsPort : node!.httpPort}`,
        sni: profile!.mode === 'ws_tls' ? profile!.sniHost : null,
        sentPayload: wirePayload,
        proxyResponse:
          'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nX-Klyo-Relay: ssh-ws\r\n\r\n',
        sshCipher: 'chacha20-poly1305@openssh.com',
        tunInterface: 'tun0 (10.8.0.2/32)',
      },
    });
  }

  function handleClientHeartbeat(req: Request, res: Response) {
    reapStaleSessions();
    const db = getDb();
    const token = extractClientToken(req);
    const payload = verifySessionToken(token, sessionSecret);
    if (!payload || payload.role !== 'client' || !payload.codeId) {
      res.status(401).json({ error: 'Jeton client invalide.' });
      return;
    }

    const codeRecord = db.codes.find((c) => c.id === payload.codeId);
    if (!codeRecord) {
      res.status(404).json({ error: 'Code introuvable.' });
      return;
    }

    const tunnelId = String(req.body?.tunnel_id || '').trim();
    const clientUuid = String(req.body?.client_session_uuid || '').trim();
    const heartbeatId = String(req.body?.heartbeat_id || '').trim();
    const session = db.sessions.find(
      (s) =>
        s.codeId === codeRecord.id &&
        ((tunnelId && s.id === tunnelId) || (clientUuid && s.clientSessionUuid === clientUuid))
    );

    if (
      heartbeatId &&
      session &&
      (session.lastHeartbeatId === heartbeatId ||
        session.recentHeartbeatIds?.includes(heartbeatId))
    ) {
      const replayHealth = computeCodeHealth(codeRecord);
      res.json({
        authorized: replayHealth.isUsable,
        idempotentReplay: true,
        usedBytes: replayHealth.usedBytes,
        remainingBytes: replayHealth.remainingBytes,
        remainingSeconds: replayHealth.remainingSeconds,
      });
      return;
    }

    const deltaUp = Math.max(0, Number(req.body?.bytes_up || 0));
    const deltaDown = Math.max(0, Number(req.body?.bytes_down || 0));
    codeRecord.bytesUp += deltaUp;
    codeRecord.bytesDown += deltaDown;

    if (session) {
      session.bytesUp += deltaUp;
      session.bytesDown += deltaDown;
      session.lastHeartbeatAt = new Date().toISOString();
      if (heartbeatId) {
        session.lastHeartbeatId = heartbeatId;
        const recent = session.recentHeartbeatIds ? [...session.recentHeartbeatIds] : [];
        recent.push(heartbeatId);
        if (recent.length > 24) recent.shift();
        session.recentHeartbeatIds = recent;
      }
    }

    const deviceRevoked =
      Boolean(payload.deviceHash) &&
      !db.deviceBindings.some(
        (b) => b.codeId === codeRecord.id && b.deviceFingerprintHash === payload.deviceHash
      );
    const assignedCfg = session?.sshConfigId
      ? db.sshConfigs.find((c) => c.id === session.sshConfigId)
      : null;
    const configDisabled = Boolean(session?.sshConfigId && (!assignedCfg || !assignedCfg.active));

    const health = computeCodeHealth(codeRecord);
    if (!health.isUsable || deviceRevoked || configDisabled) {
      if (!health.isUsable) {
        queueRevokeUsername(codeRecord.sshUsername);
      }
      const closeReason = deviceRevoked
        ? 'device_revoked'
        : configDisabled
          ? 'config_disabled'
          : health.effectiveStatus;
      const reasonMsg = deviceRevoked
        ? 'Appareil dissocié par l’administrateur.'
        : configDisabled
          ? 'Configuration SSH désactivée par l’administrateur.'
          : health.reason;

      if (session && session.status === 'connected') {
        session.status = 'disconnected';
        session.closeReason = closeReason;
        session.disconnectedAt = new Date().toISOString();
        const node = db.nodes.find((n) => n.id === session.nodeId);
        if (node && node.activeSessions > 0) node.activeSessions -= 1;
      }
      saveDb();
      res.status(403).json({
        authorized: false,
        reason: reasonMsg,
        closeReason,
        usedBytes: health.usedBytes,
      });
      return;
    }

    saveDb();
    res.json({
      authorized: true,
      usedBytes: health.usedBytes,
      remainingBytes: health.remainingBytes,
      remainingSeconds: health.remainingSeconds,
    });
  }

  function handleClientDisconnect(req: Request, res: Response) {
    const db = getDb();
    const token = extractClientToken(req);
    const payload = verifySessionToken(token, sessionSecret);
    if (!payload || payload.role !== 'client' || !payload.codeId) {
      res.status(401).json({ error: 'Jeton client invalide.' });
      return;
    }

    const tunnelId = String(req.body?.tunnel_id || '').trim();
    const clientUuid = String(req.body?.client_session_uuid || '').trim();
    const reason = String(req.body?.reason || 'client_disconnect').trim().slice(0, 80);

    const session = db.sessions.find(
      (s) =>
        s.codeId === payload.codeId &&
        ((tunnelId && s.id === tunnelId) || (clientUuid && s.clientSessionUuid === clientUuid))
    );
    if (session && session.status === 'connected') {
      session.status = 'disconnected';
      session.closeReason = reason;
      session.disconnectedAt = new Date().toISOString();
      const node = db.nodes.find((n) => n.id === session.nodeId);
      if (node && node.activeSessions > 0) node.activeSessions -= 1;
      saveDb();
    }
    res.json({ disconnected: true, closeReason: reason });
  }

  function handleClientSessionsList(req: Request, res: Response) {
    const db = getDb();
    const token = extractClientToken(req);
    const payload = verifySessionToken(token, sessionSecret);
    if (!payload || payload.role !== 'client' || !payload.codeId) {
      res.status(401).json({ error: 'Jeton client requis.' });
      return;
    }
    const items = db.sessions
      .filter((s) => s.codeId === payload.codeId)
      .map((s) => ({
        id: s.id,
        nodeName: s.nodeName,
        profileName: s.profileName,
        deviceModel: s.deviceModel,
        bytesUp: s.bytesUp,
        bytesDown: s.bytesDown,
        status: s.status,
        closeReason: s.closeReason || null,
        connectedAt: s.connectedAt,
        lastHeartbeatAt: s.lastHeartbeatAt,
        disconnectedAt: s.disconnectedAt,
      }));
    res.json({ sessions: items });
  }

  // New v1 Client routes (Cahier des charges v2.1 §7.2)
  app.get('/api/v1/client/update', (_req, res) => {
    res.json({ appPolicy: getDb().appPolicy });
  });
  app.post('/api/v1/client/activate', (req, res) => performClientActivation(req, res, true));
  app.post('/api/v1/client/session/start', handleClientSessionStart);
  app.post('/api/v1/client/heartbeat', handleClientHeartbeat);
  app.post('/api/v1/client/disconnect', handleClientDisconnect);
  app.get('/api/v1/client/sessions', handleClientSessionsList);
  app.post('/api/v1/client/sessions', handleClientSessionsList);

  // Legacy Client routes (preserved for backward compatibility)
  app.post('/api/client/bootstrap', (req, res) => performClientActivation(req, res, false));
  app.post('/api/client/session/connect', handleClientSessionStart);
  app.post('/api/client/session/heartbeat', handleClientHeartbeat);
  app.post('/api/client/session/disconnect', handleClientDisconnect);

  // =========================================================================
  // 7. VPS Agent Heartbeat & Bidirectional SSH Account Sync
  // =========================================================================
  app.post('/api/agent/heartbeat', (req, res) => {
    const db = getDb();
    const nodeId = String(req.body?.nodeId || '');
    const secret = String(req.headers['x-agent-secret'] || '');
    const node = db.nodes.find((n) => n.id === nodeId);
    if (!node || !secret || !constantTimeEqual(secret, node.agentSecret)) {
      res.status(401).json({ error: 'Agent VPS non autorisé.' });
      return;
    }

    node.cpuPercent = Math.max(0, Math.min(100, Number(req.body?.cpuPercent ?? node.cpuPercent)));
    node.ramPercent = Math.max(0, Math.min(100, Number(req.body?.ramPercent ?? node.ramPercent)));
    node.activeSessions = Math.max(0, Number(req.body?.activeSessions ?? node.activeSessions));
    node.proxy80Active = Boolean(req.body?.proxy80Active ?? true);
    node.proxy443Active = Boolean(req.body?.proxy443Active ?? true);
    node.status = node.proxy80Active && node.proxy443Active ? 'online' : 'degraded';
    node.lastHeartbeatAt = new Date().toISOString();

    const revokeSet = new Set(db.pendingRevokeUsernames);
    const agentSessions = Array.isArray(req.body?.sessions) ? req.body.sessions : [];
    for (const s of agentSessions) {
      const uname = typeof s?.username === 'string' ? s.username : '';
      if (!uname) continue;
      const code = db.codes.find((c) => c.sshUsername === uname);
      if (!code) continue;
      const health = computeCodeHealth(code);
      if (!health.isUsable) {
        revokeSet.add(uname);
      }
    }

    const syncAccounts = [...db.pendingAccountSync];
    const revokeUsernames = Array.from(revokeSet);
    db.pendingAccountSync = [];
    db.pendingRevokeUsernames = [];
    saveDb();

    res.json({
      ok: true,
      status: node.status,
      syncAccounts,
      revokeUsernames,
    });
  });

  return app;
}
