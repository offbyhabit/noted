# syntax=docker/dockerfile:1
FROM --platform=$BUILDPLATFORM node:24-alpine@sha256:0b019592717d952c939500c73f855a8441f7b6d0b9ad4b4cdcaf086c7de477c4 AS frontend
WORKDIR /source/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run check && npm run build

FROM --platform=$BUILDPLATFORM golang:1.27-alpine@sha256:116c17d8c68fa18fe4d06e6701246279c4640780f2b45d91282fa33b3bc8e3b1 AS go-source
ARG TARGETOS
ARG TARGETARCH
WORKDIR /source
COPY go.mod go.sum ./
RUN go mod download
COPY cmd/ cmd/
COPY internal/ internal/

FROM go-source AS build
COPY webui/embed.go webui/
COPY --from=frontend /source/webui/dist webui/dist/
RUN CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH go build -trimpath -ldflags="-s -w" -o /out/noted ./cmd/noted

FROM --platform=$BUILDPLATFORM alpine:3.24@sha256:f59abe656b692d901e184be3445e084786602108599d2a51d229c0f5a48c71bf AS runtime-layout
RUN addgroup -S -g 10001 noted && adduser -S -D -H -u 10001 -G noted noted

FROM go-source AS migration-build
RUN CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH go build -trimpath -ldflags="-s -w" -o /out/noted-migrate-data ./cmd/noted-migrate-data

FROM scratch AS migration-tool
COPY --from=runtime-layout /etc/passwd /etc/group /etc/
COPY --from=runtime-layout /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/
COPY --from=migration-build /out/noted-migrate-data /usr/local/bin/noted-migrate-data
USER 10001:10001
ENTRYPOINT ["/usr/local/bin/noted-migrate-data"]

FROM scratch AS runtime
COPY --from=runtime-layout /etc/passwd /etc/group /etc/
COPY --from=runtime-layout /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/
COPY --from=build /out/noted /usr/local/bin/noted
USER 10001:10001
ENV PORT=8080
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 CMD ["/usr/local/bin/noted", "ready"]
ENTRYPOINT ["/usr/local/bin/noted"]
