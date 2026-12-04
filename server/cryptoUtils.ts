import crypto from 'node:crypto';
import type { UserRole } from '../src/shared/types';

export function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input, 'utf8').digest('hex');
}

export function generateSecureSecret(prefix: string, bytes = 24): string {
  return `${prefix}_${crypto.randomBytes(bytes).toString('hex')}`;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const actualBuf = crypto.scryptSync(password, salt, 64);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

export function constantTimeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

const ENC_PREFIX = 'enc:v1:';

export function deriveEncryptionKey(rawSecret: string): Buffer {
  return crypto.createHash('sha256').update(`klyo_aes256:${rawSecret}`, 'utf8').digest();
}

export function encryptSecret(plaintext: string, rawSecret: string): string {
  if (!plaintext) return '';
  const key = deriveEncryptionKey(rawSecret);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${ENC_PREFIX}${iv.toString('base64url')}:${authTag.toString('base64url')}:${encrypted.toString('base64url')}`;
}

export function decryptSecret(ciphertext: string, rawSecret: string): string {
  if (!ciphertext) return '';
  if (!ciphertext.startsWith(ENC_PREFIX)) {
    throw new Error('Format de secret chiffré invalide ou non protégé.');
  }
  const rest = ciphertext.slice(ENC_PREFIX.length);
  const parts = rest.split(':');
  if (parts.length !== 3) {
    throw new Error('Enveloppe AES-256-GCM corrompue.');
  }
  const [ivB64, tagB64, dataB64] = parts;
  const key = deriveEncryptionKey(rawSecret);
  const iv = Buffer.from(ivB64, 'base64url');
  const authTag = Buffer.from(tagB64, 'base64url');
  const encrypted = Buffer.from(dataB64, 'base64url');

  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
  return decrypted.toString('utf8');
}

export function signHmacWebhook(secret: string, timestamp: string, rawBody: string): string {
  const message = `${timestamp}.${rawBody}`;
  return crypto.createHmac('sha256', secret).update(message, 'utf8').digest('hex');
}

export function verifyHmacWebhook(
  secret: string,
  timestamp: string,
  rawBody: string,
  providedHex: string
): boolean {
  const expected = signHmacWebhook(secret, timestamp, rawBody);
  return constantTimeEqual(expected, providedHex);
}

export interface SignedTokenPayload {
  sub: string;
  role: 'admin' | 'client' | UserRole;
  userId?: string;
  username?: string;
  stage?: 'full' | '2fa_challenge';
  codeId?: string;
  deviceHash?: string;
  exp: number;
}

export function signSessionToken(payload: SignedTokenPayload, secret: string): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(encoded, 'utf8').digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySessionToken(
  token: string,
  secret: string,
  nowMs: number = Date.now()
): SignedTokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;
  const expectedSig = crypto
    .createHmac('sha256', secret)
    .update(encoded, 'utf8')
    .digest('base64url');
  if (!constantTimeEqual(sig, expectedSig)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SignedTokenPayload;
    if (!parsed || typeof parsed.exp !== 'number' || parsed.exp <= nowMs) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}
