#!/usr/bin/env bash
# ==============================================================================
# Sauvegarde automatisée (prête pour cron) — Gestion de projets
# - Dump PostgreSQL cohérent (pg_dump --format=custom --compress=9)
# - Archive tar.gz du volume /app/uploads (pièces jointes + avatars)
# - Vérification d'intégrité (pg_restore --list, tar -tzf, SHA256SUMS)
# - Rotation automatique (14 jours par défaut)
# - Aucun mot de passe en dur : lit .env / environnement Docker
# ==============================================================================
set -euo pipefail
umask 077

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
COMPOSE_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
BACKUP_DIR="${BACKUP_DIR:-${COMPOSE_DIR}/backups}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
DRY_RUN="${DRY_RUN:-0}"

log() {
  local level="$1"
  shift
  printf '[%s] [%s] %s\n' "$(date -u +"%Y-%m-%dT%H:%M:%SZ")" "${level}" "$*"
}

usage() {
  cat <<EOF
Usage: $0 [options]
Options:
  --dry-run                Vérifie les prérequis et simule la sauvegarde sans écrire
  --backup-dir <chemin>    Répertoire cible des sauvegardes (défaut: ${BACKUP_DIR})
  --retention-days <jours> Nombre de jours de conservation (défaut: ${RETENTION_DAYS})
  --compose-dir <chemin>   Répertoire contenant docker-compose.yml (défaut: ${COMPOSE_DIR})
  -h, --help               Affiche cette aide
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run) DRY_RUN=1; shift ;;
    --backup-dir) BACKUP_DIR="$2"; shift 2 ;;
    --retention-days) RETENTION_DAYS="$2"; shift 2 ;;
    --compose-dir) COMPOSE_DIR="$2"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) log "ERROR" "Option inconnue : $1"; usage; exit 1 ;;
  esac
done

if ! [[ "${RETENTION_DAYS}" =~ ^[0-9]+$ ]] || [[ "${RETENTION_DAYS}" -lt 1 ]]; then
  log "ERROR" "RETENTION_DAYS doit être un entier positif (reçu : ${RETENTION_DAYS})"
  exit 1
fi

# Lecture sûre d'une variable dans .env sans exécuter de shell arbitraire.
read_env_var() {
  local key="$1"
  local env_file="${COMPOSE_DIR}/.env"
  if [[ -f "${env_file}" ]]; then
    local val
    val="$(grep -E "^${key}=" "${env_file}" | tail -n 1 | cut -d'=' -f2- || true)"
    val="${val%\"}"
    val="${val#\"}"
    val="${val%\'}"
    val="${val#\'}"
    printf '%s' "${val}"
  fi
}

DB_USER="${POSTGRES_USER:-$(read_env_var POSTGRES_USER)}"
DB_USER="${DB_USER:-app}"
DB_NAME="${POSTGRES_DB:-$(read_env_var POSTGRES_DB)}"
DB_NAME="${DB_NAME:-gestion}"

command -v docker >/dev/null 2>&1 || { log "ERROR" "La commande 'docker' est introuvable"; exit 1; }
command -v tar >/dev/null 2>&1 || { log "ERROR" "La commande 'tar' est introuvable"; exit 1; }

cd "${COMPOSE_DIR}"
[[ -f "docker-compose.yml" ]] || { log "ERROR" "docker-compose.yml introuvable dans ${COMPOSE_DIR}"; exit 1; }

TIMESTAMP="$(date -u +"%Y%m%d-%H%M%S")"
TARGET_DIR="${BACKUP_DIR}/${TIMESTAMP}"

log "INFO" "Démarrage sauvegarde (compose=${COMPOSE_DIR}, cible=${TARGET_DIR}, rétention=${RETENTION_DAYS}j, dry_run=${DRY_RUN})"

# Vérification que les services Docker sont actifs.
if ! docker compose ps --status running --services | grep -qx "db"; then
  log "ERROR" "Le service Docker 'db' n'est pas en cours d'exécution"
  exit 1
fi
if ! docker compose ps --status running --services | grep -qx "app"; then
  log "ERROR" "Le service Docker 'app' n'est pas en cours d'exécution"
  exit 1
