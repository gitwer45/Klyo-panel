import { decryptSecret } from './cryptoUtils';
import { getDb, getMasterEncryptionSecret } from './store';

export async function sendTelegramAlert(message: string): Promise<{ sent: boolean; reason?: string }> {
  const db = getDb();
  const chatId = db.settings.telegramChatId?.trim();
  const tokenEnc = db.settings.telegramBotTokenEncrypted?.trim();

  if (!chatId || !tokenEnc) {
    return { sent: false, reason: 'Telegram non configuré.' };
  }

  let botToken = '';
  try {
    botToken = decryptSecret(tokenEnc, getMasterEncryptionSecret());
  } catch {
    return { sent: false, reason: 'Clé Telegram illisible avec la clé de chiffrement active.' };
  }

  if (!botToken) {
    return { sent: false, reason: 'Token bot vide.' };
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const res = await fetch(`https://api.telegram.org/bot${encodeURIComponent(botToken)}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text: message.slice(0, 3500),
      }),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) {
      return { sent: false, reason: `Réponse Telegram HTTP ${res.status}` };
    }
    return { sent: true };
  } catch (err) {
    return {
      sent: false,
      reason: err instanceof Error ? err.message : 'Erreur réseau Telegram.',
    };
  }
}
