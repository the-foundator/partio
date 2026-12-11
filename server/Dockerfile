# Servidor de Partio: Node + SQLite (node:sqlite, sin dependencias externas).
# Se construye desde la raíz del repositorio: docker compose -f server/compose.yml build
FROM node:24-alpine
ENV TZ=Europe/Madrid \
    NODE_ENV=production \
    PORT=8080 \
    DB_PATH=/data/partio.db \
    BACKUP_DIR=/backups
WORKDIR /app
COPY backend/Code.gs backend/Code.gs
COPY server/*.js server/
COPY app/ app/
# Versión nueva de la caché en cada construcción, para que las tablets descarguen la app actualizada.
RUN sed -i "s/const VERSION = '[^']*'/const VERSION = 'partio-$(date +%Y%m%d%H%M%S)'/" app/sw.js && rm -f app/config.js
RUN mkdir -p /data /backups && chown node:node /data /backups
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD wget -qO- http://127.0.0.1:8080/health || exit 1
CMD ["node", "--disable-warning=ExperimentalWarning", "server/server.js"]
