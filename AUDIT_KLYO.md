# Audit Technique — KLYO VPN Panel (Évaluation & Consolidation v2.1)

## 1. Périmètre audité

L’audit porte sur le dépôt KLYO VPN Panel (`/app/applet`) incluant le serveur Express/SQLite (`/server/*`), le frontend React/Tailwind (`/src/*`), l’application Android Kotlin (`/android-client/*`) et l’outillage d’exploitation (`/infra/*`).

## 2. Constats initiaux résolus (v1 → v2.1)

1. **Authentification & Contrôle d’accès (RBAC / 2FA)** : séparation `owner` / `support` / `reseller`, challenge TOTP 2FA RFC 6238, solde crédits XAF et audit immuable.
2. **Stockage & Chiffrement** : SQLite WAL (`klyo-panel.db`) + chiffrement AES-256-GCM. En l’absence de `PANEL_ENCRYPTION_KEY`, génération automatique d’une clé locale persistante (`.data/.klyo-master.key`, permissions `0600`) au lieu d’un secret statique partagé, avec alerte UI dans `SettingsView` et champ `encryptionKeyConfiguredFromEnv` sur `/api/v1/health`.
3. **Protection Anti-SSRF DNS & Sondes SSH/Nœuds** : `server/sshProbe.ts`, `server/nodeProbe.ts` et les webhooks partenaires résolvent d’abord le DNS via `dns/promises.lookup` et rejettent toute IP privée, loopback (`127.0.0.0/8`, `::1`), CGNAT (`100.64.0.0/10`), link-local (`169.254.0.0/16`, `fe80::/10`), ULA (`fc00::/7`) ou IPv4-mapped IPv6 (`::ffff:...`), puis connectent directement l’IP résolue.
4. **Configs SSH (`fields` + `single`), UDPGW & Suppression sûre** :
   - Toute config avec `udpgwPort > 0` est strictement bloquée à l’activation et à l’exécution (`422`), le trafic TCP/DNS seul étant garanti.
   - `DELETE /api/admin/ssh-configs/:id` retourne `409 Conflict` si des codes non révoqués ou sessions actives l’utilisent.
5. **Cycle Client Android v1 & Idempotence** :
   - `/api/v1/client/activate` accepte `installation_id` ou `device_id`, retourne l’empreinte SSH des nœuds et les capacités client.
   - `/api/v1/client/session/start` applique l’idempotence sur `client_session_uuid` et clôture automatiquement la session précédente du même appareil (`replaced_by_new_session`).
   - `/api/v1/client/heartbeat` déduplique `heartbeat_id` (tampon 24 IDs), nettoie les sessions expirées (> 120s sans heartbeat via `reapStaleSessions`), et révoque sur `device_revoked` ou `config_disabled`.
6. **Moteur Android (`com.klyo.vpn`)** :
   - `hev.htproxy.TProxyService` relie `KlyoVpnService.kt` au binaire natif `libhev-socks5-tunnel.so` avec interception propre de `UnsatisfiedLinkError`.
   - `PayloadSocketFactory.kt` gère `HTTP_PROXY` (`proxyHost:proxyPort` vers `targetHost:targetPort`), les statuts `101` et `200`, et les tokens `[method]`, `[host]`, `[port]`, `[host_port]`, `[protocol]`, `[split]`.
   - `MainActivity.kt` génère et persiste un `installation_id` UUID dans `SharedPreferences` et affiche les états granulaires du tunnel.

## 3. Classification honnête des capacités

| Fonctionnalité | Statut actuel | Condition / Dépendance externe |
| :--- | :--- | :--- |
| Panel Auth RBAC, 2FA TOTP, Crédits, Audit | **Vérifiée** | Tests unitaires/API + navigateur |
| Configs SSH Direct/HTTP Proxy, Chiffrement, Probe | **Vérifiée** (API/SSRF/Pinning) | Un vrai serveur SSH externe est requis pour tester le tunnel réel |
| API Client v1 + Legacy, Heartbeat idempotent, Mono-session | **Vérifiée** | Tests intégration HTTP complets |
| Export ZIP Gradle Android + Code Kotlin `com.klyo.vpn` | **Vérifiée** (génération ZIP) | Android Studio / SDK requis pour `./gradlew assembleDebug` + placement `libhev-socks5-tunnel.so` dans `app/src/main/jniLibs/` |
| Relais UDP / Jeux & VoIP (UDPGW) | **Bloqué volontairement (`422`)** | Nécessite `badvpn-udpgw` côté serveur + client |
| Infrastructure Docker / Caddy / Sauvegardes SQLite | **Livrée & script corrigé (`klyo-panel.db`)** | Requiert un VPS Linux avec Docker + nom de domaine DNS |
