import { useState, type FormEvent } from 'react';
import { Plus, Search, Smartphone, Copy, Check, RotateCcw, Ban, Trash2, ClockPlus } from 'lucide-react';
import type { VpnPlan } from '../shared/types';
import { formatBytes, formatRemainingTime } from '../shared/vpnCore';
import { panelApi, type EnrichedVpnCode } from '../lib/api';
import { StatusText } from './StatusText';

interface CodesPlansViewProps {
  token: string;
  plans: VpnPlan[];
  codes: EnrichedVpnCode[];
  onRefresh: () => Promise<void>;
  onTestCodeInAndroid: (code: string) => void;
}

type FilterTab = 'all' | 'active' | 'unused' | 'expiring_soon' | 'revoked';

export function CodesPlansView({
  token,
  plans,
  codes,
  onRefresh,
  onTestCodeInAndroid,
}: CodesPlansViewProps) {
  const [filter, setFilter] = useState<FilterTab>('all');
  const [search, setSearch] = useState('');
  const [selectedPlanId, setSelectedPlanId] = useState(plans[0]?.id || '');
  const [quantity, setQuantity] = useState('1');
  const [generating, setGenerating] = useState(false);
  const [lastCreatedCode, setLastCreatedCode] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [showPlanForm, setShowPlanForm] = useState(false);
  const [planName, setPlanName] = useState('');
  const [planHours, setPlanHours] = useState('168');
  const [planQuotaGb, setPlanQuotaGb] = useState('20');
  const [planDevices, setPlanDevices] = useState('2');
  const [planPrice, setPlanPrice] = useState('1500');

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

  async function handleGenerateCodes(e: FormEvent) {
    e.preventDefault();
    const targetPlan = selectedPlanId || plans[0]?.id;
    if (!targetPlan) return;
    setGenerating(true);
    try {
      const res = await panelApi.generateCodes(token, targetPlan, Number(quantity) || 1);
      if (res.created[0]) {
        setLastCreatedCode(res.created[0].code);
      }
      await onRefresh();
    } finally {
      setGenerating(false);
    }
  }

  async function handleCreatePlan(e: FormEvent) {
    e.preventDefault();
    if (!planName.trim()) return;
    await panelApi.createPlan(token, {
      name: planName.trim(),
      audience: 'Abonnés Android',
      durationHours: Number(planHours) || 24,
      quotaGb: Number(planQuotaGb) || 0,
      maxDevices: Number(planDevices) || 1,
      wholesalePriceXaf: Math.round((Number(planPrice) || 500) * 0.7),
      retailPriceXaf: Number(planPrice) || 500,
    });
    setPlanName('');
    setShowPlanForm(false);
    await onRefresh();
  }

  function handleCopyCode(id: string, code: string) {
    navigator.clipboard.writeText(code);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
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
            <button
              type="button"
              onClick={() => setShowPlanForm((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Nouveau forfait</span>
            </button>
          </div>

          {showPlanForm && (
            <form
              onSubmit={handleCreatePlan}
              className="mb-5 p-4 rounded-lg bg-[#F4F6FA] dark:bg-slate-900/70 grid grid-cols-1 sm:grid-cols-5 gap-3 items-end"
            >
              <div className="sm:col-span-2">
                <label htmlFor="new-plan-name" className="block text-xs font-medium mb-1">
                  Nom du forfait
                </label>
                <input
                  id="new-plan-name"
                  value={planName}
                  onChange={(e) => setPlanName(e.target.value)}
                  placeholder="Pack Étudiant 14j"
                  className="w-full h-9 px-3 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
              </div>
              <div>
                <label htmlFor="new-plan-hours" className="block text-xs font-medium mb-1">
                  Durée (h)
                </label>
                <input
                  id="new-plan-hours"
                  type="number"
                  min={1}
                  value={planHours}
                  onChange={(e) => setPlanHours(e.target.value)}
                  className="w-full h-9 px-3 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
                />
              </div>
              <div>
                <label htmlFor="new-plan-quota" className="block text-xs font-medium mb-1">
                  Quota (Go, 0=∞)
                </label>
                <input
                  id="new-plan-quota"
                  type="number"
                  min={0}
                  value={planQuotaGb}
                  onChange={(e) => setPlanQuotaGb(e.target.value)}
                  className="w-full h-9 px-3 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
                />
              </div>
              <div className="flex gap-2">
                <input
                  aria-label="Appareils max"
                  type="number"
                  min={1}
                  value={planDevices}
                  onChange={(e) => setPlanDevices(e.target.value)}
                  className="w-16 h-9 px-2 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
                />
                <input
                  aria-label="Prix public XAF"
                  type="number"
                  min={0}
                  value={planPrice}
                  onChange={(e) => setPlanPrice(e.target.value)}
                  className="w-20 h-9 px-2 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
                />
                <button
                  type="submit"
                  className="px-3 h-9 rounded-md bg-blue-700 text-white text-xs font-medium whitespace-nowrap"
                >
                  Créer
                </button>
              </div>
            </form>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {plans.map((plan) => (
              <div
                key={plan.id}
                className="p-4 rounded-lg bg-[#F4F6FA] dark:bg-slate-900/70 flex items-center justify-between gap-4"
              >
                <div>
                  <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">{plan.name}</p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    {plan.durationHours >= 24
                      ? `${Math.round(plan.durationHours / 24)} jours`
                      : `${plan.durationHours}h`}{' '}
                    · {plan.quotaBytes > 0 ? formatBytes(plan.quotaBytes) : 'Illimité'} ·{' '}
                    {plan.maxDevices} app.
                  </p>
                </div>
                <div className="text-right shrink-0">
                  <p className="text-sm font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                    {plan.retailPriceXaf.toLocaleString('fr-FR')} F
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                    Gros : {plan.wholesalePriceXaf} F
                  </p>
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
                Chaque code correspond à un compte SSH isolé provisionné à la demande.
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
                className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 text-sm"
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
                onChange={(e) => setQuantity(e.target.value)}
                className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono tabular-nums"
              />
            </div>

            {lastCreatedCode && (
              <div className="p-3 rounded-lg bg-[#F4F6FA] dark:bg-slate-900/70 flex items-center justify-between gap-2">
                <div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">Dernier code créé</p>
                  <p className="font-mono text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {lastCreatedCode}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onTestCodeInAndroid(lastCreatedCode)}
                  className="text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline whitespace-nowrap"
                >
                  Tester Android
                </button>
              </div>
            )}
          </div>

          <button
            type="submit"
            disabled={generating}
            className="w-full h-10 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-medium transition-colors whitespace-nowrap"
          >
            {generating ? 'Génération...' : 'Générer le(s) code(s) VPN'}
          </button>
        </form>
      </section>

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

          <div className="relative w-full md:w-72">
            <Search
              className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2"
              aria-hidden="true"
            />
            <input
              aria-label="Rechercher un code VPN"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Rechercher KLYO-XXXX..."
              className="w-full h-9 pl-9 pr-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
            />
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
                      <span className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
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
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {c.sshUsername} · {c.source === 'partner_api' ? 'API Partenaire' : 'Admin'}
                    </p>
                  </td>
                  <td className="py-3.5 px-3 text-xs text-slate-700 dark:text-slate-300">
                    {c.planName}
                  </td>
                  <td className="py-3.5 px-3">
                    <StatusText state={c.effectiveStatus} />
                  </td>
                  <td className="py-3.5 px-3 text-right font-mono tabular-nums text-xs text-slate-700 dark:text-slate-300">
                    {c.boundDevicesCount} / {c.maxDevices}
                  </td>
                  <td className="py-3.5 px-3 text-right font-mono tabular-nums text-xs text-slate-700 dark:text-slate-300">
                    {formatBytes(c.bytesUp + c.bytesDown)}
                    {c.quotaBytes > 0 ? ` / ${formatBytes(c.quotaBytes)}` : ''}
                  </td>
                  <td className="py-3.5 px-3 text-right font-mono tabular-nums text-xs text-slate-700 dark:text-slate-300">
                    {formatRemainingTime(c.remainingSeconds)}
                  </td>
                  <td className="py-3.5 px-5 text-right">
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => onTestCodeInAndroid(c.code)}
                        aria-label={`Tester ${c.code} dans le simulateur Android`}
                        className="p-1.5 rounded-md text-blue-700 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40"
                      >
                        <Smartphone className="h-4 w-4" aria-hidden="true" />
                      </button>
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
                      {c.status === 'revoked' ? (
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
