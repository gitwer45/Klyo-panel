import { useState, type FormEvent } from 'react';
import {
  Plus,
  Fingerprint,
  Copy,
  Trash2,
  Power,
  Pencil,
  X,
  ShieldCheck,
  ShieldAlert,
} from 'lucide-react';
import type { SshAuthMethod, SshConfig, SshTransportMode, UserRole } from '../shared/types';
import { panelApi } from '../lib/api';

interface ConfigsViewProps {
  token: string;
  userRole: UserRole;
  configs: SshConfig[];
  onRefresh: () => Promise<void>;
}

export function ConfigsView({ token, userRole, configs, onRefresh }: ConfigsViewProps) {
  const isOwner = userRole === 'owner';
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [transport, setTransport] = useState<SshTransportMode>('DIRECT_TARGET');
  const [host, setHost] = useState('');
  const [port, setPort] = useState('22');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [authPassword, setAuthPassword] = useState(true);
  const [authKeyboard, setAuthKeyboard] = useState(true);
  const [proxyHost, setProxyHost] = useState('');
  const [proxyPort, setProxyPort] = useState('80');
  const [sniHost, setSniHost] = useState('');
  const [payloadTemplate, setPayloadTemplate] = useState(
    'GET / HTTP/1.1[crlf]Host: {sni}[crlf]Upgrade: websocket[crlf]Connection: Upgrade[crlf][crlf]'
  );
  const [fpSha256, setFpSha256] = useState('');
  const [fpMd5, setFpMd5] = useState('');
  const [dnsList, setDnsList] = useState('1.1.1.1, 8.8.8.8');
  const [udpgwPort, setUdpgwPort] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const [probingId, setProbingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  function startCreate() {
    setEditingId(null);
    setName('');
    setTransport('DIRECT_TARGET');
    setHost('');
    setPort('22');
    setUsername('');
    setPassword('');
    setAuthPassword(true);
    setAuthKeyboard(true);
    setProxyHost('');
    setProxyPort('80');
    setSniHost('');
    setPayloadTemplate(
      'GET / HTTP/1.1[crlf]Host: {sni}[crlf]Upgrade: websocket[crlf]Connection: Upgrade[crlf][crlf]'
    );
    setFpSha256('');
    setFpMd5('');
    setDnsList('1.1.1.1, 8.8.8.8');
    setUdpgwPort('');
    setNotes('');
    setShowForm(true);
    setFeedback(null);
  }

  function startEdit(cfg: SshConfig) {
    setEditingId(cfg.id);
    setName(cfg.name);
    setTransport(cfg.transport);
    setHost(cfg.fields.host);
    setPort(String(cfg.fields.port));
    setUsername(cfg.fields.username);
    setPassword('');
    setAuthPassword(cfg.fields.authMethods.includes('password'));
    setAuthKeyboard(cfg.fields.authMethods.includes('keyboard-interactive'));
    setProxyHost(cfg.fields.proxyHost);
    setProxyPort(String(cfg.fields.proxyPort || 80));
    setSniHost(cfg.fields.sniHost);
    setPayloadTemplate(cfg.fields.payloadTemplate || '');
    setFpSha256(cfg.fields.hostKeyFingerprintSha256);
    setFpMd5(cfg.fields.hostKeyFingerprintMd5);
    setDnsList(cfg.fields.dnsServers.join(', '));
    setUdpgwPort(cfg.fields.udpgwPort ? String(cfg.fields.udpgwPort) : '');
    setNotes(cfg.notes);
    setShowForm(true);
    setFeedback(null);
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);
    const authMethods: SshAuthMethod[] = [];
    if (authPassword) authMethods.push('password');
    if (authKeyboard) authMethods.push('keyboard-interactive');
    if (authMethods.length === 0) authMethods.push('password');

    const dnsServers = dnsList
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    const parsedUdpgw = Number(udpgwPort.trim());
    const cleanUdpgwPort =
      udpgwPort.trim() && Number.isFinite(parsedUdpgw) && parsedUdpgw > 0 ? parsedUdpgw : null;

    setSaving(true);
    try {
      if (editingId) {
        await panelApi.updateSshConfig(token, editingId, {
          name: name.trim(),
          transport,
          notes: notes.trim(),
          fields: {
            host: host.trim(),
            port: Number(port) || 22,
            authMethods,
            username: username.trim(),
            ...(password ? { password } : {}),
            proxyHost: proxyHost.trim(),
            proxyPort: Number(proxyPort) || 80,
            sniHost: sniHost.trim(),
            payloadTemplate,
            hostKeyFingerprintSha256: fpSha256.trim(),
            hostKeyFingerprintMd5: fpMd5.trim(),
            dnsServers,
            udpgwPort: cleanUdpgwPort,
          },
        });
        setFeedback({ type: 'ok', text: `Configuration « ${name.trim()} » mise à jour.` });
      } else {
        await panelApi.createSshConfig(token, {
          name: name.trim(),
          transport,
          active: false,
          notes: notes.trim(),
          fields: {
            host: host.trim(),
            port: Number(port) || 22,
            authMethods,
            username: username.trim(),
            password,
            proxyHost: proxyHost.trim(),
            proxyPort: Number(proxyPort) || 80,
            httpMethod: 'GET',
            payloadTemplate,
            sniHost: sniHost.trim(),
            hostKeyFingerprintSha256: fpSha256.trim(),
            hostKeyFingerprintMd5: fpMd5.trim(),
            dnsServers,
            udpgwPort: cleanUdpgwPort,
          },
        });
        setFeedback({
          type: 'ok',
          text: 'Configuration SSH enregistrée (mot de passe chiffré AES-256-GCM). Lancez la sonde avant activation.',
        });
      }
      setShowForm(false);
      setEditingId(null);
      await onRefresh();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Erreur enregistrement.' });
    } finally {
      setSaving(false);
    }
  }

  async function handleProbe(id: string) {
    setProbingId(id);
    setFeedback(null);
    try {
      const res = await panelApi.probeSshFingerprint(token, id);
      setFeedback({
        type: res.report.sha256Fingerprint ? 'ok' : 'err',
        text: res.report.diagnostic,
      });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Échec du sondage SSH.' });
    } finally {
      setProbingId(null);
    }
  }

  async function handleToggle(cfg: SshConfig) {
    setFeedback(null);
    try {
      await panelApi.toggleSshConfig(token, cfg.id, !cfg.active);
      await onRefresh();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Action impossible.' });
    }
  }

  async function handleDuplicate(id: string) {
    setFeedback(null);
    try {
      await panelApi.duplicateSshConfig(token, id);
      setFeedback({ type: 'ok', text: 'Configuration dupliquée (inactive par sécurité).' });
      await onRefresh();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Erreur duplication.' });
    }
  }

  async function handleDelete(id: string) {
    setFeedback(null);
    try {
      await panelApi.deleteSshConfig(token, id);
      setConfirmDeleteId(null);
      await onRefresh();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Erreur suppression.' });
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
            Configurations SSH Direct & HTTP Proxy (mode single)
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Distribution sécurisée de serveurs SSH externes · Empreinte SHA-256/MD5 obligatoire · Mots de passe chiffrés AES-256-GCM.
          </p>
        </div>

        {isOwner && (
          <button
            type="button"
            onClick={() => (showForm && !editingId ? setShowForm(false) : startCreate())}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-medium transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>Nouvelle config SSH</span>
          </button>
        )}
      </div>

      {feedback && (
        <div
          role={feedback.type === 'err' ? 'alert' : 'status'}
          className={`px-4 py-3 rounded-lg border text-xs font-medium ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900 text-emerald-800 dark:text-emerald-300'
              : 'bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-900 text-red-800 dark:text-red-300'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {showForm && isOwner && (
        <form
          onSubmit={handleSave}
          className="bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {editingId ? 'Modifier la configuration SSH' : 'Ajouter une configuration SSH externe'}
            </h3>
            <button
              type="button"
              onClick={() => {
                setShowForm(false);
                setEditingId(null);
              }}
              aria-label="Fermer le formulaire"
              className="text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="sm:col-span-2">
              <label htmlFor="ssh-cfg-name" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Nom de la configuration
              </label>
              <input
                id="ssh-cfg-name"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="SSH Direct Douala 01"
                className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 text-sm"
              />
            </div>

            <div>
              <label htmlFor="ssh-cfg-transport" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Transport
              </label>
              <select
                id="ssh-cfg-transport"
                value={transport}
                onChange={(e) => setTransport(e.target.value as SshTransportMode)}
                className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 text-sm"
              >
                <option value="DIRECT_TARGET">DIRECT_TARGET (SSH Direct)</option>
                <option value="HTTP_PROXY">HTTP_PROXY (Payload Proxy)</option>
              </select>
            </div>

            <div>
              <label htmlFor="ssh-cfg-dns" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Serveurs DNS TUN
              </label>
              <input
                id="ssh-cfg-dns"
                value={dnsList}
                onChange={(e) => setDnsList(e.target.value)}
                placeholder="1.1.1.1, 8.8.8.8"
                className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 text-xs font-mono"
              />
            </div>

            <div>
              <label htmlFor="ssh-cfg-host" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Hôte / IP serveur SSH
              </label>
              <input
                id="ssh-cfg-host"
                required
                value={host}
                onChange={(e) => setHost(e.target.value)}
                placeholder="ssh.exemple-externe.net"
                className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 text-sm font-mono"
              />
            </div>

            <div>
              <label htmlFor="ssh-cfg-port" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Port SSH
              </label>
              <input
                id="ssh-cfg-port"
                type="number"
                min={1}
                max={65535}
                value={port}
                onChange={(e) => setPort(e.target.value)}
                className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 text-sm font-mono"
              />
            </div>

            <div>
              <label htmlFor="ssh-cfg-user" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Utilisateur SSH
              </label>
              <input
                id="ssh-cfg-user"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="klyo_tunnel"
                className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 text-sm font-mono"
              />
            </div>

            <div>
              <label htmlFor="ssh-cfg-pass" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {editingId ? 'Nouveau mot de passe (optionnel)' : 'Mot de passe SSH'}
              </label>
              <input
                id="ssh-cfg-pass"
                type="password"
                required={!editingId}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={editingId ? 'Inchangé si vide' : 'Chiffré AES-256-GCM'}
                className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 text-sm"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-6 text-xs text-slate-700 dark:text-slate-300">
            <span className="font-medium">Méthodes d’authentification SSH Android :</span>
            <label className="inline-flex items-center gap-2">
              <input
                type="checkbox"
                checked={authPassword}
                onChange={(e) => setAuthPassword(e.target.checked)}
                className="rounded border-slate-300 dark:border-slate-700"
              />
              <span className="font-mono">password</span>
            </label>
            <label className="inline-flex items-center gap-2">
              <input
                type="checkbox"
                checked={authKeyboard}
                onChange={(e) => setAuthKeyboard(e.target.checked)}
                className="rounded border-slate-300 dark:border-slate-700"
              />
              <span className="font-mono">keyboard-interactive</span>
            </label>
          </div>

          {transport === 'HTTP_PROXY' && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-3 border-t border-slate-200 dark:border-slate-800">
              <div>
                <label htmlFor="ssh-proxy-host" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Hôte Proxy HTTP
                </label>
                <input
                  id="ssh-proxy-host"
                  value={proxyHost}
                  onChange={(e) => setProxyHost(e.target.value)}
                  placeholder="cm1.klyo-edge.net"
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 text-xs font-mono"
                />
              </div>
              <div>
                <label htmlFor="ssh-proxy-port" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Port Proxy
                </label>
                <input
                  id="ssh-proxy-port"
                  type="number"
                  value={proxyPort}
                  onChange={(e) => setProxyPort(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 text-xs font-mono"
                />
              </div>
              <div>
                <label htmlFor="ssh-sni-host" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Hôte SNI / Bug Host
                </label>
                <input
                  id="ssh-sni-host"
                  value={sniHost}
                  onChange={(e) => setSniHost(e.target.value)}
                  placeholder="m.orange.cm"
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 text-xs font-mono"
                />
              </div>
              <div className="sm:col-span-3">
                <label htmlFor="ssh-payload" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Payload HTTP ([crlf])
                </label>
                <textarea
                  id="ssh-payload"
                  rows={2}
                  value={payloadTemplate}
                  onChange={(e) => setPayloadTemplate(e.target.value)}
                  className="w-full p-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 text-xs font-mono"
                />
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-3 border-t border-slate-200 dark:border-slate-800">
            <div>
              <label htmlFor="ssh-fp-sha256" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Empreinte clé hôte SHA-256 (ou via sonde auto)
              </label>
              <input
                id="ssh-fp-sha256"
                value={fpSha256}
                onChange={(e) => setFpSha256(e.target.value)}
                placeholder="SHA256:..."
                className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 text-xs font-mono"
              />
            </div>
            <div>
              <label htmlFor="ssh-fp-md5" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Empreinte clé hôte MD5 (optionnelle)
              </label>
              <input
                id="ssh-fp-md5"
                value={fpMd5}
                onChange={(e) => setFpMd5(e.target.value)}
                placeholder="MD5:aa:bb:cc..."
                className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 text-xs font-mono"
              />
            </div>
            <div>
              <label htmlFor="ssh-udpgw-port" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Port UDPGW (optionnel — TCP seul actif)
              </label>
              <input
                id="ssh-udpgw-port"
                type="number"
                min={0}
                max={65535}
                value={udpgwPort}
                onChange={(e) => setUdpgwPort(e.target.value)}
                placeholder="Laisser vide (UDPGW bloqué)"
                className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 text-xs font-mono"
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300"
            >
              Annuler
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-medium"
            >
              {saving ? 'Chiffrement...' : editingId ? 'Mettre à jour' : 'Enregistrer'}
            </button>
          </div>
        </form>
      )}

      {/* List of SSH Configurations */}
      <div className="grid grid-cols-1 gap-4">
        {configs.map((cfg) => (
          <section
            key={cfg.id}
            className="bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
          >
            <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2.5">
                  <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                    {cfg.name}
                  </h3>
                  <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                    · {cfg.transport} · mode {cfg.assignmentMode}
                  </span>
                </div>
                <p className="text-xs font-mono text-slate-600 dark:text-slate-300">
                  {cfg.fields.username}@{cfg.fields.host}:{cfg.fields.port} · Auth :{' '}
                  {cfg.fields.authMethods.join(', ')}
                </p>
                {cfg.notes && (
                  <p className="text-xs text-slate-500 dark:text-slate-400">{cfg.notes}</p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => handleProbe(cfg.id)}
                  disabled={probingId === cfg.id}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  <Fingerprint className="h-3.5 w-3.5 text-blue-700 dark:text-blue-400" aria-hidden="true" />
                  <span>{probingId === cfg.id ? 'Sondage...' : 'Sonder empreinte SSH'}</span>
                </button>

                {isOwner && (
                  <>
                    <button
                      type="button"
                      onClick={() => handleToggle(cfg)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap ${
                        cfg.active
                          ? 'bg-emerald-700 text-white hover:bg-emerald-800'
                          : 'border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      <Power className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{cfg.active ? 'Active' : 'Activer'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => startEdit(cfg)}
                      aria-label={`Modifier ${cfg.name}`}
                      className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDuplicate(cfg.id)}
                      aria-label={`Dupliquer ${cfg.name}`}
                      className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    {confirmDeleteId === cfg.id ? (
                      <button
                        type="button"
                        onClick={() => handleDelete(cfg.id)}
                        className="px-2.5 py-1.5 rounded-md bg-red-700 text-white text-xs font-medium whitespace-nowrap"
                      >
                        Confirmer
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(cfg.id)}
                        aria-label={`Supprimer ${cfg.name}`}
                        className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-400 hover:text-red-700 dark:hover:text-red-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 p-4 rounded-lg bg-[#F4F6FA] dark:bg-slate-900/70 text-xs">
              <div>
                <p className="text-slate-500 dark:text-slate-400 mb-1">Empreinte clé hôte (Pinning)</p>
                {cfg.fields.fingerprintVerified ? (
                  <div className="flex items-start gap-1.5 text-emerald-700 dark:text-emerald-400 font-mono break-all">
                    <ShieldCheck className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{cfg.fields.hostKeyFingerprintSha256 || cfg.fields.hostKeyFingerprintMd5}</span>
                  </div>
                ) : (
                  <div className="flex items-start gap-1.5 text-amber-700 dark:text-amber-400">
                    <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>Absente — activation bloquée tant qu’aucune empreinte n’est vérifiée.</span>
                  </div>
                )}
              </div>

              <div>
                <p className="text-slate-500 dark:text-slate-400 mb-1">DNS TUN & Secret SSH</p>
                <p className="font-mono text-slate-900 dark:text-slate-100">
                  DNS : {cfg.fields.dnsServers.join(', ')} · Secret : {cfg.fields.passwordMasked}
                </p>
                {cfg.fields.udpgwPort && cfg.fields.udpgwPort > 0 && (
                  <p className="mt-1 text-amber-700 dark:text-amber-400 font-medium">
                    UDPGW :{cfg.fields.udpgwPort} — bloqué (TCP uniquement)
                  </p>
                )}
              </div>

              <div>
                <p className="text-slate-500 dark:text-slate-400 mb-1">Dernier diagnostic</p>
                <p className="text-slate-700 dark:text-slate-300">{cfg.lastProbeDiagnostic}</p>
              </div>
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
