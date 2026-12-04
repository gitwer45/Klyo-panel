import { useState, type FormEvent } from 'react';
import { Plus, RefreshCw, Terminal, Trash2, Copy, Check, X } from 'lucide-react';
import type { VpsNode } from '../shared/types';
import { panelApi } from '../lib/api';
import { StatusText } from './StatusText';

interface NodesViewProps {
  token: string;
  nodes: VpsNode[];
  onRefresh: () => Promise<void>;
}

export function NodesView({ token, nodes, onRefresh }: NodesViewProps) {
  const [showAddForm, setShowAddForm] = useState(false);
  const [probingId, setProbingId] = useState<string | null>(null);
  const [scriptModal, setScriptModal] = useState<{ nodeName: string; script: string } | null>(null);
  const [copiedScript, setCopiedScript] = useState(false);

  const [name, setName] = useState('');
  const [country, setCountry] = useState('Cameroun');
  const [city, setCity] = useState('Yaoundé');
  const [host, setHost] = useState('');
  const [ipAddress, setIpAddress] = useState('');
  const [sniDomain, setSniDomain] = useState('');
  const [maxSessions, setMaxSessions] = useState('500');
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function handleCreateNode(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    if (!name.trim() || !host.trim() || !ipAddress.trim()) {
      setFormError('Nom du nœud, domaine hôte et IP sont requis.');
      return;
    }
    setSaving(true);
    try {
      await panelApi.createNode(token, {
        name: name.trim(),
        country: country.trim(),
        city: city.trim(),
        host: host.trim(),
        ipAddress: ipAddress.trim(),
        sniDomain: (sniDomain || host).trim(),
        maxSessions: Number(maxSessions) || 500,
      });
      setName('');
      setHost('');
      setIpAddress('');
      setSniDomain('');
      setShowAddForm(false);
      await onRefresh();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Erreur lors de la création.');
    } finally {
      setSaving(false);
    }
  }

  async function handleProbe(nodeId: string) {
    setProbingId(nodeId);
    try {
      await panelApi.probeNode(token, nodeId);
      await onRefresh();
    } finally {
      setProbingId(null);
    }
  }

  async function handleOpenScript(nodeId: string) {
    const res = await panelApi.getNodeInstallScript(token, nodeId);
    setScriptModal({ nodeName: res.nodeName, script: res.script });
    setCopiedScript(false);
  }

  async function handleDelete(nodeId: string) {
    await panelApi.deleteNode(token, nodeId);
    await onRefresh();
  }

  function handleCopyScript() {
    if (!scriptModal) return;
    navigator.clipboard.writeText(scriptModal.script);
    setCopiedScript(true);
    setTimeout(() => setCopiedScript(false), 2000);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
            Nœuds VPS & Reverse Proxy (80 / 443)
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Chaque serveur exécute un reverse proxy WebSocket HTTP/TLS relayé vers OpenSSH local et BadVPN UDPGW.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowAddForm((prev) => !prev)}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-medium transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>Ajouter un nœud VPS</span>
        </button>
      </div>

      {showAddForm && (
        <form
          onSubmit={handleCreateNode}
          className="bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Nouveau serveur VPS Ubuntu
            </h3>
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              aria-label="Fermer le formulaire d'ajout"
              className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label htmlFor="node-name" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Nom du nœud
              </label>
              <input
                id="node-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="CM-Yaounde-Edge-04"
                className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
              />
            </div>
            <div>
              <label htmlFor="node-host" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Domaine hôte
              </label>
              <input
                id="node-host"
                value={host}
                onChange={(e) => setHost(e.target.value)}
                placeholder="cm4.klyo-edge.net"
                className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono"
              />
            </div>
            <div>
              <label htmlFor="node-ip" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Adresse IPv4
              </label>
              <input
                id="node-ip"
                value={ipAddress}
                onChange={(e) => setIpAddress(e.target.value)}
                placeholder="102.214.52.14"
                className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono"
              />
            </div>
            <div>
              <label htmlFor="node-country" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Pays
              </label>
              <input
                id="node-country"
                value={country}
                onChange={(e) => setCountry(e.target.value)}
                className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
              />
            </div>
            <div>
              <label htmlFor="node-city" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Ville
              </label>
              <input
                id="node-city"
                value={city}
                onChange={(e) => setCity(e.target.value)}
                className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
              />
            </div>
            <div>
              <label htmlFor="node-capacity" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Capacité max (tunnels)
              </label>
              <input
                id="node-capacity"
                type="number"
                min={10}
                value={maxSessions}
                onChange={(e) => setMaxSessions(e.target.value)}
                className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono"
              />
            </div>
          </div>

          {formError && <p className="text-xs text-red-700 dark:text-red-400">{formError}</p>}

          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Annuler
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-medium"
            >
              {saving ? 'Enregistrement...' : 'Créer le nœud'}
            </button>
          </div>
        </form>
      )}

      <div className="bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                <th className="py-3 px-5 font-medium">Nœud & Hôte</th>
                <th className="py-3 px-3 font-medium">État</th>
                <th className="py-3 px-3 font-medium">Ports exposés</th>
                <th className="py-3 px-3 font-medium text-right">CPU / RAM</th>
                <th className="py-3 px-3 font-medium text-right">Tunnels</th>
                <th className="py-3 px-3 font-medium text-right">Latence</th>
                <th className="py-3 px-5 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-sm">
              {nodes.map((node) => (
                <tr key={node.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <td className="py-3.5 px-5">
                    <p className="font-semibold text-slate-900 dark:text-slate-100">{node.name}</p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                      {node.host} · {node.ipAddress}
                    </p>
                  </td>
                  <td className="py-3.5 px-3">
                    <StatusText state={node.status} />
                  </td>
                  <td className="py-3.5 px-3 font-mono tabular-nums text-xs text-slate-700 dark:text-slate-300">
                    WS {node.httpPort} · TLS {node.tlsPort} · SSH {node.sshPort} · UDP {node.udpgwPort}
                  </td>
                  <td className="py-3.5 px-3 text-right font-mono tabular-nums text-xs text-slate-700 dark:text-slate-300">
                    {node.cpuPercent}% / {node.ramPercent}%
                  </td>
                  <td className="py-3.5 px-3 text-right font-mono tabular-nums text-xs text-slate-700 dark:text-slate-300">
                    {node.activeSessions} / {node.maxSessions}
                  </td>
                  <td className="py-3.5 px-3 text-right font-mono tabular-nums text-xs text-slate-700 dark:text-slate-300">
                    {node.latencyMs} ms
                  </td>
                  <td className="py-3.5 px-5 text-right">
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleProbe(node.id)}
                        disabled={probingId === node.id}
                        aria-label={`Sonder ${node.name}`}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                      >
                        <RefreshCw
                          className={`h-3.5 w-3.5 ${probingId === node.id ? 'animate-spin' : ''}`}
                          aria-hidden="true"
                        />
                        <span>Sonder</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleOpenScript(node.id)}
                        aria-label={`Script d'installation VPS pour ${node.name}`}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium text-blue-700 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40 whitespace-nowrap"
                      >
                        <Terminal className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Script VPS</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(node.id)}
                        aria-label={`Supprimer ${node.name}`}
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
      </div>

      {scriptModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Script de déploiement ${scriptModal.nodeName}`}
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-3xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden flex flex-col max-h-[85vh]">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Déploiement automatisé Ubuntu — {scriptModal.nodeName}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Installe OpenSSH local, Reverse Proxy WebSocket (80), Stunnel TLS/SNI (443) et l’agent télémétrie.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleCopyScript}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-medium whitespace-nowrap"
                >
                  {copiedScript ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  <span>{copiedScript ? 'Copié' : 'Copier le script'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setScriptModal(null)}
                  aria-label="Fermer la fenêtre du script"
                  className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>
            <pre className="p-6 overflow-auto text-xs font-mono leading-relaxed bg-slate-950 text-slate-100">
              {scriptModal.script}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
}
