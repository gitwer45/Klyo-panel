import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  AndroidAppPolicy,
  AuditLogEntry,
  DeviceBinding,
  PanelSettings,
  PanelUser,
  PartnerApiKey,
  PartnerWalletTransaction,
  SshAuthMethod,
  SshConfig,
  SshTransportMode,
  TunnelProfile,
  TunnelSession,
  UserRole,
  VpnCode,
  VpnPlan,
  VpsNode,
  WebhookDeliveryLog,
} from '../src/shared/types';
import { encryptSecret, generateSecureSecret, sha256Hex } from './cryptoUtils';

export interface StoredPartnerRecord extends PartnerApiKey {
  apiKeyHash: string;
  webhookSecret: string;
}

export interface StoredPanelUser extends PanelUser {
  passwordHash: string;
  totpSecretEncrypted: string | null;
}

export interface StoredSshConfig extends Omit<SshConfig, 'fields'> {
  fields: Omit<SshConfig['fields'], 'passwordMasked'> & {
    passwordEncrypted: string;
  };
}

export interface StoredPanelSettings extends PanelSettings {
  telegramBotTokenEncrypted: string;
}

export interface PendingVpsAccountSync {
  username: string;
  ephemeralPassword: string;
  expiresAt: string;
}

export interface PanelDatabase {
  adminCredentialHash: string | null;
  users: StoredPanelUser[];
  sshConfigs: StoredSshConfig[];
  auditLogs: AuditLogEntry[];
  settings: StoredPanelSettings;
  nodes: VpsNode[];
  profiles: TunnelProfile[];
  plans: VpnPlan[];
  codes: VpnCode[];
  deviceBindings: DeviceBinding[];
  sessions: TunnelSession[];
  partners: StoredPartnerRecord[];
  partnerTransactions: PartnerWalletTransaction[];
  webhookLogs: WebhookDeliveryLog[];
  appPolicy: AndroidAppPolicy;
  pendingAccountSync: PendingVpsAccountSync[];
  pendingRevokeUsernames: string[];
}

const DEFAULT_DATA_DIR = path.resolve(process.cwd(), '.data');
const DEFAULT_SQLITE_FILE = path.join(DEFAULT_DATA_DIR, 'klyo-panel.db');
const LEGACY_JSON_FILE = path.join(DEFAULT_DATA_DIR, 'klyo-panel.json');

export function isEncryptionKeyConfiguredFromEnv(): boolean {
  return Boolean(process.env.PANEL_ENCRYPTION_KEY?.trim() || process.env.SESSION_SECRET?.trim());
}

let inMemoryFallbackKey: string | null = null;

export function getMasterEncryptionSecret(): string {
  const envSecret =
    process.env.PANEL_ENCRYPTION_KEY?.trim() || process.env.SESSION_SECRET?.trim();
  if (envSecret) {
    return envSecret;
  }
  const dbDir =
    currentDbFilePath && currentDbFilePath !== ':memory:'
      ? path.dirname(currentDbFilePath)
      : DEFAULT_DATA_DIR;
  const keyFile = path.join(dbDir, '.klyo-master.key');
  try {
    if (fs.existsSync(keyFile)) {
      const existing = fs.readFileSync(keyFile, 'utf8').trim();
      if (existing.length >= 32) return existing;
    }
    fs.mkdirSync(dbDir, { recursive: true });
    const generated = generateSecureSecret('klyo_mk', 32);
    fs.writeFileSync(keyFile, `${generated}\n`, { encoding: 'utf8', mode: 0o600 });
    return generated;
  } catch {
    if (!inMemoryFallbackKey) {
      inMemoryFallbackKey = generateSecureSecret('klyo_mem', 32);
    }
    return inMemoryFallbackKey;
  }
}

