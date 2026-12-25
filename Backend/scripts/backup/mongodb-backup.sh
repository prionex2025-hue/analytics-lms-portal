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

BACKUP_ROOT=${BACKUP_ROOT:-/var/backups/lms-portal}
BACKUP_DIR="$BACKUP_ROOT/mongodb"
umask 077
TIMESTAMP=$(date -u +"%Y%m%dT%H%M%SZ")
ARCHIVE="$BACKUP_DIR/mongodb-$TIMESTAMP.archive.gz.gpg"
MANIFEST="$BACKUP_DIR/mongodb-$TIMESTAMP.manifest"
TMP_ARCHIVE="$ARCHIVE.tmp.$$"
TMP_MANIFEST="$MANIFEST.tmp.$$"
RETENTION_DAYS=${BACKUP_RETENTION_DAYS:-14}
COMPOSE_FILE=${COMPOSE_FILE:-"$PROJECT_ROOT/docker-compose.production.yml"}

mkdir -p "$BACKUP_DIR"
trap 'rm -f "$TMP_ARCHIVE" "$TMP_MANIFEST"' EXIT HUP INT TERM

{
if [ "${USE_DOCKER_COMPOSE_BACKUP:-true}" = "true" ]; then
  : "${MONGO_INITDB_ROOT_USERNAME:?MONGO_INITDB_ROOT_USERNAME is required}"
  : "${MONGO_INITDB_ROOT_PASSWORD:?MONGO_INITDB_ROOT_PASSWORD is required}"
  : "${MONGODB_DB_NAME:=lms_portal}"

  docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" --project-directory "$PROJECT_ROOT" exec -T mongo \
    mongodump \
      --username "$MONGO_INITDB_ROOT_USERNAME" \
      --password "$MONGO_INITDB_ROOT_PASSWORD" \
      --authenticationDatabase admin \
      --db "$MONGODB_DB_NAME" \
      --archive \
      --gzip
else
  : "${MONGODB_URI:?MONGODB_URI is required}"
  mongodump --uri "$MONGODB_URI" --archive --gzip
fi
} | encrypt_archive > "$TMP_ARCHIVE"
publish_archive

cat > "$TMP_MANIFEST" <<EOF
created_at=$TIMESTAMP
archive=$ARCHIVE
database=${MONGODB_DB_NAME:-from-uri}
mode=$([ "${USE_DOCKER_COMPOSE_BACKUP:-true}" = "true" ] && echo docker-compose || echo host)
EOF
mv "$TMP_MANIFEST" "$MANIFEST"

if [ "$RETENTION_DAYS" -gt 0 ]; then
  find "$BACKUP_DIR" -type f \( -name "*.archive.gz.gpg" -o -name "*.archive.gz.gpg.sha256" -o -name "*.manifest" \) -mtime +"$RETENTION_DAYS" -delete
fi

echo "MongoDB backup written to $ARCHIVE"
