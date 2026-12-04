# Plan de Reprise & Architecture Cible — KLYO VPN Panel v2.1

## Phase P0 — Socle Cryptographique, TOTP, SQLite & Clé Maître Persistante
- Chiffrement symétrique AES-256-GCM (`server/cryptoUtils.ts`) avec dérivation SHA-256 à partir de `PANEL_ENCRYPTION_KEY` ou clé locale aléatoire persistée (`.data/.klyo-master.key`, `0600`) en dev, avec alerte UI si absente de `.env`.
- Génération/validation TOTP RFC 6238 et QR Code PNG (`server/totp.ts`).
- Extension SQLite (`server/store.ts`) : tables `panel_users`, `ssh_configs`, `audit_logs`, `panel_settings`, `reapStaleSessions()` (TTL 120s), et sauvegarde `VACUUM INTO`.

## Phase P1 — Anti-SSRF DNS, OpenAPI 2.1, RBAC & Routes `/api/v1/client/*`
- Résolution DNS préalable anti-SSRF (`server/sshProbe.ts` et `server/nodeProbe.ts`) avec blocage IP privées/loopback/CGNAT/link-local/ULA/IPv4-mapped IPv6 et connexion sur IP résolue.
- Garde suppression `409` sur configurations SSH utilisées, blocage `422` de `udpgwPort > 0`, rate-limiting sur sondes.
- Routes `/api/v1/health`, `/api/v1/client/update`, `/api/v1/client/activate`, `/api/v1/client/session/start` (idempotent + mono-session par appareil), `/api/v1/client/heartbeat` (idempotent `heartbeat_id`), `/api/v1/client/disconnect`, `/api/v1/client/sessions` en parallèle de `/api/client/*`.

## Phase P2 — Moteur Tunnel Android (`com.klyo.vpn`) & Export ZIP Autonome
- Pont JNI `hev.htproxy.TProxyService` appelé depuis `KlyoVpnService.kt` avec gestion explicite de `UnsatisfiedLinkError`.
- Moteur `PayloadSocketFactory.kt` pour `HTTP_PROXY` (`proxyHost:proxyPort` -> SSH cible), réponses `101`/`200` et tokens `[method]`, `[host_port]`, `[split]`.
- `MainActivity.kt` avec `installation_id` UUID persistant, états granulaires du tunnel (`LiveTunnelStatus.State`) et transmission des empreintes nœuds.
- Export ZIP Gradle (`server/androidKit.ts`) incluant `gradle/wrapper/gradle-wrapper.properties`, `TProxyService.kt` et configuration NDK ABI (`arm64-v8a`, `armeabi-v7a`).

## Phase P3 — Infra Docker/Caddy, Sauvegardes Chiffrées & Vérification Complète
- Correction de `infra/backup-sqlite.sh` sur `.data/klyo-panel.db`, ajout de `infra/backup-s3-encrypted.sh` (AES-256-CBC + S3/Rclone), mise à jour `infra/DEPLOY_VPS.md` (matrice ports + rollback).
- Documentation `RAPPORT_COMPATIBILITE_ANDROID.md`, suite de tests Node (`npm test`), compilation TypeScript/Vite, lint et inspection navigateur Playwright.
