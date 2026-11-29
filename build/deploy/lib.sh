#!/usr/bin/env bash
# Shared helpers for the single-tenant deploy scripts. Sourced, not run.

set -euo pipefail

DEPLOY_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CUSTOMERS_DIR="${DEPLOY_DIR}/customers"
SITES_DIR="${DEPLOY_DIR}/proxy/sites"
INSTANCE_COMPOSE="${DEPLOY_DIR}/instance/docker-compose.yaml"

die() { echo "error: $*" >&2; exit 1; }

# Customer names become a DNS label, a compose project and a network alias.
validate_name() {
	[[ "$1" =~ ^[a-z0-9]([a-z0-9-]{0,30}[a-z0-9])?$ ]] ||
		die "customer name '$1' must be 1-32 chars of a-z, 0-9 and '-', not starting or ending with '-'"
}

env_file() { echo "${CUSTOMERS_DIR}/$1/.env"; }

# Run docker compose for one customer's instance.
instance_compose() {
	local name="$1"; shift
	local envf
	envf="$(env_file "$name")"
	[[ -f "$envf" ]] || die "no instance for '$name' (missing $envf)"
	CUSTOMER_ENV_FILE="$envf" docker compose \
		-p "tango-${name}" \
		--env-file "$envf" \
		-f "$INSTANCE_COMPOSE" \
		"$@"
}

reload_proxy() {
	docker compose -p tango-proxy -f "${DEPLOY_DIR}/proxy/docker-compose.yaml" \
		exec -T caddy caddy reload --config /etc/caddy/Caddyfile >/dev/null ||
		echo "warning: proxy reload failed; is the tango-proxy stack running?" >&2
}

list_customers() {
	[[ -d "$CUSTOMERS_DIR" ]] || return 0
	find "$CUSTOMERS_DIR" -mindepth 2 -maxdepth 2 -name .env -exec dirname {} \; |
		xargs -n1 basename | sort
}

# set_env_var FILE KEY VALUE: replace KEY's line, or append it.
set_env_var() {
	local file="$1" key="$2" value="$3" tmp
	tmp="$(mktemp)"
	grep -v "^${key}=" "$file" >"$tmp" || true
	echo "${key}=${value}" >>"$tmp"
	cat "$tmp" >"$file"
	rm -f "$tmp"
}
