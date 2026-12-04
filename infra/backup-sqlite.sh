#!/usr/bin/env bash
# KLYO VPN Panel — Sauvegarde à chaud sécurisée de la base SQLite (.db / VACUUM INTO)

set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-/var/backups/klyo-panel}"
CONTAINER_NAME="${CONTAINER_NAME:-klyo-panel}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
TIMESTAMP="$(date +%Y%m%d-%H%M%S)"
TARGET_FILE="${BACKUP_DIR}/klyo-panel-${TIMESTAMP}.db"

mkdir -p "${BACKUP_DIR}"
chmod 700 "${BACKUP_DIR}"

if command -v docker >/dev/null 2>&1 && docker ps --format '{{.Names}}' | grep -qx "${CONTAINER_NAME}"; then
  echo "[$(date -Iseconds)] Sauvegarde SQLite depuis le conteneur ${CONTAINER_NAME}..."
  TMP_IN_CONTAINER="/tmp/klyo-backup-${TIMESTAMP}.db"
  docker exec "${CONTAINER_NAME}" sqlite3 /app/.data/klyo-panel.db "VACUUM INTO '${TMP_IN_CONTAINER}';"
  docker cp "${CONTAINER_NAME}:${TMP_IN_CONTAINER}" "${TARGET_FILE}"
  docker exec "${CONTAINER_NAME}" rm -f "${TMP_IN_CONTAINER}"
else
  LOCAL_DB="${LOCAL_DB:-/opt/klyo-panel/.data/klyo-panel.db}"
  if [[ ! -f "${LOCAL_DB}" ]]; then
    echo "Erreur : base SQLite introuvable (${LOCAL_DB}) et conteneur ${CONTAINER_NAME} arrêté." >&2
    exit 1
  fi
  echo "[$(date -Iseconds)] Sauvegarde SQLite locale depuis ${LOCAL_DB}..."
  sqlite3 "${LOCAL_DB}" "VACUUM INTO '${TARGET_FILE}';"
fi

gzip -f "${TARGET_FILE}"
chmod 600 "${TARGET_FILE}.gz"

# Purge des sauvegardes plus anciennes que RETENTION_DAYS
find "${BACKUP_DIR}" -type f -name 'klyo-panel-*.db.gz' -mtime +"${RETENTION_DAYS}" -delete

echo "[$(date -Iseconds)] Sauvegarde terminée : ${TARGET_FILE}.gz"
