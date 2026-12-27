#!/usr/bin/env bash
# Runs on the server as root, started by deploy.sh. Safe to run again: it keeps the
# database, the secrets and other projects' sites. Reads GEMINI_API_KEY from stdin.
set -euo pipefail
site=$1
code=/srv/krikbuzz/app
env=/srv/krikbuzz/.env
read -r gemini_key || true

if ! command -v docker >/dev/null; then
  echo '== Installing Docker'
  export DEBIAN_FRONTEND=noninteractive
  # A new server may still be installing its own updates.
  cloud-init status --wait >/dev/null 2>&1 || true
  echo 'DPkg::Lock::Timeout "300";' > /etc/apt/apt.conf.d/90-wait-for-lock
  apt-get update -q
  apt-get install -yq ca-certificates curl ufw
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  . /etc/os-release
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $VERSION_CODENAME stable" \
    > /etc/apt/sources.list.d/docker.list
  apt-get update -q
  apt-get install -yq docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
  ufw allow OpenSSH
  ufw allow 80/tcp
  ufw allow 443
  ufw --force enable
fi

# Spare memory for builds on a small server.
if [ -z "$(swapon --show)" ]; then
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
  echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

umask 077
if [ ! -f "$env" ]; then
  echo '== Making new secrets'
  printf 'POSTGRES_PASSWORD=%s\nJWT_SECRET=%s\n' "$(openssl rand -hex 24)" "$(openssl rand -hex 48)" > "$env"
fi
if [ -n "$gemini_key" ]; then
  sed -i '/^GEMINI_API_KEY=/d' "$env"
  printf 'GEMINI_API_KEY=%s\n' "$gemini_key" >> "$env"
fi
umask 022

docker network inspect web >/dev/null 2>&1 || docker network create web

echo '== Building and starting Krikbuzz'
docker compose --env-file "$env" -f "$code/deploy/compose.yml" up -d --build --wait

echo '== Starting the proxy'
mkdir -p /srv/proxy/sites
cp "$code/deploy/proxy/compose.yml" "$code/deploy/proxy/Caddyfile" /srv/proxy/
cat > /srv/proxy/sites/krikbuzz.caddy <<SITE
$site {
	encode
	reverse_proxy krikbuzz:4000
}
SITE
docker compose -f /srv/proxy/compose.yml up -d --wait
docker compose -f /srv/proxy/compose.yml exec -T caddy caddy reload --config /etc/caddy/Caddyfile
docker image prune -f >/dev/null
