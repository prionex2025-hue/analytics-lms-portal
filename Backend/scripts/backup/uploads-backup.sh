#!/bin/sh
# systemd and npm invoke these scripts via sh. Require pipefail on both ends.
if [ -z "${BASH_VERSION:-}" ]; then exec bash "$0" "$@"; fi
set -euo pipefail

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
. "$SCRIPT_DIR/archive.sh"
PROJECT_ROOT=$(CDPATH= cd -- "$SCRIPT_DIR/../../.." && pwd)
ENV_FILE=${ENV_FILE:-"$PROJECT_ROOT/Backend/.env.production"}

if [ -f "$ENV_FILE" ]; then
  set -a
  # shellcheck disable=SC1090
  . "$ENV_FILE"
  set +a
fi

BACKUP_ROOT=${UPLOADS_BACKUP_ROOT:-${BACKUP_ROOT:-/var/backups/lms-portal}/uploads}
umask 077
TIMESTAMP=$(date -u +"%Y%m%dT%H%M%SZ")
ARCHIVE="$BACKUP_ROOT/uploads-$TIMESTAMP.tar.gz.gpg"
TMP_ARCHIVE="$ARCHIVE.tmp.$$"
RETENTION_DAYS=${BACKUP_RETENTION_DAYS:-14}
COMPOSE_FILE=${COMPOSE_FILE:-"$PROJECT_ROOT/docker-compose.production.yml"}

mkdir -p "$BACKUP_ROOT"
trap 'rm -f "$TMP_ARCHIVE"' EXIT HUP INT TERM

{
if [ "${USE_DOCKER_COMPOSE_BACKUP:-true}" = "true" ]; then
  RESOURCE_UPLOAD_ROOT=${RESOURCE_UPLOAD_ROOT:-/app/uploads/resources}
  docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" --project-directory "$PROJECT_ROOT" exec -T api1 \
    tar -C "$(dirname "$RESOURCE_UPLOAD_ROOT")" -czf - "$(basename "$RESOURCE_UPLOAD_ROOT")"
else
  RESOURCE_UPLOAD_ROOT=${RESOURCE_UPLOAD_ROOT:-uploads/resources}
  if [ ! -d "$RESOURCE_UPLOAD_ROOT" ]; then
    echo "Upload directory not found: $RESOURCE_UPLOAD_ROOT" >&2
    exit 1
  fi

  tar -C "$(dirname "$RESOURCE_UPLOAD_ROOT")" -czf - "$(basename "$RESOURCE_UPLOAD_ROOT")"
fi
} | encrypt_archive > "$TMP_ARCHIVE"
publish_archive

if [ "$RETENTION_DAYS" -gt 0 ]; then
  find "$BACKUP_ROOT" -type f \( -name "uploads-*.tar.gz.gpg" -o -name "uploads-*.tar.gz.gpg.sha256" \) -mtime +"$RETENTION_DAYS" -delete
fi

echo "Uploads backup written to $ARCHIVE"
