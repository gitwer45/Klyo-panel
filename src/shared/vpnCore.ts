import type { DeviceBinding, VpnCode } from './types';

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generateVpnCode(
  prefix = 'KLYO',
  randomByteFn?: (index: number) => number
): string {
  const pick = (idx: number): string => {
    const val = randomByteFn
      ? randomByteFn(idx)
      : Math.floor(Math.random() * 256);
    return CODE_ALPHABET[Math.abs(val) % CODE_ALPHABET.length];
  };

  let part1 = '';
  let part2 = '';
  for (let i = 0; i < 4; i++) {
    part1 += pick(i);
    part2 += pick(i + 4);
  }
  const cleanPrefix = prefix.replace(/[^A-Z0-9]/gi, '').toUpperCase() || 'KLYO';
  return `${cleanPrefix}-${part1}-${part2}`;
}

export function normalizeVpnCode(raw: string): string {
  const cleaned = raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (cleaned.length === 12 && cleaned.startsWith('KLYO')) {
    return `${cleaned.slice(0, 4)}-${cleaned.slice(4, 8)}-${cleaned.slice(8, 12)}`;
  }
  return raw.trim().toUpperCase().replace(/\s+/g, '-');
}

export function isValidVpnCodeFormat(code: string): boolean {
  return /^[A-Z0-9]{3,6}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(code);
}

export interface PayloadValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  hasCrlf: boolean;
  hasUpgradeHeader: boolean;
  placeholders: string[];
}

export function validatePayloadTemplate(template: string): PayloadValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const trimmed = template.trim();

  if (!trimmed) {
    errors.push('Le modèle de payload est vide.');
  }

  const hasCrlf = trimmed.includes('[crlf]') || trimmed.includes('\r\n');
  if (!hasCrlf) {
    errors.push('Utilisez le séparateur [crlf] pour délimiter les en-têtes HTTP.');
  }

  if (!/\[crlf\]\[crlf\]|\r\n\r\n/.test(trimmed)) {
    warnings.push(
      'Le payload doit se terminer par un double saut de ligne [crlf][crlf] pour valider la requête HTTP.'
    );
  }

  const lower = trimmed.toLowerCase();
  const hasUpgradeHeader =
    lower.includes('upgrade: websocket') || lower.includes('upgrade:[s]websocket');
  if (!hasUpgradeHeader) {
    warnings.push(
      "En-tête 'Upgrade: websocket' absent : nécessaire pour la négociation 101 Switching Protocols."
    );
  }

  if (!lower.includes('host:')) {
    warnings.push("En-tête 'Host:' absent : recommandé pour le routage SNI/HTTP.");
  }

  const placeholderMatches = trimmed.match(/\{[a-z_]+\}/gi) ?? [];
  const placeholders = Array.from(new Set(placeholderMatches.map((m) => m.toLowerCase())));

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    hasCrlf,
    hasUpgradeHeader,
    placeholders,
  };
}

export interface PayloadRenderVars {
  host: string;
  sni: string;
  port: number;
  path?: string;
}

export function renderPayload(template: string, vars: PayloadRenderVars): string {
  const safePath = vars.path && vars.path.startsWith('/') ? vars.path : '/';
  return template
    .replace(/\{host\}/gi, vars.host)
    .replace(/\{sni\}/gi, vars.sni || vars.host)
    .replace(/\{port\}/gi, String(vars.port))
    .replace(/\{path\}/gi, safePath)
    .replace(/\[crlf\]/gi, '\r\n')
    .replace(/\[lf\]/gi, '\n')
    .replace(/\[cr\]/gi, '\r');
}

export function formatPayloadForDisplay(wirePayload: string): string {
  return wirePayload.replace(/\r\n/g, '\\r\\n\n');
}

export interface ComputedCodeHealth {
  effectiveStatus: VpnCode['status'] | 'expiring_soon';
  usedBytes: number;
  remainingBytes: number | null;
  remainingSeconds: number | null;
  isUsable: boolean;
  reason?: string;
}

export function computeCodeHealth(
  code: Pick<
    VpnCode,
    'status' | 'quotaBytes' | 'bytesUp' | 'bytesDown' | 'expiresAt' | 'activatedAt'
  >,
  nowMs: number = Date.now()
): ComputedCodeHealth {
  const usedBytes = Math.max(0, code.bytesUp) + Math.max(0, code.bytesDown);
  const remainingBytes =
    code.quotaBytes > 0 ? Math.max(0, code.quotaBytes - usedBytes) : null;

  if (code.status === 'revoked') {
    return {
      effectiveStatus: 'revoked',
      usedBytes,
      remainingBytes,
      remainingSeconds: 0,
      isUsable: false,
      reason: 'Code suspendu par l’administrateur.',
    };
  }

  if (code.quotaBytes > 0 && usedBytes >= code.quotaBytes) {
    return {
      effectiveStatus: 'exhausted',
      usedBytes,
      remainingBytes: 0,
      remainingSeconds: 0,
      isUsable: false,
      reason: 'Quota de données consommé à 100%.',
    };
  }

  if (!code.activatedAt || !code.expiresAt || code.status === 'unused') {
    return {
      effectiveStatus: 'unused',
      usedBytes,
      remainingBytes,
      remainingSeconds: null,
      isUsable: true,
    };
  }

  const expiresMs = new Date(code.expiresAt).getTime();
  const remainingSeconds = Math.max(0, Math.floor((expiresMs - nowMs) / 1000));

  if (remainingSeconds <= 0 || code.status === 'expired') {
    return {
      effectiveStatus: 'expired',
      usedBytes,
      remainingBytes,
      remainingSeconds: 0,
      isUsable: false,
      reason: 'Abonnement expiré.',
    };
  }

  const effectiveStatus = remainingSeconds <= 24 * 3600 ? 'expiring_soon' : 'active';
  return {
    effectiveStatus,
    usedBytes,
    remainingBytes,
    remainingSeconds,
    isUsable: true,
  };
}

export interface DeviceBindingDecision {
  allowed: boolean;
  action: 'reuse' | 'bind' | 'reject';
  reason?: string;
}

export function evaluateDeviceBinding(
  existingBindings: Pick<DeviceBinding, 'deviceFingerprintHash'>[],
  deviceFingerprintHash: string,
  maxDevices: number
): DeviceBindingDecision {
  const alreadyBound = existingBindings.some(
    (b) => b.deviceFingerprintHash === deviceFingerprintHash
  );
  if (alreadyBound) {
    return { allowed: true, action: 'reuse' };
  }
  if (existingBindings.length >= Math.max(1, maxDevices)) {
    return {
      allowed: false,
      action: 'reject',
      reason: `Limite d'appareils atteinte (${existingBindings.length}/${maxDevices}). Déconnectez un appareil depuis le panel.`,
    };
  }
  return { allowed: true, action: 'bind' };
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 Mo';
  const units = ['o', 'Ko', 'Mo', 'Go', 'To'];
  let idx = 0;
  let value = bytes;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx++;
  }
  const decimals = idx >= 3 ? 2 : idx >= 2 ? 1 : 0;
  return `${value.toFixed(decimals)} ${units[idx]}`;
}

export function formatRemainingTime(seconds: number | null): string {
  if (seconds === null) return 'Non activé';
  if (seconds <= 0) return 'Expiré';
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  if (days > 0) return `${days}j ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${Math.max(1, mins)} min`;
}
