#!/usr/bin/env bash
# Start, or reuse, one throwaway PostgreSQL (pgvector) container for the
# DB-backed tests, and print the env vars that point the tests at it.
#
#   eval "$(build/scripts/test-pg.sh)"     # start or reuse, then export URLs
#   go test ./pkg/server/handlers/ -run Notif -count=1 -p 1
#   (cd surveillance_mcp && uv run pytest -q)
#   build/scripts/test-pg.sh stop          # when done (container is --rm)
#
# Reusing the container saves the 12-30 s start + pg_isready wait that each
# ad-hoc `docker run ... && docker rm -f` cycle cost. The Go tests read
# TANGO_TEST_PG_URL, the intel service's tests read TEST_DATABASE_URL; each
# suite drops and recreates what it needs (the Go tests drop the whole public
# schema), so reuse across runs is safe but run the suites one at a time, not
# concurrently. Never point these at a real database.
set -euo pipefail

NAME="${TEST_PG_NAME:-tango-test-pg}"
PORT="${TEST_PG_PORT:-55432}"
IMAGE="${TEST_PG_IMAGE:-pgvector/pgvector:pg17}"

if [ "${1:-}" = "stop" ]; then
  docker stop "$NAME" >/dev/null 2>&1 && echo "stopped $NAME" >&2 || echo "$NAME was not running" >&2
  exit 0
fi

if [ "$(docker inspect -f '{{.State.Running}}' "$NAME" 2>/dev/null || true)" != "true" ]; then
  echo "starting $NAME on 127.0.0.1:$PORT ($IMAGE)" >&2
  docker run -d --rm --name "$NAME" \
    -e POSTGRES_PASSWORD=t -e POSTGRES_USER=t -e POSTGRES_DB=t \
    -p "127.0.0.1:$PORT:5432" "$IMAGE" >/dev/null
else
  echo "reusing running $NAME" >&2
fi

for _ in $(seq 1 30); do
  docker exec "$NAME" pg_isready -U t -d t >/dev/null 2>&1 && break
  sleep 1
done
docker exec "$NAME" pg_isready -U t -d t >/dev/null 2>&1 || { echo "$NAME did not become ready" >&2; exit 1; }

echo "export TANGO_TEST_PG_URL='postgres://t:t@127.0.0.1:$PORT/t?sslmode=disable'"
echo "export TEST_DATABASE_URL='postgres://t:t@127.0.0.1:$PORT/t'"
