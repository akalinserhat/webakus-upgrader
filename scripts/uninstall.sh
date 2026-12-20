#!/usr/bin/env bash
# ==============================================================================
# Webakus.Upgrader Kaldırma Sihirbazı (Linux / macOS)
# Kaldırma işlemine geçmeden önce Webakus.Api (/api/Auth/admin-giris) üzerinden
# SuperAdmin kimlik doğrulaması yapar; doğrulama ve onay sonrası servisleri kaldırır.
# ==============================================================================

set -euo pipefail

WEBAKUS_API_URL="${WEBAKUS_API_URL:-http://127.0.0.1:5005}"
FORCE_OFFLINE=0
if [[ "${1:-}" == "--force-offline" ]]; then
  FORCE_OFFLINE=1
fi

echo "============================================================"
echo "  Webakus.Upgrader - Sistem Kaldırma Sihirbazı (Linux/macOS)"
echo "============================================================"
echo ""

# 1. SuperAdmin Kimlik Doğrulaması
if [[ "${FORCE_OFFLINE}" -eq 0 ]]; then
  echo "[GÜVENLİK] Kaldırma işlemine devam etmek için Admin girişi gereklidir."
  read -rp "Admin E-posta: " ADMIN_EMAIL
  read -rsp "Admin Şifre: " ADMIN_PASSWORD
  echo ""

  if [[ -z "${ADMIN_EMAIL}" || -z "${ADMIN_PASSWORD}" ]]; then
    echo "[HATA] E-posta ve şifre boş bırakılamaz. İşlem iptal edildi." >&2
    exit 1
  fi

  echo "[ADIM] Yönetici kimliği doğrulanıyor (${WEBAKUS_API_URL}/api/Auth/admin-giris)..."
  JSON_PAYLOAD="$(printf '{"email":"%s","sifre":"%s"}' \
    "$(printf '%s' "${ADMIN_EMAIL}" | sed 's/\\/\\\\/g; s/"/\\"/g')" \
    "$(printf '%s' "${ADMIN_PASSWORD}" | sed 's/\\/\\\\/g; s/"/\\"/g')")"

  HTTP_STATUS="$(curl -sS -o /tmp/webakus_uninstall_auth.json -w '%{http_code}' \
    -X POST "${WEBAKUS_API_URL}/api/Auth/admin-giris" \
    -H "Content-Type: application/json" \
    -d "${JSON_PAYLOAD}" || echo "000")"

  rm -f /tmp/webakus_uninstall_auth.json

  if [[ "${HTTP_STATUS}" == "000" ]]; then
    echo "[HATA] Webakus.Api (${WEBAKUS_API_URL}) erişilemiyor. API kapalıysa '--force-offline' ile çalıştırabilirsiniz." >&2
    exit 1
  fi

  if [[ "${HTTP_STATUS}" != "200" ]]; then
    echo "[HATA] Admin kimlik doğrulaması başarısız oldu (HTTP ${HTTP_STATUS}). Kaldırma işlemi iptal edildi." >&2
    exit 1
  fi

  echo "[OK] Yönetici kimliği doğrulandı."
  echo ""
fi

# 2. Onay Soruları
read -rp "Webakus servislerini kaldırmak istediğinize emin misiniz? [e/H]: " CONFIRM_UNINSTALL
if [[ ! "${CONFIRM_UNINSTALL}" =~ ^[eEyY]$ ]]; then
  echo "İşlem iptal edildi."
  exit 0
fi

read -rp "PostgreSQL veritabanı verileri (volume) de SİLİNSİN Mİ? (GERİ ALINAMAZ) [e/H]: " PURGE_DATA_ANS
PURGE_FLAG=""
if [[ "${PURGE_DATA_ANS}" =~ ^[eEyY]$ ]]; then
  PURGE_FLAG="--purge-data"
fi

read -rp "Webakus.Upgrader konteyneri ve kurulum klasörü de tamamen kaldırılsın mı? [e/H]: " REMOVE_UPGRADER_ANS

echo ""

# 3. Webakus.Upgrader çalışıyorsa onun üzerinden temiz uninstall çalıştır; eski sürümse doğrudan temizle
UNINSTALL_OK=0
if docker ps --format '{{.Names}}' | grep -qx 'webakus_upgrader'; then
  echo "[ADIM] Webakus.Upgrader üzerinden Webakus servisleri kaldırılıyor..."
  if [[ -n "${PURGE_FLAG}" ]]; then
    docker exec webakus_upgrader node dist/interfaces/cli/index.js uninstall --purge-data --remove-files && UNINSTALL_OK=1 || true
  else
    docker exec webakus_upgrader node dist/interfaces/cli/index.js uninstall --remove-files && UNINSTALL_OK=1 || true
  fi
fi

if [[ "${UNINSTALL_OK}" -eq 0 ]]; then
  echo "[BİLGİ] Webakus konteynerleri doğrudan Docker üzerinden temizleniyor..."
  docker rm -f webakus_api webakus_ui webakus_adminui 2>/dev/null || true
  if [[ -n "${PURGE_FLAG}" ]]; then
    docker rm -f postgres_webakus 2>/dev/null || true
    docker volume rm webakus_postgres_webakus_data 2>/dev/null || true
  fi
fi

# 4. İstenirse Upgrader konteynerini, ağını ve kurulum klasörünü de kaldır
if [[ "${REMOVE_UPGRADER_ANS}" =~ ^[eEyY]$ ]]; then
  echo "[ADIM] Webakus.Upgrader konteyneri ve ağ kaynakları kaldırılıyor..."
  docker rm -f webakus_upgrader 2>/dev/null || true
  docker network rm webakus_network 2>/dev/null || true
  docker volume rm upgrader_upgrader_state 2>/dev/null || true

  DEFAULT_INSTALL_DIR="${HOME}/webakus-install"
  read -rp "Kurulum klasörü silinsin mi? (${DEFAULT_INSTALL_DIR}) [e/H]: " REMOVE_DIR_ANS
  if [[ "${REMOVE_DIR_ANS}" =~ ^[eEyY]$ ]]; then
    TARGET_DIR="${DEFAULT_INSTALL_DIR}"
    if [[ ! -d "${TARGET_DIR}" ]]; then
      read -rp "Kurulum klasörü varsayılan yolda bulunamadı; silinecek klasör yolunu girin: " TARGET_DIR
    fi
    if [[ -n "${TARGET_DIR}" && -d "${TARGET_DIR}" && "${TARGET_DIR}" != "/" && "${TARGET_DIR}" != "${HOME}" ]]; then
      cd "${HOME}"
      sudo rm -rf "${TARGET_DIR}" 2>/dev/null || rm -rf "${TARGET_DIR}"
      echo "[OK] Kurulum klasörü silindi: ${TARGET_DIR}"
    else
      echo "[UYARI] Geçerli bir kurulum klasörü bulunamadı, klasör silinmedi."
    fi
  fi
fi

echo ""
echo "============================================================"
echo "  Webakus kaldırma işlemi tamamlandı."
echo "============================================================"
