#!/bin/sh
# Daily dump of the platform database: accounts, projects, files, versions and encrypted secrets.
# Copy /var/backups/aib to another machine too, and keep APP_ENCRYPTION_KEY somewhere else.
set -u
while true; do
  f="/backups/aib-$(date -u +%Y%m%d-%H%M%S).dump"
  if pg_dump -h db -U aib -Fc -f "$f.part" aib && pg_restore -l "$f.part" >/dev/null; then
    mv "$f.part" "$f"; echo "backup ok: $f"
    ls -1t /backups/aib-*.dump | tail -n +15 | while read -r old; do rm -f "$old"; done
  else
    rm -f "$f.part"; echo "BACKUP FAILED" >&2
  fi
  sleep 86400
done
