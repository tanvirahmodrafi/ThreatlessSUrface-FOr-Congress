#!/usr/bin/env bash
# Provision a dedicated Tango instance for one customer at <name>.<domain>.
#
#   DOMAIN=threadless.io TANGO_IMAGE=ghcr.io/org/tango:v5.2.0 ./new-customer.sh acme
#
# Optional sizing (defaults in brackets):
#   MAX_RUNS [2]   simultaneous scans inside the instance
#   CPU_LIMIT [2]  CPU cores the container may use
#   MEM_LIMIT [4g] memory ceiling
#   ADMIN_USER [admin]
#
# Writes customers/<name>/.env (mode 600, holds the instance secrets), starts
# the instance, adds its proxy route and prints the login.

source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

name="${1:-}"
[[ -n "$name" ]] || die "usage: $0 <customer-name>"
validate_name "$name"
: "${DOMAIN:?set DOMAIN, e.g. DOMAIN=threadless.io}"
: "${TANGO_IMAGE:?set TANGO_IMAGE to the image tag to deploy}"
admin_user="${ADMIN_USER:-admin}"
[[ "$admin_user" =~ ^[a-z0-9_]+$ ]] || die "ADMIN_USER must be lowercase a-z, 0-9 or '_'"

envf="$(env_file "$name")"
[[ ! -e "$envf" ]] || die "customer '$name' already exists ($envf)"

secret() { openssl rand -hex "$1"; }
admin_password="$(secret 12)"
api_key="$(secret 16)"

mkdir -p "$(dirname "$envf")"
umask 077
cat >"$envf" <<EOF
# Tango instance for ${name}. Contains secrets: keep mode 600, back it up.
# TANGO_SERVER_JWT_SECRET_SIGNING_KEY also encrypts stored auth profiles:
# never change it on a live instance.
CUSTOMER=${name}
HOSTNAME_FQDN=${name}.${DOMAIN}
TANGO_IMAGE=${TANGO_IMAGE}

CPU_LIMIT=${CPU_LIMIT:-2}
MEM_LIMIT=${MEM_LIMIT:-4g}
PIDS_LIMIT=${PIDS_LIMIT:-4096}
TANGO_SERVER_MAX_CONCURRENT_RUNS=${MAX_RUNS:-2}

TANGO_SUPERADMIN_USERNAME=${admin_user}
TANGO_SUPERADMIN_PASSWORD=${admin_password}
TANGO_SERVER_JWT_SECRET_SIGNING_KEY=$(secret 32)
TANGO_SERVER_WORKSPACE_PREFIX_KEY=$(secret 8)
TANGO_SERVER_ENABLED_AUTH_API=true
TANGO_SERVER_AUTH_API_KEY=${api_key}
EOF
umask 022

echo "Starting instance tango-${name} ..."
instance_compose "$name" up -d

mkdir -p "$SITES_DIR"
cat >"${SITES_DIR}/${name}.caddy" <<EOF
${name}.${DOMAIN} {
	encode zstd gzip
	reverse_proxy tango-${name}:8002 {
		# Run progress is streamed over SSE; flush immediately
		flush_interval -1
	}
}
EOF
reload_proxy

cat <<EOF

Instance ready: https://${name}.${DOMAIN}
  user:     ${admin_user}
  password: ${admin_password}
  API key:  ${api_key}   (header x-tango-api-key)

Secrets are stored in ${envf}
EOF
