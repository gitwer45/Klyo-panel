import { useEffect, useState, type FormEvent } from 'react';
import {
  Save,
  Database,
  FileCode2,
  Send,
  ShieldCheck,
  AlertTriangle,
} from 'lucide-react';
import type { PanelSettings } from '../shared/types';
import { panelApi } from '../lib/api';

interface SettingsViewProps {
  token: string;
}

export function SettingsView({ token }: SettingsViewProps) {
  const [settings, setSettings] = useState<PanelSettings | null>(null);
  const [encryptionFromEnv, setEncryptionFromEnv] = useState<boolean>(true);
  const [telegramBotToken, setTelegramBotToken] = useState('');
  const [saving, setSaving] = useState(false);
  const [downloadingBackup, setDownloadingBackup] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [openApiPreview, setOpenApiPreview] = useState<string | null>(null);

  useEffect(() => {
    panelApi.getSettings(token).then((res) => {
      setSettings(res.settings);
      setEncryptionFromEnv(res.encryptionKeyConfiguredFromEnv !== false);
    });
  }, [token]);

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    if (!settings) return;
    setSaving(true);
    setFeedback(null);
    try {
      const res = await panelApi.updateSettings(token, {
        ...settings,
        ...(telegramBotToken.trim() ? { telegramBotToken: telegramBotToken.trim() } : {}),
      });
      setSettings(res.settings);
      setTelegramBotToken('');
      setFeedback({ type: 'ok', text: 'Paramètres du panel enregistrés.' });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Erreur sauvegarde.' });
    } finally {
      setSaving(false);
    }
  }

  async function handleDownloadBackup() {
    setDownloadingBackup(true);
    setFeedback(null);
    try {
      await panelApi.downloadSqliteBackup(token);
      setFeedback({ type: 'ok', text: 'Sauvegarde SQLite générée et téléchargée.' });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Échec export SQLite.' });
    } finally {
      setDownloadingBackup(false);
    }
  }

  async function handleTestTelegram() {
    setFeedback(null);
    try {
      await panelApi.testTelegram(token);
      setFeedback({ type: 'ok', text: 'Message de test envoyé sur Telegram.' });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Échec test Telegram.' });
    }
  }

  async function handleLoadOpenApi() {
    if (openApiPreview) {
      setOpenApiPreview(null);
      return;
    }
    const res = await fetch('/api/openapi.json');
    const json = await res.json();
    setOpenApiPreview(JSON.stringify(json, null, 2));
  }

  const isUrlSuspicious =
    settings?.publicApiUrl &&
    (settings.publicApiUrl.includes('localhost') ||
      settings.publicApiUrl.includes('127.0.0.1') ||
      settings.publicApiUrl.includes('.run.app') ||
      !settings.publicApiUrl.startsWith('https://'));

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
          Paramètres du Panel, Sauvegardes SQLite & OpenAPI
        </h2>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Configuration du domaine HTTPS de production, alertes Telegram chiffrées et export de base SQLite.
        </p>
      </div>

      {!encryptionFromEnv && (
        <div
          role="status"
          className="px-4 py-3 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-amber-900 dark:text-amber-300 text-xs flex items-start gap-2"
        >
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>
            Variable <span className="font-mono font-semibold">PANEL_ENCRYPTION_KEY</span> absente de l’environnement : une clé locale persistante (<span className="font-mono">.data/.klyo-master.key</span>) protège vos secrets. Pour un VPS de production ou Docker, définissez explicitement <span className="font-mono">PANEL_ENCRYPTION_KEY</span> dans <span className="font-mono">.env</span>.
          </span>
        </div>
      )}

      {feedback && (
        <div
          role={feedback.type === 'err' ? 'alert' : 'status'}
          className={`px-4 py-3 rounded-lg border text-xs font-medium ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900 text-emerald-800 dark:text-emerald-300'
              : 'bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-900 text-red-800 dark:text-red-300'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {settings && (
        <form
          onSubmit={handleSave}
          className="bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5"
        >
          <div className="space-y-2">
            <label htmlFor="set-pub-url" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              URL publique HTTPS du Panel (injectée dans l’export ZIP Android & OpenAPI)
            </label>
            <input
              id="set-pub-url"
              value={settings.publicApiUrl}
              onChange={(e) => setSettings({ ...settings, publicApiUrl: e.target.value })}
              placeholder="https://panel.votre-domaine.com"
              className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 text-sm font-mono"
            />
            {isUrlSuspicious && (
              <p className="flex items-center gap-1.5 text-xs text-amber-700 dark:text-amber-400">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>
                  Utilisez votre domaine HTTPS final (sans localhost ni URL d’aperçu temporaire) avant d’exporter l’APK Android.
                </span>
              </p>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-3 border-t border-slate-200 dark:border-slate-800">
            <div>
              <label htmlFor="set-tg-chat" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Telegram Chat ID (optionnel)
              </label>
              <input
                id="set-tg-chat"
                value={settings.telegramChatId}
                onChange={(e) => setSettings({ ...settings, telegramChatId: e.target.value })}
                placeholder="-1001234567890"
                className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 text-xs font-mono"
              />
            </div>

            <div>
              <label htmlFor="set-tg-tok" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Token Bot Telegram ({settings.telegramBotConfigured ? 'configuré et chiffré' : 'non défini'})
              </label>
              <input
                id="set-tg-tok"
                type="password"
                value={telegramBotToken}
                onChange={(e) => setTelegramBotToken(e.target.value)}
                placeholder="Laisser vide pour conserver l’existant"
                className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 text-xs font-mono"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-6 text-xs text-slate-700 dark:text-slate-300">
            <label className="inline-flex items-center gap-2">
              <input
                type="checkbox"
                checked={settings.telegramAlertOnCodeCreate}
                onChange={(e) =>
                  setSettings({ ...settings, telegramAlertOnCodeCreate: e.target.checked })
                }
              />
              <span>Alerte à la génération de codes</span>
            </label>
            <label className="inline-flex items-center gap-2">
              <input
                type="checkbox"
                checked={settings.telegramAlertOnNodeDown}
                onChange={(e) =>
                  setSettings({ ...settings, telegramAlertOnNodeDown: e.target.checked })
                }
              />
              <span>Alerte si un nœud externe tombe hors ligne</span>
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <button
              type="button"
              onClick={handleTestTelegram}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <Send className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Tester Telegram</span>
            </button>

            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-medium"
            >
              <Save className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{saving ? 'Enregistrement...' : 'Enregistrer les paramètres'}</span>
            </button>
          </div>
        </form>
      )}

      {/* Backup, Hosting Architecture & OpenAPI */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <Database className="h-4 w-4 text-blue-700 dark:text-blue-400" aria-hidden="true" />
            <span>Sauvegarde SQLite & Isolation VPS Panel</span>
          </h3>
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            L’export utilise <span className="font-mono">VACUUM INTO</span> pour garantir un cliché SQLite cohérent sans verrouiller les sessions actives. Le VPS du panel n’installe aucun serveur OpenVPN, WireGuard ou SSH VPN.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={handleDownloadBackup}
              disabled={downloadingBackup}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-medium"
            >
              <Database className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{downloadingBackup ? 'Export en cours...' : 'Télécharger sauvegarde SQLite (.db)'}</span>
            </button>
            <span className="inline-flex items-center gap-1 text-xs text-emerald-700 dark:text-emerald-400">
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Plan de contrôle isolé</span>
            </span>
          </div>
        </section>

        <section className="bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <FileCode2 className="h-4 w-4 text-blue-700 dark:text-blue-400" aria-hidden="true" />
            <span>Documentation OpenAPI 3.1 & Santé</span>
          </h3>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            Schéma machine disponible sur <span className="font-mono">/api/openapi.json</span> et sonde de disponibilité sur <span className="font-mono">/api/health</span>.
          </p>
          <button
            type="button"
            onClick={handleLoadOpenApi}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <FileCode2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{openApiPreview ? 'Masquer OpenAPI JSON' : 'Inspecter OpenAPI JSON'}</span>
          </button>
        </section>
      </div>

      {openApiPreview && (
        <pre className="p-5 rounded-xl bg-slate-950 text-slate-100 text-xs font-mono overflow-auto max-h-[380px]">
          {openApiPreview}
        </pre>
      )}
    </div>
  );
}
