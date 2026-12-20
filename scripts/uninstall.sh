#!/usr/bin/env bash
# ==============================================================================
# Webakus.Upgrader Kaldırma Sihirbazı (Linux / macOS)
# Webakus servislerini (API, UI, AdminUI, isteğe bağlı PostgreSQL verileri) ve
# isteğe bağlı olarak Webakus.Upgrader ile kurulum klasörünü sistemden kaldırır.
# ==============================================================================

set -euo pipefail

echo "============================================================"
echo "  Webakus.Upgrader - Sistem Kaldırma Sihirbazı (Linux/macOS)"
echo "============================================================"
echo ""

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

# 1. Webakus.Upgrader çalışıyorsa onun üzerinden temiz uninstall çalıştır; eski sürümse doğrudan temizle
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

# 2. İstenirse Upgrader konteynerini, ağını ve kurulum klasörünü de kaldır
if [[ "${REMOVE_UPGRADER_ANS}" =~ ^[eEyY]$ ]]; then
  echo "[ADIM] Webakus.Upgrader konteyneri ve ağ kaynakları kaldırılıyor..."
  docker rm -f webakus_upgrader 2>/dev/null || true
  docker network rm webakus_network 2>/dev/null || true
  docker volume rm upgrader_upgrader_state 2>/dev/null || true

  DEFAULT_INSTALL_DIR="${HOME}/webakus-install"
  read -rp "Silinecek kurulum klasörü [${DEFAULT_INSTALL_DIR}] (boş bırakılırsa klasör korunur): " TARGET_DIR
  TARGET_DIR="${TARGET_DIR:-${DEFAULT_INSTALL_DIR}}"
  if [[ -n "${TARGET_DIR}" && -d "${TARGET_DIR}" && "${TARGET_DIR}" != "/" && "${TARGET_DIR}" != "${HOME}" ]]; then
    cd "${HOME}"
    sudo rm -rf "${TARGET_DIR}" 2>/dev/null || rm -rf "${TARGET_DIR}"
    echo "[OK] Klasör silindi: ${TARGET_DIR}"
  fi
fi

echo ""
echo "============================================================"
echo "  Webakus kaldırma işlemi tamamlandı."
echo "============================================================"
