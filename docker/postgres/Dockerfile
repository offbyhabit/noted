FROM postgres:18.7-alpine@sha256:160c9d77c84f677c94b26bd4756374f9e5a482a2d225b727776e4d8ad864bf58

# Keep the upstream entrypoint and install the patched Kerberos libraries.
RUN apk add --no-cache su-exec=0.3-r0 krb5-libs=1.22.4-r0 \
    && sed -i 's/exec gosu postgres/exec su-exec postgres/' /usr/local/bin/docker-*.sh \
    && rm /usr/local/bin/gosu
