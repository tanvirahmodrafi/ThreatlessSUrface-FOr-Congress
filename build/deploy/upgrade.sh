#!/usr/bin/env bash
# Move customers to a new image. Each instance pins its own TANGO_IMAGE, so
# customers can be upgraded (or rolled back) one at a time.
#
#   ./upgrade.sh ghcr.io/org/tango:v5.3.0 acme globex   # just these
#   ./upgrade.sh ghcr.io/org/tango:v5.3.0 --all         # every customer
#
# The database migrates on start; workflows and tools come from the new image
# because only /data and the workspaces are persisted.

source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

image="${1:-}"
[[ -n "$image" && $# -ge 2 ]] || die "usage: $0 <image> (--all | <customer>...)"
shift

if [[ "$1" == "--all" ]]; then
	mapfile -t targets < <(list_customers)
else
	targets=("$@")
fi
[[ ${#targets[@]} -gt 0 ]] || die "no customers to upgrade"

docker pull "$image"

failed=()
for name in "${targets[@]}"; do
	validate_name "$name"
	echo "==> ${name}"
	envf="$(env_file "$name")"
	previous="$(grep '^TANGO_IMAGE=' "$envf" | cut -d= -f2-)"
	set_env_var "$envf" TANGO_IMAGE "$image"
	if ! instance_compose "$name" up -d --wait --wait-timeout 180; then
		echo "    unhealthy on ${image}; rolling back to ${previous}" >&2
		set_env_var "$envf" TANGO_IMAGE "$previous"
		instance_compose "$name" up -d || true
		failed+=("$name")
	fi
done

if [[ ${#failed[@]} -gt 0 ]]; then
	die "rolled back: ${failed[*]}"
fi
echo "Upgraded ${#targets[@]} instance(s) to ${image}"
