<#
.SYNOPSIS
    Webakus.Upgrader İlk Kurulum Scripti (Windows PowerShell)
.DESCRIPTION
    Docker ve Docker Compose kontrolü yapar, kullanıcıdan gerekli kurulum bilgilerini
    interaktif olarak alır, kriptografik olarak güvenli UPDATER_SECRET üretir,
    .env dosyasını oluşturur ve Webakus.Upgrader konteyneri üzerinden ilk kurulumu çalıştırır.
#>

$ErrorActionPreference = "Stop"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$ProjectDir = Resolve-Path (Join-Path $ScriptDir "..")
$EnvFile = Join-Path $ProjectDir ".env"

Write-Host "============================================================" -ForegroundColor Cyan
Write-Host "  Webakus.Upgrader - İlk Kurulum Sihirbazı (Windows)" -ForegroundColor Cyan
Write-Host "============================================================" -ForegroundColor Cyan
Write-Host ""

# 1. Docker ve Docker Compose kontrolü
if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    Write-Error "Docker kurulu değil. Lütfen önce Docker Desktop'ı kurun."
    exit 1
}

try {
    docker info | Out-Null
} catch {
    Write-Error "Docker Desktop çalışmıyor. Lütfen Docker Desktop'ı başlatıp tekrar deneyin."
    exit 1
}

try {
    docker compose version | Out-Null
} catch {
    Write-Error "Docker Compose v2 ('docker compose') bulunamadı."
    exit 1
}

Write-Host "[OK] Docker ve Docker Compose çalışır durumda." -ForegroundColor Green
Write-Host ""

# 2. Kullanıcıdan zorunlu bilgileri al
$WebakusRepoUrl = Read-Host "Webakus GitHub Repo URL [https://github.com/your-org/webakus.git]"
if ([string]::IsNullOrWhiteSpace($WebakusRepoUrl)) {
    $WebakusRepoUrl = "https://github.com/your-org/webakus.git"
}

$GithubTokenSecure = Read-Host "GitHub Personal Access Token (opsiyonel, özel repo için)" -AsSecureString
$GithubToken = [Runtime.InteropServices.Marshal]::PtrToStringAuto(
    [Runtime.InteropServices.Marshal]::SecureStringToBSTR($GithubTokenSecure)
)

$DefaultInstallDir = Join-Path $ProjectDir "workspace"
$HostBaseDockerDir = Read-Host "Kurulum Ana Klasörü [$DefaultInstallDir]"
if ([string]::IsNullOrWhiteSpace($HostBaseDockerDir)) {
    $HostBaseDockerDir = $DefaultInstallDir
}
New-Item -ItemType Directory -Force -Path $HostBaseDockerDir | Out-Null
$HostBaseDockerDirResolved = (Resolve-Path $HostBaseDockerDir).Path

$DefaultGitRef = Read-Host "Başlangıç Git Dalı / Etiketi [main]"
if ([string]::IsNullOrWhiteSpace($DefaultGitRef)) {
    $DefaultGitRef = "main"
}

$PostgresContainer = Read-Host "PostgreSQL Konteyner Adı [postgres_webakus]"
if ([string]::IsNullOrWhiteSpace($PostgresContainer)) {
    $PostgresContainer = "postgres_webakus"
}

$PostgresDb = Read-Host "PostgreSQL Veritabanı Adı [webakus]"
if ([string]::IsNullOrWhiteSpace($PostgresDb)) {
    $PostgresDb = "webakus"
}

$PostgresUser = Read-Host "PostgreSQL Kullanıcı Adı [webakus]"
if ([string]::IsNullOrWhiteSpace($PostgresUser)) {
    $PostgresUser = "webakus"
}

$PostgresPasswordSecure = Read-Host "PostgreSQL Parolası" -AsSecureString
$PostgresPassword = [Runtime.InteropServices.Marshal]::PtrToStringAuto(
    [Runtime.InteropServices.Marshal]::SecureStringToBSTR($PostgresPasswordSecure)
)
if ([string]::IsNullOrWhiteSpace($PostgresPassword)) {
    Write-Error "PostgreSQL parolası boş bırakılamaz."
    exit 1
}

# 3. Kriptografik olarak güvenli UPDATER_SECRET üret (64 hex karakter)
$Bytes = New-Object byte[] 32
[System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($Bytes)
$UpdaterSecret = ([System.BitConverter]::ToString($Bytes) -replace "-", "").ToLowerInvariant()

# 4. .env dosyasını oluştur
$EnvContent = @"
NODE_ENV=production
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
WEBAKUS_ENV_FILE=.env
WEBAKUS_COMPOSE_FILE=docker-compose.yml

WEBAKUS_REPO_URL=$WebakusRepoUrl
GITHUB_TOKEN=$GithubToken
DEFAULT_GIT_REF=$DefaultGitRef

POSTGRES_CONTAINER_NAME=$PostgresContainer
POSTGRES_HOST=$PostgresContainer
POSTGRES_PORT=5432
POSTGRES_DB=$PostgresDb
POSTGRES_USER=$PostgresUser
POSTGRES_PASSWORD=$PostgresPassword

COMMAND_TIMEOUT_MS=600000
HEALTHCHECK_TIMEOUT_MS=120000
HEALTHCHECK_INTERVAL_MS=5000
WEBAKUS_HEALTHCHECK_URL=
"@

[System.IO.File]::WriteAllText($EnvFile, $EnvContent, (New-Object System.Text.UTF8Encoding($false)))

Write-Host ""
Write-Host "[OK] .env dosyası oluşturuldu: $EnvFile" -ForegroundColor Green
Write-Host "[BİLGİ] Webakus.AdminUI entegrasyonu için üretilen X-Deploy-Token:" -ForegroundColor Yellow
Write-Host "        $UpdaterSecret" -ForegroundColor Yellow
Write-Host ""

# 5. Webakus.Upgrader konteynerini başlat ve ilk kurulumu çalıştır
Push-Location $ProjectDir
try {
    Write-Host "[ADIM] Webakus.Upgrader Docker servisi derleniyor ve başlatılıyor..." -ForegroundColor Cyan
    docker compose up -d --build

    Write-Host ""
    Write-Host "[ADIM] İlk kurulum (CLI setup) akışı canlı olarak çalıştırılıyor..." -ForegroundColor Cyan
    docker compose exec webakus-upgrader node dist/interfaces/cli/index.js setup --ref $DefaultGitRef
} finally {
    Pop-Location
}

Write-Host ""
Write-Host "============================================================" -ForegroundColor Green
Write-Host "  Kurulum tamamlandı! Upgrader API: http://localhost:4090" -ForegroundColor Green
Write-Host "============================================================" -ForegroundColor Green
