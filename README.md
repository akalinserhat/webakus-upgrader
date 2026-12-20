# Webakus.Upgrader

Webakus ekosisteminin hem **ilk kurulumunu (CLI / Bootstrap)** hem de sonraki sürümlere güvenli geçişini (**Webakus.AdminUI REST API**) yöneten, platformdan bağımsız **Node.js + TypeScript** orkestratör servisidir.

---

## Mimari Genel Bakış

Proje **Clean / Hexagonal Architecture** ve **SOLID** prensipleriyle katmanlandırılmıştır:

```mermaid
flowchart TD
    CLI["CLI (src/interfaces/cli)"] --> Container["Composition Root (src/container.ts)"]
    HTTP["Express REST API (src/interfaces/http)"] --> Container

    Container --> UseCases["Application Use Cases<br/>SetupUseCase · UpgradeUseCase · RollbackUseCase"]
    UseCases --> Pipeline["Step Pipeline (IUpgradeStep)"]
    Pipeline --> S1["1. BackupStep"]
    Pipeline --> S2["2. GitCheckoutStep"]
    Pipeline --> S3["3. EnvUpdateStep"]
    Pipeline --> S4["4. DockerDeployStep"]
    S4 -- Hata --> RB["RollbackUseCase"]

    UseCases --> Domain["Domain Layer<br/>Entities · Errors · Lock/State Machine · Ports"]
    Domain -. Portlar .-> Infra["Infrastructure Adapters<br/>ChildProcessRunner · GitAdapter · DockerComposeAdapter<br/>PostgresBackupAdapter · EnvFileAdapter · JsonStateStore · Pino"]
```

### Durum Makinesi & Eşzamanlılık Kilidi
- `UpgraderLockManager` aynı anda iki `setup` veya `upgrade` işleminin çalışmasını engeller (`409 Conflict` / `UpgradeLockError`).
- Durumlar: `IDLE | RUNNING | FAILED | ROLLED_BACK`.
- Tüm iş geçmişi ve canlı log satırları `IStateStore` (`JsonStateStore`) üzerinden diske atomik olarak yazılır.

### Güvenlik Sertleştirmesi
- Tüm harici komutlar `child_process.spawn(..., { shell: false })` ve argüman dizisiyle çalıştırılır; asla string birleştirme (`exec`) yapılmaz.
- Sürüm etiketleri sıkı SemVer regex (`SEMVER_TAG_REGEX`) ve Zod şemalarıyla doğrulanır.
- `X-Deploy-Token` başlığı SHA-256 + `crypto.timingSafeEqual` ile zamanlama saldırılarına karşı korunur.
- `helmet` güvenlik başlıkları ve yapılandırılabilir `express-rate-limit` aktifdir.

---

## İlk Kurulum (Bootstrap)

### Linux / macOS
```bash
cd Webakus.Upgrader
chmod +x scripts/install.sh
./scripts/install.sh
```

### Windows (PowerShell)
```powershell
cd Webakus.Upgrader
powershell -ExecutionPolicy Bypass -File .\scripts\install.ps1
```

Her iki script de:
1. Docker Engine ve Docker Compose v2 kurulumunu/çalışma durumunu doğrular.
2. Repo URL, opsiyonel GitHub Token, kurulum ana dizini ve PostgreSQL (`postgres_webakus`) bilgilerini interaktif olarak alır.
3. Kriptografik olarak güvenli 64 karakterlik `UPDATER_SECRET` üretip `.env` dosyasını oluşturur.
4. `docker compose up -d --build` ile `webakus_upgrader` servisini başlatır ve CLI `setup` akışını canlı ilerleme çıktılarıyla yürütür.

---

## REST API & `Webakus.AdminUI` Entegrasyonu

`/api/v1/*` altındaki tüm endpoint'ler `X-Deploy-Token: <UPDATER_SECRET>` başlığını zorunlu kılar.

### 1. Sağlık Kontrolü (`GET /health`)
```bash
curl -s http://localhost:4090/health
```
```json
{
  "status": "ok",
  "service": "webakus-upgrader",
  "timestamp": "2026-12-20T07:30:00.000Z",
  "uptimeSeconds": 142,
  "docker": {
    "healthy": true,
    "dockerVersion": "27.3.1",
    "composeVersion": "2.29.7"
  }
}
```

### 2. Sürüm Yükseltme Başlatma (`POST /api/v1/upgrades`)
```bash
curl -X POST http://localhost:4090/api/v1/upgrades \
  -H "Content-Type: application/json" \
  -H "X-Deploy-Token: <UPDATER_SECRET>" \
  -d '{"tag": "v1.1.0"}'
```
**Yanıt (`202 Accepted`):**
```json
{
  "jobId": "upg_8a9e6d32-5a74-4b2b-9f1a-9f5b7c123456",
  "status": "RUNNING",
  "targetTag": "v1.1.0",
  "currentStep": "BackupStep",
  "createdAt": "2026-12-20T07:31:00.000Z",
  "statusUrl": "/api/v1/upgrades/upg_8a9e6d32-5a74-4b2b-9f1a-9f5b7c123456"
}
```

### 3. İş Durumu ve Canlı Logları İzleme (`GET /api/v1/upgrades/:jobId`)
```bash
curl -s http://localhost:4090/api/v1/upgrades/upg_8a9e6d32-5a74-4b2b-9f1a-9f5b7c123456 \
  -H "X-Deploy-Token: <UPDATER_SECRET>"
```

### 4. Genel Sistem Durumu (`GET /api/v1/status`)
```bash
curl -s http://localhost:4090/api/v1/status \
  -H "X-Deploy-Token: <UPDATER_SECRET>"
```

### Hata Yanıtı (RFC 7807 Problem Details)
Eşzamanlı kilit aktifken yeni yükseltme istendiğinde (`409 Conflict`):
```json
{
  "type": "https://webakus.dev/problems/upgrade-lock-active",
  "title": "UpgradeLockError",
  "status": 409,
  "detail": "Devam eden bir işlem zaten mevcut (upg_...). Eşzamanlı kurulum veya güncelleme başlatılamaz.",
  "code": "UPGRADE_LOCK_ACTIVE",
  "instance": "/api/v1/upgrades",
  "details": {
    "activeJobId": "upg_..."
  }
}
```

---

## Geliştirme & Test Komutları

```bash
npm install
npm run typecheck
npm run lint
npm test
npm run build
```
