# Tango Production Dockerfile
# Multi-stage build: compile from source, then create minimal runtime image

# ── Stage 1: build from source ──────────────────────────────────────────────
# Pin the builder to the native build platform so the Go compiler runs without
# emulation, then cross-compile to the requested target arch (amd64/arm64).
FROM --platform=$BUILDPLATFORM golang:1.26-bookworm AS builder

ARG BUILD_TIME
ARG COMMIT_HASH
# Provided automatically by buildx for multi-platform builds.
ARG TARGETOS
ARG TARGETARCH

WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download

COPY . .
# The image is API-only: the web UI is the separate Frontend/ service.
# GOGC=50 and -p=2 cap the compiler's peak memory so modest build hosts (small
# per-customer VPSes) don't OOM-kill the build on large packages like the AWS
# SDK — "signal: killed" during `go build` means the host needs more RAM (~4GB+
# recommended) or lower -p. On a RAM-starved host, cross-compile the binary
# externally and skip this stage instead.
# The Go build cache is a BuildKit cache mount, so on a host that keeps its
# BuildKit state (local Docker, a VPS) a rebuild after a source change
# recompiles only the changed packages instead of the whole `-tags cloud` tree
# (~6 min cold on a GitHub runner, longer on a small VPS). Modules stay in the
# `go mod download` layer above, which the gha layer cache already keeps.
# Cache mounts never end up in the image.
RUN --mount=type=cache,target=/root/.cache/go-build \
    GOGC=50 CGO_ENABLED=0 GOOS=${TARGETOS} GOARCH=${TARGETARCH} go build \
    -p 2 \
    -tags cloud \
    -ldflags "-X main.BuildTime=${BUILD_TIME} -X main.CommitHash=${COMMIT_HASH}" \
    -o /tango ./cmd/tango

