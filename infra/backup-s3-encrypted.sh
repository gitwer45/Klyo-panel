#!/usr/bin/env bash
# KLYO VPN Panel — Sauvegarde SQLite chiffrée AES-256-CBC vers stockage S3 / Rclone externe

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/klyo-panel}"
BACKUP_PASSPHRASE="${BACKUP_ENCRYPTION_PASSPHRASE:-}"
S3_BUCKET_URI="${S3_BUCKET_URI:-}"
RCLONE_REMOTE="${RCLONE_REMOTE:-}"

if [[ -z "${BACKUP_PASSPHRASE}" ]]; then
  echo "Erreur : définissez BACKUP_ENCRYPTION_PASSPHRASE dans l'environnement avant exécution." >&2
  exit 1
fi

"${SCRIPT_DIR}/backup-sqlite.sh"

LATEST_GZ="$(ls -1t "${BACKUP_DIR}"/klyo-panel-*.db.gz | head -n1)"
if [[ -z "${LATEST_GZ}" || ! -f "${LATEST_GZ}" ]]; then
  echo "Erreur : aucune archive SQLite trouvée dans ${BACKUP_DIR}." >&2
  exit 1
fi

ENC_FILE="${LATEST_GZ}.enc"
PASS_FILE="$(mktemp)"
trap 'rm -f "${PASS_FILE}"' EXIT
chmod 600 "${PASS_FILE}"
printf '%s' "${BACKUP_PASSPHRASE}" > "${PASS_FILE}"

openssl enc -aes-256-cbc -pbkdf2 -iter 100000 -salt \
  -in "${LATEST_GZ}" \
  -out "${ENC_FILE}" \
  -pass "file:${PASS_FILE}"
chmod 600 "${ENC_FILE}"

if [[ -n "${S3_BUCKET_URI}" ]] && command -v aws >/dev/null 2>&1; then
  echo "[$(date -Iseconds)] Envoi vers S3 (${S3_BUCKET_URI})..."
  aws s3 cp "${ENC_FILE}" "${S3_BUCKET_URI%/}/$(basename "${ENC_FILE}")"
elif [[ -n "${RCLONE_REMOTE}" ]] && command -v rclone >/dev/null 2>&1; then
  echo "[$(date -Iseconds)] Envoi vers Rclone (${RCLONE_REMOTE})..."
  rclone copy "${ENC_FILE}" "${RCLONE_REMOTE}"
else
  echo "[$(date -Iseconds)] Archive chiffrée prête localement (aucun S3_BUCKET_URI/RCLONE_REMOTE configuré) : ${ENC_FILE}"
fi
