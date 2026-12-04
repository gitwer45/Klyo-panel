import { useState, type FormEvent } from 'react';
import { Plus, Play, Send, Trash2, KeyRound, Copy, Check } from 'lucide-react';
import type { PartnerApiKey, VpnPlan, WebhookDeliveryLog } from '../shared/types';
import { panelApi } from '../lib/api';

interface PartnerApiViewProps {
  token: string;
  partners: PartnerApiKey[];
  webhookLogs: WebhookDeliveryLog[];
  plans: VpnPlan[];
  onRefresh: () => Promise<void>;
  onTestCodeInAndroid: (code: string) => void;
}

export function PartnerApiView({
  token,
  partners,
  webhookLogs,
  plans,
  onRefresh,
  onTestCodeInAndroid,
}: PartnerApiViewProps) {
  const [showNewPartner, setShowNewPartner] = useState(false);
  const [name, setName] = useState('');
  const [webhookUrl, setWebhookUrl] = useState('https://boutique.klyo-vpn.net/webhooks/panel');
  const [mode, setMode] = useState<'wallet' | 'direct'>('wallet');
  const [walletBalanceXaf, setWalletBalanceXaf] = useState('50000');
  const [createdCreds, setCreatedCreds] = useState<{ apiKey: string; webhookSecret: string } | null>(null);
  const [copiedKey, setCopiedKey] = useState(false);

  const [sandboxPartnerId, setSandboxPartnerId] = useState(partners[0]?.id || '');
  const [sandboxPlanId, setSandboxPlanId] = useState(plans[0]?.id || '');
  const [sandboxResponse, setSandboxResponse] = useState<string | null>(null);
  const [sandboxGeneratedCode, setSandboxGeneratedCode] = useState<string | null>(null);
  const [sandboxRunning, setSandboxRunning] = useState(false);

  async function handleCreatePartner(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    const res = await panelApi.createPartner(token, {
      name: name.trim(),
      webhookUrl: webhookUrl.trim(),
      mode,
      walletBalanceXaf: Number(walletBalanceXaf) || 0,
    });
    setCreatedCreds(res.plaintextCredentials);
    setName('');
    setShowNewPartner(false);
    await onRefresh();
  }

  async function handleRunSandboxOrder() {
    const pId = sandboxPartnerId || partners[0]?.id;
    const plId = sandboxPlanId || plans[0]?.id;
    if (!pId || !plId) return;
    setSandboxRunning(true);
    try {
      const res = await panelApi.runSandboxOrder(token, pId, plId);
      setSandboxGeneratedCode(res.code.code);
      setSandboxResponse(JSON.stringify(res, null, 2));
      await onRefresh();
    } catch (err) {
      setSandboxResponse(
        JSON.stringify({ error: err instanceof Error ? err.message : 'Erreur Sandbox' }, null, 2)
      );
    } finally {
      setSandboxRunning(false);
    }
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
            API Partenaire & Webhooks HMAC
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Connectez votre boutique indépendante via X-Partner-Key sans toucher au code de la boutique actuelle.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowNewPartner((v) => !v)}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-medium whitespace-nowrap shrink-0"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>Créer une clé partenaire</span>
        </button>
      </div>

      {createdCreds && (
        <div className="bg-white dark:bg-[#0F172A] border border-emerald-300 dark:border-emerald-800 rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-400">
              <KeyRound className="h-4 w-4" aria-hidden="true" />
              <p className="text-sm font-semibold">
                Clés générées — copiez-les maintenant (affichées une seule fois)
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard.writeText(createdCreds.apiKey);
                setCopiedKey(true);
                setTimeout(() => setCopiedKey(false), 1800);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-emerald-700 text-white text-xs font-medium"
            >
              {copiedKey ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              <span>{copiedKey ? 'Copiée' : 'Copier X-Partner-Key'}</span>
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs font-mono">
            <div className="p-3 rounded-lg bg-[#F4F6FA] dark:bg-slate-900">
              <p className="text-slate-500 mb-1">X-Partner-Key</p>
              <p className="break-all text-slate-900 dark:text-slate-100">{createdCreds.apiKey}</p>
            </div>
            <div className="p-3 rounded-lg bg-[#F4F6FA] dark:bg-slate-900">
              <p className="text-slate-500 mb-1">Webhook Secret HMAC</p>
              <p className="break-all text-slate-900 dark:text-slate-100">{createdCreds.webhookSecret}</p>
            </div>
          </div>
        </div>
      )}

      {showNewPartner && (
        <form
          onSubmit={handleCreatePartner}
          className="bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 rounded-xl p-6 grid grid-cols-1 md:grid-cols-4 gap-4 items-end"
        >
          <div>
            <label htmlFor="partner-name" className="block text-xs font-medium mb-1">
              Nom de la boutique
            </label>
            <input
              id="partner-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="KLYO Store v2"
              className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
            />
          </div>
          <div>
            <label htmlFor="partner-webhook" className="block text-xs font-medium mb-1">
              URL Webhook HTTPS
            </label>
            <input
              id="partner-webhook"
              value={webhookUrl}
              onChange={(e) => setWebhookUrl(e.target.value)}
              className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono"
            />
          </div>
          <div>
            <label htmlFor="partner-mode" className="block text-xs font-medium mb-1">
              Mode facturation
            </label>
            <select
              id="partner-mode"
              value={mode}
              onChange={(e) => setMode(e.target.value as 'wallet' | 'direct')}
              className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
            >
              <option value="wallet">Wallet prépayé</option>
              <option value="direct">Mode Direct</option>
            </select>
          </div>
          <div className="flex gap-2">
            <input
              aria-label="Solde initial XAF"
              type="number"
              min={0}
              value={walletBalanceXaf}
              onChange={(e) => setWalletBalanceXaf(e.target.value)}
              className="w-28 h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono"
            />
            <button
              type="submit"
              className="px-4 h-10 rounded-lg bg-blue-700 text-white text-xs font-medium whitespace-nowrap"
            >
              Générer clé
            </button>
          </div>
        </form>
      )}

      {/* Partner Keys Table & Sandbox */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Boutiques & Intégrations autorisées
            </h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-5 font-medium">Partenaire</th>
                  <th className="py-3 px-3 font-medium">Mode</th>
                  <th className="py-3 px-3 font-medium text-right">Solde Wallet</th>
                  <th className="py-3 px-3 font-medium text-right">Appels</th>
                  <th className="py-3 px-5 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-sm">
                {partners.map((p) => (
                  <tr key={p.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="py-3.5 px-5">
                      <p className="font-semibold text-slate-900 dark:text-slate-100">{p.name}</p>
                      <p className="text-xs font-mono text-slate-500 dark:text-slate-400">
                        {p.apiKeyMasked}
                      </p>
                    </td>
                    <td className="py-3.5 px-3 text-xs text-slate-700 dark:text-slate-300">
                      {p.mode === 'wallet' ? 'Wallet' : 'Direct'}
                    </td>
                    <td className="py-3.5 px-3 text-right font-mono tabular-nums text-xs text-slate-700 dark:text-slate-300">
                      {p.walletBalanceXaf.toLocaleString('fr-FR')} F
                    </td>
                    <td className="py-3.5 px-3 text-right font-mono tabular-nums text-xs text-slate-700 dark:text-slate-300">
                      {p.requestsCount}
                    </td>
                    <td className="py-3.5 px-5 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={async () => {
                            await panelApi.testPartnerWebhook(token, p.id);
                            await onRefresh();
                          }}
                          aria-label={`Tester le webhook de ${p.name}`}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                        >
                          <Send className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Ping HMAC</span>
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await panelApi.deletePartner(token, p.id);
                            await onRefresh();
                          }}
                          aria-label={`Supprimer ${p.name}`}
                          className="p-1.5 rounded-md text-slate-400 hover:text-red-700"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Live Sandbox Runner */}
        <section className="bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Sandbox commande API v1
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Simule l’achat depuis votre future boutique : débite le wallet, crée un code unique et signe le webhook.
            </p>
          </div>

          <div className="space-y-3">
            <div>
              <label htmlFor="sb-partner" className="block text-xs font-medium mb-1">
                Partenaire
              </label>
              <select
                id="sb-partner"
                value={sandboxPartnerId || partners[0]?.id || ''}
                onChange={(e) => setSandboxPartnerId(e.target.value)}
                className="w-full h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 text-xs"
              >
                {partners.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="sb-plan" className="block text-xs font-medium mb-1">
                Forfait commandé
              </label>
              <select
                id="sb-plan"
                value={sandboxPlanId || plans[0]?.id || ''}
                onChange={(e) => setSandboxPlanId(e.target.value)}
                className="w-full h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
              >
                {plans.map((pl) => (
                  <option key={pl.id} value={pl.id}>
                    {pl.name} ({pl.wholesalePriceXaf} F)
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              onClick={handleRunSandboxOrder}
              disabled={sandboxRunning || partners.length === 0}
              className="w-full h-10 inline-flex items-center justify-center gap-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-medium whitespace-nowrap"
            >
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{sandboxRunning ? 'Exécution...' : 'Exécuter POST /orders'}</span>
            </button>
          </div>

          {sandboxGeneratedCode && (
            <div className="p-3 rounded-lg bg-[#F4F6FA] dark:bg-slate-900 flex items-center justify-between gap-2">
              <span className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                {sandboxGeneratedCode}
              </span>
              <button
                type="button"
                onClick={() => onTestCodeInAndroid(sandboxGeneratedCode)}
                className="text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline whitespace-nowrap"
              >
                Tester dans Android
              </button>
            </div>
          )}

          {sandboxResponse && (
            <pre className="p-3 rounded-lg bg-slate-950 text-slate-100 text-[11px] font-mono overflow-x-auto max-h-48">
              {sandboxResponse}
            </pre>
          )}
        </section>
      </div>

      {/* Webhook Delivery Journal */}
      <section className="bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Journal des webhooks signés (HMAC-SHA256)
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                <th className="py-3 px-5 font-medium">Événement</th>
                <th className="py-3 px-3 font-medium">Signature X-Klyo-Signature</th>
                <th className="py-3 px-3 font-medium">Statut HTTP</th>
                <th className="py-3 px-5 font-medium">Extrait payload</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
              {webhookLogs.map((log) => (
                <tr key={log.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <td className="py-3 px-5 font-mono font-medium text-slate-900 dark:text-slate-100">
                    {log.event}
                  </td>
                  <td className="py-3 px-3 font-mono text-slate-600 dark:text-slate-400">
                    {log.signature}
                  </td>
                  <td className="py-3 px-3 font-mono tabular-nums">
                    <span className={log.delivered ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'}>
                      HTTP {log.httpStatus}
                    </span>
                  </td>
                  <td className="py-3 px-5 font-mono text-slate-500 dark:text-slate-400 truncate max-w-md">
                    {log.payloadPreview}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