fi

if [[ "${DRY_RUN}" == "1" ]]; then
  log "INFO" "[DRY-RUN] Vérification connexion PostgreSQL (user=${DB_USER}, db=${DB_NAME})..."
  docker compose exec -T db pg_isready -U "${DB_USER}" -d "${DB_NAME}" >/dev/null
  log "INFO" "[DRY-RUN] Vérification accès volume /app/uploads..."
  docker compose exec -T app test -d /app/uploads
  log "INFO" "[DRY-RUN] Dump qui serait généré : ${TARGET_DIR}/db.dump (pg_dump -Fc -Z9)"
  log "INFO" "[DRY-RUN] Archive qui serait générée : ${TARGET_DIR}/uploads.tar.gz"
  log "INFO" "[DRY-RUN] Rotation qui purgerait les sauvegardes > ${RETENTION_DAYS} jours dans ${BACKUP_DIR}"
  log "INFO" "[DRY-RUN] Toutes les vérifications sont OK."
  exit 0
fi

cleanup_on_error() {
  local exit_code=$?
  if [[ ${exit_code} -ne 0 && -d "${TARGET_DIR}" ]]; then
    log "ERROR" "Échec de la sauvegarde (code=${exit_code}), suppression du répertoire incomplet ${TARGET_DIR}"
    rm -rf "${TARGET_DIR}"
  fi
  exit "${exit_code}"
}
trap cleanup_on_error EXIT

mkdir -p "${TARGET_DIR}"

# 1. Dump PostgreSQL cohérent (format custom compressé niveau 9)
log "INFO" "Dump PostgreSQL en cours (${DB_NAME})..."
docker compose exec -T db pg_dump \
  -U "${DB_USER}" \
  -d "${DB_NAME}" \
  --format=custom \
  --compress=9 \
  --no-owner \
  --no-acl \
  > "${TARGET_DIR}/db.dump"

# 2. Vérification d'intégrité du dump PostgreSQL
log "INFO" "Vérification d'intégrité du dump (pg_restore --list)..."
docker compose exec -T db pg_restore --list < "${TARGET_DIR}/db.dump" >/dev/null
DB_SIZE="$(du -h "${TARGET_DIR}/db.dump" | cut -f1)"
log "INFO" "Dump PostgreSQL valide (${DB_SIZE})."

# 3. Archive du volume /app/uploads
log "INFO" "Archivage du volume /app/uploads..."
docker compose exec -T app tar -czf - -C /app uploads > "${TARGET_DIR}/uploads.tar.gz"

# 4. Vérification d'intégrité de l'archive uploads
log "INFO" "Vérification d'intégrité de uploads.tar.gz..."
tar -tzf "${TARGET_DIR}/uploads.tar.gz" >/dev/null
UPLOADS_SIZE="$(du -h "${TARGET_DIR}/uploads.tar.gz" | cut -f1)"
log "INFO" "Archive uploads valide (${UPLOADS_SIZE})."

# 5. Empreintes SHA-256 pour contrôle d'intégrité avant restauration
if command -v sha256sum >/dev/null 2>&1; then
  (cd "${TARGET_DIR}" && sha256sum db.dump uploads.tar.gz > SHA256SUMS)
  log "INFO" "Empreintes SHA-256 générées (${TARGET_DIR}/SHA256SUMS)."
fi

# 6. Rotation automatique des sauvegardes expirées
log "INFO" "Rotation des sauvegardes de plus de ${RETENTION_DAYS} jours..."
DELETED_COUNT=0
while IFS= read -r old_dir; do
  [[ -z "${old_dir}" ]] && continue
  rm -rf "${old_dir}"
  DELETED_COUNT=$((DELETED_COUNT + 1))
  log "INFO" "Sauvegarde expirée supprimée : ${old_dir}"
done < <(find "${BACKUP_DIR}" -mindepth 1 -maxdepth 1 -type d -name '[0-9]*-[0-9]*' -mtime "+${RETENTION_DAYS}")

log "INFO" "Sauvegarde terminée avec succès : ${TARGET_DIR} (${DELETED_COUNT} archive(s) expirée(s) purgée(s))."
