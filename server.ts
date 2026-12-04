import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import net from 'node:net';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import {
  computeCodeHealth,
  evaluateDeviceBinding,
  generateVpnCode,
  normalizeVpnCode,
  renderPayload,
  validatePayloadTemplate,
} from './src/shared/vpnCore';
import type {
  ClientBootstrapResponse,
  TunnelProfile,
  TunnelSession,
  VpnCode,
  VpnPlan,
  VpsNode,
} from './src/shared/types';
import { loadAndroidKitFiles } from './server/androidKit';
import {
  constantTimeEqual,
  generateSecureSecret,
  hashPassword,
  sha256Hex,
  signHmacWebhook,
  signSessionToken,
  verifyPassword,
  verifySessionToken,
  type SignedTokenPayload,
} from './server/cryptoUtils';
import { probeVpsNode } from './server/nodeProbe';
import { SlidingWindowRateLimiter } from './server/rateLimit';
import { getDb, recordPartnerTransaction, saveDb, type StoredPartnerRecord } from './server/store';
import { generateVpsInstallScript } from './server/vpsTemplates';

const PORT = 3000;
const SESSION_SECRET =
  process.env.SESSION_SECRET?.trim() || generateSecureSecret('klyo_sess', 32);

const authLimiter = new SlidingWindowRateLimiter(12, 60_000);
const bootstrapLimiter = new SlidingWindowRateLimiter(25, 60_000);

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

interface AuthedRequest extends Request {
  authPayload?: SignedTokenPayload;
  partnerRecord?: StoredPartnerRecord;
}

