<#
.SYNOPSIS
    Webakus.Upgrader Kaldırma Sihirbazı (Windows PowerShell)
.DESCRIPTION
    Kaldırma işlemine geçmeden önce Webakus.Api (/api/Auth/admin-giris) üzerinden
    SuperAdmin kimlik doğrulaması yapar; doğrulama ve onay sonrası servisleri kaldırır.
#>

param(
    [switch]$ForceOffline
)

$ErrorActionPreference = "Stop"
$WebakusApiUrl = if ($env:WEBAKUS_API_URL) { $env:WEBAKUS_API_URL } else { "http://127.0.0.1:5005" }

Write-Host "============================================================" -ForegroundColor Cyan
Write-Host "  Webakus.Upgrader - Sistem Kaldırma Sihirbazı (Windows)" -ForegroundColor Cyan
Write-Host "============================================================" -ForegroundColor Cyan
Write-Host ""

# 1. SuperAdmin Kimlik Doğrulaması
if (-not $ForceOffline) {
    Write-Host "[GÜVENLİK] Kaldırma işlemine devam etmek için Admin girişi gereklidir." -ForegroundColor Yellow
    $AdminEmail = Read-Host "Admin E-posta"
    $AdminPasswordSecure = Read-Host "Admin Şifre" -AsSecureString
    $AdminPassword = [Runtime.InteropServices.Marshal]::PtrToStringAuto(
        [Runtime.InteropServices.Marshal]::SecureStringToBSTR($AdminPasswordSecure)
    )

    if ([string]::IsNullOrWhiteSpace($AdminEmail) -or [string]::IsNullOrWhiteSpace($AdminPassword)) {
        Write-Error "E-posta ve şifre boş bırakılamaz. İşlem iptal edildi."
        exit 1
    }

    Write-Host "[ADIM] Yönetici kimliği doğrulanıyor ($WebakusApiUrl/api/Auth/admin-giris)..." -ForegroundColor Cyan
    $Body = @{ email = $AdminEmail; sifre = $AdminPassword } | ConvertTo-Json -Compress
    try {
        $AuthResp = Invoke-RestMethod -Uri "$WebakusApiUrl/api/Auth/admin-giris" -Method Post -ContentType "application/json" -Body $Body
        if (-not $AuthResp.token) {
            Write-Error "Admin kimlik doğrulaması başarısız oldu. Kaldırma işlemi iptal edildi."
            exit 1
        }
    } catch {
        Write-Error "Admin kimlik doğrulaması başarısız oldu veya API erişilemiyor: $($_.Exception.Message)"
        exit 1
    }

    Write-Host "[OK] Yönetici kimliği doğrulandı." -ForegroundColor Green
    Write-Host ""
}

# 2. Onay Soruları
$ConfirmUninstall = Read-Host "Webakus servislerini kaldırmak istediğinize emin misiniz? [e/H]"
if ($ConfirmUninstall -notmatch "^[eEyY]$") {
    Write-Host "İşlem iptal edildi."
    exit 0
}

$PurgeDataAns = Read-Host "PostgreSQL veritabanı verileri (volume) de SİLİNSİN Mİ? (GERİ ALINAMAZ) [e/H]"
$PurgeData = $PurgeDataAns -match "^[eEyY]$"

$RemoveUpgraderAns = Read-Host "Webakus.Upgrader konteyneri ve kurulum klasörü de tamamen kaldırılsın mı? [e/H]"
$RemoveUpgrader = $RemoveUpgraderAns -match "^[eEyY]$"

Write-Host ""

$UninstallOk = $false
$RunningContainers = docker ps --format "{{.Names}}"
if ($RunningContainers -contains "webakus_upgrader") {
    Write-Host "[ADIM] Webakus.Upgrader üzerinden Webakus servisleri kaldırılıyor..." -ForegroundColor Cyan
    try {
        if ($PurgeData) {
            docker exec webakus_upgrader node dist/interfaces/cli/index.js uninstall --purge-data --remove-files
        } else {
            docker exec webakus_upgrader node dist/interfaces/cli/index.js uninstall --remove-files
        }
        if ($LASTEXITCODE -eq 0) { $UninstallOk = $true }
    } catch {
        $UninstallOk = $false
    }
}

if (-not $UninstallOk) {
    Write-Host "[BİLGİ] Webakus konteynerleri doğrudan Docker üzerinden temizleniyor..." -ForegroundColor Yellow
    docker rm -f webakus_api webakus_ui webakus_adminui 2>$null | Out-Null
    if ($PurgeData) {
        docker rm -f postgres_webakus 2>$null | Out-Null
        docker volume rm webakus_postgres_webakus_data 2>$null | Out-Null
    }
}

if ($RemoveUpgrader) {
    Write-Host "[ADIM] Webakus.Upgrader konteyneri ve ağ kaynakları kaldırılıyor..." -ForegroundColor Cyan
    docker rm -f webakus_upgrader 2>$null | Out-Null
    docker network rm webakus_network 2>$null | Out-Null
    docker volume rm upgrader_upgrader_state 2>$null | Out-Null

    $DefaultDir = Join-Path $HOME "webakus-install"
    $RemoveDirAns = Read-Host "Kurulum klasörü silinsin mi? ($DefaultDir) [e/H]"
    if ($RemoveDirAns -match "^[eEyY]$") {
        $TargetDir = $DefaultDir
        if (-not (Test-Path $TargetDir)) {
            $TargetDir = Read-Host "Kurulum klasörü varsayılan yolda bulunamadı; silinecek klasör yolunu girin"
        }
        if (-not [string]::IsNullOrWhiteSpace($TargetDir) -and (Test-Path $TargetDir) -and ($TargetDir -ne $HOME)) {
            Set-Location $HOME
            Remove-Item -Recurse -Force $TargetDir
            Write-Host "[OK] Kurulum klasörü silindi: $TargetDir" -ForegroundColor Green
        } else {
            Write-Host "[UYARI] Geçerli bir kurulum klasörü bulunamadı, klasör silinmedi." -ForegroundColor Yellow
        }
    }
}

Write-Host ""
Write-Host "============================================================" -ForegroundColor Green
Write-Host "  Webakus kaldırma işlemi tamamlandı." -ForegroundColor Green
Write-Host "============================================================" -ForegroundColor Green
