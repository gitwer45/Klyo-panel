import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  AndroidAppPolicy,
  DeviceBinding,
  PartnerApiKey,
  PartnerWalletTransaction,
  TunnelProfile,
  TunnelSession,
  VpnCode,
  VpnPlan,
  VpsNode,
  WebhookDeliveryLog,
} from '../src/shared/types';
import { generateSecureSecret, sha256Hex } from './cryptoUtils';

export interface StoredPartnerRecord extends PartnerApiKey {
  apiKeyHash: string;
  webhookSecret: string;
}

export interface PendingVpsAccountSync {
  username: string;
  ephemeralPassword: string;
  expiresAt: string;
}

export interface PanelDatabase {
  adminCredentialHash: string | null;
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

function createSeedDatabase(): PanelDatabase {
  const now = Date.now();
  const iso = (offsetMs = 0) => new Date(now + offsetMs).toISOString();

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
  `);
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

function getSqlite(): DatabaseSync {
  if (!sqliteDb) {
    initStore(currentDbFilePath);
  }
  return sqliteDb!;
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
      const seed = createSeedDatabase();
      cachedDb = {
        ...seed,
        ...parsed,
        partnerTransactions: parsed.partnerTransactions ?? seed.partnerTransactions,
        pendingAccountSync: parsed.pendingAccountSync ?? [],
        pendingRevokeUsernames: parsed.pendingRevokeUsernames ?? [],
      };
      return cachedDb;
    } catch {
      // fallback to legacy or seed
    }
  }

  // Migrate legacy JSON if present
  if (currentDbFilePath === DEFAULT_SQLITE_FILE && fs.existsSync(LEGACY_JSON_FILE)) {
    try {
      const legacy = JSON.parse(fs.readFileSync(LEGACY_JSON_FILE, 'utf8')) as Partial<PanelDatabase>;
      const seed = createSeedDatabase();
      cachedDb = {
        ...seed,
        ...legacy,
        partnerTransactions: legacy.partnerTransactions ?? seed.partnerTransactions,
        pendingAccountSync: legacy.pendingAccountSync ?? [],
        pendingRevokeUsernames: legacy.pendingRevokeUsernames ?? [],
      };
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

export function closeStoreForTests(): void {
  if (sqliteDb) {
    sqliteDb.close();
    sqliteDb = null;
  }
  cachedDb = null;
}
