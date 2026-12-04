import { useState, type FormEvent } from 'react';
import {
  ShieldCheck,
  UserPlus,
  Coins,
  Trash2,
  Power,
  Search,
  KeyRound,
} from 'lucide-react';
import type { AuditLogEntry, PanelUser, UserRole } from '../shared/types';
import { panelApi } from '../lib/api';

interface TeamAuditViewProps {
  token: string;
  currentUser: PanelUser | null;
  users: PanelUser[];
  auditLogs: AuditLogEntry[];
  onRefresh: () => Promise<void>;
}

export function TeamAuditView({
  token,
  currentUser,
  users,
  auditLogs,
  onRefresh,
}: TeamAuditViewProps) {
  const isOwner = currentUser?.role === 'owner';

  // 2FA TOTP Setup State
  const [setup2faData, setSetup2faData] = useState<{
    secret: string;
    qrDataUrl: string;
    setupToken: string;
  } | null>(null);
  const [totpConfirmCode, setTotpConfirmCode] = useState('');
  const [disablePassword, setDisablePassword] = useState('');
  const [twoFaMsg, setTwoFaMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Create User State
  const [newUsername, setNewUsername] = useState('');
  const [newDisplayName, setNewDisplayName] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRole, setNewRole] = useState<UserRole>('reseller');
  const [newCredits, setNewCredits] = useState('10000');
  const [creatingUser, setCreatingUser] = useState(false);
  const [teamFeedback, setTeamFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Credit Topup Inline State
  const [creditTargetId, setCreditTargetId] = useState<string | null>(null);
  const [creditAmount, setCreditAmount] = useState('5000');
  const [confirmDeleteUserId, setConfirmDeleteUserId] = useState<string | null>(null);

  // Audit Filter
  const [auditSearch, setAuditSearch] = useState('');

  async function handleStart2fa() {
    setTwoFaMsg(null);
    try {
      const res = await panelApi.setup2fa(token);
      setSetup2faData({
        secret: res.secret,
        qrDataUrl: res.qrDataUrl,
        setupToken: res.setupToken,
      });
      setTotpConfirmCode('');
    } catch (err) {
      setTwoFaMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Impossible d’initialiser la 2FA.',
      });
    }
  }

  async function handleConfirm2fa(e: FormEvent) {
    e.preventDefault();
    if (!setup2faData) return;
    setTwoFaMsg(null);
    try {
      await panelApi.confirm2fa(token, setup2faData.setupToken, totpConfirmCode.trim());
      setSetup2faData(null);
      setTwoFaMsg({ type: 'ok', text: 'Authentification 2FA TOTP activée avec succès.' });
      await onRefresh();
    } catch (err) {
      setTwoFaMsg({ type: 'err', text: err instanceof Error ? err.message : 'Code TOTP invalide.' });
    }
  }

  async function handleDisable2fa(e: FormEvent) {
    e.preventDefault();
    setTwoFaMsg(null);
    try {
      await panelApi.disable2fa(token, disablePassword);
      setDisablePassword('');
      setTwoFaMsg({ type: 'ok', text: '2FA TOTP désactivée sur votre compte.' });
      await onRefresh();
    } catch (err) {
      setTwoFaMsg({ type: 'err', text: err instanceof Error ? err.message : 'Mot de passe incorrect.' });
    }
  }

  async function handleCreateUser(e: FormEvent) {
    e.preventDefault();
    setTeamFeedback(null);
    setCreatingUser(true);
    try {
      await panelApi.createUser(token, {
        username: newUsername.trim(),
        displayName: newDisplayName.trim() || newUsername.trim(),
        password: newPassword,
        role: newRole,
        creditBalanceXaf: newRole === 'reseller' ? Number(newCredits) || 0 : 0,
      });
      setNewUsername('');
      setNewDisplayName('');
      setNewPassword('');
      setTeamFeedback({ type: 'ok', text: 'Compte équipe créé et tracé dans l’audit.' });
      await onRefresh();
    } catch (err) {
      setTeamFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Erreur création compte.' });
    } finally {
      setCreatingUser(false);
    }
  }

  async function handleAdjustCredits(userId: string) {
    setTeamFeedback(null);
    try {
      await panelApi.adjustUserCredits(token, userId, Number(creditAmount) || 0);
      setCreditTargetId(null);
      setTeamFeedback({ type: 'ok', text: 'Crédits revendeur mis à jour.' });
      await onRefresh();
    } catch (err) {
      setTeamFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Erreur crédit.' });
    }
  }

  const filteredLogs = auditLogs.filter((l) => {
    if (!auditSearch.trim()) return true;
    const q = auditSearch.trim().toLowerCase();
    return (
      l.action.toLowerCase().includes(q) ||
      l.actorUsername.toLowerCase().includes(q) ||
      l.summary.toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-8">
      {/* Personal 2FA TOTP Card */}
      <section className="bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <KeyRound className="h-4 w-4 text-blue-700 dark:text-blue-400" aria-hidden="true" />
              <span>Double authentification TOTP (2FA)</span>
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Compte connecté : <span className="font-mono font-semibold">{currentUser?.username}</span> · Rôle{' '}
              <span className="font-mono">{currentUser?.role}</span> · Statut 2FA :{' '}
              <span className={currentUser?.totpEnabled ? 'text-emerald-700 dark:text-emerald-400 font-medium' : 'text-amber-700 dark:text-amber-400 font-medium'}>
                {currentUser?.totpEnabled ? 'Activée' : 'Inactive'}
              </span>
            </p>
          </div>

          {!currentUser?.totpEnabled && !setup2faData && currentUser?.id !== 'env_owner' && (
            <button
              type="button"
              onClick={handleStart2fa}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-medium whitespace-nowrap shrink-0"
            >
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              <span>Activer la 2FA TOTP</span>
            </button>
          )}
        </div>

        {twoFaMsg && (
          <p
            role={twoFaMsg.type === 'err' ? 'alert' : 'status'}
            className={`text-xs font-medium ${
              twoFaMsg.type === 'ok'
                ? 'text-emerald-700 dark:text-emerald-400'
                : 'text-red-700 dark:text-red-400'
            }`}
          >
            {twoFaMsg.text}
          </p>
        )}

        {setup2faData && (
          <div className="p-4 rounded-lg bg-[#F4F6FA] dark:bg-slate-900/70 flex flex-col sm:flex-row items-start sm:items-center gap-6">
            <img
              src={setup2faData.qrDataUrl}
              alt="QR Code configuration 2FA TOTP"
              className="w-40 h-40 rounded-lg bg-white p-2 border border-slate-200"
            />
            <form onSubmit={handleConfirm2fa} className="space-y-3 flex-1">
              <p className="text-xs text-slate-600 dark:text-slate-300">
                Scannez ce QR Code avec Google Authenticator / Aegis / Bitwarden, ou saisissez la clé manuelle :
              </p>
              <p className="font-mono text-xs bg-white dark:bg-slate-950 px-3 py-2 rounded border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 select-all">
                {setup2faData.secret}
              </p>
              <div className="flex flex-wrap items-center gap-3">
                <input
                  inputMode="numeric"
                  maxLength={6}
                  required
                  value={totpConfirmCode}
                  onChange={(e) => setTotpConfirmCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="Code 6 chiffres"
                  className="w-40 h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 font-mono text-sm"
                />
                <button
                  type="submit"
                  className="px-4 h-9 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-medium"
                >
                  Confirmer activation
                </button>
                <button
                  type="button"
                  onClick={() => setSetup2faData(null)}
                  className="px-3 h-9 text-xs text-slate-500"
                >
                  Annuler
                </button>
              </div>
            </form>
          </div>
        )}

        {currentUser?.totpEnabled && (
          <form onSubmit={handleDisable2fa} className="flex flex-wrap items-center gap-3 pt-2">
            <input
              type="password"
              required
              value={disablePassword}
              onChange={(e) => setDisablePassword(e.target.value)}
              placeholder="Mot de passe actuel pour désactiver 2FA"
              className="w-64 h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 text-xs"
            />
            <button
              type="submit"
              className="px-3.5 h-9 rounded-lg border border-red-300 dark:border-red-900 text-xs font-medium text-red-700 dark:text-red-400"
            >
              Désactiver la 2FA
            </button>
          </form>
        )}
      </section>

      {/* Team Members & Reseller Credits (owner + support read) */}
      {(currentUser?.role === 'owner' || currentUser?.role === 'support') && (
        <section className="bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Équipe, Rôles & Crédits Revendeurs
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              owner (administration totale) · support (diagnostic & révocation sans secrets) · reseller (isolation stricte de ses codes & crédits XAF).
            </p>
          </div>

          {teamFeedback && (
            <p
              role={teamFeedback.type === 'err' ? 'alert' : 'status'}
              className={`text-xs font-medium ${
                teamFeedback.type === 'ok'
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : 'text-red-700 dark:text-red-400'
              }`}
            >
              {teamFeedback.text}
            </p>
          )}

          {isOwner && (
            <form
              onSubmit={handleCreateUser}
              className="p-4 rounded-lg bg-[#F4F6FA] dark:bg-slate-900/70 grid grid-cols-1 sm:grid-cols-6 gap-3 items-end"
            >
              <div>
                <label htmlFor="usr-name" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Identifiant
                </label>
                <input
                  id="usr-name"
                  required
                  value={newUsername}
                  onChange={(e) => setNewUsername(e.target.value)}
                  placeholder="revendeur_akwa"
                  className="w-full h-9 px-3 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 text-xs font-mono"
                />
              </div>
              <div>
                <label htmlFor="usr-disp" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Nom affiché
                </label>
                <input
                  id="usr-disp"
                  value={newDisplayName}
                  onChange={(e) => setNewDisplayName(e.target.value)}
                  placeholder="Boutique Akwa"
                  className="w-full h-9 px-3 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 text-xs"
                />
              </div>
              <div>
                <label htmlFor="usr-pass" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Mot de passe
                </label>
                <input
                  id="usr-pass"
                  type="password"
                  required
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Min 6 car."
                  className="w-full h-9 px-3 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 text-xs"
                />
              </div>
              <div>
                <label htmlFor="usr-role" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Rôle
                </label>
                <select
                  id="usr-role"
                  value={newRole}
                  onChange={(e) => setNewRole(e.target.value as UserRole)}
                  className="w-full h-9 px-2.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 text-xs"
                >
                  <option value="reseller">reseller (Revendeur)</option>
                  <option value="support">support (Support)</option>
                  <option value="owner">owner (Propriétaire)</option>
                </select>
              </div>
              <div>
                <label htmlFor="usr-credits" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Crédits XAF
                </label>
                <input
                  id="usr-credits"
                  type="number"
                  min={0}
                  disabled={newRole !== 'reseller'}
                  value={newCredits}
                  onChange={(e) => setNewCredits(e.target.value)}
                  className="w-full h-9 px-2.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 text-xs font-mono disabled:opacity-50"
                />
              </div>
              <button
                type="submit"
                disabled={creatingUser}
                className="h-9 px-3 rounded-md bg-blue-700 hover:bg-blue-800 text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
              >
                <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{creatingUser ? 'Création...' : 'Ajouter'}</span>
              </button>
            </form>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                  <th className="py-2.5 px-3 font-medium">Compte</th>
                  <th className="py-2.5 px-3 font-medium">Rôle</th>
                  <th className="py-2.5 px-3 font-medium">2FA</th>
                  <th className="py-2.5 px-3 font-medium text-right">Crédits XAF</th>
                  <th className="py-2.5 px-3 font-medium text-right">Statut / Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                {users.map((u) => (
                  <tr key={u.id}>
                    <td className="py-3 px-3">
                      <p className="font-semibold text-slate-900 dark:text-slate-100">{u.displayName}</p>
                      <p className="font-mono text-slate-500 dark:text-slate-400">@{u.username}</p>
                    </td>
                    <td className="py-3 px-3 font-mono text-slate-700 dark:text-slate-300">{u.role}</td>
                    <td className="py-3 px-3">
                      <span className={u.totpEnabled ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-400'}>
                        {u.totpEnabled ? 'TOTP actif' : 'Désactivée'}
                      </span>
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                      {u.role === 'reseller' ? `${u.creditBalanceXaf.toLocaleString('fr-FR')} F` : '—'}
                    </td>
                    <td className="py-3 px-3 text-right">
                      <div className="inline-flex items-center gap-2">
                        {isOwner && u.role === 'reseller' && (
                          creditTargetId === u.id ? (
                            <div className="inline-flex items-center gap-1">
                              <input
                                type="number"
                                value={creditAmount}
                                onChange={(e) => setCreditAmount(e.target.value)}
                                className="w-20 h-7 px-2 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 font-mono text-xs"
                              />
                              <button
                                type="button"
                                onClick={() => handleAdjustCredits(u.id)}
                                className="px-2 h-7 rounded bg-blue-700 text-white text-xs"
                              >
                                OK
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setCreditTargetId(u.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                            >
                              <Coins className="h-3 w-3" aria-hidden="true" />
                              <span>Créditer</span>
                            </button>
                          )
                        )}
                        {isOwner && u.id !== currentUser?.id && (
                          <>
                            <button
                              type="button"
                              onClick={async () => {
                                await panelApi.updateUser(token, u.id, { active: !u.active });
                                await onRefresh();
                              }}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300"
                            >
                              <Power className="h-3 w-3" aria-hidden="true" />
                              <span>{u.active ? 'Actif' : 'Suspendu'}</span>
                            </button>
                            {confirmDeleteUserId === u.id ? (
                              <button
                                type="button"
                                onClick={async () => {
                                  await panelApi.deleteUser(token, u.id);
                                  setConfirmDeleteUserId(null);
                                  await onRefresh();
                                }}
                                className="px-2 py-1 rounded bg-red-700 text-white"
                              >
                                Confirmer
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteUserId(u.id)}
                                aria-label={`Supprimer ${u.username}`}
                                className="p-1 text-slate-400 hover:text-red-700 dark:hover:text-red-400"
                              >
                                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Audit Trail */}
      {(currentUser?.role === 'owner' || currentUser?.role === 'support') && (
        <section className="bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="p-5 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Journal d’audit immuable ({filteredLogs.length})
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Traçabilité des connexions, crédits revendeurs, configurations SSH et sauvegardes.
              </p>
            </div>
            <div className="relative sm:w-64">
              <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
              <input
                value={auditSearch}
                onChange={(e) => setAuditSearch(e.target.value)}
                placeholder="Filtrer action ou acteur..."
                className="w-full h-9 pl-9 pr-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 text-xs"
              />
            </div>
          </div>

          <div className="overflow-x-auto max-h-[380px]">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                  <th className="py-2.5 px-5 font-medium">Horodatage</th>
                  <th className="py-2.5 px-3 font-medium">Acteur</th>
                  <th className="py-2.5 px-3 font-medium">Action</th>
                  <th className="py-2.5 px-5 font-medium">Détail</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                {filteredLogs.slice(0, 60).map((log) => (
                  <tr key={log.id}>
                    <td className="py-2.5 px-5 font-mono text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {new Date(log.createdAt).toLocaleString('fr-FR')}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-900 dark:text-slate-100 whitespace-nowrap">
                      {log.actorUsername} · {log.actorRole}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-blue-700 dark:text-blue-400 whitespace-nowrap">
                      {log.action}
                    </td>
                    <td className="py-2.5 px-5 text-slate-700 dark:text-slate-300">
                      {log.summary}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
