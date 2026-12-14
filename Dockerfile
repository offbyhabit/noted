# syntax=docker/dockerfile:1
FROM --platform=$BUILDPLATFORM node:24-alpine AS frontend
WORKDIR /source/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run check && npm run build

FROM --platform=$BUILDPLATFORM golang:1.27-alpine AS build
ARG TARGETOS
ARG TARGETARCH
WORKDIR /source
COPY go.mod go.sum ./
RUN go mod download
COPY cmd/ cmd/
COPY internal/ internal/
COPY webui/embed.go webui/
COPY --from=frontend /source/webui/dist webui/dist/
RUN CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH go build -trimpath -ldflags="-s -w" -o /out/noted ./cmd/noted

FROM --platform=$BUILDPLATFORM alpine:3.24 AS runtime-layout
RUN addgroup -S -g 10001 noted && adduser -S -D -H -u 10001 -G noted noted \
    && mkdir /data && chown 10001:10001 /data && chmod 0700 /data
FROM alpine:3.24
COPY --from=runtime-layout /etc/passwd /etc/group /etc/
COPY --from=runtime-layout --chown=10001:10001 --chmod=0700 /data /data
COPY --from=build /out/noted /usr/local/bin/noted
USER 10001:10001
ENV DATA_DIR=/data PORT=8080
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 CMD wget -q -O /dev/null http://127.0.0.1:${PORT}/readyz || exit 1
ENTRYPOINT ["/usr/local/bin/noted"]
