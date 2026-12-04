export type NodeHealthStatus = 'online' | 'degraded' | 'offline';
export type TunnelMode = 'ws_http' | 'ws_tls';
export type VpnCodeStatus = 'unused' | 'active' | 'expired' | 'exhausted' | 'revoked';
export type UserRole = 'owner' | 'support' | 'reseller';
export type SshTransportMode = 'DIRECT_TARGET' | 'HTTP_PROXY';
export type SshAuthMethod = 'password' | 'keyboard-interactive';

export interface PanelUser {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
  active: boolean;
  totpEnabled: boolean;
  creditBalanceXaf: number;
  lastLoginAt: string | null;
  createdAt: string;
}

export interface SshConfigFields {
  host: string;
  port: number;
  authMethods: SshAuthMethod[];
  username: string;
  passwordMasked: string;
  proxyHost: string;
  proxyPort: number;
  httpMethod: string;
  payloadTemplate: string;
  sniHost: string;
  hostKeyFingerprintSha256: string;
  hostKeyFingerprintMd5: string;
  fingerprintVerified: boolean;
  dnsServers: string[];
  udpgwPort?: number | null;
}

export interface SshConfig {
  id: string;
  name: string;
  assignmentMode: 'single';
  transport: SshTransportMode;
  active: boolean;
  notes: string;
  fields: SshConfigFields;
  lastProbeStatus: 'verified' | 'reachable_unverified' | 'unreachable' | 'untested';
  lastProbeDiagnostic: string;
  lastProbedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AuditLogEntry {
  id: string;
  actorUserId: string;
  actorUsername: string;
  actorRole: UserRole | 'system';
  action: string;
  targetType: string;
  targetId: string;
  summary: string;
  ipAddress: string;
  createdAt: string;
}

export interface PanelSettings {
  publicApiUrl: string;
  telegramChatId: string;
  telegramBotConfigured: boolean;
  telegramAlertOnCodeCreate: boolean;
  telegramAlertOnSecurity: boolean;
  telegramAlertOnNodeDown: boolean;
}

export interface VpsNode {
  id: string;
  name: string;
  country: string;
  city: string;
  host: string;
  ipAddress: string;
  sniDomain: string;
  httpPort: number;
  tlsPort: number;
  sshPort: number;
  udpgwPort: number;
  agentPort: number;
  agentSecret: string;
  maxSessions: number;
  activeSessions: number;
  cpuPercent: number;
  ramPercent: number;
  proxy80Active: boolean;
  proxy443Active: boolean;
  status: NodeHealthStatus;
  latencyMs: number;
  lastHeartbeatAt: string;
  sshFingerprintSha256?: string;
  sshFingerprintMd5?: string;
  createdAt: string;
}

export interface NodeProbeReport {
  nodeId: string;
  targetHost: string;
  tcp80Ok: boolean;
  handshake101Ok: boolean;
  tls443Ok: boolean;
  latencyMs: number;
  status: NodeHealthStatus;
  diagnostic: string;
  checkedAt: string;
}

export interface TunnelProfile {
  id: string;
  name: string;
  operator: string;
  mode: TunnelMode;
  nodeId: string | null;
  sniHost: string;
  targetPort: number;
  payloadTemplate: string;
  active: boolean;
  priority: number;
  createdAt: string;
}

export interface VpnPlan {
  id: string;
  name: string;
  audience: string;
  durationHours: number;
  quotaBytes: number; // 0 = illimité
  maxDevices: number;
  wholesalePriceXaf: number;
  retailPriceXaf: number;
  active: boolean;
  createdAt: string;
}

export interface DeviceBinding {
  id: string;
  codeId: string;
  deviceFingerprintHash: string;
  deviceModel: string;
  lastIp: string;
  lastSeenAt: string;
  createdAt: string;
}

export interface VpnCode {
  id: string;
  code: string;
  planId: string;
  planName: string;
  sshUsername: string;
  sshSecretHash: string;
  durationHours: number;
  quotaBytes: number;
  maxDevices: number;
  bytesUp: number;
  bytesDown: number;
  status: VpnCodeStatus;
  activatedAt: string | null;
  expiresAt: string | null;
  source: 'admin' | 'partner_api' | 'reseller';
  ownerUserId?: string;
  ownerUsername?: string;
  sshConfigId?: string | null;
  partnerOrderId?: string;
  createdAt: string;
}

export interface TunnelSession {
  id: string;
  codeId: string;
  code: string;
  nodeId: string;
  nodeName: string;
  profileId: string;
  profileName: string;
  sshConfigId?: string | null;
  clientSessionUuid?: string;
  lastHeartbeatId?: string;
  recentHeartbeatIds?: string[];
  closeReason?: string | null;
  deviceFingerprintHash: string;
  deviceModel: string;
  clientIp: string;
  bytesUp: number;
  bytesDown: number;
  status: 'connected' | 'disconnected';
  connectedAt: string;
  lastHeartbeatAt: string;
  disconnectedAt: string | null;
}

export interface PartnerApiKey {
  id: string;
  name: string;
  keyPrefix: string;
  apiKeyMasked: string;
  webhookUrl: string;
  webhookSecretMasked: string;
  mode: 'direct' | 'wallet';
  walletBalanceXaf: number;
  requestsCount: number;
  active: boolean;
  createdAt: string;
}

export interface PartnerWalletTransaction {
  id: string;
  partnerId: string;
  partnerName: string;
  type: 'credit' | 'debit';
  amountXaf: number;
  balanceAfterXaf: number;
  reference: string;
  note: string;
  createdAt: string;
}

export interface WebhookDeliveryLog {
  id: string;
  partnerId: string;
  event: string;
  targetUrl: string;
  signature: string;
  httpStatus: number;
  delivered: boolean;
  payloadPreview: string;
  createdAt: string;
}

export interface AndroidAppPolicy {
  minSupportedVersion: string;
  latestVersion: string;
  apkDownloadUrl: string;
  forceUpdate: boolean;
  announcement: string;
}

export interface AdminOverviewStats {
  onlineNodes: number;
  totalNodes: number;
  activeCodes: number;
  totalCodes: number;
  connectedSessions: number;
  totalCapacity: number;
  totalTrafficBytes: number;
  partnerRequests24h: number;
  verifiedSshConfigs?: number;
  resellerCreditBalanceXaf?: number;
}

export interface ClientBootstrapNode {
  id: string;
  name: string;
  country: string;
  city: string;
  host: string;
  httpPort: number;
  tlsPort: number;
  latencyMs: number;
  loadPercent: number;
  sshFingerprintSha256?: string;
  sshFingerprintMd5?: string;
}

export interface ClientBootstrapProfile {
  id: string;
  name: string;
  operator: string;
  mode: TunnelMode;
  nodeId: string | null;
  sniHost: string;
  targetPort: number;
  renderedPayloadPreview: string;
  payloadTemplate: string;
}

export interface ClientAssignedSshConfig {
  id: string;
  name: string;
  assignmentMode: 'single';
  transport: SshTransportMode;
  fields: {
    host: string;
    port: number;
    authMethods: SshAuthMethod[];
    username: string;
    password: string;
    proxyHost: string;
    proxyPort: number;
    httpMethod: string;
    payloadTemplate: string;
    sniHost: string;
    hostKeyFingerprintSha256: string;
    hostKeyFingerprintMd5: string;
    dnsServers: string[];
    udpgwPort?: number | null;
  };
}

export interface ClientBootstrapResponse {
  sessionToken: string;
  code: string;
  planName: string;
  effectiveStatus: 'active' | 'expiring_soon';
  expiresAt: string;
  remainingSeconds: number;
  quotaBytes: number;
  usedBytes: number;
  maxDevices: number;
  boundDevicesCount: number;
  tunnelAccount: {
    username: string;
    ephemeralToken: string;
  };
  assignedConfig?: ClientAssignedSshConfig | null;
  nodes: ClientBootstrapNode[];
  profiles: ClientBootstrapProfile[];
  appPolicy: AndroidAppPolicy;
  clientCapabilities?: {
    schemaVersion: number;
    explicitSession: boolean;
    udpgwSupported: boolean;
  };
}
