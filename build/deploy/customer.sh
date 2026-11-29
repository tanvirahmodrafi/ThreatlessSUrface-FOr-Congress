#!/usr/bin/env bash
# Run any docker compose command against one customer's instance.
#
#   ./customer.sh acme ps
#   ./customer.sh acme logs -f
#   ./customer.sh acme exec server tango vulns --stats
#   ./customer.sh --list

source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

if [[ "${1:-}" == "--list" ]]; then
	list_customers
	exit 0
fi
name="${1:-}"
[[ -n "$name" && $# -ge 2 ]] || die "usage: $0 <customer> <compose args...> | --list"
validate_name "$name"
shift
instance_compose "$name" "$@"