function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction) {
  const token = getBearerToken(req);
  if (!token) {
    res.status(401).json({ error: 'Authentification administrateur requise.' });
    return;
  }
  const payload = verifySessionToken(token, SESSION_SECRET);
  if (!payload || payload.role !== 'admin') {
    res.status(401).json({ error: 'Session expirée ou invalide.' });
    return;
  }
  req.authPayload = payload;
  next();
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

function createVpnCodeForPlan(
  plan: VpnPlan,
  source: 'admin' | 'partner_api',
  partnerOrderId?: string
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
    partnerOrderId,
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

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
  });

  // =========================================================================
  // 1. Admin Auth (First-Run Claim / Login + Rate Limiting)
  // =========================================================================
  app.get('/api/admin/auth/status', (_req, res) => {
    const db = getDb();
    const envActive = Boolean(getEnvAdminPasscode());
    res.json({
      needsClaim: !envActive && !db.adminCredentialHash,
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
    if (getEnvAdminPasscode() || db.adminCredentialHash) {
      res.status(409).json({ error: 'Le compte administrateur est déjà configuré.' });
      return;
    }
    const password = String(req.body?.password || '').trim();
    if (password.length < 6) {
      res.status(400).json({ error: 'Choisissez un mot de passe d’au moins 6 caractères.' });
      return;
    }
    db.adminCredentialHash = hashPassword(password);
    saveDb();
    const token = signSessionToken(
      { sub: 'super_admin', role: 'admin', exp: Date.now() + 12 * 3600_000 },
      SESSION_SECRET
    );
    res.json({ token });
  });

  app.post('/api/admin/auth/login', (req, res) => {
    const rl = authLimiter.check(`login:${req.ip || 'local'}`);
    if (!rl.allowed) {
      res.setHeader('Retry-After', String(rl.retryAfterSeconds));
      res.status(429).json({ error: 'Trop de tentatives. Réessayez dans une minute.' });
      return;
    }

    const db = getDb();
    const password = String(req.body?.password || '').trim();
    if (!password) {
      res.status(400).json({ error: 'Mot de passe requis.' });
      return;
    }

    const envPasscode = getEnvAdminPasscode();
    let valid = false;
    if (envPasscode) {
      valid = constantTimeEqual(password, envPasscode);
    } else if (db.adminCredentialHash) {
      valid = verifyPassword(password, db.adminCredentialHash);
    } else {
      res.status(400).json({ error: 'Configuration initiale requise avant connexion.' });
      return;
    }

    if (!valid) {
      res.status(401).json({ error: 'Mot de passe administrateur incorrect.' });
      return;
    }

    const token = signSessionToken(
      { sub: 'super_admin', role: 'admin', exp: Date.now() + 12 * 3600_000 },
      SESSION_SECRET
    );
    res.json({ token });
  });

  // =========================================================================
  // 2. Admin Panel Management Routes
  // =========================================================================
  app.get('/api/admin/overview', requireAdmin, (_req, res) => {
    const db = getDb();
    const now = Date.now();
    const onlineNodes = db.nodes.filter((n) => n.status === 'online').length;
    const totalCapacity = db.nodes.reduce((sum, n) => sum + n.maxSessions, 0);
    const activeCodes = db.codes.filter((c) => computeCodeHealth(c, now).isUsable).length;
    const connectedSessions = db.sessions.filter((s) => s.status === 'connected').length;
    const totalTrafficBytes = db.codes.reduce((sum, c) => sum + c.bytesUp + c.bytesDown, 0);
    const partnerRequests24h = db.partners.reduce((sum, p) => sum + p.requestsCount, 0);

    res.json({
      onlineNodes,
      totalNodes: db.nodes.length,
      activeCodes,
      totalCodes: db.codes.length,
      connectedSessions,
      totalCapacity,
      totalTrafficBytes,
      partnerRequests24h,
    });
  });

  // --- VPS Nodes ---
  app.get('/api/admin/nodes', requireAdmin, (_req, res) => {
    res.json({ nodes: getDb().nodes });
  });

  app.post('/api/admin/nodes', requireAdmin, (req, res) => {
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
    saveDb();
    res.status(201).json({ node });
  });

  app.patch('/api/admin/nodes/:id', requireAdmin, (req, res) => {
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
    saveDb();
    res.json({ node });
  });

  app.post('/api/admin/nodes/:id/probe', requireAdmin, async (req, res) => {
    const db = getDb();
    const node = db.nodes.find((n) => n.id === req.params.id);
    if (!node) {
      res.status(404).json({ error: 'Nœud VPS introuvable.' });
      return;
    }
    const report = await probeVpsNode({
      id: node.id,
      host: node.host,
      ipAddress: node.ipAddress,
      sniDomain: node.sniDomain,
      httpPort: node.httpPort,
      tlsPort: node.tlsPort,
    });

    node.lastHeartbeatAt = report.checkedAt;
    node.proxy80Active = report.tcp80Ok;
    node.proxy443Active = report.tls443Ok;
    node.status = report.status;
    if (report.latencyMs > 0) {
      node.latencyMs = report.latencyMs;
    }
    saveDb();
    res.json({ node, report });
  });

  app.delete('/api/admin/nodes/:id', requireAdmin, (req, res) => {
    const db = getDb();
    const idx = db.nodes.findIndex((n) => n.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Nœud VPS introuvable.' });
      return;
    }
    db.nodes.splice(idx, 1);
    saveDb();
    res.json({ deleted: true });
  });

  app.get('/api/admin/nodes/:id/install-script', requireAdmin, (req, res) => {
    const db = getDb();
    const node = db.nodes.find((n) => n.id === req.params.id);
    if (!node) {
      res.status(404).json({ error: 'Nœud VPS introuvable.' });
      return;
    }
    const baseUrl =
      process.env.APP_URL?.trim() || `${req.protocol}://${req.get('host') || 'localhost:3000'}`;
    res.json({
      nodeId: node.id,
      nodeName: node.name,
      script: generateVpsInstallScript(node, baseUrl),
    });
  });

  // --- Tunnel Profiles (Payloads) ---
  app.get('/api/admin/profiles', requireAdmin, (_req, res) => {
    res.json({ profiles: getDb().profiles });
  });

  app.post('/api/admin/profiles', requireAdmin, (req, res) => {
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
    saveDb();
    res.status(201).json({ profile });
  });

  app.patch('/api/admin/profiles/:id', requireAdmin, (req, res) => {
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

  app.delete('/api/admin/profiles/:id', requireAdmin, (req, res) => {
    const db = getDb();
    const idx = db.profiles.findIndex((p) => p.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Profil introuvable.' });
      return;
    }
    db.profiles.splice(idx, 1);
    saveDb();
    res.json({ deleted: true });
  });

  // --- Plans & Codes ---
  app.get('/api/admin/plans', requireAdmin, (_req, res) => {
    res.json({ plans: getDb().plans });
  });

  app.post('/api/admin/plans', requireAdmin, (req, res) => {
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
    saveDb();
    res.status(201).json({ plan });
  });

  app.patch('/api/admin/plans/:id', requireAdmin, (req, res) => {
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
    saveDb();
    res.json({ plan });
  });

  app.get('/api/admin/codes', requireAdmin, (_req, res) => {
    const db = getDb();
    const now = Date.now();
    const codes = db.codes.map((c) => {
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

  app.post('/api/admin/codes', requireAdmin, (req, res) => {
    const db = getDb();
    const planId = String(req.body?.planId || '');
    const quantity = Math.min(50, Math.max(1, Number(req.body?.quantity || 1)));
    const plan = db.plans.find((p) => p.id === planId);
    if (!plan) {
      res.status(404).json({ error: 'Forfait introuvable.' });
      return;
    }

    const created: VpnCode[] = [];
    for (let i = 0; i < quantity; i++) {
      const code = createVpnCodeForPlan(plan, 'admin');
      db.codes.unshift(code);
      created.push(code);
    }
    saveDb();
    res.status(201).json({ created });
  });

  app.post('/api/admin/codes/:id/topup', requireAdmin, (req, res) => {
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
    saveDb();
    res.json({ code });
  });

  app.post('/api/admin/codes/:id/revoke', requireAdmin, (req, res) => {
    const db = getDb();
    const code = db.codes.find((c) => c.id === req.params.id);
    if (!code) {
      res.status(404).json({ error: 'Code VPN introuvable.' });
      return;
    }
    code.status = 'revoked';
    queueRevokeUsername(code.sshUsername);
    for (const sess of db.sessions) {
      if (sess.codeId === code.id && sess.status === 'connected') {
        sess.status = 'disconnected';
        sess.disconnectedAt = new Date().toISOString();
      }
    }
    saveDb();
    res.json({ code });
  });

  app.post('/api/admin/codes/:id/reactivate', requireAdmin, (req, res) => {
    const db = getDb();
    const code = db.codes.find((c) => c.id === req.params.id);
    if (!code) {
      res.status(404).json({ error: 'Code VPN introuvable.' });
      return;
    }
    code.status = code.activatedAt ? 'active' : 'unused';
    db.pendingRevokeUsernames = db.pendingRevokeUsernames.filter((u) => u !== code.sshUsername);
    saveDb();
    res.json({ code });
  });

  app.delete('/api/admin/codes/:codeId/devices/:bindingId', requireAdmin, (req, res) => {
    const db = getDb();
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
        sess.disconnectedAt = new Date().toISOString();
      }
    }
    saveDb();
    res.json({ deleted: true });
  });

  app.delete('/api/admin/codes/:id', requireAdmin, (req, res) => {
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
    saveDb();
    res.json({ deleted: true });
  });

  // --- Sessions ---
  app.get('/api/admin/sessions', requireAdmin, (_req, res) => {
    res.json({ sessions: getDb().sessions });
  });

  app.post('/api/admin/sessions/:id/disconnect', requireAdmin, (req, res) => {
    const db = getDb();
    const session = db.sessions.find((s) => s.id === req.params.id);
    if (!session) {
      res.status(404).json({ error: 'Session introuvable.' });
      return;
    }
    session.status = 'disconnected';
    session.disconnectedAt = new Date().toISOString();
    const node = db.nodes.find((n) => n.id === session.nodeId);
    if (node && node.activeSessions > 0) {
      node.activeSessions -= 1;
    }
    const code = db.codes.find((c) => c.id === session.codeId);
    if (code) {
      queueRevokeUsername(code.sshUsername);
    }
    saveDb();
    res.json({ session });
  });

  // --- Partners & Wallet Transactions & Webhooks ---
  app.get('/api/admin/partners', requireAdmin, (_req, res) => {
    const db = getDb();
    res.json({
      partners: db.partners.map(sanitizePartnerForResponse),
      webhookLogs: db.webhookLogs,
      transactions: db.partnerTransactions,
    });
  });

  app.post('/api/admin/partners', requireAdmin, (req, res) => {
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

    res.status(201).json({
      partner: sanitizePartnerForResponse(record),
      plaintextCredentials: {
        apiKey: rawApiKey,
        webhookSecret: rawWebhookSecret,
      },
    });
  });

  app.patch('/api/admin/partners/:id', requireAdmin, (req, res) => {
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

    saveDb();
    res.json({
      partner: sanitizePartnerForResponse(partner),
      rotatedApiKey: rotatedKey,
    });
  });

  app.post('/api/admin/partners/:id/topup', requireAdmin, (req, res) => {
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

    res.json({ partner: sanitizePartnerForResponse(partner) });
  });

  app.delete('/api/admin/partners/:id', requireAdmin, (req, res) => {
    const db = getDb();
    const idx = db.partners.findIndex((p) => p.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Partenaire introuvable.' });
      return;
    }
    db.partners.splice(idx, 1);
    saveDb();
    res.json({ deleted: true });
  });

  app.post('/api/admin/partners/:id/test-webhook', requireAdmin, async (req, res) => {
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

  app.post('/api/admin/partners/:id/sandbox-order', requireAdmin, async (req, res) => {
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

    const code = createVpnCodeForPlan(plan, 'partner_api', orderId);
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

  // --- Android App Policy & Source Kit ---
  app.get('/api/admin/app-policy', requireAdmin, (_req, res) => {
    res.json({ policy: getDb().appPolicy });
  });

  app.put('/api/admin/app-policy', requireAdmin, (req, res) => {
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
    saveDb();
    res.json({ policy: db.appPolicy });
  });

  app.get('/api/admin/android-kit', requireAdmin, (_req, res) => {
    res.json({ files: loadAndroidKitFiles() });
  });

  // =========================================================================
  // 3. Partner API v1 (pour Future Boutique Indépendante)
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
    const createdCode = createVpnCodeForPlan(plan, 'partner_api', orderId);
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
  // 4. Android Client API (Auth par Code Unique + Bootstrap Dynamique)
  // =========================================================================
  app.post('/api/client/bootstrap', (req, res) => {
    const rl = bootstrapLimiter.check(`boot:${req.ip || 'local'}`);
    if (!rl.allowed) {
      res.setHeader('Retry-After', String(rl.retryAfterSeconds));
      res.status(429).json({ error: 'Trop de requêtes. Réessayez dans quelques secondes.' });
      return;
    }

    const db = getDb();
    const rawCode = String(req.body?.code || '');
    const deviceId = String(req.body?.device_id || '').trim();
    const deviceModel = String(req.body?.device_model || 'Android Device').trim().slice(0, 60);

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
      SESSION_SECRET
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
    };

    res.json(responseBody);
  });

  app.post('/api/client/session/connect', (req, res) => {
    const db = getDb();
    const token = String(req.body?.session_token || '');
    const payload = verifySessionToken(token, SESSION_SECRET);
    if (!payload || payload.role !== 'client' || !payload.codeId || !payload.deviceHash) {
      res.status(401).json({ error: 'Jeton client invalide ou expiré.' });
      return;
    }

    const codeRecord = db.codes.find((c) => c.id === payload.codeId);
    const node = db.nodes.find((n) => n.id === String(req.body?.node_id || ''));
    const profile = db.profiles.find((p) => p.id === String(req.body?.profile_id || ''));
    if (!codeRecord || !node || !profile) {
      res.status(404).json({ error: 'Ressource tunnel introuvable.' });
      return;
    }

    const health = computeCodeHealth(codeRecord);
    if (!health.isUsable) {
      res.status(403).json({ error: health.reason || 'Code suspendu.' });
      return;
    }

    const binding = db.deviceBindings.find(
      (b) => b.codeId === codeRecord.id && b.deviceFingerprintHash === payload.deviceHash
    );

    const session: TunnelSession = {
      id: generateSecureSecret('sess', 6),
      codeId: codeRecord.id,
      code: codeRecord.code,
      nodeId: node.id,
      nodeName: node.name,
      profileId: profile.id,
      profileName: profile.name,
      deviceFingerprintHash: payload.deviceHash,
      deviceModel: binding?.deviceModel || 'Android App',
      clientIp: req.ip || '154.72.164.18',
      bytesUp: 0,
      bytesDown: 0,
      status: 'connected',
      connectedAt: new Date().toISOString(),
      lastHeartbeatAt: new Date().toISOString(),
      disconnectedAt: null,
    };

    db.sessions.unshift(session);
    if (db.sessions.length > 80) db.sessions.length = 80;
    node.activeSessions += 1;
    saveDb();

    const wirePayload = renderPayload(profile.payloadTemplate, {
      host: node.host,
      sni: profile.sniHost,
      port: profile.mode === 'ws_tls' ? node.tlsPort : node.httpPort,
    });

    res.json({
      tunnelId: session.id,
      handshake: {
        target: `${node.host}:${profile.mode === 'ws_tls' ? node.tlsPort : node.httpPort}`,
        sni: profile.mode === 'ws_tls' ? profile.sniHost : null,
        sentPayload: wirePayload,
        proxyResponse:
          'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nX-Klyo-Relay: ssh-ws\r\n\r\n',
        sshCipher: 'chacha20-poly1305@openssh.com',
        tunInterface: 'tun0 (10.8.0.2/32)',
      },
    });
  });

  app.post('/api/client/session/heartbeat', (req, res) => {
    const db = getDb();
    const token = String(req.body?.session_token || '');
    const payload = verifySessionToken(token, SESSION_SECRET);
    if (!payload || payload.role !== 'client' || !payload.codeId) {
      res.status(401).json({ error: 'Jeton client invalide.' });
      return;
    }

    const codeRecord = db.codes.find((c) => c.id === payload.codeId);
    if (!codeRecord) {
      res.status(404).json({ error: 'Code introuvable.' });
      return;
    }

    const deltaUp = Math.max(0, Number(req.body?.bytes_up || 0));
    const deltaDown = Math.max(0, Number(req.body?.bytes_down || 0));
    codeRecord.bytesUp += deltaUp;
    codeRecord.bytesDown += deltaDown;

    const tunnelId = String(req.body?.tunnel_id || '');
    const session = db.sessions.find((s) => s.id === tunnelId && s.codeId === codeRecord.id);
    if (session) {
      session.bytesUp += deltaUp;
      session.bytesDown += deltaDown;
      session.lastHeartbeatAt = new Date().toISOString();
    }

    const health = computeCodeHealth(codeRecord);
    if (!health.isUsable) {
      queueRevokeUsername(codeRecord.sshUsername);
      if (session && session.status === 'connected') {
        session.status = 'disconnected';
        session.disconnectedAt = new Date().toISOString();
      }
      saveDb();
      res.status(403).json({
        authorized: false,
        reason: health.reason,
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
  });

  app.post('/api/client/session/disconnect', (req, res) => {
    const db = getDb();
    const token = String(req.body?.session_token || '');
    const payload = verifySessionToken(token, SESSION_SECRET);
    if (!payload || payload.role !== 'client' || !payload.codeId) {
      res.status(401).json({ error: 'Jeton client invalide.' });
      return;
    }

    const tunnelId = String(req.body?.tunnel_id || '');
    const session = db.sessions.find((s) => s.id === tunnelId && s.codeId === payload.codeId);
    if (session && session.status === 'connected') {
      session.status = 'disconnected';
      session.disconnectedAt = new Date().toISOString();
      const node = db.nodes.find((n) => n.id === session.nodeId);
      if (node && node.activeSessions > 0) node.activeSessions -= 1;
      saveDb();
    }
    res.json({ disconnected: true });
  });

  // =========================================================================
  // 5. VPS Agent Heartbeat & Bidirectional SSH Account Sync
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

  // =========================================================================
  // Vite / Static Frontend Serving
  // =========================================================================
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`KLYO VPN Panel server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
