# Guide de Déploiement VPS — KLYO VPN Panel (v2.1)

Ce guide couvre exclusivement le déploiement du **VPS Panel** (interface d’administration React, API REST Node/Express, base SQLite chiffrée et proxy HTTPS Caddy).

> **Règle d’isolation stricte** : Le VPS Panel n’héberge **aucun** tunnel VPN (ni OpenSSH tunnel client, ni Stunnel, ni Xray, ni WireGuard, ni OpenVPN). Vos serveurs SSH/HTTP Proxy/WebSocket restent sur des VPS séparés configurés dans l’onglet **Configs SSH** ou **Nœuds VPS**.

---

## 1. Prérequis serveur & Matrice des ports

- Ubuntu 22.04+ ou Debian 12+ (1 vCPU, 1 Go RAM minimum)
- Un nom de domaine pointant vers l’IP publique du VPS (ex. `panel.example.com`)

| Port | Protocole | Service | Exposition | Justification |
| :--- | :--- | :--- | :--- | :--- |
| `22` | TCP | OpenSSH serveur | Admin uniquement | Administration système VPS (recommandé : clé SSH uniquement) |
| `80` | TCP | Caddy | Public | Redirection HTTPS automatique et challenge ACME TLS |
| `443` | TCP/UDP | Caddy HTTPS | Public | Point d’entrée unique chiffré du panel Web et des API (`/api/v1/*`, `/api/admin/*`) |
| `3000` | TCP | Node/Express KLYO | Interne Docker uniquement | Jamais exposé publiquement hors réseau Docker |

## 2. Installation initiale

```bash
git clone <VOTRE_DEPOT> /opt/klyo-panel
cd /opt/klyo-panel
sudo bash infra/install-vps.sh
```

Éditez ensuite `/opt/klyo-panel/.env` pour définir votre domaine et vos variables de sécurité :

```env
KLYO_DOMAIN="panel.example.com"
PUBLIC_PANEL_URL="https://panel.example.com"
SESSION_SECRET="<généré automatiquement par install-vps.sh>"
PANEL_ENCRYPTION_KEY="<généré automatiquement par install-vps.sh>"
```

> Conservez une copie hors-ligne de `PANEL_ENCRYPTION_KEY` : cette clé protège en AES-256-GCM les mots de passe SSH externes, les secrets 2FA TOTP et le jeton Telegram stockés en base SQLite (`klyo-panel.db`).

## 3. Démarrage du Panel et du HTTPS Caddy

```bash
cd /opt/klyo-panel
docker compose up -d --build
```

Vérifiez l’état de santé du service :

```bash
curl -fsS https://panel.example.com/api/v1/health
```

Lors de la toute première visite sur `https://panel.example.com`, définissez le mot de passe du compte **owner** initial, puis activez la **2FA TOTP** dans **Équipe, 2FA & Audit**.

## 4. Sauvegarde chiffrée et restauration SQLite

- Une tâche cron quotidienne exécute `/opt/klyo-panel/infra/backup-sqlite.sh` à `03:15` via `VACUUM INTO` dans `/var/backups/klyo-panel/klyo-panel-*.db.gz`.
- Pour copier automatiquement une sauvegarde chiffrée AES-256-CBC hors du VPS vers S3 ou Rclone :

```bash
BACKUP_ENCRYPTION_PASSPHRASE="votre-phrase-secrete-forte" \
S3_BUCKET_URI="s3://klyo-backups-prod/panel" \
bash /opt/klyo-panel/infra/backup-s3-encrypted.sh
```

Pour restaurer une sauvegarde locale :

```bash
docker compose stop klyo-panel
gunzip -c /var/backups/klyo-panel/klyo-panel-YYYYMMDD-HHMMSS.db.gz > /tmp/restore.db
docker cp /tmp/restore.db klyo-panel:/app/.data/klyo-panel.db
docker compose start klyo-panel
```

Pour déchiffrer une sauvegarde S3 avant restauration :

```bash
openssl enc -d -aes-256-cbc -pbkdf2 -iter 100000 \
  -in klyo-panel-YYYYMMDD-HHMMSS.db.gz.enc \
  -out klyo-panel-YYYYMMDD-HHMMSS.db.gz
```

## 5. Procédure de mise à jour & Rollback

Avant toute mise à jour :

```bash
cd /opt/klyo-panel
bash infra/backup-sqlite.sh
git fetch origin && git checkout <TAG_OU_COMMIT_CIBLE>
docker compose up -d --build
curl -fsS https://panel.example.com/api/v1/health
```

En cas de régression après déploiement (rollback immédiat) :

```bash
cd /opt/klyo-panel
git checkout <COMMIT_PRECEDENT_STABLE>
docker compose up -d --build
```
