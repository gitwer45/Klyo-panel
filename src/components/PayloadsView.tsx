import { useState, type FormEvent } from 'react';
import { Plus, Trash2, CheckCircle2, AlertTriangle, X, Pencil } from 'lucide-react';
import type { TunnelProfile, VpsNode } from '../shared/types';
import { renderPayload, validatePayloadTemplate } from '../shared/vpnCore';
import { panelApi } from '../lib/api';

interface PayloadsViewProps {
  token: string;
  profiles: TunnelProfile[];
  nodes: VpsNode[];
  onRefresh: () => Promise<void>;
}

const DEFAULT_TEMPLATE =
  'GET / HTTP/1.1[crlf]Host: {sni}[crlf]Upgrade: websocket[crlf]Connection: Upgrade[crlf][crlf]';

export function PayloadsView({ token, profiles, nodes, onRefresh }: PayloadsViewProps) {
  const [showEditor, setShowEditor] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [selectedPreviewId, setSelectedPreviewId] = useState<string>(profiles[0]?.id || '');

  const [name, setName] = useState('');
  const [operator, setOperator] = useState('Orange Cameroun');
  const [mode, setMode] = useState<'ws_http' | 'ws_tls'>('ws_tls');
  const [nodeId, setNodeId] = useState<string>('');
  const [sniHost, setSniHost] = useState('m.orange.cm');
  const [payloadTemplate, setPayloadTemplate] = useState(DEFAULT_TEMPLATE);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const validation = validatePayloadTemplate(payloadTemplate);
  const previewNode = nodes.find((n) => n.id === nodeId) || nodes[0];
  const liveWire = renderPayload(payloadTemplate, {
    host: previewNode?.host || 'cm1.klyo-edge.net',
    sni: sniHost || 'm.orange.cm',
    port: mode === 'ws_tls' ? 443 : 80,
  });

  const inspectedProfile = profiles.find((p) => p.id === selectedPreviewId) || profiles[0];
  const inspectedNode =
    (inspectedProfile?.nodeId && nodes.find((n) => n.id === inspectedProfile.nodeId)) || nodes[0];

  function startCreate() {
    setEditingId(null);
    setName('');
    setOperator('Orange Cameroun');
    setMode('ws_tls');
    setNodeId('');
    setSniHost('m.orange.cm');
    setPayloadTemplate(DEFAULT_TEMPLATE);
    setFormError(null);
    setShowEditor(true);
  }

  function startEdit(prof: TunnelProfile) {
    setEditingId(prof.id);
    setName(prof.name);
    setOperator(prof.operator);
    setMode(prof.mode);
    setNodeId(prof.nodeId || '');
    setSniHost(prof.sniHost);
    setPayloadTemplate(prof.payloadTemplate);
    setFormError(null);
    setShowEditor(true);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    if (!name.trim() || !sniHost.trim() || !validation.valid) {
      setFormError(validation.errors[0] || 'Vérifiez les champs du profil payload.');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        name: name.trim(),
        operator: operator.trim(),
        mode,
        nodeId: nodeId || null,
        sniHost: sniHost.trim(),
        payloadTemplate,
      };
      if (editingId) {
        await panelApi.updateProfile(token, editingId, payload);
      } else {
        await panelApi.createProfile(token, payload);
      }
      setEditingId(null);
      setName('');
      setShowEditor(false);
      await onRefresh();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Erreur lors de la sauvegarde.');
    } finally {
      setSaving(false);
    }
  }

  async function handleToggle(profile: TunnelProfile) {
    await panelApi.toggleProfile(token, profile.id, !profile.active);
    await onRefresh();
  }

  async function handleDelete(id: string) {
    await panelApi.deleteProfile(token, id);
    await onRefresh();
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
            Profils Réseau & Payloads HTTP/TLS
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Tout profil activé ici est récupéré instantanément par les applications Android sans mise à jour APK.
          </p>
        </div>
        <button
          type="button"
          onClick={() => (showEditor && !editingId ? setShowEditor(false) : startCreate())}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-medium transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>Nouveau profil payload</span>
        </button>
      </div>

      {showEditor && (
        <form
          onSubmit={handleSubmit}
          className="bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {editingId ? 'Modifier le profil payload [crlf]' : 'Éditeur structuré de payload [crlf]'}
            </h3>
            <button
              type="button"
              onClick={() => {
                setShowEditor(false);
                setEditingId(null);
              }}
              aria-label="Fermer l'éditeur payload"
              className="p-1.5 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <div className="md:col-span-2">
              <label htmlFor="prof-name" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Nom du profil
              </label>
              <input
                id="prof-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Orange CM · TLS SNI Fast 443"
                className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 text-sm"
              />
            </div>
            <div>
              <label htmlFor="prof-operator" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Opérateur ciblé
              </label>
              <input
                id="prof-operator"
                value={operator}
                onChange={(e) => setOperator(e.target.value)}
                className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 text-sm"
              />
            </div>
            <div>
              <label htmlFor="prof-mode" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Mode proxy
              </label>
              <select
                id="prof-mode"
                value={mode}
                onChange={(e) => setMode(e.target.value as 'ws_http' | 'ws_tls')}
                className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 text-sm"
              >
                <option value="ws_tls">WebSocket + TLS SNI (Port 443)</option>
                <option value="ws_http">WebSocket HTTP (Port 80)</option>
              </select>
            </div>
            <div className="md:col-span-2">
              <label htmlFor="prof-sni" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Hôte SNI / Bug Host ({'{sni}'})
              </label>
              <input
                id="prof-sni"
                value={sniHost}
                onChange={(e) => setSniHost(e.target.value)}
                placeholder="m.orange.cm"
                className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 text-sm font-mono"
              />
            </div>
            <div className="md:col-span-2">
              <label htmlFor="prof-node" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Nœud associé (optionnel)
              </label>
              <select
                id="prof-node"
                value={nodeId}
                onChange={(e) => setNodeId(e.target.value)}
                className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 text-sm"
              >
                <option value="">Tous les nœuds actifs</option>
                {nodes.map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.name} ({n.host})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div>
              <label htmlFor="prof-template" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Modèle Payload HTTP (variables : {'{sni}'}, {'{host}'}, {'{port}'}, [crlf])
              </label>
              <textarea
                id="prof-template"
                rows={4}
                value={payloadTemplate}
                onChange={(e) => setPayloadTemplate(e.target.value)}
                className="w-full p-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 text-xs font-mono leading-relaxed"
              />
              <div className="mt-2 space-y-1">
                <div className="flex items-center gap-1.5 text-xs">
                  {validation.valid ? (
                    <>
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                      <span className="text-emerald-700 dark:text-emerald-400">
                        Syntaxe [crlf] valide · Variables : {validation.placeholders.join(', ') || 'aucune'}
                      </span>
                    </>
                  ) : (
                    <>
                      <AlertTriangle className="h-3.5 w-3.5 text-red-600" aria-hidden="true" />
                      <span className="text-red-700 dark:text-red-400">{validation.errors[0]}</span>
                    </>
                  )}
                </div>
                {validation.warnings.map((w, idx) => (
                  <p key={idx} className="text-xs text-amber-700 dark:text-amber-400">
                    {w}
                  </p>
                ))}
              </div>
            </div>

            <div>
              <p className="text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Aperçu trame HTTP envoyée au Reverse Proxy
              </p>
              <pre className="p-3 rounded-lg bg-slate-950 text-slate-100 text-xs font-mono leading-relaxed overflow-x-auto min-h-[104px]">
                {liveWire.replace(/\r\n/g, '\\r\\n\n')}
              </pre>
            </div>
          </div>

          {formError && <p className="text-xs text-red-700 dark:text-red-400">{formError}</p>}

          <div className="flex justify-end gap-3">
            <button
              type="button"
              onClick={() => {
                setShowEditor(false);
                setEditingId(null);
              }}
              className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200"
            >
              Annuler
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-medium"
            >
              {saving ? 'Enregistrement...' : editingId ? 'Enregistrer les modifications' : 'Publier le profil'}
            </button>
          </div>
        </form>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-5 font-medium">Profil & Opérateur</th>
                  <th className="py-3 px-3 font-medium">Transport</th>
                  <th className="py-3 px-3 font-medium">SNI / Hôte</th>
                  <th className="py-3 px-5 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-sm">
                {profiles.map((prof) => (
                  <tr
                    key={prof.id}
                    onClick={() => setSelectedPreviewId(prof.id)}
                    className={`cursor-pointer transition-colors ${
                      inspectedProfile?.id === prof.id
                        ? 'bg-blue-50/60 dark:bg-blue-950/30'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                    }`}
                  >
                    <td className="py-3.5 px-5">
                      <p className="font-medium text-slate-900 dark:text-slate-100">{prof.name}</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {prof.operator} · {prof.active ? 'Diffusé sur Android' : 'Désactivé'}
                      </p>
                    </td>
                    <td className="py-3.5 px-3 font-mono tabular-nums text-xs text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {prof.mode === 'ws_tls' ? 'TLS SNI :443' : 'HTTP WS :80'}
                    </td>
                    <td className="py-3.5 px-3 font-mono text-xs text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {prof.sniHost}
                    </td>
                    <td
                      className="py-3.5 px-5 text-right"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => startEdit(prof)}
                          aria-label={`Modifier le profil ${prof.name}`}
                          className="p-1.5 rounded-md text-slate-500 hover:text-blue-700 dark:hover:text-blue-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToggle(prof)}
                          className="px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                        >
                          {prof.active ? 'Désactiver' : 'Activer'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(prof.id)}
                          aria-label={`Supprimer le profil ${prof.name}`}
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

        <aside className="bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Inspecteur de trame sélectionnée
          </h3>
          {inspectedProfile ? (
            <>
              <div className="text-xs text-slate-600 dark:text-slate-400 space-y-1">
                <p>
                  Profil : <strong className="text-slate-900 dark:text-slate-100">{inspectedProfile.name}</strong>
                </p>
                <p className="font-mono">
                  Cible : {inspectedNode?.host || 'cm1.klyo-edge.net'}:{inspectedProfile.targetPort}
                </p>
              </div>
              <div>
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5">
                  Requête injectée par l’app Android
                </p>
                <pre className="p-3 rounded-lg bg-slate-950 text-slate-100 text-xs font-mono leading-relaxed overflow-x-auto">
                  {renderPayload(inspectedProfile.payloadTemplate, {
                    host: inspectedNode?.host || 'cm1.klyo-edge.net',
                    sni: inspectedProfile.sniHost,
                    port: inspectedProfile.targetPort,
                  }).replace(/\r\n/g, '\\r\\n\n')}
                </pre>
              </div>
              <div>
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5">
                  Réponse attendue du VPS
                </p>
                <pre className="p-3 rounded-lg bg-slate-900 text-emerald-400 text-xs font-mono leading-relaxed overflow-x-auto">
                  {'HTTP/1.1 101 Switching Protocols\\r\\n\nUpgrade: websocket\\r\\n\nConnection: Upgrade\\r\\n\nX-Klyo-Relay: ssh-ws\\r\\n'}
                </pre>
              </div>
            </>
          ) : (
            <p className="text-xs text-slate-500">Sélectionnez un profil pour inspecter sa trame.</p>
          )}
        </aside>
      </div>
    </div>
  );
}
