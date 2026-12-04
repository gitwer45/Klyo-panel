import { useCallback, useEffect, useState } from 'react';
import {
  LayoutDashboard,
  KeyRound,
  Server,
  Radio,
  Ticket,
  Webhook,
  Users,
  Settings,
  Smartphone,
  Sun,
  Moon,
  LogOut,
  Menu,
  X,
  RefreshCw,
} from 'lucide-react';
import type {
  AdminOverviewStats,
  AuditLogEntry,
  PanelUser,
  PartnerApiKey,
  PartnerWalletTransaction,
  SshConfig,
  TunnelProfile,
  TunnelSession,
  UserRole,
  VpnPlan,
  VpsNode,
  WebhookDeliveryLog,
} from './shared/types';
import { panelApi, type EnrichedVpnCode } from './lib/api';
import { AdminAuthGate } from './components/AdminAuthGate';
import { OverviewView } from './components/OverviewView';
import { ConfigsView } from './components/ConfigsView';
import { NodesView } from './components/NodesView';
import { PayloadsView } from './components/PayloadsView';
import { CodesPlansView } from './components/CodesPlansView';
import { PartnerApiView } from './components/PartnerApiView';
import { TeamAuditView } from './components/TeamAuditView';
import { SettingsView } from './components/SettingsView';
import { AndroidKitView } from './components/AndroidKitView';

type NavTab =
  | 'overview'
  | 'configs'
  | 'nodes'
  | 'payloads'
  | 'codes'
  | 'partner'
  | 'team'
  | 'settings'
  | 'android';

const ALL_NAV_ITEMS: Array<{
  id: NavTab;
  label: string;
  Icon: typeof LayoutDashboard;
  roles: UserRole[];
}> = [
  { id: 'overview', label: 'Tableau de bord', Icon: LayoutDashboard, roles: ['owner', 'support', 'reseller'] },
  { id: 'configs', label: 'Configs SSH Direct', Icon: KeyRound, roles: ['owner', 'support'] },
  { id: 'nodes', label: 'Nœuds VPS', Icon: Server, roles: ['owner', 'support'] },
  { id: 'payloads', label: 'Payloads & Profils', Icon: Radio, roles: ['owner', 'support'] },
  { id: 'codes', label: 'Codes & Forfaits', Icon: Ticket, roles: ['owner', 'support', 'reseller'] },
  { id: 'partner', label: 'API Partenaire', Icon: Webhook, roles: ['owner'] },
  { id: 'team', label: 'Équipe, 2FA & Audit', Icon: Users, roles: ['owner', 'support', 'reseller'] },
  { id: 'settings', label: 'Paramètres & Backup', Icon: Settings, roles: ['owner'] },
  { id: 'android', label: 'App Android', Icon: Smartphone, roles: ['owner', 'support', 'reseller'] },
];