# Hand the binary to the recon-tool install steps through a cache mount, and
# key those steps on /tools.stamp instead. The binary changes on every commit,
# so if it were a layer input (COPY, or even a bind mount) every push would
# reinstall the whole toolchain. The stamp covers only what decides how tools
# install: the registry and the installer code.
RUN --mount=type=cache,id=tango-installer-${TARGETARCH},target=/handoff,sharing=locked \
    cp /tango /handoff/tango && \
    sha256sum public/presets/registry-metadata-direct-fetch.json \
        $(ls internal/installer/*.go | grep -v _test.go) > /tools.stamp

# ── Stage 2: base folder ────────────────────────────────────────────────────
# `install base` follows the binary's embedded presets, so it reruns every
# commit. It runs in its own stage because doing it in the runtime stage after
# the tools would back up and restore the arsenal, duplicating it in a new layer.
FROM debian:bookworm-slim AS base
RUN apt-get update && \
    apt-get install -y --no-install-recommends ca-certificates git && \
    rm -rf /var/lib/apt/lists/*
COPY --from=builder /tango /usr/local/bin/tango
# The marker stops `install base` treating this as a first-time setup, which
# would install 38 tools here, on every commit. The runtime stage installs the
# full toolchain once, in cached layers.
RUN mkdir -p /root/.tango && touch /root/.tango/initialized && \
    tango install base --preset && \
    rm -rf /root/tango-core/arsenal

# ── Stage 3: runtime ────────────────────────────────────────────────────────
FROM debian:bookworm-slim

# Install essential tools (retry on transient network failures for large packages like chromium)
RUN apt-get update && \
    for i in 1 2 3; do \
        apt-get install -y --no-install-recommends \
            build-essential \
            git \
            curl \
            wget \
            jq \
            ca-certificates \
            python3 \
            python3-pip \
            python3-dev \
            unzip \
            xz-utils \
            libpcap0.8 \
            nmap \
            rsync \
            chromium \
        && break || { echo "Attempt $i failed, retrying..."; apt-get update; }; \
    done && \
    rm -rf /var/lib/apt/lists/* && \
    ln -sf /usr/bin/python3 /usr/bin/python

# Create base directories
RUN mkdir -p /root/tango-core /root/workspaces-tango

WORKDIR /root

# Set up PATH for external binaries before installing them. Includes the
# `arsenal` dir where `tango install binary` places the recon tools: bash
# workflow steps get it prepended by the host runner, but `function`-step
# exec_cmd() (puredns, alterx, massdns in generate-permutations) runs `sh -c`
# with only the process environment, so arsenal must be on PATH here too —
# otherwise those tools are "command not found" (exit 127) and discovery stalls.
ENV PATH="/root/tango-core/arsenal:/root/tango-core/external-binaries:${PATH}"

# Registry entries install Python tools with plain `pip3 install`; let them
# into the system interpreter (PEP 668) since this image is single-purpose.
ENV PIP_BREAK_SYSTEM_PACKAGES=1

# Everything from here to the final COPY of the binary is the recon toolchain,
# cached until the registry, the installer code or this Dockerfile changes.
# The install steps run the binary from the cache mount (see the builder stage),
# so a code-only commit reuses these layers.
ARG TARGETARCH
COPY --from=builder /tools.stamp /tmp/tools.stamp

# Install SAST tools (used for testing). Retry on transient download/hash
# failures — large wheel/binary downloads are prone to truncation when this
# stage runs under QEMU emulation during multi-arch builds (a corrupted wheel
# trips pip's hash verification).
RUN --mount=type=cache,id=tango-installer-${TARGETARCH},target=/handoff,readonly \
    [ -x /handoff/tango ] || { echo "ERROR: installer binary missing from the build cache; rebuild with --no-cache"; exit 1; }; \
    for i in 1 2 3; do \
        /handoff/tango install binary --name trivy --name semgrep --name kingfisher --name bearer && break; \
        echo "Attempt $i failed, clearing pip cache and retrying..."; \
        pip cache purge 2>/dev/null || true; \
        sleep 5; \
        [ "$i" = "3" ] && exit 1; \
    done

# Provide a Go toolchain for the install step. Many registry entries install via
# `go-getter`/`go install` (dalfox, gau, hakrawler, assetfinder, misconfig-mapper,
# unfurl, grpcurl, shortscan, tinja, secondorder, toxicache, ...), and both
# installer paths hard-fail with "go toolchain is not installed"
# (internal/installer/getter.go, go_install.go) — so without Go here, every
# Go-based recon tool silently never installs and the matching workflow steps
# skip. This runtime stage is the TARGET arch (emulated under QEMU on cross-arch
# builds), so fetch the target-arch Go rather than copying the BUILDPLATFORM
# toolchain from the builder. The version is read from the builder's VERSION file
# so it can never drift from the image's Go. Removed again after `--all`.
COPY --from=builder /usr/local/go/VERSION /tmp/go.version
# VERSION holds more than the version: its first line is "go1.x.y", later lines
# carry build metadata ("time ..."), which would break the download URL.
RUN GOVER="$(head -n1 /tmp/go.version)" && \
    curl -fsSL "https://go.dev/dl/${GOVER}.linux-${TARGETARCH}.tar.gz" \
        | tar -C /usr/local -xz && \
    rm -f /tmp/go.version \
    || echo "WARNING: Go toolchain fetch failed; Go-based recon tools will be skipped"
ENV PATH="/usr/local/go/bin:${PATH}"

# Install the recon toolchain the CTEM workflows call (subfinder, dnsx, httpx,
# naabu, nuclei, katana, ...) plus wordlists/resolvers, so scans work out of the
# box. Best-effort: some registry entries are broken upstream, and `--all` exits
# non-zero if any one fails. Workflows tolerate missing tools, so a partial
# toolchain must not fail the build. --install-optional pulls in the Go-based
# tools above (dalfox, gau, ...), which are tagged optional in the registry.
# Every entry installs in parallel, so cap each `go install` at one compile job
# and a tighter GC target to keep the concurrent builds from OOMing the host.
RUN --mount=type=cache,id=tango-installer-${TARGETARCH},target=/handoff,readonly \
    [ -x /handoff/tango ] || { echo "ERROR: installer binary missing from the build cache; rebuild with --no-cache"; exit 1; }; \
    GOFLAGS=-p=1 GOGC=50 /handoff/tango install binary --all --install-optional || \
        echo "WARNING: some recon binaries failed to install (see above)"

# Reclaim the Go toolchain and caches — only needed to build the tools above.
# Also drop the sample base folder the installer created; the real one comes
# from the base stage below, and only the arsenal is kept from here.
RUN rm -rf /usr/local/go /root/go /root/.cache/go-build && \
    find /root/tango-core -mindepth 1 -maxdepth 1 ! -name arsenal -exec rm -rf {} +

# massdns backs puredns (permutation resolution in the ctem DNS probe). The
# registry entry builds it into the arsenal during `--all`; this is a fallback
# so a failed registry build does not leave puredns exiting 127 and permutation
# discovery silently producing nothing.
RUN [ -x /root/tango-core/arsenal/massdns ] || { \
        rm -rf /tmp/massdns && \
        git clone --depth=1 https://github.com/blechschmidt/massdns.git /tmp/massdns && \
        make -C /tmp/massdns && \
        cp /tmp/massdns/bin/massdns /root/tango-core/arsenal/massdns && \
        rm -rf /tmp/massdns; \
    } || echo "WARNING: massdns build failed; puredns permutation resolution disabled"

# ── Per-commit layers: keep these last so they never invalidate the tools ──
COPY --from=builder /tango /usr/local/bin/tango
# Merges over the arsenal rather than replacing it.
COPY --from=base /root/tango-core/ /root/tango-core/
COPY --from=base /root/.tango/ /root/.tango/

# Bake the CTEM workflow collection and data files straight from the vendored
# platform/ sources. Without this the image ships only the embedded example
# workflows, so autopilot scans (which run the `ctem` flow) 404 with "workflow
# not found" on every fresh instance. This also removes the build's dependency
# on the private tango-workflow / tango-data repos (install workflow/data
# --preset clone those and fail without credentials). The server re-indexes the
# workflows directory from the filesystem on startup, so no build-time DB is
# needed. Resolvers and DNS/content wordlists land under data/ for dnsx/puredns.
# Scan profiles land under profiles/ so the --profile loader (used by BOTH the
# CLI and the server/API) can resolve "full" and the others; without them every
# scan 400s with "profile not found: full".
COPY platform/tango-workflow/ /root/tango-core/workflows/
COPY platform/tango-data/ /root/tango-core/data/
COPY platform/tango-profiles/ /root/tango-core/profiles/

# Persistent per-instance state (SQLite DB, snapshots) lives here, outside
# /root/tango-core, so upgrading the image updates workflows and tools while
# a customer's data survives.
RUN mkdir -p /data

# Expose default server port
EXPOSE 8002

HEALTHCHECK --interval=30s --timeout=10s --start-period=30s --retries=3 \
    CMD curl -fsS http://localhost:8002/health || exit 1

# Default entrypoint - exposes tango CLI only
ENTRYPOINT ["tango"]

# Default command shows help (user can override with run/server/etc.)
CMD ["--help"]
