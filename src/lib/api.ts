import type {
  AdminOverviewStats,
  AndroidAppPolicy,
  AuditLogEntry,
  ClientBootstrapResponse,
  DeviceBinding,
  NodeProbeReport,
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
} from '../shared/types';

export interface EnrichedVpnCode extends VpnCode {
  effectiveStatus: VpnCode['status'] | 'expiring_soon';
  remainingBytes: number | null;
  remainingSeconds: number | null;
  boundDevicesCount: number;
  boundDevices: DeviceBinding[];
}

export interface AndroidKitFile {
  path: string;
  label: string;
  language: string;
  content: string;
}

export interface SshFingerprintProbeReport {
  reachable: boolean;
  proxyReachable?: boolean;
  banner: string;
  keyType: string;
  sha256Fingerprint: string;
  md5Fingerprint: string;
  latencyMs: number;
  diagnostic: string;
  checkedAt: string;
}

export type LoginResponse =
  | { token: string; user?: PanelUser; requires2fa?: false }
  | { requires2fa: true; challengeToken: string; username: string };

async function requestJson<T>(
  url: string,
  options: RequestInit = {},
  token?: string | null
): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  const res = await fetch(url, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Erreur HTTP ${res.status}`);
  }
  return data as T;
}

async function downloadAuthenticatedBlob(url: string, token: string, defaultFilename: string) {
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error || `Erreur téléchargement (${res.status})`);
  }
  const disposition = res.headers.get('content-disposition') || '';
  const match = disposition.match(/filename="?([^"]+)"?/i);
  const filename = match?.[1] || defaultFilename;
  const blob = await res.blob();
  const objUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(objUrl), 1500);
}

export const panelApi = {
  getAuthStatus: () =>
    requestJson<{ needsClaim: boolean; envOverrideActive: boolean }>('/api/admin/auth/status'),

  claimAdmin: (password: string, username?: string) =>
    requestJson<{ token: string; user?: PanelUser }>('/api/admin/auth/claim', {
      method: 'POST',
      body: JSON.stringify({ password, username }),
    }),

  loginAdmin: (password: string, username?: string, totpCode?: string) =>
    requestJson<LoginResponse>('/api/admin/auth/login', {
      method: 'POST',
      body: JSON.stringify({ password, username, totpCode }),
    }),

  verifyLogin2fa: (challengeToken: string, totpCode: string) =>
    requestJson<{ token: string; user?: PanelUser }>('/api/admin/auth/login', {
      method: 'POST',
      body: JSON.stringify({ challengeToken, totpCode }),
    }),

  getMe: (token: string) =>
    requestJson<{ user: PanelUser }>('/api/admin/auth/me', {}, token),

  setup2fa: (token: string) =>
    requestJson<{ secret: string; otpAuthUri: string; qrDataUrl: string; setupToken: string }>(
      '/api/admin/auth/2fa/setup',
      { method: 'POST' },
      token
    ),

  confirm2fa: (token: string, setupToken: string, totpCode: string) =>
    requestJson<{ user: PanelUser }>(
      '/api/admin/auth/2fa/confirm',
      { method: 'POST', body: JSON.stringify({ setupToken, totpCode }) },
      token
    ),

  disable2fa: (token: string, password: string) =>
    requestJson<{ user: PanelUser }>(
      '/api/admin/auth/2fa/disable',
      { method: 'POST', body: JSON.stringify({ password }) },
      token
    ),

  getOverview: (token: string) =>
    requestJson<AdminOverviewStats>('/api/admin/overview', {}, token),

  // --- Team & Audit ---
  getUsers: (token: string) =>
    requestJson<{ users: PanelUser[] }>('/api/admin/users', {}, token),

  createUser: (
    token: string,
    payload: {
      username: string;
      displayName: string;
      password: string;
      role: UserRole;
      creditBalanceXaf: number;
    }
  ) =>
    requestJson<{ user: PanelUser }>(
      '/api/admin/users',
      { method: 'POST', body: JSON.stringify(payload) },
      token
    ),

  updateUser: (
    token: string,
    id: string,
    payload: Partial<{
      displayName: string;
      role: UserRole;
      active: boolean;
      password: string;
    }>
  ) =>
    requestJson<{ user: PanelUser }>(
      `/api/admin/users/${id}`,
      { method: 'PATCH', body: JSON.stringify(payload) },
      token
    ),

  adjustUserCredits: (token: string, id: string, amountXaf: number) =>
    requestJson<{ user: PanelUser }>(
      `/api/admin/users/${id}/credits`,
      { method: 'POST', body: JSON.stringify({ amountXaf }) },
      token
    ),

  deleteUser: (token: string, id: string) =>
    requestJson<{ deleted: boolean }>(`/api/admin/users/${id}`, { method: 'DELETE' }, token),

  getAuditLogs: (token: string) =>
    requestJson<{ logs: AuditLogEntry[] }>('/api/admin/audit', {}, token),

  // --- SSH Configurations (fields + single) ---
  getSshConfigs: (token: string) =>
    requestJson<{ configs: SshConfig[] }>('/api/admin/ssh-configs', {}, token),

  createSshConfig: (
    token: string,
    payload: {
      name: string;
      transport: SshTransportMode;
      active: boolean;
      notes: string;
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
  ) =>
    requestJson<{ config: SshConfig }>(
      '/api/admin/ssh-configs',
      { method: 'POST', body: JSON.stringify(payload) },
      token
    ),

  updateSshConfig: (
    token: string,
    id: string,
    payload: Partial<{
      name: string;
      transport: SshTransportMode;
      active: boolean;
      notes: string;
      fields: Partial<{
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
        udpgwPort: number | null;
      }>;
    }>
  ) =>
    requestJson<{ config: SshConfig }>(
      `/api/admin/ssh-configs/${id}`,
      { method: 'PATCH', body: JSON.stringify(payload) },
      token
    ),

  duplicateSshConfig: (token: string, id: string) =>
    requestJson<{ config: SshConfig }>(
      `/api/admin/ssh-configs/${id}/duplicate`,
      { method: 'POST' },
      token
    ),

  toggleSshConfig: (token: string, id: string, active: boolean) =>
    requestJson<{ config: SshConfig }>(
      `/api/admin/ssh-configs/${id}/toggle`,
      { method: 'POST', body: JSON.stringify({ active }) },
      token
    ),

  probeSshFingerprint: (token: string, id: string) =>
    requestJson<{ config: SshConfig; report: SshFingerprintProbeReport }>(
      `/api/admin/ssh-configs/${id}/probe-fingerprint`,
      { method: 'POST' },
      token
    ),

  deleteSshConfig: (token: string, id: string) =>
    requestJson<{ deleted: boolean }>(`/api/admin/ssh-configs/${id}`, { method: 'DELETE' }, token),

  // --- VPS Nodes ---
  getNodes: (token: string) =>
    requestJson<{ nodes: VpsNode[] }>('/api/admin/nodes', {}, token),

  createNode: (
    token: string,
    payload: {
      name: string;
      country: string;
      city: string;
      host: string;
      ipAddress: string;
      sniDomain: string;
      maxSessions: number;
    }
  ) =>
    requestJson<{ node: VpsNode }>(
      '/api/admin/nodes',
      { method: 'POST', body: JSON.stringify(payload) },
      token
    ),

  updateNode: (
    token: string,
    id: string,
    payload: Partial<{
      name: string;
      country: string;
      city: string;
      host: string;
      ipAddress: string;
      sniDomain: string;
      maxSessions: number;
      httpPort: number;
      tlsPort: number;
    }>
  ) =>
    requestJson<{ node: VpsNode }>(
      `/api/admin/nodes/${id}`,
      { method: 'PATCH', body: JSON.stringify(payload) },
      token
    ),

  probeNode: (token: string, id: string) =>
    requestJson<{ node: VpsNode; report: NodeProbeReport }>(
      `/api/admin/nodes/${id}/probe`,
      { method: 'POST' },
      token
    ),

  deleteNode: (token: string, id: string) =>
    requestJson<{ deleted: boolean }>(`/api/admin/nodes/${id}`, { method: 'DELETE' }, token),

  getNodeInstallScript: (token: string, id: string) =>
    requestJson<{ nodeId: string; nodeName: string; script: string }>(
      `/api/admin/nodes/${id}/install-script`,
      {},
      token
    ),

  // --- Payloads ---
  getProfiles: (token: string) =>
    requestJson<{ profiles: TunnelProfile[] }>('/api/admin/profiles', {}, token),

  createProfile: (
    token: string,
    payload: {
      name: string;
      operator: string;
      mode: 'ws_http' | 'ws_tls';
      nodeId: string | null;
      sniHost: string;
      payloadTemplate: string;
    }
  ) =>
    requestJson<{ profile: TunnelProfile }>(
      '/api/admin/profiles',
      { method: 'POST', body: JSON.stringify(payload) },
      token
    ),

  updateProfile: (
    token: string,
    id: string,
    payload: Partial<{
      name: string;
      operator: string;
      mode: 'ws_http' | 'ws_tls';
      nodeId: string | null;
      sniHost: string;
      payloadTemplate: string;
      active: boolean;
    }>
  ) =>
    requestJson<{ profile: TunnelProfile }>(
      `/api/admin/profiles/${id}`,
      { method: 'PATCH', body: JSON.stringify(payload) },
      token
    ),

  toggleProfile: (token: string, id: string, active: boolean) =>
    requestJson<{ profile: TunnelProfile }>(
      `/api/admin/profiles/${id}`,
      { method: 'PATCH', body: JSON.stringify({ active }) },
      token
    ),

  deleteProfile: (token: string, id: string) =>
    requestJson<{ deleted: boolean }>(`/api/admin/profiles/${id}`, { method: 'DELETE' }, token),

  // --- Plans & Codes ---
  getPlans: (token: string) =>
    requestJson<{ plans: VpnPlan[] }>('/api/admin/plans', {}, token),

  createPlan: (
    token: string,
    payload: {
      name: string;
      audience: string;
      durationHours: number;
      quotaGb: number;
      maxDevices: number;
      wholesalePriceXaf: number;
      retailPriceXaf: number;
    }
  ) =>
    requestJson<{ plan: VpnPlan }>(
      '/api/admin/plans',
      { method: 'POST', body: JSON.stringify(payload) },
      token
    ),

  updatePlan: (
    token: string,
    id: string,
    payload: Partial<{
      name: string;
      audience: string;
      durationHours: number;
      quotaGb: number;
      maxDevices: number;
      wholesalePriceXaf: number;
      retailPriceXaf: number;
      active: boolean;
    }>
  ) =>
    requestJson<{ plan: VpnPlan }>(
      `/api/admin/plans/${id}`,
      { method: 'PATCH', body: JSON.stringify(payload) },
      token
    ),

  getCodes: (token: string) =>
    requestJson<{ codes: EnrichedVpnCode[] }>('/api/admin/codes', {}, token),

  generateCodes: (token: string, planId: string, quantity: number, sshConfigId?: string | null) =>
    requestJson<{ created: VpnCode[]; resellerCreditBalanceXaf?: number }>(
      '/api/admin/codes',
      { method: 'POST', body: JSON.stringify({ planId, quantity, sshConfigId }) },
      token
    ),

  topupCode: (token: string, id: string, extraHours: number, extraGb: number) =>
    requestJson<{ code: VpnCode }>(
      `/api/admin/codes/${id}/topup`,
      { method: 'POST', body: JSON.stringify({ extraHours, extraGb }) },
      token
    ),

  revokeCode: (token: string, id: string) =>
    requestJson<{ code: VpnCode }>(`/api/admin/codes/${id}/revoke`, { method: 'POST' }, token),

  reactivateCode: (token: string, id: string) =>
    requestJson<{ code: VpnCode }>(`/api/admin/codes/${id}/reactivate`, { method: 'POST' }, token),

  unbindDevice: (token: string, codeId: string, bindingId: string) =>
    requestJson<{ deleted: boolean }>(
      `/api/admin/codes/${codeId}/devices/${bindingId}`,
      { method: 'DELETE' },
      token
    ),

  deleteCode: (token: string, id: string) =>
    requestJson<{ deleted: boolean }>(`/api/admin/codes/${id}`, { method: 'DELETE' }, token),

  getSessions: (token: string) =>
    requestJson<{ sessions: TunnelSession[] }>('/api/admin/sessions', {}, token),

  disconnectSession: (token: string, id: string) =>
    requestJson<{ session: TunnelSession }>(
      `/api/admin/sessions/${id}/disconnect`,
      { method: 'POST' },
      token
    ),

  // --- Partners ---
  getPartners: (token: string) =>
    requestJson<{
      partners: PartnerApiKey[];
      webhookLogs: WebhookDeliveryLog[];
      transactions: PartnerWalletTransaction[];
    }>('/api/admin/partners', {}, token),

  createPartner: (
    token: string,
    payload: { name: string; webhookUrl: string; mode: 'direct' | 'wallet'; walletBalanceXaf: number }
  ) =>
    requestJson<{
      partner: PartnerApiKey;
      plaintextCredentials: { apiKey: string; webhookSecret: string };
    }>('/api/admin/partners', { method: 'POST', body: JSON.stringify(payload) }, token),

  updatePartner: (
    token: string,
    id: string,
    payload: Partial<{
      name: string;
      webhookUrl: string;
      mode: 'direct' | 'wallet';
      active: boolean;
      rotateKey: boolean;
    }>
  ) =>
    requestJson<{ partner: PartnerApiKey; rotatedApiKey?: string }>(
      `/api/admin/partners/${id}`,
      { method: 'PATCH', body: JSON.stringify(payload) },
      token
    ),

  topupPartnerWallet: (token: string, id: string, amountXaf: number, note: string) =>
    requestJson<{ partner: PartnerApiKey }>(
      `/api/admin/partners/${id}/topup`,
      { method: 'POST', body: JSON.stringify({ amountXaf, note }) },
      token
    ),

  deletePartner: (token: string, id: string) =>
    requestJson<{ deleted: boolean }>(`/api/admin/partners/${id}`, { method: 'DELETE' }, token),

  testPartnerWebhook: (token: string, id: string) =>
    requestJson<{ log: WebhookDeliveryLog }>(
      `/api/admin/partners/${id}/test-webhook`,
      { method: 'POST' },
      token
    ),

  runSandboxOrder: (token: string, partnerId: string, planId: string) =>
    requestJson<{
      orderId: string;
      mode: string;
      chargedXaf: number;
      walletBalanceXaf: number;
      code: {
        code: string;
        planName: string;
        durationHours: number;
        quotaBytes: number;
        maxDevices: number;
        status: string;
      };
      webhookLog: WebhookDeliveryLog;
    }>(
      `/api/admin/partners/${partnerId}/sandbox-order`,
      { method: 'POST', body: JSON.stringify({ planId }) },
      token
    ),

  // --- Settings, Backup & Android Export ---
  getSettings: (token: string) =>
    requestJson<{ settings: PanelSettings; encryptionKeyConfiguredFromEnv?: boolean }>(
      '/api/admin/settings',
      {},
      token
    ),

  updateSettings: (
    token: string,
    payload: Partial<PanelSettings> & { telegramBotToken?: string }
  ) =>
    requestJson<{ settings: PanelSettings }>(
      '/api/admin/settings',
      { method: 'PUT', body: JSON.stringify(payload) },
      token
    ),

  testTelegram: (token: string) =>
    requestJson<{ sent: boolean }>('/api/admin/settings/test-telegram', { method: 'POST' }, token),

  downloadSqliteBackup: (token: string) =>
    downloadAuthenticatedBlob('/api/admin/backup/sqlite', token, 'klyo-panel-backup.db'),

  getAppPolicy: (token: string) =>
    requestJson<{ policy: AndroidAppPolicy }>('/api/admin/app-policy', {}, token),

  updateAppPolicy: (token: string, policy: AndroidAppPolicy) =>
    requestJson<{ policy: AndroidAppPolicy }>(
      '/api/admin/app-policy',
      { method: 'PUT', body: JSON.stringify(policy) },
      token
    ),

  getAndroidKit: (token: string) =>
    requestJson<{ files: AndroidKitFile[] }>('/api/admin/android-kit', {}, token),

  downloadAndroidZip: (token: string, apiUrl?: string) => {
    const qs = apiUrl ? `?apiUrl=${encodeURIComponent(apiUrl)}` : '';
    return downloadAuthenticatedBlob(
      `/api/admin/android-kit/export.zip${qs}`,
      token,
      'klyo-android-app.zip'
    );
  },
};

export const clientApi = {
  bootstrap: (code: string, deviceId: string, deviceModel: string) =>
    requestJson<ClientBootstrapResponse>('/api/v1/client/activate', {
      method: 'POST',
      body: JSON.stringify({ code, device_id: deviceId, device_model: deviceModel, app_version: '1.4.0' }),
    }),

  connect: (sessionToken: string, nodeId: string, profileId: string, sshConfigId?: string) =>
    requestJson<{
      tunnelId: string;
      handshake: {
        target: string;
        sni: string | null;
        sentPayload: string;
        proxyResponse: string;
        sshCipher: string;
        tunInterface: string;
      };
    }>('/api/v1/client/session/start', {
      method: 'POST',
      body: JSON.stringify({
        session_token: sessionToken,
        node_id: nodeId,
        profile_id: profileId,
        ssh_config_id: sshConfigId,
      }),
    }),

  heartbeat: (sessionToken: string, tunnelId: string, bytesUp: number, bytesDown: number) =>
    requestJson<{
      authorized: boolean;
      usedBytes: number;
      remainingBytes: number | null;
      remainingSeconds: number | null;
      reason?: string;
    }>('/api/v1/client/heartbeat', {
      method: 'POST',
      body: JSON.stringify({
        session_token: sessionToken,
        tunnel_id: tunnelId,
        bytes_up: bytesUp,
        bytes_down: bytesDown,
      }),
    }),

  disconnect: (sessionToken: string, tunnelId: string) =>
    requestJson<{ disconnected: boolean }>('/api/v1/client/disconnect', {
      method: 'POST',
      body: JSON.stringify({ session_token: sessionToken, tunnel_id: tunnelId }),
    }),
};
