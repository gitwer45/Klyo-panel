import { CheckCircle2, AlertTriangle, XCircle, Clock, ShieldOff } from 'lucide-react';

export type SemanticState =
  | 'online'
  | 'degraded'
  | 'offline'
  | 'active'
  | 'unused'
  | 'expiring_soon'
  | 'expired'
  | 'exhausted'
  | 'revoked'
  | 'connected'
  | 'disconnected';

const STATE_CONFIG: Record<
  SemanticState,
  { label: string; colorClass: string; Icon: typeof CheckCircle2 }
> = {
  online: {
    label: 'En ligne',
    colorClass: 'text-emerald-700 dark:text-emerald-400',
    Icon: CheckCircle2,
  },
  active: {
    label: 'Actif',
    colorClass: 'text-emerald-700 dark:text-emerald-400',
    Icon: CheckCircle2,
  },
  connected: {
    label: 'Connecté',
    colorClass: 'text-emerald-700 dark:text-emerald-400',
    Icon: CheckCircle2,
  },
  unused: {
    label: 'Prêt',
    colorClass: 'text-blue-700 dark:text-blue-400',
    Icon: Clock,
  },
  degraded: {
    label: 'Dégradé',
    colorClass: 'text-amber-700 dark:text-amber-400',
    Icon: AlertTriangle,
  },
  expiring_soon: {
    label: 'Expire bientôt',
    colorClass: 'text-amber-700 dark:text-amber-400',
    Icon: AlertTriangle,
  },
  offline: {
    label: 'Hors ligne',
    colorClass: 'text-red-700 dark:text-red-400',
    Icon: XCircle,
  },
  expired: {
    label: 'Expiré',
    colorClass: 'text-red-700 dark:text-red-400',
    Icon: XCircle,
  },
  exhausted: {
    label: 'Quota épuisé',
    colorClass: 'text-red-700 dark:text-red-400',
    Icon: XCircle,
  },
  revoked: {
    label: 'Révoqué',
    colorClass: 'text-red-700 dark:text-red-400',
    Icon: ShieldOff,
  },
  disconnected: {
    label: 'Fermée',
    colorClass: 'text-slate-500 dark:text-slate-400',
    Icon: XCircle,
  },
};

export function StatusText({ state }: { state: SemanticState }) {
  const cfg = STATE_CONFIG[state] || STATE_CONFIG.offline;
  const Icon = cfg.Icon;
  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap ${cfg.colorClass}`}>
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{cfg.label}</span>
    </span>
  );
}
