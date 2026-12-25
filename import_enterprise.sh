#!/usr/bin/env bash
# Add one enterprise from an EziHR dump to the live EasyHajir database.
#
#   ./import_enterprise.sh dump.json                 list enterprises and ids
#   ./import_enterprise.sh dump.json 4 --dry-run     rehearse, save nothing
#   ./import_enterprise.sh dump.json 4               import it
#
# Add "--inactive skip" or "--inactive include" if it asks about inactive
# employees. Runs inside the existing EasyHajir container (set CONTAINER if it
# is not called easyhajir-web). Existing data is backed up first, never changed.
set -euo pipefail
umask 077

container=${CONTAINER:-easyhajir-web}
dump=${1:-}
[ -f "$dump" ] || { echo "Usage: $0 dump.json [ID] [--dry-run] [--inactive skip|include]" >&2; exit 2; }
shift
manage() { docker exec -i "$container" python manage.py "$@"; }

if [ $# -eq 0 ]; then
  manage import_enterprise - --list < "$dump"
  exit
fi
id=$1; shift

if [[ " $* " != *" --dry-run "* ]]; then
  backups=$(cd "$(dirname "$0")" && pwd)/backups
  mkdir -p "$backups"
  echo '*' > "$backups/.gitignore"   # holds personal data: keep out of git
  backup=$backups/before_import_$(date +%Y%m%d_%H%M%S).json
  if ! manage dumpdata --exclude contenttypes --exclude auth.permission > "$backup" < /dev/null; then
    rm -f "$backup"; echo "Backup failed, nothing was imported." >&2; exit 1
  fi
  echo "Backup: $backup"
fi
manage import_enterprise - --enterprise "$id" "$@" < "$dump"
