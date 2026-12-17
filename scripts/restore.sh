#!/usr/bin/env bash
# ==============================================================================
# Restauration interactive sécurisée — Gestion de projets
# Restaure une sauvegarde complète (PostgreSQL + volume /app/uploads)
# après vérification d'intégrité et confirmation explicite de l'opérateur.
# ==============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
COMPOSE_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"

log() {
  local level="$1"
  shift
  printf '[%s] [%s] %s\n' "$(date -u +"%Y-%m-%dT%H:%M:%SZ")" "${level}" "$*"
}

usage() {
  cat <<EOF
Usage: $0 <dossier_de_sauvegarde>

Exemple :
  $0 ./backups/20261217-030000

Le dossier doit contenir db.dump et uploads.tar.gz (produits par scripts/backup.sh).
EOF
}

if [[ $# -ne 1 ]] || [[ "$1" == "-h" ]] || [[ "$1" == "--help" ]]; then
  usage
  exit 1
fi

BACKUP_SOURCE="$1"
if [[ ! -d "${BACKUP_SOURCE}" ]]; then
  log "ERROR" "Dossier de sauvegarde introuvable : ${BACKUP_SOURCE}"
  exit 1
fi
BACKUP_SOURCE="$(cd "${BACKUP_SOURCE}" && pwd)"

DB_DUMP="${BACKUP_SOURCE}/db.dump"
UPLOADS_ARCHIVE="${BACKUP_SOURCE}/uploads.tar.gz"
CHECKSUMS="${BACKUP_SOURCE}/SHA256SUMS"

[[ -f "${DB_DUMP}" ]] || { log "ERROR" "Fichier manquant : ${DB_DUMP}"; exit 1; }
[[ -f "${UPLOADS_ARCHIVE}" ]] || { log "ERROR" "Fichier manquant : ${UPLOADS_ARCHIVE}"; exit 1; }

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
cd "${COMPOSE_DIR}"
[[ -f "docker-compose.yml" ]] || { log "ERROR" "docker-compose.yml introuvable dans ${COMPOSE_DIR}"; exit 1; }

# 1. Vérification d'intégrité AVANT toute modification sur la production
log "INFO" "Vérification d'intégrité de la sauvegarde ${BACKUP_SOURCE}..."
if [[ -f "${CHECKSUMS}" ]] && command -v sha256sum >/dev/null 2>&1; then
  (cd "${BACKUP_SOURCE}" && sha256sum -c SHA256SUMS)
  log "INFO" "Empreintes SHA-256 vérifiées."
fi

tar -tzf "${UPLOADS_ARCHIVE}" >/dev/null
log "INFO" "Archive uploads.tar.gz intègre ($(du -h "${UPLOADS_ARCHIVE}" | cut -f1))."

docker compose up -d db >/dev/null
log "INFO" "Attente de PostgreSQL..."
for _ in $(seq 1 30); do
  if docker compose exec -T db pg_isready -U "${DB_USER}" -d "${DB_NAME}" >/dev/null 2>&1; then
    break
  fi
  sleep 1
done

docker compose exec -T db pg_restore --list < "${DB_DUMP}" >/dev/null
log "INFO" "Dump PostgreSQL db.dump intègre ($(du -h "${DB_DUMP}" | cut -f1))."

# 2. Confirmation interactive explicite
cat <<EOF

================================================================================
ATTENTION : RESTAURATION DESTRUCTIVE
--------------------------------------------------------------------------------
Source sauvegarde : ${BACKUP_SOURCE}
Base PostgreSQL   : ${DB_NAME} (utilisateur : ${DB_USER})
Volume restauré   : /app/uploads

Toutes les données actuelles de la base et des pièces jointes seront remplacées.
================================================================================
EOF

read -r -p "Tapez exactement RESTAURER pour confirmer : " CONFIRM
if [[ "${CONFIRM}" != "RESTAURER" ]]; then
  log "WARN" "Restauration annulée par l'opérateur."
  exit 1
fi

# 3. Arrêt de l'application pour garantir la cohérence
log "INFO" "Arrêt du conteneur applicatif 'app'..."
docker compose stop app

# 4. Déconnexion des clients résiduels et restauration atomique de PostgreSQL
log "INFO" "Restauration de la base PostgreSQL (${DB_NAME})..."
docker compose exec -T db psql -U "${DB_USER}" -d postgres -c \
  "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${DB_NAME}' AND pid <> pg_backend_pid();" >/dev/null || true

docker compose exec -T db pg_restore \
  -U "${DB_USER}" \
  -d "${DB_NAME}" \
  --clean \
  --if-exists \
  --no-owner \
  --no-acl \
  --single-transaction \
  < "${DB_DUMP}"
log "INFO" "Base PostgreSQL restaurée."

# 5. Restauration du volume /app/uploads sous l'utilisateur non-root de l'image
log "INFO" "Restauration du volume /app/uploads..."
docker compose run --rm -T --no-deps --entrypoint sh app -c \
  'rm -rf /app/uploads/* /app/uploads/.[!.]* && tar -xzf - -C /app' \
  < "${UPLOADS_ARCHIVE}"
log "INFO" "Volume /app/uploads restauré."

# 6. Redémarrage de l'application et contrôle /api/health
log "INFO" "Redémarrage du conteneur 'app'..."
docker compose up -d app

log "INFO" "Vérification de la sonde /api/health..."
for i in $(seq 1 30); do
  if docker compose exec -T app node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" >/dev/null 2>&1; then
    log "INFO" "Application opérationnelle (/api/health = 200 OK). Restauration terminée."
    exit 0
  fi
  sleep 1
done

log "ERROR" "L'application n'a pas répondu 200 OK sur /api/health après 30s. Consultez 'docker compose logs app'."
exit 1
