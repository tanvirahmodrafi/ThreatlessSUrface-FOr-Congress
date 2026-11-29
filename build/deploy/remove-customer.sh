#!/usr/bin/env bash
# Take a customer's instance offline.
#
#   ./remove-customer.sh acme           # stop it and drop its route; data kept
#   ./remove-customer.sh acme --purge   # also delete its volumes and secrets
#
# Without --purge the instance comes back with: ./customer.sh acme up -d
# (re-add the route by restoring proxy/sites/acme.caddy).

source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

name="${1:-}"
[[ -n "$name" ]] || die "usage: $0 <customer> [--purge]"
validate_name "$name"

rm -f "${SITES_DIR}/${name}.caddy"
reload_proxy

if [[ "${2:-}" == "--purge" ]]; then
	read -r -p "Permanently delete ALL data for '${name}'? Type the name to confirm: " answer
	[[ "$answer" == "$name" ]] || die "aborted"
	instance_compose "$name" down --volumes
	rm -rf "${CUSTOMERS_DIR:?}/${name}"
	echo "Purged ${name}"
else
	instance_compose "$name" down
	echo "Stopped ${name}; data volumes kept"
fi
