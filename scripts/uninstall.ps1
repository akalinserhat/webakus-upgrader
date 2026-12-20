<#
.SYNOPSIS
    Webakus.Upgrader Kaldırma Sihirbazı (Windows PowerShell)
.DESCRIPTION
    Webakus servislerini (API, UI, AdminUI, isteğe bağlı PostgreSQL verileri) ve
    isteğe bağlı olarak Webakus.Upgrader ile kurulum klasörünü sistemden kaldırır.
#>

$ErrorActionPreference = "Stop"

Write-Host "============================================================" -ForegroundColor Cyan
Write-Host "  Webakus.Upgrader - Sistem Kaldırma Sihirbazı (Windows)" -ForegroundColor Cyan
Write-Host "============================================================" -ForegroundColor Cyan
Write-Host ""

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

$RunningContainers = docker ps --format "{{.Names}}"
if ($RunningContainers -contains "webakus_upgrader") {
    Write-Host "[ADIM] Webakus.Upgrader üzerinden Webakus servisleri kaldırılıyor..." -ForegroundColor Cyan
    if ($PurgeData) {
        docker exec webakus_upgrader node dist/interfaces/cli/index.js uninstall --purge-data --remove-files
    } else {
        docker exec webakus_upgrader node dist/interfaces/cli/index.js uninstall --remove-files
    }
} else {
    Write-Host "[BİLGİ] webakus_upgrader çalışmıyor; Webakus konteynerleri doğrudan temizleniyor..." -ForegroundColor Yellow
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
    $TargetDir = Read-Host "Silinecek kurulum klasörü [$DefaultDir]"
    if ([string]::IsNullOrWhiteSpace($TargetDir)) { $TargetDir = $DefaultDir }
    if ((Test-Path $TargetDir) -and ($TargetDir -ne $HOME)) {
        Set-Location $HOME
        Remove-Item -Recurse -Force $TargetDir
        Write-Host "[OK] Klasör silindi: $TargetDir" -ForegroundColor Green
    }
}

Write-Host ""
Write-Host "============================================================" -ForegroundColor Green
Write-Host "  Webakus kaldırma işlemi tamamlandı." -ForegroundColor Green
Write-Host "============================================================" -ForegroundColor Green
