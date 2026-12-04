import type {
  AdminOverviewStats,
  AndroidAppPolicy,
  ClientBootstrapResponse,
  DeviceBinding,
  NodeProbeReport,
  PartnerApiKey,
  PartnerWalletTransaction,
  TunnelProfile,
  TunnelSession,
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

export const panelApi = {
  getAuthStatus: () =>
    requestJson<{ needsClaim: boolean; envOverrideActive: boolean }>('/api/admin/auth/status'),

  claimAdmin: (password: string) =>
    requestJson<{ token: string }>('/api/admin/auth/claim', {
      method: 'POST',
      body: JSON.stringify({ password }),
    }),

  loginAdmin: (password: string) =>
    requestJson<{ token: string }>('/api/admin/auth/login', {
      method: 'POST',
      body: JSON.stringify({ password }),
    }),

  getOverview: (token: string) =>
    requestJson<AdminOverviewStats>('/api/admin/overview', {}, token),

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

  generateCodes: (token: string, planId: string, quantity: number) =>
    requestJson<{ created: VpnCode[] }>(
      '/api/admin/codes',
      { method: 'POST', body: JSON.stringify({ planId, quantity }) },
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
};

export const clientApi = {
  bootstrap: (code: string, deviceId: string, deviceModel: string) =>
    requestJson<ClientBootstrapResponse>('/api/client/bootstrap', {
      method: 'POST',
      body: JSON.stringify({ code, device_id: deviceId, device_model: deviceModel, app_version: '1.4.0' }),
    }),

  connect: (sessionToken: string, nodeId: string, profileId: string) =>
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
    }>('/api/client/session/connect', {
      method: 'POST',
      body: JSON.stringify({ session_token: sessionToken, node_id: nodeId, profile_id: profileId }),
    }),

  heartbeat: (sessionToken: string, tunnelId: string, bytesUp: number, bytesDown: number) =>
    requestJson<{
      authorized: boolean;
      usedBytes: number;
      remainingBytes: number | null;
      remainingSeconds: number | null;
      reason?: string;
    }>('/api/client/session/heartbeat', {
      method: 'POST',
      body: JSON.stringify({
        session_token: sessionToken,
        tunnel_id: tunnelId,
        bytes_up: bytesUp,
        bytes_down: bytesDown,
      }),
    }),

  disconnect: (sessionToken: string, tunnelId: string) =>
    requestJson<{ disconnected: boolean }>('/api/client/session/disconnect', {
      method: 'POST',
      body: JSON.stringify({ session_token: sessionToken, tunnel_id: tunnelId }),
    }),
};
