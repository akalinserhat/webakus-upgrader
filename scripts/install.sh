#!/usr/bin/env bash
# ==============================================================================
# Webakus.Upgrader Tek Dosya Kurulum Sihirbazı (Linux / macOS)
# Repo klonlamaz ve sunucuda derleme yapmaz!
# Hazır GHCR imajını (ghcr.io/akalinserhat/webakus-upgrader) indirir,
# yapılandırmayı oluşturur ve Webakus ekosisteminin son release sürümlerini
# internetten otomatik çekip çalışır duruma getirir.
# ==============================================================================

set -euo pipefail

UPGRADER_IMAGE="${UPGRADER_IMAGE:-ghcr.io/akalinserhat/webakus-upgrader:latest}"

echo "============================================================"
echo "  Webakus.Upgrader - Otomatik Kurulum Sihirbazı (Linux/macOS)"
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
DEFAULT_INSTALL_DIR="$(pwd)/webakus-stack"
read -rp "Kurulum Ana Klasörü [${DEFAULT_INSTALL_DIR}]: " HOST_BASE_DOCKER_DIR
HOST_BASE_DOCKER_DIR="${HOST_BASE_DOCKER_DIR:-${DEFAULT_INSTALL_DIR}}"
mkdir -p "${HOST_BASE_DOCKER_DIR}"
HOST_BASE_DOCKER_DIR="$(cd "${HOST_BASE_DOCKER_DIR}" && pwd)"

read -rp "GitHub Kullanıcı Adı [akalinserhat]: " GHCR_USERNAME
GHCR_USERNAME="${GHCR_USERNAME:-akalinserhat}"

read -rsp "GitHub Personal Access Token (read:packages + repo/contents): " GITHUB_TOKEN
echo ""
if [[ -z "${GITHUB_TOKEN}" ]]; then
  echo "[HATA] Özel release ve GHCR imajlarını indirebilmek için GitHub Token gereklidir." >&2
  exit 1
fi

read -rp "PostgreSQL Konteyner Adı [postgres_webakus]: " POSTGRES_CONTAINER_NAME
POSTGRES_CONTAINER_NAME="${POSTGRES_CONTAINER_NAME:-postgres_webakus}"

read -rp "PostgreSQL Veritabanı Adı [webakus]: " POSTGRES_DB
POSTGRES_DB="${POSTGRES_DB:-webakus}"

read -rp "PostgreSQL Kullanıcı Adı [webakus]: " POSTGRES_USER
POSTGRES_USER="${POSTGRES_USER:-webakus}"

while true; do
  read -rsp "Yeni PostgreSQL parolası belirleyin: " POSTGRES_PASSWORD
  echo ""
  if [[ -z "${POSTGRES_PASSWORD}" ]]; then
    echo "[UYARI] PostgreSQL parolası boş bırakılamaz. Lütfen tekrar deneyin."
    continue
  fi
  read -rsp "Yeni PostgreSQL parolasını tekrar girin (doğrulama): " POSTGRES_PASSWORD_CONFIRM
  echo ""
  if [[ "${POSTGRES_PASSWORD}" != "${POSTGRES_PASSWORD_CONFIRM}" ]]; then
    echo "[UYARI] Girilen parolalar eşleşmiyor. Lütfen tekrar deneyin."
    continue
  fi
  break
done

echo ""
while true; do
  read -rp "İlk Admin Kullanıcı E-posta Adresi: " INITIAL_ADMIN_EMAIL
  if [[ -z "${INITIAL_ADMIN_EMAIL}" || "${INITIAL_ADMIN_EMAIL}" != *@* ]]; then
    echo "[UYARI] Geçerli bir e-posta adresi girmelisiniz. Lütfen tekrar deneyin."
    continue
  fi
  break
done

while true; do
  read -rsp "İlk Admin Kullanıcı Şifresi belirleyin: " INITIAL_ADMIN_PASSWORD
  echo ""
  if [[ -z "${INITIAL_ADMIN_PASSWORD}" ]]; then
    echo "[UYARI] Admin şifresi boş bırakılamaz. Lütfen tekrar deneyin."
    continue
  fi
  read -rsp "İlk Admin Kullanıcı Şifresini tekrar girin (doğrulama): " INITIAL_ADMIN_PASSWORD_CONFIRM
  echo ""
  if [[ "${INITIAL_ADMIN_PASSWORD}" != "${INITIAL_ADMIN_PASSWORD_CONFIRM}" ]]; then
    echo "[UYARI] Girilen admin şifreleri eşleşmiyor. Lütfen tekrar deneyin."
    continue
  fi
  break
done

# 3. Kriptografik olarak güvenli UPDATER_SECRET üret
if command -v openssl >/dev/null 2>&1; then
  UPDATER_SECRET="$(openssl rand -hex 32)"
else
  UPDATER_SECRET="$(LC_ALL=C tr -dc 'a-f0-9' </dev/urandom | head -c 64)"
fi

