#!/usr/bin/env bash
# ==============================================================================
# Webakus.Upgrader İlk Kurulum Scripti (Linux / macOS)
# Docker kontrolü yapar, interaktif olarak yapılandırmayı toplar, güvenli
# UPDATER_SECRET üretir, .env dosyasını yazar ve ilk kurulumu başlatır.
# ==============================================================================

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
ENV_FILE="${PROJECT_DIR}/.env"

echo "============================================================"
echo "  Webakus.Upgrader - İlk Kurulum Sihirbazı (Linux / macOS)"
echo "============================================================"
echo ""

# 1. Docker ve Docker Compose kontrolü
if ! command -v docker >/dev/null 2>&1; then
  echo "[HATA] Docker kurulu değil. Lütfen önce Docker Engine veya Docker Desktop kurun." >&2
  exit 1
fi

if ! docker info >/dev/null 2>&1; then
  echo "[HATA] Docker servisi çalışmıyor. Lütfen Docker daemon'ı başlatın." >&2
  exit 1
fi

if ! docker compose version >/dev/null 2>&1; then
  echo "[HATA] Docker Compose v2 ('docker compose') bulunamadı." >&2
  exit 1
fi

echo "[OK] Docker ve Docker Compose çalışır durumda."
echo ""

# 2. Kullanıcıdan zorunlu bilgileri al
read -rp "Webakus GitHub Repo URL [https://github.com/your-org/webakus.git]: " WEBAKUS_REPO_URL
WEBAKUS_REPO_URL="${WEBAKUS_REPO_URL:-https://github.com/your-org/webakus.git}"

read -rsp "GitHub Personal Access Token (opsiyonel, özel repo için): " GITHUB_TOKEN
echo ""

DEFAULT_INSTALL_DIR="${PROJECT_DIR}/workspace"
read -rp "Kurulum Ana Klasörü [${DEFAULT_INSTALL_DIR}]: " HOST_BASE_DOCKER_DIR
HOST_BASE_DOCKER_DIR="${HOST_BASE_DOCKER_DIR:-${DEFAULT_INSTALL_DIR}}"
mkdir -p "${HOST_BASE_DOCKER_DIR}"

read -rp "Başlangıç Git Dalı / Etiketi [main]: " DEFAULT_GIT_REF
DEFAULT_GIT_REF="${DEFAULT_GIT_REF:-main}"

read -rp "PostgreSQL Konteyner Adı [postgres_webakus]: " POSTGRES_CONTAINER_NAME
POSTGRES_CONTAINER_NAME="${POSTGRES_CONTAINER_NAME:-postgres_webakus}"

read -rp "PostgreSQL Veritabanı Adı [webakus]: " POSTGRES_DB
POSTGRES_DB="${POSTGRES_DB:-webakus}"

read -rp "PostgreSQL Kullanıcı Adı [webakus]: " POSTGRES_USER
POSTGRES_USER="${POSTGRES_USER:-webakus}"

read -rsp "PostgreSQL Parolası: " POSTGRES_PASSWORD
echo ""
if [[ -z "${POSTGRES_PASSWORD}" ]]; then
  echo "[HATA] PostgreSQL parolası boş bırakılamaz." >&2
  exit 1
fi

# 3. Kriptografik olarak güvenli UPDATER_SECRET üret
if command -v openssl >/dev/null 2>&1; then
  UPDATER_SECRET="$(openssl rand -hex 32)"
else
  UPDATER_SECRET="$(LC_ALL=C tr -dc 'a-f0-9' </dev/urandom | head -c 64)"
fi

# Docker socket grup ID'si (Linux'ta non-root konteyner erişimi için)
DOCKER_GID="0"
if [[ -S /var/run/docker.sock ]]; then
  if stat -c '%g' /var/run/docker.sock >/dev/null 2>&1; then
    DOCKER_GID="$(stat -c '%g' /var/run/docker.sock)"
  elif stat -f '%g' /var/run/docker.sock >/dev/null 2>&1; then
    DOCKER_GID="$(stat -f '%g' /var/run/docker.sock)"
  fi
fi

# 4. .env dosyasını oluştur
cat > "${ENV_FILE}" <<EOF
NODE_ENV=production
PORT=4090
HOST=0.0.0.0
LOG_LEVEL=info
UPDATER_SECRET=${UPDATER_SECRET}
RATE_LIMIT_WINDOW_MS=60000
RATE_LIMIT_MAX_REQUESTS=60

HOST_BASE_DOCKER_DIR=${HOST_BASE_DOCKER_DIR}
DOCKER_GID=${DOCKER_GID}
BASE_DOCKER_DIR=/workspace
WEBAKUS_DIR=/workspace/webakus
POSTGRES_BACKUP_DIR=/workspace/backups/postgres
STATE_DIR=/app/data
WEBAKUS_ENV_FILE=.env
WEBAKUS_COMPOSE_FILE=docker-compose.yml

WEBAKUS_REPO_URL=${WEBAKUS_REPO_URL}
GITHUB_TOKEN=${GITHUB_TOKEN}
DEFAULT_GIT_REF=${DEFAULT_GIT_REF}

POSTGRES_CONTAINER_NAME=${POSTGRES_CONTAINER_NAME}
POSTGRES_HOST=${POSTGRES_CONTAINER_NAME}
POSTGRES_PORT=5432
POSTGRES_DB=${POSTGRES_DB}
POSTGRES_USER=${POSTGRES_USER}
POSTGRES_PASSWORD=${POSTGRES_PASSWORD}

COMMAND_TIMEOUT_MS=600000
HEALTHCHECK_TIMEOUT_MS=120000
HEALTHCHECK_INTERVAL_MS=5000
WEBAKUS_HEALTHCHECK_URL=
EOF

chmod 600 "${ENV_FILE}"
echo ""
echo "[OK] .env dosyası oluşturuldu: ${ENV_FILE}"
echo "[BİLGİ] Webakus.AdminUI entegrasyonu için üretilen X-Deploy-Token:"
echo "        ${UPDATER_SECRET}"
echo ""

# 5. Webakus.Upgrader konteynerini başlat ve ilk kurulumu çalıştır
echo "[ADIM] Webakus.Upgrader Docker servisi derleniyor ve başlatılıyor..."
cd "${PROJECT_DIR}"
docker compose up -d --build

echo ""
echo "[ADIM] İlk kurulum (CLI setup) akışı canlı olarak çalıştırılıyor..."
docker compose exec webakus-upgrader node dist/interfaces/cli/index.js setup --ref "${DEFAULT_GIT_REF}"

echo ""
echo "============================================================"
echo "  Kurulum tamamlandı! Upgrader API: http://localhost:4090"
echo "============================================================"
