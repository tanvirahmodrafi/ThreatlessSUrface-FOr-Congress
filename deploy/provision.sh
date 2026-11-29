#!/usr/bin/env bash
set -euo pipefail

# Threatless Surface first-run provisioning.
# Run once after `docker compose up -d` to seed the admin account.
#
# Usage:
#   ./provision.sh              # reads ADMIN_EMAIL and ADMIN_PASSWORD from .env
#   ADMIN_EMAIL=a@b ADMIN_PASSWORD=secret ./provision.sh

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"

if [ -f "$SCRIPT_DIR/.env" ]; then
  set -a
  # shellcheck disable=SC1091
  source "$SCRIPT_DIR/.env"
  set +a
fi

: "${ADMIN_EMAIL:?ADMIN_EMAIL is required (set in .env or environment)}"
: "${ADMIN_PASSWORD:?ADMIN_PASSWORD is required (set in .env or environment)}"

if [ ${#ADMIN_PASSWORD} -lt 10 ]; then
  echo "Error: ADMIN_PASSWORD must be at least 10 characters" >&2
  exit 1
fi

echo "Waiting for tango-backend to be healthy..."
until docker compose -f "$SCRIPT_DIR/docker-compose.yml" exec tango-backend curl -fsS http://localhost:8002/health > /dev/null 2>&1; do
  sleep 2
done

echo "Seeding admin account: $ADMIN_EMAIL"
docker compose -f "$SCRIPT_DIR/docker-compose.yml" exec tango-backend \
  tango user seed-admin "$ADMIN_EMAIL" --password "$ADMIN_PASSWORD"

echo ""
echo "Provisioning complete."
echo "  Frontend: https://localhost:${LISTEN_PORT:-443}"
echo "  Login:    $ADMIN_EMAIL"