# Docker socket grup ID'si
DOCKER_GID="0"
if [[ -S /var/run/docker.sock ]]; then
  if stat -c '%g' /var/run/docker.sock >/dev/null 2>&1; then
    DOCKER_GID="$(stat -c '%g' /var/run/docker.sock)"
  elif stat -f '%g' /var/run/docker.sock >/dev/null 2>&1; then
    DOCKER_GID="$(stat -f '%g' /var/run/docker.sock)"
  fi
fi

# 4. GHCR girişi yap
echo ""
echo "[ADIM] GitHub Container Registry (ghcr.io) oturumu açılıyor..."
printf '%s\n' "${GITHUB_TOKEN}" | docker login ghcr.io --username "${GHCR_USERNAME}" --password-stdin

# 5. Upgrader dizini, .env ve docker-compose.yml dosyalarını oluştur
UPGRADER_DIR="${HOST_BASE_DOCKER_DIR}/upgrader"
mkdir -p "${UPGRADER_DIR}" "${HOST_BASE_DOCKER_DIR}/webakus" "${HOST_BASE_DOCKER_DIR}/backups/postgres"
chmod 777 "${HOST_BASE_DOCKER_DIR}/webakus" "${HOST_BASE_DOCKER_DIR}/backups/postgres"
ENV_FILE="${UPGRADER_DIR}/.env"
COMPOSE_FILE="${UPGRADER_DIR}/docker-compose.yml"

cat > "${ENV_FILE}" <<EOF
NODE_ENV=production
DEPLOYMENT_MODE=image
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
RUNTIME_MODULES_DIR=/runtime-modules
WEBAKUS_ENV_FILE=.env
WEBAKUS_COMPOSE_FILE=docker-compose.yml
WEBAKUS_DOCKER_NETWORK=webakus_network

WEBAKUS_REPO_URL=https://github.com/akalinserhat/webakus.git
GITHUB_TOKEN=${GITHUB_TOKEN}
GHCR_USERNAME=${GHCR_USERNAME}
DEFAULT_GIT_REF=main

POSTGRES_CONTAINER_NAME=${POSTGRES_CONTAINER_NAME}
POSTGRES_HOST=${POSTGRES_CONTAINER_NAME}
POSTGRES_PORT=5432
POSTGRES_DB=${POSTGRES_DB}
POSTGRES_USER=${POSTGRES_USER}
POSTGRES_PASSWORD=${POSTGRES_PASSWORD}

INITIAL_ADMIN_EMAIL=${INITIAL_ADMIN_EMAIL}
INITIAL_ADMIN_PASSWORD=${INITIAL_ADMIN_PASSWORD}

COMMAND_TIMEOUT_MS=600000
HEALTHCHECK_TIMEOUT_MS=120000
HEALTHCHECK_INTERVAL_MS=5000
WEBAKUS_HEALTHCHECK_URL=
EOF

chmod 600 "${ENV_FILE}"

cat > "${COMPOSE_FILE}" <<EOF
services:
  webakus-upgrader:
    image: ${UPGRADER_IMAGE}
    container_name: webakus_upgrader
    restart: unless-stopped
    env_file:
      - .env
    ports:
      - "\${PORT:-4090}:4090"
    group_add:
      - "\${DOCKER_GID:-0}"
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock
      - "\${HOST_BASE_DOCKER_DIR}:\${BASE_DOCKER_DIR:-/workspace}"
      - upgrader_state:/app/data
      - webakus_ui_runtime_modules:/runtime-modules/ui
      - webakus_adminui_runtime_modules:/runtime-modules/adminui
    networks:
      - webakus_network

volumes:
  upgrader_state:
  webakus_ui_runtime_modules:
    name: webakus_ui_runtime_modules
  webakus_adminui_runtime_modules:
    name: webakus_adminui_runtime_modules

networks:
  webakus_network:
    name: "\${WEBAKUS_DOCKER_NETWORK:-webakus_network}"
    driver: bridge
EOF

echo ""
echo "[OK] Yapılandırma hazırlandı: ${UPGRADER_DIR}"
echo "[BİLGİ] Webakus.AdminUI entegrasyonu için üretilen X-Deploy-Token:"
echo "        ${UPDATER_SECRET}"
echo ""

# 6. Hazır Upgrader imajını indir ve başlat
echo "[ADIM] Webakus.Upgrader hazır imajı indiriliyor ve başlatılıyor..."
cd "${UPGRADER_DIR}"
docker compose pull
docker compose up -d

echo ""
echo "[ADIM] Webakus ekosistemi son release sürümleriyle otomatik kuruluyor..."
docker compose exec webakus-upgrader node dist/interfaces/cli/index.js setup

echo ""
echo "============================================================"
echo "  Kurulum tamamlandı!"
echo "  - Upgrader API : http://localhost:4090/health"
echo "  - Webakus UI   : http://localhost:3000"
echo "  - AdminUI      : http://localhost:3002"
echo "  - Webakus API  : http://localhost:5005"
echo "============================================================"
