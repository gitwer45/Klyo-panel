import { useState, type FormEvent } from 'react';
import {
  Plus,
  Search,
  Smartphone,
  Copy,
  Check,
  RotateCcw,
  Ban,
  Trash2,
  ClockPlus,
  Pencil,
  Download,
  Unlink,
  X,
} from 'lucide-react';
import type { UserRole, VpnPlan } from '../shared/types';
import { formatBytes, formatRemainingTime } from '../shared/vpnCore';
import { panelApi, type EnrichedVpnCode } from '../lib/api';
import { StatusText } from './StatusText';

interface CodesPlansViewProps {
  token: string;
  userRole?: UserRole;
  resellerCreditBalanceXaf?: number;
  plans: VpnPlan[];
  codes: EnrichedVpnCode[];
  onRefresh: () => Promise<void>;
  onTestCodeInAndroid: (code: string) => void;
}

type FilterTab = 'all' | 'active' | 'unused' | 'expiring_soon' | 'revoked';

function escapeCsvField(val: string | number): string {
  const str = String(val);
  if (str.includes('"') || str.includes(';') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function CodesPlansView({
  token,
  userRole = 'owner',
  resellerCreditBalanceXaf,
  plans,
  codes,
  onRefresh,
  onTestCodeInAndroid,
}: CodesPlansViewProps) {
  const isOwner = userRole === 'owner';
  const canGenerate = userRole === 'owner' || userRole === 'reseller';
  const [filter, setFilter] = useState<FilterTab>('all');
  const [search, setSearch] = useState('');
  const [selectedPlanId, setSelectedPlanId] = useState(plans[0]?.id || '');
  const [quantity, setQuantity] = useState('1');
  const [generating, setGenerating] = useState(false);
  const [genError, setGenError] = useState<string | null>(null);
  const [lastCreatedBatch, setLastCreatedBatch] = useState<string[]>([]);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [showPlanForm, setShowPlanForm] = useState(false);
  const [editingPlanId, setEditingPlanId] = useState<string | null>(null);
  const [planName, setPlanName] = useState('');
  const [planAudience, setPlanAudience] = useState('Abonnés Android');
  const [planHours, setPlanHours] = useState('168');
  const [planQuotaGb, setPlanQuotaGb] = useState('20');
  const [planDevices, setPlanDevices] = useState('2');
  const [planWholesale, setPlanWholesale] = useState('1000');
  const [planPrice, setPlanPrice] = useState('1500');
  const [savingPlan, setSavingPlan] = useState(false);

  const [inspectingCodeId, setInspectingCodeId] = useState<string | null>(null);
  const [unbindingId, setUnbindingId] = useState<string | null>(null);

  const filteredCodes = codes.filter((c) => {
    if (filter !== 'all' && c.effectiveStatus !== filter) return false;
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      return (
        c.code.toLowerCase().includes(q) ||
        c.planName.toLowerCase().includes(q) ||
        c.sshUsername.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const inspectedCode = inspectingCodeId
    ? codes.find((c) => c.id === inspectingCodeId) || null
    : null;

  async function handleGenerateCodes(e: FormEvent) {
    e.preventDefault();
    const targetPlan = selectedPlanId || plans[0]?.id;
    if (!targetPlan) return;
    setGenerating(true);
    setGenError(null);
    try {
      const res = await panelApi.generateCodes(token, targetPlan, Number(quantity) || 1);
      setLastCreatedBatch(res.created.map((c) => c.code));
      await onRefresh();
    } catch (err) {
      setGenError(err instanceof Error ? err.message : 'Erreur génération.');
    } finally {
      setGenerating(false);
    }
  }

  function startCreatePlan() {
    setEditingPlanId(null);
    setPlanName('');
    setPlanAudience('Abonnés Android');
    setPlanHours('168');
    setPlanQuotaGb('20');
    setPlanDevices('2');
    setPlanWholesale('1000');
    setPlanPrice('1500');
    setShowPlanForm(true);
  }

  function startEditPlan(plan: VpnPlan) {
    setEditingPlanId(plan.id);
    setPlanName(plan.name);
    setPlanAudience(plan.audience);
    setPlanHours(String(plan.durationHours));
    setPlanQuotaGb(plan.quotaBytes > 0 ? String(Math.round(plan.quotaBytes / 1_000_000_000)) : '0');
    setPlanDevices(String(plan.maxDevices));
    setPlanWholesale(String(plan.wholesalePriceXaf));
    setPlanPrice(String(plan.retailPriceXaf));
    setShowPlanForm(true);
  }

  async function handleSavePlan(e: FormEvent) {
    e.preventDefault();
    if (!planName.trim()) return;
    setSavingPlan(true);
    try {
      const payload = {
        name: planName.trim(),
        audience: planAudience.trim() || 'Abonnés Android',
        durationHours: Number(planHours) || 24,
        quotaGb: Number(planQuotaGb) || 0,
        maxDevices: Number(planDevices) || 1,
        wholesalePriceXaf: Number(planWholesale) || Math.round((Number(planPrice) || 500) * 0.7),
        retailPriceXaf: Number(planPrice) || 500,
      };
      if (editingPlanId) {
        await panelApi.updatePlan(token, editingPlanId, payload);
      } else {
        await panelApi.createPlan(token, payload);
      }
      setEditingPlanId(null);
      setPlanName('');
      setShowPlanForm(false);
      await onRefresh();
    } finally {
      setSavingPlan(false);
    }
  }

  function handleCopyCode(id: string, code: string) {
    navigator.clipboard.writeText(code);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
  }

  function handleExportCsv() {
    const header = ['Code', 'Compte SSH', 'Forfait', 'Statut', 'Appareils', 'Quota utilisé', 'Expiration', 'Source'];
    const rows = filteredCodes.map((c) => [
      escapeCsvField(c.code),
      escapeCsvField(c.sshUsername),
      escapeCsvField(c.planName),
      escapeCsvField(c.effectiveStatus),
      escapeCsvField(`${c.boundDevicesCount}/${c.maxDevices}`),
      escapeCsvField(formatBytes(c.bytesUp + c.bytesDown)),
      escapeCsvField(formatRemainingTime(c.remainingSeconds)),
      escapeCsvField(c.source === 'partner_api' ? 'API Partenaire' : 'Admin'),
    ]);
    const csvContent = '\uFEFF' + [header.join(';'), ...rows.map((r) => r.join(';'))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `klyo-codes-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function handleUnbindDevice(codeId: string, bindingId: string) {
    setUnbindingId(bindingId);
    try {
      await panelApi.unbindDevice(token, codeId, bindingId);
      await onRefresh();
    } finally {
      setUnbindingId(null);
    }
  }

  return (
    <div className="space-y-8">
      {/* Plans strip & Quick Code Generator */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 rounded-xl p-6">
          <div className="flex items-center justify-between gap-4 mb-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Catalogue des forfaits VPN
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Durée, quota de données et limite d’appareils simultanés appliqués à la volée.
              </p>
            </div>
            {isOwner && (
              <button
                type="button"
                onClick={() => (showPlanForm && !editingPlanId ? setShowPlanForm(false) : startCreatePlan())}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Nouveau forfait</span>
              </button>
            )}
          </div>

          {showPlanForm && (
            <form
              onSubmit={handleSavePlan}
              className="mb-5 p-4 rounded-lg bg-[#F4F6FA] dark:bg-slate-900/70 space-y-3"
            >
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  {editingPlanId ? 'Modifier le forfait' : 'Nouveau forfait'}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setShowPlanForm(false);
                    setEditingPlanId(null);
                  }}
                  aria-label="Fermer le formulaire forfait"
                  className="text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-6 gap-3 items-end">
                <div className="sm:col-span-2">
                  <label htmlFor="new-plan-name" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Nom du forfait
                  </label>
                  <input
                    id="new-plan-name"
                    value={planName}
                    onChange={(e) => setPlanName(e.target.value)}
                    placeholder="Pack Étudiant 14j"
                    className="w-full h-9 px-3 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 text-xs"
                  />
                </div>
                <div>
                  <label htmlFor="new-plan-hours" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Durée (h)
                  </label>
                  <input
                    id="new-plan-hours"
                    type="number"
                    min={1}
                    value={planHours}
                    onChange={(e) => setPlanHours(e.target.value)}
                    className="w-full h-9 px-3 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 text-xs font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="new-plan-quota" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Quota (Go, 0=∞)
                  </label>
                  <input
                    id="new-plan-quota"
                    type="number"
                    min={0}
                    value={planQuotaGb}
                    onChange={(e) => setPlanQuotaGb(e.target.value)}
                    className="w-full h-9 px-3 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 text-xs font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="new-plan-devices" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Appareils
                  </label>
                  <input
                    id="new-plan-devices"
                    type="number"
                    min={1}
                    value={planDevices}
                    onChange={(e) => setPlanDevices(e.target.value)}
                    className="w-full h-9 px-2.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 text-xs font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="new-plan-wholesale" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Gros (XAF)
                  </label>
                  <input
                    id="new-plan-wholesale"
                    type="number"
                    min={0}
                    value={planWholesale}
                    onChange={(e) => setPlanWholesale(e.target.value)}
                    className="w-full h-9 px-2.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 text-xs font-mono"
                  />
                </div>
              </div>
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div className="flex items-end gap-3">
                  <div>
                    <label htmlFor="new-plan-price" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Prix public (XAF)
                    </label>
                    <input
                      id="new-plan-price"
                      type="number"
                      min={0}
                      value={planPrice}
                      onChange={(e) => setPlanPrice(e.target.value)}
                      className="w-28 h-9 px-2.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label htmlFor="new-plan-audience" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Audience
                    </label>
                    <input
                      id="new-plan-audience"
                      value={planAudience}
                      onChange={(e) => setPlanAudience(e.target.value)}
                      className="w-44 h-9 px-2.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 text-xs"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={savingPlan}
                  className="px-4 h-9 rounded-md bg-blue-700 hover:bg-blue-800 text-white text-xs font-medium whitespace-nowrap"
                >
                  {savingPlan ? 'Enregistrement...' : editingPlanId ? 'Mettre à jour' : 'Créer le forfait'}
                </button>
              </div>
            </form>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {plans.map((plan) => (
              <div
                key={plan.id}
                className="p-4 rounded-lg bg-[#F4F6FA] dark:bg-slate-900/70 flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {plan.name}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    {plan.durationHours >= 24
                      ? `${Math.round(plan.durationHours / 24)} jours`
                      : `${plan.durationHours}h`}{' '}
                    · {plan.quotaBytes > 0 ? formatBytes(plan.quotaBytes) : 'Illimité'} ·{' '}
                    {plan.maxDevices} app.
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <div className="text-right">
                    <p className="text-sm font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                      {plan.retailPriceXaf.toLocaleString('fr-FR')} F
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                      Gros : {plan.wholesalePriceXaf} F
                    </p>
                  </div>
                  {isOwner && (
                    <button
                      type="button"
                      onClick={() => startEditPlan(plan)}
                      aria-label={`Modifier le forfait ${plan.name}`}
                      className="p-1.5 rounded-md text-slate-500 hover:text-blue-700 dark:hover:text-blue-400 hover:bg-white dark:hover:bg-slate-800"
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Code Generator Panel */}
        <form
          onSubmit={handleGenerateCodes}
          className="bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex flex-col justify-between space-y-4"
        >
          <div className="space-y-4">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Générateur de codes uniques
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {userRole === 'reseller'
                    ? `Solde crédits : ${(resellerCreditBalanceXaf ?? 0).toLocaleString('fr-FR')} XAF`
                    : 'Chaque code correspond à un compte SSH isolé provisionné à la demande.'}
                </p>
              </div>

            <div>
              <label htmlFor="gen-plan" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Forfait cible
              </label>
              <select
                id="gen-plan"
                value={selectedPlanId || plans[0]?.id || ''}
                onChange={(e) => setSelectedPlanId(e.target.value)}
                disabled={!canGenerate}
                className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 text-sm disabled:opacity-50"
              >
                {plans.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="gen-qty" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Quantité (lot max 50)
              </label>
              <input
                id="gen-qty"
                type="number"
                min={1}
                max={50}
                value={quantity}
                disabled={!canGenerate}
                onChange={(e) => setQuantity(e.target.value)}
                className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 text-sm font-mono tabular-nums disabled:opacity-50"
              />
            </div>

            {genError && (
              <p role="alert" className="text-xs font-medium text-red-700 dark:text-red-400">
                {genError}
              </p>
            )}

            {lastCreatedBatch.length > 0 && (
              <div className="p-3 rounded-lg bg-[#F4F6FA] dark:bg-slate-900/70 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {lastCreatedBatch.length > 1
                      ? `${lastCreatedBatch.length} codes générés`
                      : 'Dernier code créé'}
                  </p>
                  <p className="font-mono text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {lastCreatedBatch[0]}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onTestCodeInAndroid(lastCreatedBatch[0])}
                  className="text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline whitespace-nowrap shrink-0"
                >
                  Tester Android
                </button>
              </div>
            )}
          </div>

          <button
            type="submit"
            disabled={generating || !canGenerate}
            className="w-full h-10 rounded-lg bg-blue-700 hover:bg-blue-800 disabled:opacity-50 text-white text-xs font-medium transition-colors whitespace-nowrap"
          >
            {!canGenerate
              ? 'Lecture seule (Support)'
              : generating
                ? 'Génération...'
                : 'Générer le(s) code(s) VPN'}
          </button>
        </form>
      </section>

      {/* Device Binding Inspector Drawer */}
      {inspectedCode && (
        <section className="bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-4">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Appareils liés au code <span className="font-mono">{inspectedCode.code}</span>
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {inspectedCode.boundDevicesCount} / {inspectedCode.maxDevices} emplacement(s) utilisé(s) · Compte{' '}
                <span className="font-mono">{inspectedCode.sshUsername}</span>
              </p>
            </div>
            <button
              type="button"
              onClick={() => setInspectingCodeId(null)}
              aria-label="Fermer l'inspecteur d'appareils"
              className="p-1.5 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          {inspectedCode.boundDevices.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Aucun téléphone lié pour le moment. Ce code est prêt pour sa première activation Android.
            </p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {inspectedCode.boundDevices.map((b) => (
                <div
                  key={b.id}
                  className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                >
                  <div className="space-y-0.5">
                    <p className="font-medium text-slate-900 dark:text-slate-100">{b.deviceModel}</p>
                    <p className="font-mono text-slate-500 dark:text-slate-400">
                      Empreinte : {b.deviceFingerprintHash.slice(0, 12)}… · IP : {b.lastIp} · Vu le{' '}
                      {new Date(b.lastSeenAt).toLocaleString('fr-FR')}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={unbindingId === b.id}
                    onClick={() => handleUnbindDevice(inspectedCode.id, b.id)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 whitespace-nowrap self-start sm:self-auto"
                  >
                    <Unlink className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{unbindingId === b.id ? 'Dissociation...' : 'Dissocier'}</span>
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Codes Table */}
      <section className="bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="p-5 border-b border-slate-200 dark:border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-[#F4F6FA] dark:bg-slate-900 rounded-lg">
            {(
              [
                ['all', 'Tous'],
                ['active', 'Actifs'],
                ['unused', 'Prêts'],
                ['expiring_soon', 'Expire bientôt'],
                ['revoked', 'Révoqués'],
              ] as Array<[FilterTab, string]>
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  filter === key
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2.5 w-full md:w-auto">
            <div className="relative flex-1 md:w-64">
              <Search
                className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2"
                aria-hidden="true"
              />
              <input
                aria-label="Rechercher un code VPN"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Rechercher KLYO-XXXX..."
                className="w-full h-9 pl-9 pr-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 text-xs font-mono"
              />
            </div>
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Exporter CSV</span>
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                <th className="py-3 px-5 font-medium">Code VPN & Compte</th>
                <th className="py-3 px-3 font-medium">Forfait</th>
                <th className="py-3 px-3 font-medium">État</th>
                <th className="py-3 px-3 font-medium text-right">Appareils</th>
                <th className="py-3 px-3 font-medium text-right">Trafic utilisé</th>
                <th className="py-3 px-3 font-medium text-right">Expiration</th>
                <th className="py-3 px-5 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-sm">
              {filteredCodes.map((c) => (
                <tr key={c.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <td className="py-3.5 px-5">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                        {c.code}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopyCode(c.id, c.code)}
                        aria-label={`Copier le code ${c.code}`}
                        className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                      >
                        {copiedId === c.id ? (
                          <Check className="h-3.5 w-3.5 text-emerald-600" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {c.sshUsername} · {c.source === 'partner_api' ? 'API Partenaire' : 'Admin'}
                    </p>
                  </td>
                  <td className="py-3.5 px-3 text-xs text-slate-700 dark:text-slate-300 whitespace-nowrap">
                    {c.planName}
                  </td>
                  <td className="py-3.5 px-3 whitespace-nowrap">
                    <StatusText state={c.effectiveStatus} />
                  </td>
                  <td className="py-3.5 px-3 text-right font-mono tabular-nums text-xs whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => setInspectingCodeId(inspectingCodeId === c.id ? null : c.id)}
                      className="text-blue-700 dark:text-blue-400 hover:underline font-medium"
                      aria-label={`Gérer les appareils de ${c.code}`}
                    >
                      {c.boundDevicesCount} / {c.maxDevices}
                    </button>
                  </td>
                  <td className="py-3.5 px-3 text-right font-mono tabular-nums text-xs text-slate-700 dark:text-slate-300 whitespace-nowrap">
                    {formatBytes(c.bytesUp + c.bytesDown)}
                    {c.quotaBytes > 0 ? ` / ${formatBytes(c.quotaBytes)}` : ''}
                  </td>
                  <td className="py-3.5 px-3 text-right font-mono tabular-nums text-xs text-slate-700 dark:text-slate-300 whitespace-nowrap">
                    {formatRemainingTime(c.remainingSeconds)}
                  </td>
                  <td className="py-3.5 px-5 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => onTestCodeInAndroid(c.code)}
                        aria-label={`Tester ${c.code} dans le simulateur Android`}
                        className="p-1.5 rounded-md text-blue-700 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40"
                      >
                        <Smartphone className="h-4 w-4" aria-hidden="true" />
                      </button>
                      {userRole !== 'reseller' && (
                        <button
                          type="button"
                          onClick={async () => {
                            await panelApi.topupCode(token, c.id, 168, 5);
                            await onRefresh();
                          }}
                          aria-label={`Prolonger ${c.code} de 7 jours`}
                          className="p-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          <ClockPlus className="h-4 w-4" aria-hidden="true" />
                        </button>
                      )}
                      {c.status === 'revoked' ? (
                        userRole !== 'reseller' && (
                          <button
                            type="button"
                            onClick={async () => {
                              await panelApi.reactivateCode(token, c.id);
                              await onRefresh();
                            }}
                            aria-label={`Réactiver ${c.code}`}
                            className="p-1.5 rounded-md text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40"
                          >
                            <RotateCcw className="h-4 w-4" aria-hidden="true" />
                          </button>
                        )
                      ) : (
                        <button
                          type="button"
                          onClick={async () => {
                            await panelApi.revokeCode(token, c.id);
                            await onRefresh();
                          }}
                          aria-label={`Révoquer ${c.code}`}
                          className="p-1.5 rounded-md text-amber-700 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/40"
                        >
                          <Ban className="h-4 w-4" aria-hidden="true" />
                        </button>
                      )}
                      {isOwner && (
                        <button
                          type="button"
                          onClick={async () => {
                            await panelApi.deleteCode(token, c.id);
                            await onRefresh();
                          }}
                          aria-label={`Supprimer ${c.code}`}
                          className="p-1.5 rounded-md text-slate-400 hover:text-red-700 dark:hover:text-red-400"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </button>
                      )}
                    </div>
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