export default function App() {
  const [darkMode, setDarkMode] = useState(false);
  const [authStatus, setAuthStatus] = useState<{
    loading: boolean;
    needsClaim: boolean;
    envOverrideActive: boolean;
  }>({ loading: true, needsClaim: false, envOverrideActive: false });

  const [adminToken, setAdminToken] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<PanelUser | null>(null);
  const [publicAndroidMode, setPublicAndroidMode] = useState(false);
  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [testAndroidCode, setTestAndroidCode] = useState<string | undefined>(undefined);

  // Dashboard data
  const [stats, setStats] = useState<AdminOverviewStats | null>(null);
  const [sshConfigs, setSshConfigs] = useState<SshConfig[]>([]);
  const [nodes, setNodes] = useState<VpsNode[]>([]);
  const [profiles, setProfiles] = useState<TunnelProfile[]>([]);
  const [plans, setPlans] = useState<VpnPlan[]>([]);
  const [codes, setCodes] = useState<EnrichedVpnCode[]>([]);
  const [sessions, setSessions] = useState<TunnelSession[]>([]);
  const [partners, setPartners] = useState<PartnerApiKey[]>([]);
  const [webhookLogs, setWebhookLogs] = useState<WebhookDeliveryLog[]>([]);
  const [partnerTransactions, setPartnerTransactions] = useState<PartnerWalletTransaction[]>([]);
  const [users, setUsers] = useState<PanelUser[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [syncing, setSyncing] = useState(false);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
  }, [darkMode]);

  useEffect(() => {
    panelApi
      .getAuthStatus()
      .then((res) =>
        setAuthStatus({
          loading: false,
          needsClaim: res.needsClaim,
          envOverrideActive: res.envOverrideActive,
        })
      )
      .catch(() => setAuthStatus({ loading: false, needsClaim: false, envOverrideActive: false }));
  }, []);

  const refreshAll = useCallback(async () => {
    if (!adminToken) return;
    setSyncing(true);
    try {
      const me = await panelApi.getMe(adminToken);
      setCurrentUser(me.user);
      const role = me.user.role;

      const basePromises = [
        panelApi.getOverview(adminToken),
        panelApi.getPlans(adminToken),
        panelApi.getCodes(adminToken),
        panelApi.getSessions(adminToken),
      ] as const;

      const [ov, pl, cd, se] = await Promise.all(basePromises);
      setStats(ov);
      setPlans(pl.plans);
      setCodes(cd.codes);
      setSessions(se.sessions);

      if (role === 'owner' || role === 'support') {
        const [cfgs, nd, pr, us, aud] = await Promise.all([
          panelApi.getSshConfigs(adminToken),
          panelApi.getNodes(adminToken),
          panelApi.getProfiles(adminToken),
          panelApi.getUsers(adminToken),
          panelApi.getAuditLogs(adminToken),
        ]);
        setSshConfigs(cfgs.configs);
        setNodes(nd.nodes);
        setProfiles(pr.profiles);
        setUsers(us.users);
        setAuditLogs(aud.logs);
      }

      if (role === 'owner') {
        const pt = await panelApi.getPartners(adminToken);
        setPartners(pt.partners);
        setWebhookLogs(pt.webhookLogs);
        setPartnerTransactions(pt.transactions || []);
      }
    } catch {
      setAdminToken(null);
      setCurrentUser(null);
    } finally {
      setSyncing(false);
    }
  }, [adminToken]);

  useEffect(() => {
    if (adminToken) {
      refreshAll();
    }
  }, [adminToken, refreshAll]);

  function handleTestCodeInAndroid(code: string) {
    setTestAndroidCode(code);
    setActiveTab('android');
  }

  if (authStatus.loading) {
    return (
      <div className="min-h-screen bg-[#F4F6FA] dark:bg-[#080E1A] flex items-center justify-center text-sm text-slate-500">
        Chargement de l’infrastructure KLYO...
      </div>
    );
  }

  if (!adminToken && publicAndroidMode) {
    return (
      <div className="min-h-screen bg-[#F4F6FA] dark:bg-[#080E1A] px-4 py-8">
        <div className="mx-auto max-w-6xl">
          <AndroidKitView
            adminToken={null}
            onBackToAdminLogin={() => setPublicAndroidMode(false)}
          />
        </div>
      </div>
    );
  }

  if (!adminToken) {
    return (
      <AdminAuthGate
        needsClaim={authStatus.needsClaim}
        envOverrideActive={authStatus.envOverrideActive}
        onAuthenticated={(token, user) => {
          setAdminToken(token);
          if (user) setCurrentUser(user);
          setActiveTab('overview');
          setPublicAndroidMode(false);
          setAuthStatus((s) => ({ ...s, needsClaim: false }));
        }}
        onOpenAndroidSimulator={() => setPublicAndroidMode(true)}
      />
    );
  }

  const effectiveRole: UserRole = currentUser?.role || 'owner';
  const visibleNavItems = ALL_NAV_ITEMS.filter((item) => item.roles.includes(effectiveRole));
  const handleNavigate = (tab: NavTab) => {
    if (visibleNavItems.some((item) => item.id === tab)) {
      setActiveTab(tab);
    }
  };
  const activeNavTitle =
    visibleNavItems.find((i) => i.id === activeTab)?.label || 'Tableau de bord';

  return (
    <div className="min-h-screen bg-[#F4F6FA] dark:bg-[#080E1A] text-slate-900 dark:text-slate-100 flex">
      {/* Desktop Sidebar (256px) */}
      <aside className="hidden lg:flex w-64 shrink-0 flex-col justify-between bg-white dark:bg-[#0F172A] border-r border-slate-200 dark:border-slate-800 p-5">
        <div className="space-y-6">
          <div className="px-2">
            <span className="text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap">
              KLYO VPN Panel
            </span>
            {currentUser && (
              <p className="mt-1 text-xs font-mono text-slate-500 dark:text-slate-400 truncate">
                @{currentUser.username} · {currentUser.role}
              </p>
            )}
          </div>

          <nav aria-label="Navigation principale" className="space-y-1">
            {visibleNavItems.map(({ id, label, Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                  activeTab === id
                    ? 'bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-400'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{label}</span>
              </button>
            ))}
          </nav>
        </div>

        <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2">
          <button
            type="button"
            onClick={() => setDarkMode((d) => !d)}
            className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 whitespace-nowrap"
          >
            {darkMode ? <Sun className="h-4 w-4" aria-hidden="true" /> : <Moon className="h-4 w-4" aria-hidden="true" />}
            <span>{darkMode ? 'Mode clair' : 'Mode sombre'}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setAdminToken(null);
              setCurrentUser(null);
            }}
            className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-red-700 dark:hover:text-red-400 whitespace-nowrap"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
            <span>Verrouiller la console</span>
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden bg-slate-950/60 flex">
          <div className="w-64 bg-white dark:bg-[#0F172A] h-full p-5 flex flex-col justify-between">
            <div className="space-y-6">
              <div className="flex items-center justify-between">
                <span className="text-base font-bold text-slate-900 dark:text-slate-100">
                  KLYO VPN Panel
                </span>
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  aria-label="Fermer le menu"
                  className="p-1.5 text-slate-500"
                >
                  <X className="h-5 w-5" aria-hidden="true" />
                </button>
              </div>
              <nav className="space-y-1">
                {visibleNavItems.map(({ id, label, Icon }) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => {
                      setActiveTab(id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium whitespace-nowrap ${
                      activeTab === id
                        ? 'bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-400'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{label}</span>
                  </button>
                ))}
              </nav>
            </div>
            <button
              type="button"
              onClick={() => {
                setAdminToken(null);
                setCurrentUser(null);
              }}
              className="flex items-center gap-2 px-3 py-2 text-xs font-medium text-red-700 dark:text-red-400"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
              <span>Verrouiller la console</span>
            </button>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-16 bg-white dark:bg-[#0F172A] border-b border-slate-200 dark:border-slate-800 px-6 flex items-center justify-between gap-8">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Ouvrir la navigation"
              className="lg:hidden p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Menu className="h-5 w-5" aria-hidden="true" />
            </button>
            <div className="flex items-center gap-2 text-sm truncate">
              <span className="text-slate-500 dark:text-slate-400 hidden sm:inline">KLYO VPN</span>
              <span className="text-slate-400 hidden sm:inline">/</span>
              <h1 className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                {activeNavTitle}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-4 shrink-0">
            {effectiveRole === 'reseller' && (
              <span className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300">
                Crédits : {(currentUser?.creditBalanceXaf ?? 0).toLocaleString('fr-FR')} XAF
              </span>
            )}
            <button
              type="button"
              onClick={refreshAll}
              disabled={syncing}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>Actualiser</span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-6 lg:p-8 max-w-7xl w-full mx-auto">
          {activeTab === 'overview' && (
            <OverviewView
              stats={stats}
              nodes={nodes}
              sessions={sessions}
              onDisconnectSession={async (id) => {
                await panelApi.disconnectSession(adminToken, id);
                await refreshAll();
              }}
              onNavigate={handleNavigate}
            />
          )}

          {activeTab === 'configs' && effectiveRole !== 'reseller' && (
            <ConfigsView
              token={adminToken}
              userRole={effectiveRole}
              configs={sshConfigs}
              onRefresh={refreshAll}
            />
          )}

          {activeTab === 'nodes' && effectiveRole !== 'reseller' && (
            <NodesView token={adminToken} nodes={nodes} onRefresh={refreshAll} />
          )}

          {activeTab === 'payloads' && effectiveRole !== 'reseller' && (
            <PayloadsView
              token={adminToken}
              profiles={profiles}
              nodes={nodes}
              onRefresh={refreshAll}
            />
          )}

          {activeTab === 'codes' && (
            <CodesPlansView
              token={adminToken}
              userRole={effectiveRole}
              resellerCreditBalanceXaf={currentUser?.creditBalanceXaf}
              plans={plans}
              codes={codes}
              onRefresh={refreshAll}
              onTestCodeInAndroid={handleTestCodeInAndroid}
            />
          )}

          {activeTab === 'partner' && effectiveRole === 'owner' && (
            <PartnerApiView
              token={adminToken}
              partners={partners}
              webhookLogs={webhookLogs}
              transactions={partnerTransactions}
              plans={plans}
              onRefresh={refreshAll}
              onTestCodeInAndroid={handleTestCodeInAndroid}
            />
          )}

          {activeTab === 'team' && (
            <TeamAuditView
              token={adminToken}
              currentUser={currentUser}
              users={users}
              auditLogs={auditLogs}
              onRefresh={refreshAll}
            />
          )}

          {activeTab === 'settings' && effectiveRole === 'owner' && (
            <SettingsView token={adminToken} />
          )}

          {activeTab === 'android' && (
            <AndroidKitView
              adminToken={effectiveRole === 'reseller' ? null : adminToken}
              initialCode={testAndroidCode}
              onSessionChanged={refreshAll}
            />
          )}
        </main>
      </div>
    </div>
  );
}