function createSeedDatabase(): PanelDatabase {
  const now = Date.now();
  const iso = (offsetMs = 0) => new Date(now + offsetMs).toISOString();
  const encKey = getMasterEncryptionSecret();

  const node1Id = 'node_cm_douala_01';
  const node2Id = 'node_fr_paris_02';
  const node3Id = 'node_sg_edge_03';

  const planDayId = 'plan_day_24h';
  const planWeekId = 'plan_week_7d';
  const planMonthId = 'plan_month_30d';
  const planProId = 'plan_pro_reseller';

  const demoPartnerKey = generateSecureSecret('klyo_pk', 16);
  const demoPartnerWebhookSecret = generateSecureSecret('whsec', 16);

  return {
    adminCredentialHash: null,
    users: [],
    sshConfigs: [
      {
        id: 'sshcfg_direct_cm_01',
        name: 'SSH Direct · Serveur Externe Douala',
        assignmentMode: 'single',
        transport: 'DIRECT_TARGET',
        active: false,
        notes:
          'Configuration SSH Direct externe (sans protocole VPN sur le VPS panel). Renseignez votre hôte et lancez la sonde SHA-256/MD5 avant activation.',
        fields: {
          host: 'ssh-direct.exemple-externe.net',
          port: 22,
          authMethods: ['password', 'keyboard-interactive'],
          username: 'klyo_client',
          passwordEncrypted: encryptSecret('RemplacerParMotDePasseSsh', encKey),
          proxyHost: '',
          proxyPort: 80,
          httpMethod: 'GET',
          payloadTemplate: '',
          sniHost: '',
          hostKeyFingerprintSha256: '',
          hostKeyFingerprintMd5: '',
          fingerprintVerified: false,
          dnsServers: ['1.1.1.1', '8.8.8.8'],
          udpgwPort: null,
        },
        lastProbeStatus: 'untested',
        lastProbeDiagnostic: 'Empreinte SSH non vérifiée. Exécutez « Sondage empreinte SSH » avant activation.',
        lastProbedAt: null,
        createdAt: iso(-5 * 86400_000),
        updatedAt: iso(-5 * 86400_000),
      },
      {
        id: 'sshcfg_proxy_orange_80',
        name: 'HTTP Proxy Payload · Orange 80 Externe',
        assignmentMode: 'single',
        transport: 'HTTP_PROXY',
        active: false,
        notes: 'Tunnel SSH encapsulé via HTTP Proxy + Payload [crlf] sur serveur relais externe.',
        fields: {
          host: 'cm1.klyo-edge.net',
          port: 22,
          authMethods: ['password', 'keyboard-interactive'],
          username: 'klyo_relay',
          passwordEncrypted: encryptSecret('RemplacerParSecretRelay', encKey),
          proxyHost: 'cm1.klyo-edge.net',
          proxyPort: 80,
          httpMethod: 'GET',
          payloadTemplate:
            'GET / HTTP/1.1[crlf]Host: {sni}[crlf]Upgrade: websocket[crlf]Connection: Upgrade[crlf][crlf]',
          sniHost: 'm.orange.cm',
          hostKeyFingerprintSha256: '',
          hostKeyFingerprintMd5: '',
          fingerprintVerified: false,
          dnsServers: ['1.1.1.1', '9.9.9.9'],
        },
        lastProbeStatus: 'untested',
        lastProbeDiagnostic: 'En attente de sonde empreinte SSH réelle sur le serveur cible.',
        lastProbedAt: null,
        createdAt: iso(-3 * 86400_000),
        updatedAt: iso(-3 * 86400_000),
      },
    ],
    auditLogs: [],
    settings: {
      publicApiUrl: process.env.PUBLIC_PANEL_URL?.trim() || 'https://panel.klyo-vpn.example',
      telegramChatId: process.env.TELEGRAM_CHAT_ID?.trim() || '',
      telegramBotConfigured: Boolean(process.env.TELEGRAM_BOT_TOKEN?.trim()),
      telegramBotTokenEncrypted: process.env.TELEGRAM_BOT_TOKEN?.trim()
        ? encryptSecret(process.env.TELEGRAM_BOT_TOKEN.trim(), encKey)
        : '',
      telegramAlertOnCodeCreate: false,
      telegramAlertOnSecurity: true,
      telegramAlertOnNodeDown: true,
    },
    nodes: [
      {
        id: node1Id,
        name: 'CM-Douala-Edge-01',
        country: 'Cameroun',
        city: 'Douala',
        host: 'cm1.klyo-edge.net',
        ipAddress: '102.214.48.19',
        sniDomain: 'cm1.klyo-edge.net',
        httpPort: 80,
        tlsPort: 443,
        sshPort: 22,
        udpgwPort: 7300,
        agentPort: 8443,
        agentSecret: generateSecureSecret('ags', 16),
        maxSessions: 500,
        activeSessions: 142,
        cpuPercent: 24,
        ramPercent: 39,
        proxy80Active: true,
        proxy443Active: true,
        status: 'online',
        latencyMs: 28,
        lastHeartbeatAt: iso(-18_000),
        createdAt: iso(-30 * 86400_000),
      },
      {
        id: node2Id,
        name: 'FR-Paris-Relay-02',
        country: 'France',
        city: 'Paris',
        host: 'fr2.klyo-edge.net',
        ipAddress: '51.158.112.84',
        sniDomain: 'fr2.klyo-edge.net',
        httpPort: 80,
        tlsPort: 443,
        sshPort: 22,
        udpgwPort: 7300,
        agentPort: 8443,
        agentSecret: generateSecureSecret('ags', 16),
        maxSessions: 1000,
        activeSessions: 318,
        cpuPercent: 31,
        ramPercent: 44,
        proxy80Active: true,
        proxy443Active: true,
        status: 'online',
        latencyMs: 64,
        lastHeartbeatAt: iso(-12_000),
        createdAt: iso(-25 * 86400_000),
      },
      {
        id: node3Id,
        name: 'DE-Frankfurt-Core-03',
        country: 'Allemagne',
        city: 'Francfort',
        host: 'de3.klyo-edge.net',
        ipAddress: '157.90.221.41',
        sniDomain: 'de3.klyo-edge.net',
        httpPort: 80,
        tlsPort: 443,
        sshPort: 22,
        udpgwPort: 7300,
        agentPort: 8443,
        agentSecret: generateSecureSecret('ags', 16),
        maxSessions: 800,
        activeSessions: 89,
        cpuPercent: 18,
        ramPercent: 29,
        proxy80Active: true,
        proxy443Active: true,
        status: 'online',
        latencyMs: 72,
        lastHeartbeatAt: iso(-24_000),
        createdAt: iso(-14 * 86400_000),
      },
    ],
    profiles: [
      {
        id: 'prof_orange_ws80',
        name: 'Orange CM · WebSocket HTTP 80',
        operator: 'Orange Cameroun',
        mode: 'ws_http',
        nodeId: node1Id,
        sniHost: 'm.orange.cm',
        targetPort: 80,
        payloadTemplate:
          'GET / HTTP/1.1[crlf]Host: {sni}[crlf]Upgrade: websocket[crlf]Connection: Upgrade[crlf]User-Agent: Dalvik/2.1.0[crlf][crlf]',
        active: true,
        priority: 1,
        createdAt: iso(-20 * 86400_000),
      },
      {
        id: 'prof_mtn_tls443',
        name: 'MTN CM · TLS SNI + WebSocket 443',
        operator: 'MTN Cameroun',
        mode: 'ws_tls',
        nodeId: node1Id,
        sniHost: 'cdn.mtn.cm',
        targetPort: 443,
        payloadTemplate:
          'GET /ws-ssh HTTP/1.1[crlf]Host: {host}[crlf]X-Forwarded-Host: {sni}[crlf]Upgrade: websocket[crlf]Connection: Upgrade[crlf][crlf]',
        active: true,
        priority: 2,
        createdAt: iso(-18 * 86400_000),
      },
      {
        id: 'prof_camtel_direct80',
        name: 'Camtel · Direct Upgrade 80',
        operator: 'Camtel / Blue',
        mode: 'ws_http',
        nodeId: null,
        sniHost: 'portal.camtel.cm',
        targetPort: 80,
        payloadTemplate:
          'PATCH / HTTP/1.1[crlf]Host: {sni}[crlf]Upgrade: websocket[crlf]Connection: Upgrade[crlf][crlf]',
        active: true,
        priority: 3,
        createdAt: iso(-12 * 86400_000),
      },
      {
        id: 'prof_universal_tls',
        name: 'Universel · CloudFront TLS 443',
        operator: 'Multi-Opérateurs',
        mode: 'ws_tls',
        nodeId: node2Id,
        sniHost: 'fr2.klyo-edge.net',
        targetPort: 443,
        payloadTemplate:
          'GET / HTTP/1.1[crlf]Host: {sni}[crlf]Upgrade: websocket[crlf]Connection: Upgrade[crlf][crlf]',
        active: true,
        priority: 4,
        createdAt: iso(-10 * 86400_000),
      },
    ],
    plans: [
      {
        id: planDayId,
        name: 'Pass Découverte 24h',
        audience: 'Usage ponctuel mobile',
        durationHours: 24,
        quotaBytes: 3 * 1024 ** 3,
        maxDevices: 1,
        wholesalePriceXaf: 200,
        retailPriceXaf: 350,
        active: true,
        createdAt: iso(-20 * 86400_000),
      },
      {
        id: planWeekId,
        name: 'Forfait Hebdo 7 Jours',
        audience: 'Navigation & streaming HD',
        durationHours: 168,
        quotaBytes: 25 * 1024 ** 3,
        maxDevices: 2,
        wholesalePriceXaf: 800,
        retailPriceXaf: 1200,
        active: true,
        createdAt: iso(-20 * 86400_000),
      },
      {
        id: planMonthId,
        name: 'Mensuel Illimité 30j',
        audience: 'Abonnés réguliers Android',
        durationHours: 720,
        quotaBytes: 0,
        maxDevices: 2,
        wholesalePriceXaf: 2000,
        retailPriceXaf: 3000,
        active: true,
        createdAt: iso(-20 * 86400_000),
      },
      {
        id: planProId,
        name: 'Multi-Écrans Pro 30j',
        audience: 'Familles & télétravail (5 appareils)',
        durationHours: 720,
        quotaBytes: 0,
        maxDevices: 5,
        wholesalePriceXaf: 4000,
        retailPriceXaf: 6000,
        active: true,
        createdAt: iso(-15 * 86400_000),
      },
    ],
    codes: [
      {
        id: 'code_demo_1',
        code: 'KLYO-94F2-88C1',
        planId: planMonthId,
        planName: 'Mensuel Illimité 30j',
        sshUsername: 'klyo_94f288c1',
        sshSecretHash: sha256Hex('internal_seed_1'),
        durationHours: 720,
        quotaBytes: 0,
        maxDevices: 2,
        bytesUp: 0,
        bytesDown: 0,
        status: 'unused',
        activatedAt: null,
        expiresAt: null,
        source: 'admin',
        createdAt: iso(-2 * 86400_000),
      },
      {
        id: 'code_demo_2',
        code: 'KLYO-7B3E-44M9',
        planId: planWeekId,
        planName: 'Forfait Hebdo 7 Jours',
        sshUsername: 'klyo_7b3e44m9',
        sshSecretHash: sha256Hex('internal_seed_2'),
        durationHours: 168,
        quotaBytes: 25 * 1024 ** 3,
        maxDevices: 2,
        bytesUp: 480 * 1024 ** 2,
        bytesDown: 4.2 * 1024 ** 3,
        status: 'active',
        activatedAt: iso(-3 * 86400_000),
        expiresAt: iso(4 * 86400_000),
        source: 'partner_api',
        partnerOrderId: 'ord_boutique_8841',
        createdAt: iso(-3 * 86400_000),
      },
      {
        id: 'code_demo_3',
        code: 'KLYO-5P8K-21N6',
        planId: planDayId,
        planName: 'Pass Découverte 24h',
        sshUsername: 'klyo_5p8k21n6',
        sshSecretHash: sha256Hex('internal_seed_3'),
        durationHours: 24,
        quotaBytes: 3 * 1024 ** 3,
        maxDevices: 1,
        bytesUp: 120 * 1024 ** 2,
        bytesDown: 1.6 * 1024 ** 3,
        status: 'active',
        activatedAt: iso(-18 * 3600_000),
        expiresAt: iso(6 * 3600_000),
        source: 'partner_api',
        partnerOrderId: 'ord_boutique_8892',
        createdAt: iso(-18 * 3600_000),
      },
      {
        id: 'code_demo_4',
        code: 'KLYO-3R9D-67X4',
        planId: planProId,
        planName: 'Multi-Écrans Pro 30j',
        sshUsername: 'klyo_3r9d67x4',
        sshSecretHash: sha256Hex('internal_seed_4'),
        durationHours: 720,
        quotaBytes: 0,
        maxDevices: 5,
        bytesUp: 2.1 * 1024 ** 3,
        bytesDown: 38.4 * 1024 ** 3,
        status: 'active',
        activatedAt: iso(-12 * 86400_000),
        expiresAt: iso(18 * 86400_000),
        source: 'admin',
        createdAt: iso(-12 * 86400_000),
      },
    ],
    deviceBindings: [
      {
        id: 'bind_1',
        codeId: 'code_demo_2',
        deviceFingerprintHash: sha256Hex('samsung-a54-demo-01'),
        deviceModel: 'Samsung Galaxy A54',
        lastIp: '154.72.164.22',
        lastSeenAt: iso(-120_000),
        createdAt: iso(-3 * 86400_000),
      },
      {
        id: 'bind_2',
        codeId: 'code_demo_3',
        deviceFingerprintHash: sha256Hex('tecno-camon-30-demo'),
        deviceModel: 'TECNO Camon 30',
        lastIp: '41.202.219.88',
        lastSeenAt: iso(-45_000),
        createdAt: iso(-18 * 3600_000),
      },
    ],
    sessions: [
      {
        id: 'sess_active_1',
        codeId: 'code_demo_2',
        code: 'KLYO-7B3E-44M9',
        nodeId: node1Id,
        nodeName: 'CM-Douala-Edge-01',
        profileId: 'prof_orange_ws80',
        profileName: 'Orange CM · WebSocket HTTP 80',
        deviceFingerprintHash: sha256Hex('samsung-a54-demo-01'),
        deviceModel: 'Samsung Galaxy A54',
        clientIp: '154.72.164.22',
        bytesUp: 480 * 1024 ** 2,
        bytesDown: 4.2 * 1024 ** 3,
        status: 'connected',
        connectedAt: iso(-3600_000),
        lastHeartbeatAt: iso(-30_000),
        disconnectedAt: null,
      },
      {
        id: 'sess_active_2',
        codeId: 'code_demo_3',
        code: 'KLYO-5P8K-21N6',
        nodeId: node1Id,
        nodeName: 'CM-Douala-Edge-01',
        profileId: 'prof_mtn_tls443',
        profileName: 'MTN CM · TLS SNI + WebSocket 443',
        deviceFingerprintHash: sha256Hex('tecno-camon-30-demo'),
        deviceModel: 'TECNO Camon 30',
        clientIp: '41.202.219.88',
        bytesUp: 120 * 1024 ** 2,
        bytesDown: 1.6 * 1024 ** 3,
        status: 'connected',
        connectedAt: iso(-1800_000),
        lastHeartbeatAt: iso(-20_000),
        disconnectedAt: null,
      },
    ],
    partners: [
      {
        id: 'partner_klyo_boutique',
        name: 'Boutique KLYO Indépendante',
        keyPrefix: demoPartnerKey.slice(0, 12),
        apiKeyMasked: `${demoPartnerKey.slice(0, 12)}••••••••••••`,
        apiKeyHash: sha256Hex(demoPartnerKey),
        webhookUrl: 'https://boutique.klyo-vpn.net/webhooks/panel',
        webhookSecret: demoPartnerWebhookSecret,
        webhookSecretMasked: 'whsec_klyo_••••••••',
        mode: 'wallet',
        walletBalanceXaf: 125_000,
        requestsCount: 48,
        active: true,
        createdAt: iso(-15 * 86400_000),
      },
    ],
    partnerTransactions: [
      {
        id: 'ptx_seed_1',
        partnerId: 'partner_klyo_boutique',
        partnerName: 'Boutique KLYO Indépendante',
        type: 'credit',
        amountXaf: 125_000,
        balanceAfterXaf: 125_000,
        reference: 'DEPOT-INIT-01',
        note: 'Provision initiale wallet partenaire',
        createdAt: iso(-15 * 86400_000),
      },
    ],
    webhookLogs: [
      {
        id: 'wh_seed_1',
        partnerId: 'partner_klyo_boutique',
        event: 'code.created',
        targetUrl: 'https://boutique.klyo-vpn.net/webhooks/panel',
        signature: 'hmac-sha256=89c4e1a27b3f9d0e...',
        httpStatus: 200,
        delivered: true,
        payloadPreview: '{"event":"code.created","code":"KLYO-5P8K-21N6","plan":"Pass Découverte 24h"}',
        createdAt: iso(-18 * 3600_000),
      },
    ],
    appPolicy: {
      minSupportedVersion: '1.2.0',
      latestVersion: '1.4.0',
      apkDownloadUrl: 'https://releases.klyo-vpn.net/klyo-vpn-v1.4.0.apk',
      forceUpdate: false,
      announcement: 'Profils Orange 80 & MTN TLS 443 mis à jour automatiquement.',
    },
    pendingAccountSync: [],
    pendingRevokeUsernames: [],
  };
}

