import { ArrowRight, PowerOff } from 'lucide-react';
import type { AdminOverviewStats, TunnelSession, VpsNode } from '../shared/types';
import { formatBytes } from '../shared/vpnCore';
import { StatusText } from './StatusText';

interface OverviewViewProps {
  stats: AdminOverviewStats | null;
  nodes: VpsNode[];
  sessions: TunnelSession[];
  onDisconnectSession: (sessionId: string) => void;
  onNavigate: (tab: 'nodes' | 'configs' | 'payloads' | 'codes' | 'partner' | 'android') => void;
}

export function OverviewView({
  stats,
  nodes,
  sessions,
  onDisconnectSession,
  onNavigate,
}: OverviewViewProps) {
  const connectedSessions = sessions.filter((s) => s.status === 'connected');

  return (
    <div className="space-y-8">
      {/* 4-column KPI summary strip */}
      <section aria-label="Indicateurs clés d'infrastructure">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 rounded-xl p-5">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Nœuds VPS en ligne
            </p>
            <p className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
              {stats ? `${stats.onlineNodes} / ${stats.totalNodes}` : '—'}
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Proxy WS 80 · TLS SNI 443
            </p>
          </div>

          <div className="bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 rounded-xl p-5">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Codes VPN utilisables
            </p>
            <p className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
              {stats ? `${stats.activeCodes} / ${stats.totalCodes}` : '—'}
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Prêts ou abonnements actifs
            </p>
          </div>

          <div className="bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 rounded-xl p-5">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Tunnels SSH actifs
            </p>
            <p className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
              {stats ? `${stats.connectedSessions}` : '—'}
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              Capacité totale : {stats ? stats.totalCapacity : 0} slots
            </p>
          </div>

          <div className="bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 rounded-xl p-5">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Trafic tunnel cumulé
            </p>
            <p className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
              {stats ? formatBytes(stats.totalTrafficBytes) : '—'}
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              API Partenaire : {stats ? `${stats.partnerRequests24h} appels` : '—'}
            </p>
          </div>
        </div>
      </section>

      {/* Architecture Pipeline Schematic */}
      <section className="bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 rounded-xl p-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-5">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Chaîne de routage indépendante
            </h2>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              Flux bout en bout entre votre future boutique, les nœuds SSH/WebSocket et l’application Android.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('android')}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-medium transition-colors whitespace-nowrap shrink-0"
          >
            <span>Tester le simulateur Android</span>
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-4 pt-4 border-t border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={() => onNavigate('partner')}
            className="text-left p-4 rounded-lg bg-[#F4F6FA] dark:bg-slate-900/70 hover:bg-slate-100 dark:hover:bg-slate-800/80 transition-colors"
          >
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">01. Distribution</p>
            <p className="mt-1 text-sm font-semibold text-slate-900 dark:text-slate-100">
              Boutique & API Partenaire
            </p>
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
              Création de codes via POST /api/v1/partner/orders et webhooks HMAC.
            </p>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('codes')}
            className="text-left p-4 rounded-lg bg-[#F4F6FA] dark:bg-slate-900/70 hover:bg-slate-100 dark:hover:bg-slate-800/80 transition-colors"
          >
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">02. Contrôle d’accès</p>
            <p className="mt-1 text-sm font-semibold text-slate-900 dark:text-slate-100">
              Code Unique & Appareils
            </p>
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
              Validation durée, quota Go et empreinte appareil sans exposer le compte SSH.
            </p>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('payloads')}
            className="text-left p-4 rounded-lg bg-[#F4F6FA] dark:bg-slate-900/70 hover:bg-slate-100 dark:hover:bg-slate-800/80 transition-colors"
          >
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">03. Transport Opérateur</p>
            <p className="mt-1 text-sm font-semibold text-slate-900 dark:text-slate-100">
              Payload HTTP/TLS (80/443)
            </p>
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
              En-têtes [crlf] + SNI poussés à distance sur les appareils Android.
            </p>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('nodes')}
            className="text-left p-4 rounded-lg bg-[#F4F6FA] dark:bg-slate-900/70 hover:bg-slate-100 dark:hover:bg-slate-800/80 transition-colors"
          >
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">04. Terminaison VPS</p>
            <p className="mt-1 text-sm font-semibold text-slate-900 dark:text-slate-100">
              Proxy WS → SSH & BadVPN
            </p>
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
              Réponse 101 Switching Protocols puis relais TCP/UDP vers 127.0.0.1:22.
            </p>
          </button>
        </div>
      </section>

      {/* Nodes Summary & Active Sessions */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              État des nœuds VPS
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('nodes')}
              className="text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline whitespace-nowrap"
            >
              Gérer les nœuds
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-5 font-medium">Nœud</th>
                  <th className="py-3 px-3 font-medium">État</th>
                  <th className="py-3 px-3 font-medium text-right">Sessions</th>
                  <th className="py-3 px-5 font-medium text-right">Latence</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-sm">
                {nodes.map((node) => (
                  <tr key={node.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="py-3 px-5">
                      <p className="font-medium text-slate-900 dark:text-slate-100">{node.name}</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {node.city} · {node.host}
                      </p>
                    </td>
                    <td className="py-3 px-3">
                      <StatusText state={node.status} />
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-xs text-slate-700 dark:text-slate-300">
                      {node.activeSessions} / {node.maxSessions}
                    </td>
                    <td className="py-3 px-5 text-right font-mono tabular-nums text-xs text-slate-700 dark:text-slate-300">
                      {node.latencyMs} ms
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Sessions tunnels actives ({connectedSessions.length})
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('codes')}
              className="text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline whitespace-nowrap"
            >
              Voir les codes
            </button>
          </div>
          {connectedSessions.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
              Aucune session tunnel ouverte pour le moment. Connectez un appareil depuis le simulateur Android.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                    <th className="py-3 px-5 font-medium">Code & Appareil</th>
                    <th className="py-3 px-3 font-medium">Nœud</th>
                    <th className="py-3 px-3 font-medium text-right">Volume</th>
                    <th className="py-3 px-5 font-medium text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-sm">
                  {connectedSessions.slice(0, 6).map((sess) => (
                    <tr key={sess.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="py-3 px-5">
                        <p className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {sess.code}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          {sess.deviceModel} · {sess.clientIp}
                        </p>
                      </td>
                      <td className="py-3 px-3 text-xs text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        {sess.nodeName}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-xs text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        {formatBytes(sess.bytesUp + sess.bytesDown)}
                      </td>
                      <td className="py-3 px-5 text-right">
                        <button
                          type="button"
                          onClick={() => onDisconnectSession(sess.id)}
                          aria-label={`Déconnecter la session ${sess.code}`}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors whitespace-nowrap"
                        >
                          <PowerOff className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Couper</span>
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
