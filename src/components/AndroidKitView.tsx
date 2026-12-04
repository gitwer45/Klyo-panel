import { useEffect, useRef, useState } from 'react';
import {
  Smartphone,
  Wifi,
  WifiOff,
  Copy,
  Check,
  Code2,
  Shield,
  ArrowDownUp,
  Save,
  Download,
} from 'lucide-react';
import type { AndroidAppPolicy, ClientBootstrapResponse } from '../shared/types';
import { formatBytes, formatRemainingTime } from '../shared/vpnCore';
import { clientApi, panelApi, type AndroidKitFile } from '../lib/api';

interface AndroidKitViewProps {
  adminToken: string | null;
  initialCode?: string;
  onSessionChanged?: () => Promise<void>;
  onBackToAdminLogin?: () => void;
}

export function AndroidKitView({
  adminToken,
  initialCode,
  onSessionChanged,
  onBackToAdminLogin,
}: AndroidKitViewProps) {
  const [subTab, setSubTab] = useState<'simulator' | 'source'>('simulator');

  // Simulator state
  const [vpnCode, setVpnCode] = useState(initialCode || 'KLYO-94F2-88C1');
  const [deviceId, setDeviceId] = useState('android_pixel8_demo_01');
  const [deviceModel, setDeviceModel] = useState('Google Pixel 8');
  const [bootstrap, setBootstrap] = useState<ClientBootstrapResponse | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState('');
  const [selectedProfileId, setSelectedProfileId] = useState('');
  const [tunnelId, setTunnelId] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [connected, setConnected] = useState(false);
  const [simError, setSimError] = useState<string | null>(null);
  const [sessionSeconds, setSessionSeconds] = useState(0);
  const [liveDownKbps, setLiveDownKbps] = useState(0);
  const [liveUpKbps, setLiveUpKbps] = useState(0);
  const [usedBytesLive, setUsedBytesLive] = useState(0);
  const [handshakeLog, setHandshakeLog] = useState<{
    target: string;
    sni: string | null;
    sentPayload: string;
    proxyResponse: string;
    sshCipher: string;
    tunInterface: string;
  } | null>(null);

  // Source kit & policy state (Admin only)
  const [kitFiles, setKitFiles] = useState<AndroidKitFile[]>([]);
  const [activeFilePath, setActiveFilePath] = useState('');
  const [copiedFile, setCopiedFile] = useState(false);
  const [policy, setPolicy] = useState<AndroidAppPolicy | null>(null);
  const [policySaved, setPolicySaved] = useState(false);
  const [exportApiUrl, setExportApiUrl] = useState('');
  const [exportingZip, setExportingZip] = useState(false);
  const [exportMsg, setExportMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const heartbeatTimerRef = useRef<number | null>(null);
  const clockTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (initialCode) {
      setVpnCode(initialCode);
      setSubTab('simulator');
    }
  }, [initialCode]);

  useEffect(() => {
    if (!adminToken) return;
    panelApi.getAndroidKit(adminToken).then((res) => {
      setKitFiles(res.files);
      if (res.files[0]) setActiveFilePath(res.files[0].path);
    });
    panelApi.getAppPolicy(adminToken).then((res) => setPolicy(res.policy));
    panelApi
      .getSettings(adminToken)
      .then((res) => setExportApiUrl(res.settings.publicApiUrl))
      .catch(() => undefined);
  }, [adminToken]);

  useEffect(() => {
    return () => {
      if (heartbeatTimerRef.current) window.clearInterval(heartbeatTimerRef.current);
      if (clockTimerRef.current) window.clearInterval(clockTimerRef.current);
    };
  }, []);

  async function handleConnectToggle() {
    setSimError(null);

    if (connected && bootstrap && tunnelId) {
      if (heartbeatTimerRef.current) window.clearInterval(heartbeatTimerRef.current);
      if (clockTimerRef.current) window.clearInterval(clockTimerRef.current);
      await clientApi.disconnect(bootstrap.sessionToken, tunnelId).catch(() => undefined);
      setConnected(false);
      setTunnelId(null);
      setLiveDownKbps(0);
      setLiveUpKbps(0);
      if (onSessionChanged) await onSessionChanged();
      return;
    }

    if (!vpnCode.trim()) {
      setSimError('Saisissez un code VPN unique (ex. KLYO-94F2-88C1).');
      return;
    }

    setConnecting(true);
    try {
      const boot = await clientApi.bootstrap(vpnCode.trim(), deviceId, deviceModel);
      setBootstrap(boot);
      setUsedBytesLive(boot.usedBytes);

      const nodeId =
        (selectedNodeId && boot.nodes.some((n) => n.id === selectedNodeId) && selectedNodeId) ||
        boot.nodes[0]?.id ||
        '';
      const profileId =
        (selectedProfileId &&
          boot.profiles.some((p) => p.id === selectedProfileId) &&
          selectedProfileId) ||
        boot.profiles[0]?.id ||
        '';

      setSelectedNodeId(nodeId);
      setSelectedProfileId(profileId);

      const conn = await clientApi.connect(boot.sessionToken, nodeId, profileId);
      setTunnelId(conn.tunnelId);
      setHandshakeLog(conn.handshake);
      setConnected(true);
      setSessionSeconds(0);
      setLiveDownKbps(4280);
      setLiveUpKbps(940);

      if (onSessionChanged) await onSessionChanged();

      if (clockTimerRef.current) window.clearInterval(clockTimerRef.current);
      clockTimerRef.current = window.setInterval(() => {
        setSessionSeconds((s) => s + 1);
      }, 1000);

      if (heartbeatTimerRef.current) window.clearInterval(heartbeatTimerRef.current);
      heartbeatTimerRef.current = window.setInterval(async () => {
        const upDelta = 180_000 + Math.floor(Math.random() * 140_000);
        const downDelta = 1_200_000 + Math.floor(Math.random() * 900_000);
        setLiveDownKbps(Math.round((downDelta * 8) / 3000));
        setLiveUpKbps(Math.round((upDelta * 8) / 3000));
        try {
          const hb = await clientApi.heartbeat(boot.sessionToken, conn.tunnelId, upDelta, downDelta);
          setUsedBytesLive(hb.usedBytes);
          if (onSessionChanged) await onSessionChanged();
        } catch (err) {
          setSimError(err instanceof Error ? err.message : 'Session interrompue par le panel.');
          setConnected(false);
          setTunnelId(null);
          if (heartbeatTimerRef.current) window.clearInterval(heartbeatTimerRef.current);
          if (clockTimerRef.current) window.clearInterval(clockTimerRef.current);
        }
      }, 3000);
    } catch (err) {
      setSimError(err instanceof Error ? err.message : 'Impossible d’établir le tunnel.');
    } finally {
      setConnecting(false);
    }
  }

  async function handleSavePolicy() {
    if (!adminToken || !policy) return;
    await panelApi.updateAppPolicy(adminToken, policy);
    setPolicySaved(true);
    setTimeout(() => setPolicySaved(false), 2000);
  }

  async function handleDownloadAndroidZip() {
    if (!adminToken) return;
    setExportingZip(true);
    setExportMsg(null);
    try {
      await panelApi.downloadAndroidZip(adminToken, exportApiUrl.trim() || undefined);
      setExportMsg({
        type: 'ok',
        text: 'Archive Gradle autonome (com.klyo.vpn) téléchargée sans secrets privés.',
      });
    } catch (err) {
      setExportMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Échec export ZIP Android.',
      });
    } finally {
      setExportingZip(false);
    }
  }

  const activeKitFile = kitFiles.find((f) => f.path === activeFilePath) || kitFiles[0];

  const formattedClock = `${String(Math.floor(sessionSeconds / 60)).padStart(2, '0')}:${String(
    sessionSeconds % 60
  ).padStart(2, '0')}`;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
            Application Android Native & Simulateur Client
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Authentification par code unique sans exposition SSH, injection dynamique des payloads et VpnService TUN.
          </p>
        </div>

        <div className="flex items-center gap-3">
          {!adminToken && onBackToAdminLogin && (
            <button
              type="button"
              onClick={onBackToAdminLogin}
              className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap"
            >
              Retour connexion Admin
            </button>
          )}
          {adminToken && (
            <div className="flex items-center gap-1 p-1 bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 rounded-lg">
              <button
                type="button"
                onClick={() => setSubTab('simulator')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  subTab === 'simulator'
                    ? 'bg-blue-700 text-white'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <Smartphone className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Simulateur Android</span>
              </button>
              <button
                type="button"
                onClick={() => setSubTab('source')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  subTab === 'source'
                    ? 'bg-blue-700 text-white'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <Code2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Code Kotlin Natif</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {subTab === 'simulator' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Interactive Android Phone Preview */}
          <div className="lg:col-span-5 flex justify-center">
            <div className="w-full max-w-[360px] bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 flex flex-col justify-between min-h-[600px]">
              <div className="space-y-5">
                {/* Mobile Top Status */}
                <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-4">
                  <div className="flex items-center gap-2">
                    <Shield className="h-4 w-4 text-blue-700 dark:text-blue-400" aria-hidden="true" />
                    <span className="text-sm font-bold text-slate-900 dark:text-slate-100">
                      KLYO VPN
                    </span>
                  </div>
                  <span
                    className={`inline-flex items-center gap-1.5 text-xs font-medium ${
                      connected
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {connected ? (
                      <>
                        <Wifi className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Tunnel actif</span>
                      </>
                    ) : (
                      <>
                        <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Déconnecté</span>
                      </>
                    )}
                  </span>
                </div>

                {/* Unique Code Input */}
                <div>
                  <label
                    htmlFor="sim-vpn-code"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    Code VPN unique
                  </label>
                  <input
                    id="sim-vpn-code"
                    value={vpnCode}
                    onChange={(e) => setVpnCode(e.target.value.toUpperCase())}
                    disabled={connected}
                    placeholder="KLYO-94F2-88C1"
                    className="w-full h-12 px-3.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-[#F4F6FA] dark:bg-slate-900 font-mono text-sm font-semibold tracking-wider text-slate-900 dark:text-slate-100 disabled:opacity-60"
                  />
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                    <span>Codes démo :</span>
                    <button
                      type="button"
                      disabled={connected}
                      onClick={() => setVpnCode('KLYO-94F2-88C1')}
                      className="font-mono text-blue-700 dark:text-blue-400 hover:underline disabled:opacity-50"
                    >
                      KLYO-94F2-88C1
                    </button>
                    <span>·</span>
                    <button
                      type="button"
                      disabled={connected}
                      onClick={() => setVpnCode('KLYO-7B3E-44M9')}
                      className="font-mono text-blue-700 dark:text-blue-400 hover:underline disabled:opacity-50"
                    >
                      KLYO-7B3E-44M9
                    </button>
                  </div>
                </div>

                {/* Server & Operator Selector */}
                <div className="space-y-3">
                  <div>
                    <label
                      htmlFor="sim-node"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                    >
                      Serveur VPS
                    </label>
                    <select
                      id="sim-node"
                      value={selectedNodeId}
                      disabled={connected || !bootstrap}
                      onChange={(e) => setSelectedNodeId(e.target.value)}
                      className="w-full h-11 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 text-xs disabled:opacity-60"
                    >
                      {bootstrap ? (
                        bootstrap.nodes.map((n) => (
                          <option key={n.id} value={n.id}>
                            {n.name} ({n.city}) · {n.latencyMs} ms
                          </option>
                        ))
                      ) : (
                        <option value="">Sélection automatique au bootstrap</option>
                      )}
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="sim-profile"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                    >
                      Profil opérateur (Payload)
                    </label>
                    <select
                      id="sim-profile"
                      value={selectedProfileId}
                      disabled={connected || !bootstrap}
                      onChange={(e) => setSelectedProfileId(e.target.value)}
                      className="w-full h-11 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 text-xs disabled:opacity-60"
                    >
                      {bootstrap ? (
                        bootstrap.profiles.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))
                      ) : (
                        <option value="">Chargé dynamiquement depuis le panel</option>
                      )}
                    </select>
                  </div>
                </div>

                {/* Subscription & Live Telemetry */}
                {bootstrap && (
                  <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2.5 text-xs">
                    <div className="flex justify-between">
                      <span className="text-slate-500 dark:text-slate-400">Forfait</span>
                      <span className="font-medium text-slate-900 dark:text-slate-100">
                        {bootstrap.planName}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500 dark:text-slate-400">Expiration</span>
                      <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                        {formatRemainingTime(bootstrap.remainingSeconds)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500 dark:text-slate-400">Volume consommé</span>
                      <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                        {formatBytes(usedBytesLive)}
                        {bootstrap.quotaBytes > 0 ? ` / ${formatBytes(bootstrap.quotaBytes)}` : ' (Illimité)'}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500 dark:text-slate-400">Appareils liés</span>
                      <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                        {bootstrap.boundDevicesCount} / {bootstrap.maxDevices}
                      </span>
                    </div>
                  </div>
                )}

                {connected && (
                  <div className="p-3.5 rounded-lg bg-[#F4F6FA] dark:bg-slate-900 flex items-center justify-between text-xs font-mono tabular-nums">
                    <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-400">
                      <ArrowDownUp className="h-4 w-4" aria-hidden="true" />
                      <span>
                        ↓ {liveDownKbps} kbps · ↑ {liveUpKbps} kbps
                      </span>
                    </div>
                    <span className="text-slate-700 dark:text-slate-300">{formattedClock}</span>
                  </div>
                )}

                {simError && (
                  <p role="alert" className="text-xs font-medium text-red-700 dark:text-red-400">
                    {simError}
                  </p>
                )}
              </div>

              {/* Primary Thumb-Zone CTA (>= 48px) */}
              <div className="pt-6">
                <button
                  type="button"
                  onClick={handleConnectToggle}
                  disabled={connecting}
                  className={`w-full h-12 rounded-xl text-sm font-semibold transition-colors whitespace-nowrap ${
                    connected
                      ? 'bg-red-700 hover:bg-red-800 text-white'
                      : 'bg-blue-700 hover:bg-blue-800 text-white'
                  } disabled:opacity-60`}
                >
                  {connecting
                    ? 'Négociation SSH + WebSocket...'
                    : connected
                      ? 'Déconnecter'
                      : 'Connecter'}
                </button>
              </div>
            </div>
          </div>

          {/* Right Column: Live Handshake Inspector & Device Fingerprint Config */}
          <div className="lg:col-span-7 space-y-6">
            <section className="bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Empreinte appareil simulé (test limite appareils)
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="sim-dev-id" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Android ID / Empreinte
                  </label>
                  <input
                    id="sim-dev-id"
                    value={deviceId}
                    disabled={connected}
                    onChange={(e) => setDeviceId(e.target.value)}
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 text-xs font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="sim-dev-model" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Modèle téléphone
                  </label>
                  <input
                    id="sim-dev-model"
                    value={deviceModel}
                    disabled={connected}
                    onChange={(e) => setDeviceModel(e.target.value)}
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 text-xs"
                  />
                </div>
              </div>
            </section>

            <section className="bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Journal technique Reverse Proxy SSH + WebSocket
                </h3>
                {bootstrap && (
                  <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                    Compte éphémère : {bootstrap.tunnelAccount.username}
                  </span>
                )}
              </div>

              {handshakeLog ? (
                <div className="space-y-3 text-xs">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 font-mono">
                    <div className="p-3 rounded-lg bg-[#F4F6FA] dark:bg-slate-900">
                      <p className="text-slate-500 mb-0.5">Socket TCP/TLS</p>
                      <p className="text-slate-900 dark:text-slate-100">{handshakeLog.target}</p>
                    </div>
                    <div className="p-3 rounded-lg bg-[#F4F6FA] dark:bg-slate-900">
                      <p className="text-slate-500 mb-0.5">SNI / Cipher SSH</p>
                      <p className="text-slate-900 dark:text-slate-100 truncate">
                        {handshakeLog.sni || 'Direct HTTP'} · chacha20
                      </p>
                    </div>
                    <div className="p-3 rounded-lg bg-[#F4F6FA] dark:bg-slate-900">
                      <p className="text-slate-500 mb-0.5">Interface TUN</p>
                      <p className="text-slate-900 dark:text-slate-100">{handshakeLog.tunInterface}</p>
                    </div>
                  </div>

                  <div>
                    <p className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                      1. Payload HTTP envoyé vers le Reverse Proxy
                    </p>
                    <pre className="p-3 rounded-lg bg-slate-950 text-slate-100 font-mono overflow-x-auto">
                      {handshakeLog.sentPayload.replace(/\r\n/g, '\\r\\n\n')}
                    </pre>
                  </div>

                  <div>
                    <p className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                      2. Réponse Reverse Proxy (Upgrade vers 127.0.0.1:22)
                    </p>
                    <pre className="p-3 rounded-lg bg-slate-900 text-emerald-400 font-mono overflow-x-auto">
                      {handshakeLog.proxyResponse.replace(/\r\n/g, '\\r\\n\n')}
                    </pre>
                  </div>
                </div>
              ) : (
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  Cliquez sur <strong>Connecter</strong> dans le téléphone pour exécuter le bootstrap API, injecter le payload et inspecter le handshake 101 Switching Protocols.
                </p>
              )}
            </section>
          </div>
        </div>
      ) : (
        <div className="space-y-6">
          {/* Autonomous Gradle ZIP Export */}
          <section className="bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Export projet Android Studio autonome (com.klyo.vpn)
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Pinning clé hôte SHA-256/MD5, auth keyboard-interactive, protection fuites IPv6 et cycle /api/v1/client/*.
                </p>
              </div>
              <button
                type="button"
                onClick={handleDownloadAndroidZip}
                disabled={exportingZip}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-medium whitespace-nowrap shrink-0"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{exportingZip ? 'Génération ZIP...' : 'Télécharger le projet Android (.zip)'}</span>
              </button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-center">
              <div>
                <label htmlFor="android-export-url" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  URL API HTTPS injectée dans gradle.properties
                </label>
                <input
                  id="android-export-url"
                  value={exportApiUrl}
                  onChange={(e) => setExportApiUrl(e.target.value)}
                  placeholder="https://panel.klyo-vpn.example"
                  className="w-full h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 text-xs font-mono"
                />
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Note UDPGW : le relais UDP complet requiert un service badvpn-udpgw actif sur le serveur SSH externe.
              </p>
            </div>
            {exportMsg && (
              <p
                role={exportMsg.type === 'err' ? 'alert' : 'status'}
                className={`text-xs font-medium ${
                  exportMsg.type === 'ok'
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-red-700 dark:text-red-400'
                }`}
              >
                {exportMsg.text}
              </p>
            )}
          </section>

          {/* App Update Policy */}
          {policy && (
            <section className="bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
              <div className="flex items-center justify-between gap-4">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Politique de mise à jour APK distante
                </h3>
                <button
                  type="button"
                  onClick={handleSavePolicy}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-medium whitespace-nowrap"
                >
                  {policySaved ? <Check className="h-3.5 w-3.5" /> : <Save className="h-3.5 w-3.5" />}
                  <span>{policySaved ? 'Enregistré' : 'Enregistrer'}</span>
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label htmlFor="pol-min" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Version minimale requise
                  </label>
                  <input
                    id="pol-min"
                    value={policy.minSupportedVersion}
                    onChange={(e) => setPolicy({ ...policy, minSupportedVersion: e.target.value })}
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 text-xs font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="pol-latest" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Dernière version publiée
                  </label>
                  <input
                    id="pol-latest"
                    value={policy.latestVersion}
                    onChange={(e) => setPolicy({ ...policy, latestVersion: e.target.value })}
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 text-xs font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="pol-url" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    URL téléchargement APK
                  </label>
                  <input
                    id="pol-url"
                    value={policy.apkDownloadUrl}
                    onChange={(e) => setPolicy({ ...policy, apkDownloadUrl: e.target.value })}
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 text-xs font-mono"
                  />
                </div>
              </div>
            </section>
          )}

          {/* Native Kotlin Files Browser */}
          <section className="bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden grid grid-cols-1 lg:grid-cols-4">
            <div className="border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-slate-800 p-3 space-y-1">
              <p className="px-2 py-1.5 text-xs font-semibold text-slate-500 dark:text-slate-400">
                Module android-client/
              </p>
              {kitFiles.map((file) => (
                <button
                  key={file.path}
                  type="button"
                  onClick={() => {
                    setActiveFilePath(file.path);
                    setCopiedFile(false);
                  }}
                  className={`w-full text-left px-3 py-2 rounded-lg text-xs transition-colors ${
                    activeKitFile?.path === file.path
                      ? 'bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-400 font-medium'
                      : 'text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                  }`}
                >
                  <p className="truncate">{file.path.split('/').pop()}</p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">{file.label}</p>
                </button>
              ))}
            </div>

            <div className="lg:col-span-3 flex flex-col">
              {activeKitFile && (
                <>
                  <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
                    <span className="font-mono text-xs text-slate-600 dark:text-slate-400 truncate">
                      {activeKitFile.path}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard.writeText(activeKitFile.content);
                        setCopiedFile(true);
                        setTimeout(() => setCopiedFile(false), 1800);
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium whitespace-nowrap"
                    >
                      {copiedFile ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                      <span>{copiedFile ? 'Copié' : 'Copier'}</span>
                    </button>
                  </div>
                  <pre className="p-5 bg-slate-950 text-slate-100 text-xs font-mono leading-relaxed overflow-auto max-h-[520px]">
                    {activeKitFile.content}
                  </pre>
                </>
              )}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
