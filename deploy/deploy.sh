#!/usr/bin/env bash
# Puts the current commit on a server (Ubuntu 24.04), from your computer:
#
#   deploy/deploy.sh <server ip> [domain]
#
# Without a domain it uses krikbuzz.<ip>.sslip.io, which needs no setup. Run it again
# to update, with the same domain. It logs in as root. SSH_KEY can name a key file.
# GEMINI_API_KEY is copied from .env, if it is set there.
set -euo pipefail
cd "$(dirname "$0")/.."
ip=${1:?Usage: deploy/deploy.sh <server ip> [domain]}
site=${2:-krikbuzz.${ip//./-}.sslip.io}
ssh=(ssh -o StrictHostKeyChecking=accept-new ${SSH_KEY:+-i "$SSH_KEY"} "root@$ip")

[ -z "$(git status --porcelain)" ] || echo 'Note: uncommitted changes are not deployed.'
key=$(sed -n 's/^GEMINI_API_KEY=//p' .env 2>/dev/null | tr -d "\"' " || true)
[ -n "$key" ] || echo 'Note: no GEMINI_API_KEY in .env, so the server keeps the one it has, if any.'

echo "== Sending $(git log -1 --format='%h %s')"
git archive HEAD | "${ssh[@]}" 'rm -rf /srv/krikbuzz/app && mkdir -p /srv/krikbuzz/app && tar -x -C /srv/krikbuzz/app'
printf '%s\n' "$key" | "${ssh[@]}" bash /srv/krikbuzz/app/deploy/server.sh "$site"

echo "== Waiting for https://$site"
for _ in $(seq 30); do
  if curl -fsS --max-time 5 "https://$site/api/health" 2>/dev/null; then
    printf '\nLive at https://%s\nNow run: pnpm check:realtime https://%s\n' "$site" "$site"
    exit 0
  fi
  sleep 4
done
echo 'It is running, but HTTPS does not answer yet. Look at: docker logs proxy-caddy-1' >&2
exit 1
