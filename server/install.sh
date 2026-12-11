#!/usr/bin/env bash
# Instala o actualiza Partio en el servidor del taller (Ubuntu o Debian).
# Primera vez:  curl -fsSL https://raw.githubusercontent.com/the-foundator/partio/main/server/install.sh | sudo bash
# Actualizar:   sudo /opt/partio/server/install.sh
set -euo pipefail

DIR=/opt/partio
REPO=https://github.com/the-foundator/partio.git

if [ "$(id -u)" -ne 0 ]; then echo "Ejecuta con sudo."; exit 1; fi

if ! command -v docker >/dev/null 2>&1; then
  echo "== Instalando Docker"
  curl -fsSL https://get.docker.com | sh
fi
if ! command -v git >/dev/null 2>&1; then apt-get update -qq && apt-get install -y -qq git; fi

# Actualizaciones de seguridad automáticas del sistema.
if command -v apt-get >/dev/null 2>&1 && ! dpkg -s unattended-upgrades >/dev/null 2>&1; then
  apt-get install -y -qq unattended-upgrades && dpkg-reconfigure -f noninteractive unattended-upgrades || true
fi

if [ -d "$DIR/.git" ]; then
  echo "== Actualizando el código"
  git -C "$DIR" pull --ff-only
else
  echo "== Descargando Partio en $DIR"
  git clone "$REPO" "$DIR"
fi

cd "$DIR/server"
mkdir -p data backups keys
chown -R 1000:1000 data backups # usuario "node" dentro del contenedor
if [ ! -f .env ]; then
  cp .env.example .env
  chmod 600 .env
  read -r -p "Token del túnel de Cloudflare (Enter para dejarlo para luego): " token < /dev/tty || token=""
  if [ -n "$token" ]; then sed -i "s|^TUNNEL_TOKEN=.*|TUNNEL_TOKEN=$token|" .env; fi
  # Si el 8080 ya lo usa otro servicio de este servidor, busca un puerto libre.
  port=8080
  while ss -ltnH "sport = :$port" | grep -q .; do port=$((port + 1)); done
  sed -i "s|^PARTIO_PORT=.*|PARTIO_PORT=$port|" .env
fi
# Puerto local para comprobar la API (otro si el 8080 ya está ocupado en este servidor).
PARTIO_PORT=$(grep -s "^PARTIO_PORT=" .env | cut -d= -f2 || true)
export PARTIO_PORT=${PARTIO_PORT:-8080}

echo "== Arrancando"
if grep -q "^TUNNEL_TOKEN=." .env; then
  docker compose up -d --build
else
  echo "(sin token del túnel: cloudflared no arranca hasta que lo pongas en .env y vuelvas a ejecutar este script)"
  docker compose up -d --build api offsite
fi
for i in $(seq 1 30); do
  if curl -fsS http://127.0.0.1:${PARTIO_PORT:-8080}/health >/dev/null 2>&1; then
    echo "== Partio funciona: $(curl -fsS http://127.0.0.1:${PARTIO_PORT:-8080}/health)"
    docker compose ps
    exit 0
  fi
  sleep 2
done
echo "La API no responde. Revisa: docker compose -f $DIR/server/compose.yml logs api"
exit 1
