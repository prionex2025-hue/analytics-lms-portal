# Source from the backup scripts. The server needs only a verified public key.
encrypt_archive() {
  : "${BACKUP_GPG_RECIPIENT:?Set the verified full backup key fingerprint}"
  printf '%s' "$BACKUP_GPG_RECIPIENT" | grep -Eq '^[0-9a-fA-F]{40}([0-9a-fA-F]{24})?$' || return 1
  gpg --batch --trust-model always --compress-algo none --encrypt --recipient "$BACKUP_GPG_RECIPIENT"
}

verify_archive() {
  (cd "$(dirname "$1")" && sha256sum --check --status "$(basename "$1").sha256")
}

publish_archive() {
  test -s "$TMP_ARCHIVE"
  mv "$TMP_ARCHIVE" "$ARCHIVE"
  (cd "$(dirname "$ARCHIVE")" && sha256sum "$(basename "$ARCHIVE")" > "$(basename "$ARCHIVE").sha256")
}

decrypt_archive() {
  case "$1" in
    *.gpg) verify_archive "$1" && gpg --batch --decrypt "$1" > "$2" ;;
    *) echo "Restoring legacy unencrypted archive" >&2; cp "$1" "$2" ;;
  esac
}
