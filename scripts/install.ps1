<#
.SYNOPSIS
    Webakus.Upgrader Tek Dosya Kurulum Sihirbazı (Windows PowerShell)
.DESCRIPTION
    Repo klonlamaz ve yerel derleme yapmaz! Hazır GHCR imajını indirir,
    yapılandırmayı oluşturur ve Webakus ekosisteminin son release sürümlerini
    internetten otomatik çekip çalışır duruma getirir.
#>

$ErrorActionPreference = "Stop"

$UpgraderImage = if ($env:UPGRADER_IMAGE) { $env:UPGRADER_IMAGE } else { "ghcr.io/akalinserhat/webakus-upgrader:latest" }

Write-Host "============================================================" -ForegroundColor Cyan
Write-Host "  Webakus.Upgrader - Otomatik Kurulum Sihirbazı (Windows)" -ForegroundColor Cyan
Write-Host "============================================================" -ForegroundColor Cyan
Write-Host ""

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    Write-Error "Docker kurulu değil. Lütfen önce Docker Desktop'ı kurun."
    exit 1
}

try { docker info | Out-Null } catch {
    Write-Error "Docker Desktop çalışmıyor. Lütfen Docker Desktop'ı başlatıp tekrar deneyin."
    exit 1
}

try { docker compose version | Out-Null } catch {
    Write-Error "Docker Compose v2 ('docker compose') bulunamadı."
    exit 1
}

Write-Host "[OK] Docker ve Docker Compose çalışır durumda." -ForegroundColor Green
Write-Host ""

$DefaultInstallDir = Join-Path (Get-Location).Path "webakus-stack"
$HostBaseDockerDir = Read-Host "Kurulum Ana Klasörü [$DefaultInstallDir]"
if ([string]::IsNullOrWhiteSpace($HostBaseDockerDir)) {
    $HostBaseDockerDir = $DefaultInstallDir
}
New-Item -ItemType Directory -Force -Path $HostBaseDockerDir | Out-Null
$HostBaseDockerDirResolved = (Resolve-Path $HostBaseDockerDir).Path

$GhcrUsername = Read-Host "GitHub Kullanıcı Adı [akalinserhat]"
if ([string]::IsNullOrWhiteSpace($GhcrUsername)) {
    $GhcrUsername = "akalinserhat"
}

$GithubTokenSecure = Read-Host "GitHub Personal Access Token (read:packages + repo/contents)" -AsSecureString
$GithubToken = [Runtime.InteropServices.Marshal]::PtrToStringAuto(
    [Runtime.InteropServices.Marshal]::SecureStringToBSTR($GithubTokenSecure)
)
if ([string]::IsNullOrWhiteSpace($GithubToken)) {
    Write-Error "Özel release ve GHCR imajlarını indirebilmek için GitHub Token gereklidir."
    exit 1
}

$PostgresContainer = Read-Host "PostgreSQL Konteyner Adı [postgres_webakus]"
if ([string]::IsNullOrWhiteSpace($PostgresContainer)) { $PostgresContainer = "postgres_webakus" }

$PostgresDb = Read-Host "PostgreSQL Veritabanı Adı [webakus]"
if ([string]::IsNullOrWhiteSpace($PostgresDb)) { $PostgresDb = "webakus" }

$PostgresUser = Read-Host "PostgreSQL Kullanıcı Adı [webakus]"
if ([string]::IsNullOrWhiteSpace($PostgresUser)) { $PostgresUser = "webakus" }

while ($true) {
    $PostgresPasswordSecure = Read-Host "Yeni PostgreSQL parolası belirleyin" -AsSecureString
    $PostgresPassword = [Runtime.InteropServices.Marshal]::PtrToStringAuto(
        [Runtime.InteropServices.Marshal]::SecureStringToBSTR($PostgresPasswordSecure)
    )
    if ([string]::IsNullOrWhiteSpace($PostgresPassword)) {
        Write-Host "[UYARI] PostgreSQL parolası boş bırakılamaz. Lütfen tekrar deneyin." -ForegroundColor Yellow
        continue
    }

    $PostgresPasswordConfirmSecure = Read-Host "Yeni PostgreSQL parolasını tekrar girin (doğrulama)" -AsSecureString
    $PostgresPasswordConfirm = [Runtime.InteropServices.Marshal]::PtrToStringAuto(
        [Runtime.InteropServices.Marshal]::SecureStringToBSTR($PostgresPasswordConfirmSecure)
    )
    if ($PostgresPassword -ne $PostgresPasswordConfirm) {
        Write-Host "[UYARI] Girilen parolalar eşleşmiyor. Lütfen tekrar deneyin." -ForegroundColor Yellow
        continue
    }
    break
}

Write-Host ""
while ($true) {
    $InitialAdminEmail = Read-Host "İlk Admin Kullanıcı E-posta Adresi"
    if ([string]::IsNullOrWhiteSpace($InitialAdminEmail) -or -not $InitialAdminEmail.Contains("@")) {
        Write-Host "[UYARI] Geçerli bir e-posta adresi girmelisiniz. Lütfen tekrar deneyin." -ForegroundColor Yellow
        continue
    }
    break
}

