# Kids Health Log. Author: chsanleo@gmail.com
FROM python:3.12-slim
LABEL org.opencontainers.image.authors="chsanleo@gmail.com"

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    DATA_DIR=/data \
    CONFIG_DIR=/config \
    PORT=8080 \
    APP_UID=1000 \
    APP_GID=1000

# The server starts as root only to fix the ownership of /data and /config, then drops to APP_UID:APP_GID
# (see drop_privileges in app/server.py).
RUN mkdir -p /data /config
WORKDIR /srv
COPY app/ /srv/app/

EXPOSE 8080
VOLUME ["/data", "/config"]
HEALTHCHECK --interval=60s --timeout=5s CMD python -c "import urllib.request,os; urllib.request.urlopen('http://127.0.0.1:%s/api/health' % os.environ['PORT'])" || exit 1
CMD ["python", "/srv/app/server.py"]
