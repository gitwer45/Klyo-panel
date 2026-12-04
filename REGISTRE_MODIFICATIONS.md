# Registre des Modifications — KLYO VPN Panel v2.1

## Backend & Sécurité (`/server`)
- `server/totp.ts` : Implémentation RFC 6238 TOTP (secrets Base32, fenêtre ±1 pas, génération QR Code).
- `server/cryptoUtils.ts` & `server/store.ts` : Chiffrement AES-256-GCM, suppression de toute clé statique en dur grâce à `.data/.klyo-master.key` persistée (`0600`) quand `PANEL_ENCRYPTION_KEY` est absent, `reapStaleSessions()` (120s), tables relationnelles et `VACUUM INTO`.
- `server/sshProbe.ts` & `server/nodeProbe.ts` : Validation DNS préalable (`resolveAndValidatePublicHost`) bloquant IP privées/loopback/CGNAT/ULA/link-local/IPv4-mapped et sondage direct sur l’IP résolue.
- `server/openapi.ts` : Spécification OpenAPI 3.1.0 version `2.1.0` couvrant `/api/v1/health`, `/api/v1/client/update`, `/api/admin/nodes/{id}/probe`, `heartbeat_id` et codes `409`/`422`.
- `server/androidKit.ts` : Ajout de `gradle/wrapper/gradle-wrapper.properties` et `app/src/main/java/hev/htproxy/TProxyService.kt` à l’archive `.zip` exportable et documentation NDK `.so`.
- `server/app.ts` :
  - `/api/health` & `/api/v1/health` (v2.1.0 + `encryptionKeyConfiguredFromEnv` + `udpgwSupported: false`).
  - `/api/v1/client/update` et empreintes SSH sur les nœuds dans `activate`.
  - Blocage `422` si `udpgwPort > 0`, blocage `409` à la suppression d’une config SSH utilisée.
  - Mono-session par appareil sur `/api/v1/client/session/start`, déduplication `heartbeat_id` (tampon 24 IDs), révocation sur `device_revoked` ou `config_disabled`.
  - Sondage combiné TCP/TLS/WS + empreinte SSH sur `POST /api/admin/nodes/:id/probe` avec rate-limit `12/min`.

## Frontend (`/src`)
- `src/shared/types.ts` & `src/lib/api.ts` : Types pour `udpgwPort`, empreintes SSH des nœuds, `recentHeartbeatIds`, `clientCapabilities` et `encryptionKeyConfiguredFromEnv`.
- `src/components/ConfigsView.tsx` : Champ optionnel `udpgwPort` et badge avertissement « UDPGW bloqué (TCP uniquement) ».
- `src/components/SettingsView.tsx` : Bannière d’avertissement si `PANEL_ENCRYPTION_KEY` n’est pas définie dans `.env`.
- Conservation intégrale des vues existantes (`AdminAuthGate`, `TeamAuditView`, `CodesPlansView`, `OverviewView`, `AndroidKitView`, `App.tsx`).

## Application Android (`/android-client`)
- `gradle/wrapper/gradle-wrapper.properties` : Wrapper Gradle 8.9 prêt pour import Android Studio.
- `app/build.gradle.kts` : Filtres NDK `arm64-v8a` / `armeabi-v7a` et `jniLibs.srcDirs("src/main/jniLibs")`.
- `app/src/main/java/hev/htproxy/TProxyService.kt` : Pont JNI officiel `hev-socks5-tunnel` avec chargement sécurisé (`UnsatisfiedLinkError`).
- `KlyoPanelClient.kt` : Envoi `installation_id` + `schema_version = 3`, `heartbeat_id`, `udpgwPort`, empreintes nœuds et `fetchAppPolicy()` (`/api/v1/client/update`).
- `PayloadSocketFactory.kt` : Routage `HTTP_PROXY` (`proxyHost:proxyPort` vers `targetHost:targetPort`), validation HTTP `101`/`200` et tokens `[method]`, `[host_port]`, `[split]`.
- `KlyoVpnService.kt` : États granulaires (`LiveTunnelStatus.State`), démarrage JNI `TProxyService.startTunnel(...)`, boucle heartbeat `30s` avec `heartbeat_id`, retry `startSession`, blocage explicite si `udpgwPort > 0`.
- `MainActivity.kt` : `installation_id` UUID persistant dans `SharedPreferences` (`klyo_prefs`) et affichage des états granulaires.

## Infrastructure & Documentation
- `infra/backup-sqlite.sh` (corrigé vers `klyo-panel.db`), `infra/backup-s3-encrypted.sh`, `infra/DEPLOY_VPS.md`, `AUDIT_KLYO.md`, `PLAN_REPRISE_KLYO.md`, `RAPPORT_COMPATIBILITE_ANDROID.md`.