while ($true) {
    $InitialAdminPasswordSecure = Read-Host "İlk Admin Kullanıcı Şifresi belirleyin" -AsSecureString
    $InitialAdminPassword = [Runtime.InteropServices.Marshal]::PtrToStringAuto(
        [Runtime.InteropServices.Marshal]::SecureStringToBSTR($InitialAdminPasswordSecure)
    )
    if ([string]::IsNullOrWhiteSpace($InitialAdminPassword)) {
        Write-Host "[UYARI] Admin şifresi boş bırakılamaz. Lütfen tekrar deneyin." -ForegroundColor Yellow
        continue
    }

    $InitialAdminPasswordConfirmSecure = Read-Host "İlk Admin Kullanıcı Şifresini tekrar girin (doğrulama)" -AsSecureString
    $InitialAdminPasswordConfirm = [Runtime.InteropServices.Marshal]::PtrToStringAuto(
        [Runtime.InteropServices.Marshal]::SecureStringToBSTR($InitialAdminPasswordConfirmSecure)
    )
    if ($InitialAdminPassword -ne $InitialAdminPasswordConfirm) {
        Write-Host "[UYARI] Girilen admin şifreleri eşleşmiyor. Lütfen tekrar deneyin." -ForegroundColor Yellow
        continue
    }
    break
}

$Bytes = New-Object byte[] 32
[System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($Bytes)
$UpdaterSecret = ([System.BitConverter]::ToString($Bytes) -replace "-", "").ToLowerInvariant()

Write-Host ""
Write-Host "[ADIM] GitHub Container Registry (ghcr.io) oturumu açılıyor..." -ForegroundColor Cyan
$GithubToken | docker login ghcr.io --username $GhcrUsername --password-stdin

$UpgraderDir = Join-Path $HostBaseDockerDirResolved "upgrader"
New-Item -ItemType Directory -Force -Path $UpgraderDir | Out-Null
$EnvFile = Join-Path $UpgraderDir ".env"
$ComposeFile = Join-Path $UpgraderDir "docker-compose.yml"

$EnvContent = @"
NODE_ENV=production
DEPLOYMENT_MODE=image
PORT=4090
HOST=0.0.0.0
LOG_LEVEL=info
UPDATER_SECRET=$UpdaterSecret
RATE_LIMIT_WINDOW_MS=60000
RATE_LIMIT_MAX_REQUESTS=60

HOST_BASE_DOCKER_DIR=$HostBaseDockerDirResolved
DOCKER_GID=0
BASE_DOCKER_DIR=/workspace
WEBAKUS_DIR=/workspace/webakus
POSTGRES_BACKUP_DIR=/workspace/backups/postgres
STATE_DIR=/app/data
RUNTIME_MODULES_DIR=/runtime-modules
WEBAKUS_ENV_FILE=.env
WEBAKUS_COMPOSE_FILE=docker-compose.yml
WEBAKUS_DOCKER_NETWORK=webakus_network

WEBAKUS_REPO_URL=https://github.com/akalinserhat/webakus.git
GITHUB_TOKEN=$GithubToken
GHCR_USERNAME=$GhcrUsername
DEFAULT_GIT_REF=main

POSTGRES_CONTAINER_NAME=$PostgresContainer
POSTGRES_HOST=$PostgresContainer
POSTGRES_PORT=5432
POSTGRES_DB=$PostgresDb
POSTGRES_USER=$PostgresUser
POSTGRES_PASSWORD=$PostgresPassword

INITIAL_ADMIN_EMAIL=$InitialAdminEmail
INITIAL_ADMIN_PASSWORD=$InitialAdminPassword

COMMAND_TIMEOUT_MS=600000
HEALTHCHECK_TIMEOUT_MS=120000
HEALTHCHECK_INTERVAL_MS=5000
WEBAKUS_HEALTHCHECK_URL=
"@

$ComposeContent = @"
services:
  webakus-upgrader:
    image: $UpgraderImage
    container_name: webakus_upgrader
    restart: unless-stopped
    env_file:
      - .env
    ports:
      - "`${PORT:-4090}:4090"
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock
      - "`${HOST_BASE_DOCKER_DIR}:`${BASE_DOCKER_DIR:-/workspace}"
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
    name: "`${WEBAKUS_DOCKER_NETWORK:-webakus_network}"
    driver: bridge
"@

[System.IO.File]::WriteAllText($EnvFile, $EnvContent, (New-Object System.Text.UTF8Encoding($false)))
[System.IO.File]::WriteAllText($ComposeFile, $ComposeContent, (New-Object System.Text.UTF8Encoding($false)))

Write-Host ""
Write-Host "[OK] Yapılandırma hazırlandı: $UpgraderDir" -ForegroundColor Green
Write-Host "[BİLGİ] Webakus.AdminUI entegrasyonu için üretilen X-Deploy-Token:" -ForegroundColor Yellow
Write-Host "        $UpdaterSecret" -ForegroundColor Yellow
Write-Host ""

Push-Location $UpgraderDir
try {
    Write-Host "[ADIM] Webakus.Upgrader hazır imajı indiriliyor ve başlatılıyor..." -ForegroundColor Cyan
    docker compose pull
    docker compose up -d

    Write-Host ""
    Write-Host "[ADIM] Webakus ekosistemi son release sürümleriyle otomatik kuruluyor..." -ForegroundColor Cyan
    docker compose exec webakus-upgrader node dist/interfaces/cli/index.js setup
} finally {
    Pop-Location
}

Write-Host ""
Write-Host "============================================================" -ForegroundColor Green
Write-Host "  Kurulum tamamlandı!" -ForegroundColor Green
Write-Host "  - Upgrader API : http://localhost:4090/health" -ForegroundColor Green
Write-Host "  - Webakus UI   : http://localhost:3000" -ForegroundColor Green
Write-Host "  - AdminUI      : http://localhost:3002" -ForegroundColor Green
Write-Host "  - Webakus API  : http://localhost:5005" -ForegroundColor Green
Write-Host "============================================================" -ForegroundColor Green
