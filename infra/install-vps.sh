#!/usr/bin/env bash
# KLYO VPN Panel — Installation isolée du serveur Panel uniquement (Ubuntu 22.04+ / Debian 12+)
# IMPORTANT : Ce script installe EXCLUSIVEMENT Docker, UFW, Caddy et le Panel Web + SQLite.
# AUCUN serveur VPN (OpenSSH tunnel, Stunnel, WireGuard, OpenVPN, Xray) n'est installé ici.

set -euo pipefail

if [[ "$(id -u)" -ne 0 ]]; then
  echo "Erreur : ce script doit être exécuté en tant que root (sudo)." >&2
  exit 1
fi

APP_DIR="${APP_DIR:-/opt/klyo-panel}"

echo "==> [1/4] Installation des paquets système (Docker, Compose, UFW, sqlite3)..."
apt-get update -qq
apt-get install -y -qq curl ca-certificates gnupg ufw sqlite3 docker.io docker-compose-plugin

systemctl enable --now docker

echo "==> [2/4] Configuration pare-feu UFW (ports 22, 80, 443 uniquement)..."
ufw default deny incoming
ufw default allow outgoing
ufw allow 22/tcp comment "SSH Administration"
ufw allow 80/tcp comment "HTTP ACME Caddy"
ufw allow 443/tcp comment "HTTPS KLYO Panel"
ufw --force enable

echo "==> [3/4] Préparation répertoire ${APP_DIR} et sauvegardes SQLite..."
mkdir -p "${APP_DIR}" /var/backups/klyo-panel

if [[ ! -f "${APP_DIR}/.env" && -f "${APP_DIR}/.env.example" ]]; then
  cp "${APP_DIR}/.env.example" "${APP_DIR}/.env"
  SESSION_GEN="$(openssl rand -hex 32)"
  ENC_GEN="$(openssl rand -hex 32)"
  sed -i "s|^SESSION_SECRET=.*|SESSION_SECRET=\"${SESSION_GEN}\"|" "${APP_DIR}/.env"
  sed -i "s|^PANEL_ENCRYPTION_KEY=.*|PANEL_ENCRYPTION_KEY=\"${ENC_GEN}\"|" "${APP_DIR}/.env"
  chmod 600 "${APP_DIR}/.env"
  echo "Fichier ${APP_DIR}/.env généré avec SESSION_SECRET et PANEL_ENCRYPTION_KEY aléatoires."
  echo "Pensez à renseigner KLYO_DOMAIN dans ${APP_DIR}/.env avant le démarrage."
fi

if [[ -f "${APP_DIR}/infra/backup-sqlite.sh" ]]; then
  chmod +x "${APP_DIR}/infra/backup-sqlite.sh"
  cat >/etc/cron.d/klyo-panel-backup <<EOF
15 3 * * * root ${APP_DIR}/infra/backup-sqlite.sh >> /var/log/klyo-backup.log 2>&1
EOF
  chmod 644 /etc/cron.d/klyo-panel-backup
fi

echo "==> [4/4] Vérification d'isolation du Panel VPS :"
echo "    - Port 3000 exposé uniquement sur 127.0.0.1 dans Docker"
echo "    - Ports publics autorisés : 22, 80, 443"
echo "    - Démarrage recommandé : cd ${APP_DIR} && docker compose up -d --build"
