# Tango web UI as its own service: the Vite build served by nginx, which also
# proxies the API paths to the tango server. The browser therefore talks to a
# single origin, so the server needs no CORS setup and no API URL is baked
# into the bundle.
#
# Runtime env:
#   TANGO_BACKEND_URL  tango server origin, no trailing path
#                      (default http://tango-backend:8002)
#   NGINX_RESOLVER     DNS server for that host (default Docker's 127.0.0.11)

FROM node:22-alpine AS build
WORKDIR /app
RUN corepack enable

COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile

COPY . .
# Optional: pre-fill the workspace prefix key used for artifact links. It ends
# up in public JS, so leaving it empty and entering it in Settings is safer.
ARG VITE_WORKSPACE_PREFIX_KEY=""
ENV VITE_WORKSPACE_PREFIX_KEY=${VITE_WORKSPACE_PREFIX_KEY}
RUN pnpm build

FROM nginx:1.27-alpine
ENV TANGO_BACKEND_URL=http://tango-backend:8002 \
    NGINX_RESOLVER=127.0.0.11
# The official image renders /etc/nginx/templates/*.template with envsubst on
# start, so the backend address is set per deployment, not per build.
COPY nginx/default.conf.template /etc/nginx/templates/default.conf.template
COPY --from=build /app/dist /usr/share/nginx/html

EXPOSE 80
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD wget -q -O /dev/null http://127.0.0.1/healthz || exit 1
