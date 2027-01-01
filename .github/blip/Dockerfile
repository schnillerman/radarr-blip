# The linuxserver image of one release with a rebuilt web UI, see README.md.
ARG TAG
FROM lscr.io/linuxserver/radarr:${TAG}

LABEL org.opencontainers.image.source="https://github.com/schnillerman/radarr-blip"

# Fails if a later base image moves the UI folder.
RUN test -f /app/radarr/bin/UI/index.html && rm -rf /app/radarr/bin/UI
COPY ui/ /app/radarr/bin/UI/
