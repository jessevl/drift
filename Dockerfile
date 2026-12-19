# Drift — Single Container Build
# Based on planneer@a73f6b2:Dockerfile
#
# Builds the frontend (Vite/React) and backend (Go/PocketBase) into one image.
# The Go binary serves frontend/dist with an SPA fallback.
#
# Build: docker build -t drift .
# Run:   docker run -p 8090:8090 -v drift-data:/app/pb_data drift

# ============================================================
# Stage 1: Build Frontend
# ============================================================
FROM node:22.23.3-alpine AS frontend-builder
WORKDIR /build

COPY frontend/package.json frontend/package-lock.json frontend/.npmrc ./
# Retry on transient npm registry network errors
RUN for i in 1 2 3; do \
      npm ci && exit 0; \
      echo "npm ci failed (attempt $i/3)"; \
      [ "$i" = 3 ] && exit 1; \
      sleep 5; \
    done

COPY frontend/ .
ENV NODE_OPTIONS="--max-old-space-size=4096"
# The release's version and notes (base64 of feat/fix commit subjects) are built into the app for What's new.
ARG VERSION=dev
ARG WHATS_NEW=""
ENV VITE_APP_VERSION=$VERSION VITE_WHATS_NEW=$WHATS_NEW
# The build also writes .br and .gz copies of the scripts and WebAssembly (src/build/precompress.ts; about a minute
# for brotli's best setting on the office editor's engines); dist/ is copied whole below, so the copies ship with it.
RUN npm run build

# ============================================================
# Stage 2: Build Backend
# ============================================================
FROM golang:1.27.5-alpine AS backend-builder
ARG TARGETARCH
WORKDIR /build

# The Go kit from the Frameer submodule, where backend/go.mod's replace points (../frontend/frameer/go); it must be
# there before go mod download.
COPY frontend/frameer/go /frontend/frameer/go
COPY backend/go.mod backend/go.sum ./
# Retry on transient proxy.golang.org network errors
RUN for i in 1 2 3; do \
      go mod download && exit 0; \
      echo "go mod download failed (attempt $i/3)"; \
      [ "$i" = 3 ] && exit 1; \
      sleep 5; \
    done

COPY backend/ .

# Declared here, not at the top of the stage: a new VERSION then rebuilds only the binary, not the module download.
ARG VERSION=dev
# Statically linked binary: no CGO anywhere in the dependency tree
RUN CGO_ENABLED=0 GOOS=linux GOARCH=${TARGETARCH} go build \
    -ldflags="-s -w -X main.Version=${VERSION}" \
    -o drift ./cmd/drift

# ============================================================
# Stage 3: Production Runtime
# ============================================================
FROM alpine:3.24.3

ARG DRIFT_UID=10001
ARG DRIFT_GID=10001

# Thumbnails and previews run in Go (WebAssembly decoders on wazero), so the image needs no media tools.
RUN apk add --no-cache ca-certificates tzdata su-exec

WORKDIR /app

COPY --from=backend-builder /build/drift /app/drift
COPY scripts/container-entrypoint.sh /app/entrypoint.sh
COPY --from=frontend-builder /build/dist /app/frontend/dist

RUN addgroup -S -g ${DRIFT_GID} drift && \
    adduser -S -D -H -u ${DRIFT_UID} -G drift drift

RUN mkdir -p /app/pb_data/storage && \
    chown -R ${DRIFT_UID}:${DRIFT_GID} /app/pb_data /app/entrypoint.sh && \
    chmod +x /app/entrypoint.sh && \
    chmod -R 700 /app/pb_data

ENV DRIFT_FRONTEND_DIR=/app/frontend/dist

VOLUME /app/pb_data
EXPOSE 8090

HEALTHCHECK --interval=30s --timeout=10s --start-period=10s --retries=3 \
    CMD wget -q --spider http://localhost:8090/api/health || exit 1

ENTRYPOINT ["/app/entrypoint.sh"]
CMD ["serve", "--http=0.0.0.0:8090"]
