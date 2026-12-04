import { useState, type FormEvent } from 'react';
import {
  Plus,
  Play,
  Send,
  Trash2,
  KeyRound,
  Copy,
  Check,
  Wallet,
  Pencil,
  RefreshCw,
  X,
} from 'lucide-react';
import type {
  PartnerApiKey,
  PartnerWalletTransaction,
  VpnPlan,
  WebhookDeliveryLog,
} from '../shared/types';
import { panelApi } from '../lib/api';

interface PartnerApiViewProps {
  token: string;
  partners: PartnerApiKey[];
  webhookLogs: WebhookDeliveryLog[];
  transactions: PartnerWalletTransaction[];
  plans: VpnPlan[];
  onRefresh: () => Promise<void>;
  onTestCodeInAndroid: (code: string) => void;
}

export function PartnerApiView({
  token,
  partners,
  webhookLogs,
  transactions,
  plans,
  onRefresh,
  onTestCodeInAndroid,
}: PartnerApiViewProps) {
  const [showNewPartner, setShowNewPartner] = useState(false);
  const [name, setName] = useState('');
  const [webhookUrl, setWebhookUrl] = useState('https://boutique.klyo-vpn.net/webhooks/panel');
  const [mode, setMode] = useState<'wallet' | 'direct'>('wallet');
  const [walletBalanceXaf, setWalletBalanceXaf] = useState('50000');
  const [createdCreds, setCreatedCreds] = useState<{
    title: string;
    apiKey: string;
    webhookSecret?: string;
  } | null>(null);
  const [copiedKey, setCopiedKey] = useState(false);

  // Top-up wallet panel state
  const [topupPartnerId, setTopupPartnerId] = useState<string | null>(null);
  const [topupAmount, setTopupAmount] = useState('25000');
  const [topupNote, setTopupNote] = useState('Rechargement manuel panneau');
  const [topupSaving, setTopupSaving] = useState(false);

  // Edit / Rotate key panel state
  const [editingPartnerId, setEditingPartnerId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editWebhookUrl, setEditWebhookUrl] = useState('');
  const [editMode, setEditMode] = useState<'wallet' | 'direct'>('wallet');
  const [editActive, setEditActive] = useState(true);
  const [editRotateKey, setEditRotateKey] = useState(false);
  const [editSaving, setEditSaving] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const [sandboxPartnerId, setSandboxPartnerId] = useState(partners[0]?.id || '');
  const [sandboxPlanId, setSandboxPlanId] = useState(plans[0]?.id || '');
  const [sandboxResponse, setSandboxResponse] = useState<string | null>(null);
  const [sandboxGeneratedCode, setSandboxGeneratedCode] = useState<string | null>(null);
  const [sandboxRunning, setSandboxRunning] = useState(false);

  const topupPartner = topupPartnerId ? partners.find((p) => p.id === topupPartnerId) || null : null;
  const editingPartner = editingPartnerId
    ? partners.find((p) => p.id === editingPartnerId) || null
    : null;

  async function handleCreatePartner(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setActionError(null);
    try {
      const res = await panelApi.createPartner(token, {
        name: name.trim(),
        webhookUrl: webhookUrl.trim(),
        mode,
        walletBalanceXaf: Number(walletBalanceXaf) || 0,
      });
      setCreatedCreds({
        title: 'Clés générées — copiez-les maintenant (affichées une seule fois)',
        apiKey: res.plaintextCredentials.apiKey,
        webhookSecret: res.plaintextCredentials.webhookSecret,
      });
      setName('');
      setShowNewPartner(false);
      await onRefresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Erreur création partenaire');
    }
  }

  function startTopup(partner: PartnerApiKey) {
    setEditingPartnerId(null);
    setTopupPartnerId(partner.id);
    setTopupAmount('25000');
    setTopupNote('Rechargement manuel panneau');
    setActionError(null);
  }

  async function handleSubmitTopup(e: FormEvent) {
    e.preventDefault();
    if (!topupPartnerId) return;
    const amount = Number(topupAmount);
    if (!Number.isFinite(amount) || amount <= 0) {
      setActionError('Montant de rechargement invalide.');
      return;
    }
    setTopupSaving(true);
    setActionError(null);
    try {
      await panelApi.topupPartnerWallet(token, topupPartnerId, amount, topupNote.trim() || 'Rechargement wallet');
      setTopupPartnerId(null);
      await onRefresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Erreur rechargement wallet');
    } finally {
      setTopupSaving(false);
    }
  }

  function startEditPartner(partner: PartnerApiKey) {
    setTopupPartnerId(null);
    setEditingPartnerId(partner.id);
    setEditName(partner.name);
    setEditWebhookUrl(partner.webhookUrl);
    setEditMode(partner.mode);
    setEditActive(partner.active);
    setEditRotateKey(false);
    setActionError(null);
  }

  async function handleSubmitEditPartner(e: FormEvent) {
    e.preventDefault();
    if (!editingPartnerId) return;
    setEditSaving(true);
    setActionError(null);
    try {
      const res = await panelApi.updatePartner(token, editingPartnerId, {
        name: editName.trim(),
        webhookUrl: editWebhookUrl.trim(),
        mode: editMode,
        active: editActive,
        rotateKey: editRotateKey,
      });
      if (res.rotatedApiKey) {
        setCreatedCreds({
          title: `Nouvelle clé X-Partner-Key pour ${res.partner.name} (affichée une seule fois)`,
          apiKey: res.rotatedApiKey,
        });
      }
      setEditingPartnerId(null);
      await onRefresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Erreur mise à jour partenaire');
    } finally {
      setEditSaving(false);
    }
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

  const partnerNameMap = new Map(partners.map((p) => [p.id, p.name]));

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

      {actionError && (
        <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-400">
          {actionError}
        </div>
      )}

      {createdCreds && (
        <div className="bg-white dark:bg-[#0F172A] border border-emerald-300 dark:border-emerald-800 rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-400">
              <KeyRound className="h-4 w-4" aria-hidden="true" />
              <p className="text-sm font-semibold">{createdCreds.title}</p>
            </div>
            <div className="flex items-center gap-2">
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
              <button
                type="button"
                onClick={() => setCreatedCreds(null)}
                aria-label="Fermer les identifiants générés"
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs font-mono">
            <div className="p-3 rounded-lg bg-[#F4F6FA] dark:bg-slate-900">
              <p className="text-slate-500 mb-1">X-Partner-Key</p>
              <p className="break-all text-slate-900 dark:text-slate-100">{createdCreds.apiKey}</p>
            </div>
            {createdCreds.webhookSecret && (
              <div className="p-3 rounded-lg bg-[#F4F6FA] dark:bg-slate-900">
                <p className="text-slate-500 mb-1">Webhook Secret HMAC</p>
                <p className="break-all text-slate-900 dark:text-slate-100">{createdCreds.webhookSecret}</p>
              </div>
            )}
          </div>
        </div>
      )}

      {showNewPartner && (
        <form
          onSubmit={handleCreatePartner}
          className="bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 rounded-xl p-6 grid grid-cols-1 md:grid-cols-4 gap-4 items-end"
        >
          <div>
            <label htmlFor="partner-name" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Nom de la boutique
            </label>
            <input
              id="partner-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="KLYO Store v2"
              className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 text-sm"
            />
          </div>
          <div>
            <label htmlFor="partner-webhook" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              URL Webhook HTTPS
            </label>
            <input
              id="partner-webhook"
              value={webhookUrl}
              onChange={(e) => setWebhookUrl(e.target.value)}
              className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 text-sm font-mono"
            />
          </div>
          <div>
            <label htmlFor="partner-mode" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Mode facturation
            </label>
            <select
              id="partner-mode"
              value={mode}
              onChange={(e) => setMode(e.target.value as 'wallet' | 'direct')}
              className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 text-sm"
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
              className="w-28 h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 text-sm font-mono"
            />
            <button
              type="submit"
              className="px-4 h-10 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-medium whitespace-nowrap"
            >
              Générer clé
            </button>
          </div>
        </form>
      )}

      {topupPartner && (
        <form
          onSubmit={handleSubmitTopup}
          className="bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Recharger le Wallet · {topupPartner.name}
            </h3>
            <button
              type="button"
              onClick={() => setTopupPartnerId(null)}
              aria-label="Fermer le formulaire de rechargement"
              className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
            <div>
              <label htmlFor="topup-amount" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Montant à créditer (XAF)
              </label>
              <input
                id="topup-amount"
                type="number"
                min={100}
                value={topupAmount}
                onChange={(e) => setTopupAmount(e.target.value)}
                className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 text-sm font-mono"
              />
            </div>
            <div>
              <label htmlFor="topup-note" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Référence / Motif
              </label>
              <input
                id="topup-note"
                value={topupNote}
                onChange={(e) => setTopupNote(e.target.value)}
                placeholder="Virement Mobile Money / Orange Money"
                className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 text-sm"
              />
            </div>
            <div className="flex gap-2 justify-end">
              <button
                type="button"
                onClick={() => setTopupPartnerId(null)}
                className="px-4 h-10 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200"
              >
                Annuler
              </button>
              <button
                type="submit"
                disabled={topupSaving}
                className="px-4 h-10 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-medium whitespace-nowrap"
              >
                {topupSaving ? 'Crédit...' : 'Créditer le wallet'}
              </button>
            </div>
          </div>
        </form>
      )}

      {editingPartner && (
        <form
          onSubmit={handleSubmitEditPartner}
          className="bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Modifier le partenaire · {editingPartner.name}
            </h3>
            <button
              type="button"
              onClick={() => setEditingPartnerId(null)}
              aria-label="Fermer l'édition partenaire"
              className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label htmlFor="edit-partner-name" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Nom
              </label>
              <input
                id="edit-partner-name"
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 text-sm"
              />
            </div>
            <div>
              <label htmlFor="edit-partner-webhook" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                URL Webhook HTTPS
              </label>
              <input
                id="edit-partner-webhook"
                value={editWebhookUrl}
                onChange={(e) => setEditWebhookUrl(e.target.value)}
                className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 text-sm font-mono"
              />
            </div>
            <div>
              <label htmlFor="edit-partner-mode" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Mode
              </label>
              <select
                id="edit-partner-mode"
                value={editMode}
                onChange={(e) => setEditMode(e.target.value as 'wallet' | 'direct')}
                className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 text-sm"
              >
                <option value="wallet">Wallet prépayé</option>
                <option value="direct">Mode Direct</option>
              </select>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
            <div className="flex flex-wrap items-center gap-6 text-xs text-slate-700 dark:text-slate-300">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editActive}
                  onChange={(e) => setEditActive(e.target.checked)}
                  className="rounded border-slate-300"
                />
                <span>Clé active (autoriser les commandes API)</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer text-amber-700 dark:text-amber-400">
                <input
                  type="checkbox"
                  checked={editRotateKey}
                  onChange={(e) => setEditRotateKey(e.target.checked)}
                  className="rounded border-slate-300"
                />
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Effectuer une rotation de la clé X-Partner-Key</span>
              </label>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setEditingPartnerId(null)}
                className="px-4 h-9 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200"
              >
                Annuler
              </button>
              <button
                type="submit"
                disabled={editSaving}
                className="px-4 h-9 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-medium whitespace-nowrap"
              >
                {editSaving ? 'Sauvegarde...' : 'Enregistrer'}
              </button>
            </div>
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
                        {p.apiKeyMasked} ·{' '}
                        <span className={p.active ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400'}>
                          {p.active ? 'Actif' : 'Suspendu'}
                        </span>
                      </p>
                    </td>
                    <td className="py-3.5 px-3 text-xs text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {p.mode === 'wallet' ? 'Wallet' : 'Direct'}
                    </td>
                    <td className="py-3.5 px-3 text-right font-mono tabular-nums text-xs text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {p.walletBalanceXaf.toLocaleString('fr-FR')} F
                    </td>
                    <td className="py-3.5 px-3 text-right font-mono tabular-nums text-xs text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {p.requestsCount}
                    </td>
                    <td className="py-3.5 px-5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => startTopup(p)}
                          aria-label={`Recharger le wallet de ${p.name}`}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 whitespace-nowrap"
                        >
                          <Wallet className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Recharger</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => startEditPartner(p)}
                          aria-label={`Modifier ${p.name}`}
                          className="p-1.5 rounded-md text-slate-500 hover:text-blue-700 dark:hover:text-blue-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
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
              <label htmlFor="sb-partner" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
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
              <label htmlFor="sb-plan" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Forfait commandé
              </label>
              <select
                id="sb-plan"
                value={sandboxPlanId || plans[0]?.id || ''}
                onChange={(e) => setSandboxPlanId(e.target.value)}
                className="w-full h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 text-xs"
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

      {/* Wallet Ledger Table */}
      <section className="bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Historique des transactions Wallet
          </h3>
        </div>
        {transactions.length === 0 ? (
          <p className="p-5 text-xs text-slate-500 dark:text-slate-400">
            Aucune transaction wallet enregistrée pour le moment. Rechargez un partenaire ou exécutez une commande Sandbox.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-5 font-medium">Date</th>
                  <th className="py-3 px-3 font-medium">Partenaire</th>
                  <th className="py-3 px-3 font-medium">Type</th>
                  <th className="py-3 px-3 font-medium text-right">Montant</th>
                  <th className="py-3 px-3 font-medium text-right">Solde après</th>
                  <th className="py-3 px-5 font-medium">Référence / Note</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                {transactions.map((tx) => (
                  <tr key={tx.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="py-3 px-5 font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {new Date(tx.createdAt).toLocaleString('fr-FR')}
                    </td>
                    <td className="py-3 px-3 font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                      {partnerNameMap.get(tx.partnerId) || tx.partnerId}
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <span
                        className={
                          tx.type === 'credit'
                            ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                            : 'text-amber-700 dark:text-amber-400 font-medium'
                        }
                      >
                        {tx.type === 'credit' ? 'Crédit' : 'Débit'}
                      </span>
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                      {tx.type === 'credit' ? '+' : '-'}
                      {tx.amountXaf.toLocaleString('fr-FR')} F
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {tx.balanceAfterXaf.toLocaleString('fr-FR')} F
                    </td>
                    <td className="py-3 px-5 text-slate-600 dark:text-slate-400">
                      {tx.note} {tx.reference ? `(${tx.reference})` : ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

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
                  <td className="py-3 px-5 font-mono font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                    {log.event}
                  </td>
                  <td className="py-3 px-3 font-mono text-slate-600 dark:text-slate-400">
                    {log.signature}
                  </td>
                  <td className="py-3 px-3 font-mono tabular-nums whitespace-nowrap">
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
