# Rapport de Compatibilité Android & Panel — KLYO VPN (`com.klyo.vpn` / v2.1)

## 1. Contrat API Panel <-> APK Android

| Endpoint Panel | Usage Android (`KlyoPanelClient.kt`) | Compatibilité ascendante & legacy |
| :--- | :--- | :--- |
| `POST /api/v1/client/activate` | Validation du code unique + envoi `installation_id` (et `device_id`) + attribution `single` (`assignedConfig`) ou nœuds WS (`nodes`/`profiles`) | Route legacy `/api/client/bootstrap` conservée |
| `POST /api/v1/client/session/start` | Ouverture réelle de session après handshake SSH réussi (`client_session_uuid`, retry 3x, mono-session par appareil) | Route legacy `/api/client/session/connect` conservée |
| `POST /api/v1/client/heartbeat` | Keepalive toutes les `30s` avec `heartbeat_id` UUID idempotent + compteurs `bytes_up`/`bytes_down` | Route legacy `/api/client/session/heartbeat` conservée |
| `POST /api/v1/client/disconnect` | Fermeture propre avec motif (`user_disconnect` ou erreur) | Route legacy `/api/client/session/disconnect` conservée |
| `GET /api/v1/client/update` | Récupération de `appPolicy` (version minimale, URL APK, mise à jour forcée) | — |
| `GET / POST /api/v1/client/sessions` | Historique des sessions liées au code client | — |

## 2. Architecture du Moteur Tunnel (`KlyoVpnService.kt`)

1. **Modes de transport supportés** :
   - `DIRECT_TARGET` : socket TCP protégée (`VpnService.protect`) directement vers `host:sshPort`.
   - `HTTP_PROXY` : connexion vers `proxyHost:proxyPort`, injection du payload HTTP (`[method]`, `[host]`, `[port]`, `[host_port]`, `[protocol]`, `[crlf]`, `[split]`), validation HTTP `101` ou `200`, puis encapsulation SSH vers `host:sshPort`.
   - `ws_http` / `ws_tls` : socket TCP/TLS avec SNI optionnel vers nœud WebSocket + upgrade `101`/`200` + SSH.
2. **Sécurité SSH stricte** :
   - `HostKeyPinningRepository` vérifie `SHA256:...` ou `MD5:...` sur **tous** les modes (aucun `StrictHostKeyChecking=no`).
   - Authentification `password` et `keyboard-interactive` (`UIKeyboardInteractive`).
3. **Pont TUN -> SOCKS5 (`hev.htproxy.TProxyService`)** :
   - `LocalSocks5Server` écoute sur `127.0.0.1` (port éphémère auto-attribué) et relaie vers `ChannelDirectTCPIP` JSch.
   - `TProxyService.startTunnel(confPath, tunFd)` connecte le descripteur TUN Android au proxy SOCKS5 local (`hev-socks5-tunnel.yml`), avec prévention IPv6 (`fd00:4b4c::2/128` + `::/0`).
4. **États granulaires exposés à l’UI** :
   `DISCONNECTED` → `VALIDATING_TOKEN` → `CONNECTING_PROXY` → `CONNECTING_SSH` → `ESTABLISHING_TUN` → `CONNECTED` (ou `STOPPING` / `ERROR`).
5. **Blocage UDPGW** :
   Toute configuration ayant `udpgwPort > 0` est bloquée côté Panel (`422`) et côté Android (`ERROR`) tant que le binaire `badvpn-udpgw` n’est pas déployé.

## 3. Prérequis de build APK hors conteneur (Android Studio / NDK)

Le conteneur Node/Linux headless de l’espace de travail ne contient pas Android SDK ni de compilateur NDK :
1. Exportez le projet depuis **Kit Android & Export ZIP** (`klyo-android-app.zip`) ou ouvrez `/android-client` dans Android Studio.
2. Placez les bibliothèques natives précompilées `libhev-socks5-tunnel.so` dans :
   - `app/src/main/jniLibs/arm64-v8a/libhev-socks5-tunnel.so`
   - `app/src/main/jniLibs/armeabi-v7a/libhev-socks5-tunnel.so`
   *(Sans ces `.so`, l’APK démarre sans planter et affiche un message d’erreur clair grâce à la capture `UnsatisfiedLinkError` dans `TProxyService.kt`.)*
3. Exécutez `./gradlew assembleDebug` (ou `assembleRelease` signé) sur votre poste Android Studio ou runner CI.