let sqliteDb: DatabaseSync | null = null;
let cachedDb: PanelDatabase | null = null;
let currentDbFilePath: string = DEFAULT_SQLITE_FILE;

function ensureSchema(db: DatabaseSync): void {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    CREATE TABLE IF NOT EXISTS kv_state (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS partner_transactions (
      id TEXT PRIMARY KEY,
      partner_id TEXT NOT NULL,
      partner_name TEXT NOT NULL,
      type TEXT NOT NULL,
      amount_xaf INTEGER NOT NULL,
      balance_after_xaf INTEGER NOT NULL,
      reference TEXT NOT NULL,
      note TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS panel_users (
      id TEXT PRIMARY KEY,
      username TEXT UNIQUE NOT NULL,
      display_name TEXT NOT NULL,
      role TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      totp_secret_enc TEXT,
      totp_enabled INTEGER NOT NULL DEFAULT 0,
      credit_balance_xaf INTEGER NOT NULL DEFAULT 0,
      active INTEGER NOT NULL DEFAULT 1,
      last_login_at TEXT,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS ssh_configs (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      assignment_mode TEXT NOT NULL DEFAULT 'single',
      transport TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 0,
      fields_json TEXT NOT NULL,
      last_probe_status TEXT NOT NULL,
      last_probe_diagnostic TEXT NOT NULL,
      last_probed_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      actor_user_id TEXT NOT NULL,
      actor_username TEXT NOT NULL,
      actor_role TEXT NOT NULL,
      action TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_id TEXT NOT NULL,
      summary TEXT NOT NULL,
      ip_address TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_audit_created_at ON audit_logs(created_at DESC);
    CREATE TABLE IF NOT EXISTS panel_settings (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
}

function syncRelationalTables(sql: DatabaseSync, db: PanelDatabase): void {
  const now = new Date().toISOString();

  const upsertUser = sql.prepare(`
    INSERT INTO panel_users (id, username, display_name, role, password_hash, totp_secret_enc, totp_enabled, credit_balance_xaf, active, last_login_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      username = excluded.username,
      display_name = excluded.display_name,
      role = excluded.role,
      password_hash = excluded.password_hash,
      totp_secret_enc = excluded.totp_secret_enc,
      totp_enabled = excluded.totp_enabled,
      credit_balance_xaf = excluded.credit_balance_xaf,
      active = excluded.active,
      last_login_at = excluded.last_login_at
  `);
  for (const u of db.users) {
    upsertUser.run(
      u.id,
      u.username,
      u.displayName,
      u.role,
      u.passwordHash,
      u.totpSecretEncrypted,
      u.totpEnabled ? 1 : 0,
      u.creditBalanceXaf,
      u.active ? 1 : 0,
      u.lastLoginAt,
      u.createdAt
    );
  }
  if (db.users.length > 0) {
    const placeholders = db.users.map(() => '?').join(',');
    sql.prepare(`DELETE FROM panel_users WHERE id NOT IN (${placeholders})`).run(
      ...db.users.map((u) => u.id)
    );
  }

  const upsertCfg = sql.prepare(`
    INSERT INTO ssh_configs (id, name, assignment_mode, transport, active, fields_json, last_probe_status, last_probe_diagnostic, last_probed_at, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      assignment_mode = excluded.assignment_mode,
      transport = excluded.transport,
      active = excluded.active,
      fields_json = excluded.fields_json,
      last_probe_status = excluded.last_probe_status,
      last_probe_diagnostic = excluded.last_probe_diagnostic,
      last_probed_at = excluded.last_probed_at,
      updated_at = excluded.updated_at
  `);
  for (const cfg of db.sshConfigs) {
    upsertCfg.run(
      cfg.id,
      cfg.name,
      cfg.assignmentMode,
      cfg.transport,
      cfg.active ? 1 : 0,
      JSON.stringify(cfg.fields),
      cfg.lastProbeStatus,
      cfg.lastProbeDiagnostic,
      cfg.lastProbedAt,
      cfg.createdAt,
      cfg.updatedAt
    );
  }
  if (db.sshConfigs.length === 0) {
    sql.exec('DELETE FROM ssh_configs');
  } else {
    const placeholders = db.sshConfigs.map(() => '?').join(',');
    sql.prepare(`DELETE FROM ssh_configs WHERE id NOT IN (${placeholders})`).run(
      ...db.sshConfigs.map((c) => c.id)
    );
  }

  sql.prepare(`
    INSERT INTO panel_settings (key, value_json, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
  `).run('main', JSON.stringify(db.settings), now);
}

export function initStore(dbFilePath: string = DEFAULT_SQLITE_FILE): void {
  currentDbFilePath = dbFilePath;
  const dir = path.dirname(dbFilePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  sqliteDb = new DatabaseSync(dbFilePath);
  ensureSchema(sqliteDb);
  cachedDb = null;
}

export function getCurrentDbPath(): string {
  return currentDbFilePath;
}

function hydrateWithMigrations(parsed: Partial<PanelDatabase>): PanelDatabase {
  const seed = createSeedDatabase();
  const merged: PanelDatabase = {
    ...seed,
    ...parsed,
    users: Array.isArray(parsed.users) ? parsed.users : [],
    sshConfigs: Array.isArray(parsed.sshConfigs) ? parsed.sshConfigs : seed.sshConfigs,
    auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : [],
    settings: parsed.settings ? { ...seed.settings, ...parsed.settings } : seed.settings,
    partnerTransactions: parsed.partnerTransactions ?? seed.partnerTransactions,
    pendingAccountSync: parsed.pendingAccountSync ?? [],
    pendingRevokeUsernames: parsed.pendingRevokeUsernames ?? [],
  };

  // Non-destructive migration: if legacy adminCredentialHash exists without an owner user, create owner record
  if (merged.adminCredentialHash && !merged.users.some((u) => u.role === 'owner')) {
    merged.users.unshift({
      id: 'user_owner_primary',
      username: 'owner',
      displayName: 'Propriétaire Principal',
      role: 'owner',
      passwordHash: merged.adminCredentialHash,
      totpSecretEncrypted: null,
      totpEnabled: false,
      creditBalanceXaf: 0,
      active: true,
      lastLoginAt: null,
      createdAt: new Date().toISOString(),
    });
  }

  return merged;
}

export function getDb(): PanelDatabase {
  if (cachedDb) return cachedDb;
  const sql = getSqlite();
  const row = sql
    .prepare('SELECT value_json FROM kv_state WHERE key = ?')
    .get('panel_state') as { value_json: string } | undefined;

  if (row?.value_json) {
    try {
      const parsed = JSON.parse(row.value_json) as Partial<PanelDatabase>;
      cachedDb = hydrateWithMigrations(parsed);
      return cachedDb;
    } catch {
      // fallback
    }
  }

  // Migrate legacy JSON if present
  if (currentDbFilePath === DEFAULT_SQLITE_FILE && fs.existsSync(LEGACY_JSON_FILE)) {
    try {
      const legacy = JSON.parse(fs.readFileSync(LEGACY_JSON_FILE, 'utf8')) as Partial<PanelDatabase>;
      cachedDb = hydrateWithMigrations(legacy);
      saveDb();
      return cachedDb;
    } catch {
      // ignore corrupted legacy
    }
  }

  cachedDb = createSeedDatabase();
  saveDb();
  return cachedDb;
}

function getSqlite(): DatabaseSync {
  if (!sqliteDb) {
    initStore(currentDbFilePath);
  }
  return sqliteDb!;
}

export function saveDb(): void {
  if (!cachedDb) return;
  const sql = getSqlite();
  const now = new Date().toISOString();
  const stmt = sql.prepare(`
    INSERT INTO kv_state (key, value_json, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET
      value_json = excluded.value_json,
      updated_at = excluded.updated_at
  `);
  stmt.run('panel_state', JSON.stringify(cachedDb), now);
  syncRelationalTables(sql, cachedDb);
}

export function appendAuditLog(entry: Omit<AuditLogEntry, 'id' | 'createdAt'>): AuditLogEntry {
  const db = getDb();
  const record: AuditLogEntry = {
    ...entry,
    id: generateSecureSecret('aud', 6),
    createdAt: new Date().toISOString(),
  };
  db.auditLogs.unshift(record);
  if (db.auditLogs.length > 300) {
    db.auditLogs.length = 300;
  }
  const sql = getSqlite();
  sql.prepare(`
    INSERT INTO audit_logs
    (id, actor_user_id, actor_username, actor_role, action, target_type, target_id, summary, ip_address, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    record.id,
    record.actorUserId,
    record.actorUsername,
    record.actorRole,
    record.action,
    record.targetType,
    record.targetId,
    record.summary,
    record.ipAddress,
    record.createdAt
  );
  saveDb();
  return record;
}

export function recordPartnerTransaction(tx: PartnerWalletTransaction): void {
  const db = getDb();
  db.partnerTransactions.unshift(tx);
  if (db.partnerTransactions.length > 100) {
    db.partnerTransactions.length = 100;
  }
  const sql = getSqlite();
  sql.prepare(`
    INSERT OR IGNORE INTO partner_transactions
    (id, partner_id, partner_name, type, amount_xaf, balance_after_xaf, reference, note, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    tx.id,
    tx.partnerId,
    tx.partnerName,
    tx.type,
    tx.amountXaf,
    tx.balanceAfterXaf,
    tx.reference,
    tx.note,
    tx.createdAt
  );
  saveDb();
}

export function createSqliteBackupFile(targetPath: string): void {
  const sql = getSqlite();
  const safePath = targetPath.replace(/'/g, "''");
  sql.exec(`VACUUM INTO '${safePath}'`);
}

export function reapStaleSessions(nowMs: number = Date.now(), timeoutMs = 120_000): number {
  const db = getDb();
  let reaped = 0;
  for (const sess of db.sessions) {
    if (sess.status !== 'connected' || !sess.clientSessionUuid) continue;
    const lastMs = new Date(sess.lastHeartbeatAt).getTime();
    if (Number.isFinite(lastMs) && nowMs - lastMs > timeoutMs) {
      sess.status = 'disconnected';
      sess.closeReason = 'heartbeat_timeout';
      sess.disconnectedAt = new Date(nowMs).toISOString();
      const node = db.nodes.find((n) => n.id === sess.nodeId);
      if (node && node.activeSessions > 0) node.activeSessions -= 1;
      reaped += 1;
    }
  }
  if (reaped > 0) {
    saveDb();
  }
  return reaped;
}

export function closeStoreForTests(): void {
  if (sqliteDb) {
    sqliteDb.close();
    sqliteDb = null;
  }
  cachedDb = null;
  inMemoryFallbackKey = null;
}

export function sanitizeUserForResponse(u: StoredPanelUser): PanelUser {
  return {
    id: u.id,
    username: u.username,
    displayName: u.displayName,
    role: u.role,
    active: u.active,
    totpEnabled: u.totpEnabled,
    creditBalanceXaf: u.creditBalanceXaf,
    lastLoginAt: u.lastLoginAt,
    createdAt: u.createdAt,
  };
}

export function sanitizeSshConfigForResponse(cfg: StoredSshConfig): SshConfig {
  return {
    id: cfg.id,
    name: cfg.name,
    assignmentMode: cfg.assignmentMode,
    transport: cfg.transport as SshTransportMode,
    active: cfg.active,
    notes: cfg.notes,
    fields: {
      host: cfg.fields.host,
      port: cfg.fields.port,
      authMethods: cfg.fields.authMethods as SshAuthMethod[],
      username: cfg.fields.username,
      passwordMasked: cfg.fields.passwordEncrypted ? '••••••••••••' : '',
      proxyHost: cfg.fields.proxyHost,
      proxyPort: cfg.fields.proxyPort,
      httpMethod: cfg.fields.httpMethod,
      payloadTemplate: cfg.fields.payloadTemplate,
      sniHost: cfg.fields.sniHost,
      hostKeyFingerprintSha256: cfg.fields.hostKeyFingerprintSha256,
      hostKeyFingerprintMd5: cfg.fields.hostKeyFingerprintMd5,
      fingerprintVerified: cfg.fields.fingerprintVerified,
      dnsServers: cfg.fields.dnsServers,
      udpgwPort: cfg.fields.udpgwPort ?? null,
    },
    lastProbeStatus: cfg.lastProbeStatus,
    lastProbeDiagnostic: cfg.lastProbeDiagnostic,
    lastProbedAt: cfg.lastProbedAt,
    createdAt: cfg.createdAt,
    updatedAt: cfg.updatedAt,
  };
}
