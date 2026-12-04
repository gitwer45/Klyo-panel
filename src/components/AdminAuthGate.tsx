import { useState, type FormEvent } from 'react';
import { Lock, Smartphone, ArrowRight, ShieldCheck, KeyRound } from 'lucide-react';
import type { PanelUser } from '../shared/types';
import { panelApi } from '../lib/api';

interface AdminAuthGateProps {
  needsClaim: boolean;
  envOverrideActive: boolean;
  onAuthenticated: (token: string, user?: PanelUser) => void;
  onOpenAndroidSimulator: () => void;
}

export function AdminAuthGate({
  needsClaim,
  envOverrideActive,
  onAuthenticated,
  onOpenAndroidSimulator,
}: AdminAuthGateProps) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [challengeToken, setChallengeToken] = useState<string | null>(null);
  const [totpCode, setTotpCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);

    if (challengeToken) {
      if (!/^\d{6}$/.test(totpCode.trim())) {
        setError('Saisissez le code à 6 chiffres généré par votre application 2FA.');
        return;
      }
      setSubmitting(true);
      try {
        const res = await panelApi.verifyLogin2fa(challengeToken, totpCode.trim());
        onAuthenticated(res.token, res.user);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Code 2FA invalide.');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (password.trim().length < 6 && needsClaim) {
      setError('Veuillez définir un mot de passe d’au moins 6 caractères.');
      return;
    }
    if (needsClaim && password !== confirmPassword) {
      setError('Les deux mots de passe ne correspondent pas.');
      return;
    }

    setSubmitting(true);
    try {
      if (needsClaim) {
        const res = await panelApi.claimAdmin(password, username.trim() || 'owner');
        onAuthenticated(res.token, res.user);
      } else {
        const res = await panelApi.loginAdmin(password, username.trim() || undefined);
        if (res.requires2fa) {
          setChallengeToken(res.challengeToken);
          setTotpCode('');
        } else {
          onAuthenticated(res.token, res.user);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur d’authentification.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#F4F6FA] dark:bg-[#080E1A] flex flex-col justify-center px-4 py-12">
      <div className="mx-auto w-full max-w-md bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 rounded-xl p-8">
        <div className="mb-6">
          <div className="flex items-center gap-2.5 text-blue-700 dark:text-blue-400 mb-3">
            <ShieldCheck className="h-5 w-5" aria-hidden="true" />
            <span className="text-sm font-semibold tracking-tight">KLYO VPN Panel</span>
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            {challengeToken
              ? 'Vérification 2FA requise'
              : needsClaim
                ? 'Initialiser l’accès propriétaire'
                : 'Connexion au panel d’infrastructure'}
          </h1>
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            {challengeToken
              ? 'Entrez le code TOTP à 6 chiffres de votre application d’authentification.'
              : needsClaim
                ? 'Définissez le mot de passe principal pour sécuriser vos configurations SSH, vos codes et votre équipe.'
                : envOverrideActive
                  ? 'Saisissez le code secret configuré dans ADMIN_PASSCODE.'
                  : 'Connectez-vous avec votre compte propriétaire, support ou revendeur.'}
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {challengeToken ? (
            <div>
              <label
                htmlFor="admin-totp"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Code TOTP (6 chiffres)
              </label>
              <input
                id="admin-totp"
                inputMode="numeric"
                maxLength={6}
                required
                autoFocus
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="123456"
                className="w-full h-11 px-3.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-base tracking-[0.3em] text-center text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          ) : (
            <>
              {!needsClaim && !envOverrideActive && (
                <div>
                  <label
                    htmlFor="admin-username"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    Identifiant (laisser vide pour owner)
                  </label>
                  <input
                    id="admin-username"
                    type="text"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="owner, support ou nom revendeur"
                    className="w-full h-11 px-3.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
              )}

              <div>
                <label
                  htmlFor="admin-password"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  {needsClaim ? 'Nouveau mot de passe administrateur' : 'Mot de passe administrateur'}
                </label>
                <input
                  id="admin-password"
                  type="password"
                  required
                  autoFocus={needsClaim}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Minimum 6 caractères"
                  className="w-full h-11 px-3.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              {needsClaim && (
                <div>
                  <label
                    htmlFor="admin-password-confirm"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    Confirmer le mot de passe
                  </label>
                  <input
                    id="admin-password-confirm"
                    type="password"
                    required
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Répétez le mot de passe"
                    className="w-full h-11 px-3.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
              )}
            </>
          )}

          {error && (
            <p role="alert" className="text-xs font-medium text-red-700 dark:text-red-400">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full h-11 inline-flex items-center justify-center gap-2 rounded-lg bg-blue-700 hover:bg-blue-800 disabled:opacity-60 text-white text-sm font-medium transition-colors whitespace-nowrap"
          >
            {challengeToken ? (
              <KeyRound className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Lock className="h-4 w-4" aria-hidden="true" />
            )}
            <span>
              {submitting
                ? 'Vérification...'
                : challengeToken
                  ? 'Valider le code 2FA'
                  : needsClaim
                    ? 'Activer le panel'
                    : 'Ouvrir la console'}
            </span>
          </button>

          {challengeToken && (
            <button
              type="button"
              onClick={() => {
                setChallengeToken(null);
                setError(null);
              }}
              className="w-full text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
            >
              Revenir à la saisie des identifiants
            </button>
          )}
        </form>

        <div className="mt-6 pt-6 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
          <span className="text-xs text-slate-500 dark:text-slate-400">
            Test client mobile sans compte admin
          </span>
          <button
            type="button"
            onClick={onOpenAndroidSimulator}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline whitespace-nowrap shrink-0"
          >
            <Smartphone className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Simulateur Android</span>
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
}
