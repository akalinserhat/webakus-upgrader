/**
 * UpgradeUseCase birim testleri.
 * Adaptörleri ve ICommandRunner bağımlılıklarını mock'layarak başarılı yükseltme,
 * hata anında otomatik rollback, eşzamanlılık kilidi ve komut enjeksiyonu korumasını doğrular.
 */

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BackupStep } from '../src/application/pipeline/steps/BackupStep.js';
import { DockerDeployStep } from '../src/application/pipeline/steps/DockerDeployStep.js';
import { EnvUpdateStep } from '../src/application/pipeline/steps/EnvUpdateStep.js';
import { GitCheckoutStep } from '../src/application/pipeline/steps/GitCheckoutStep.js';
import { RollbackUseCase } from '../src/application/usecases/RollbackUseCase.js';
import { UpgradeUseCase } from '../src/application/usecases/UpgradeUseCase.js';
import { AppError, UpgradeLockError, ValidationError } from '../src/domain/errors.js';
import { UpgraderLockManager } from '../src/domain/lock.js';
import type {
  IBackupService,
  IDockerService,
  IEnvFileService,
  IGitService,
  ILogger,
} from '../src/domain/ports.js';
import { JsonStateStore } from '../src/infrastructure/state/JsonStateStore.js';

function createMockLogger(): ILogger {
  const logger: ILogger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    child: vi.fn(),
  };
  vi.mocked(logger.child).mockReturnValue(logger);
  return logger;
}

describe('UpgradeUseCase', () => {
  let tempDir: string;
  let stateStore: JsonStateStore;
  let lockManager: UpgraderLockManager;
  let logger: ILogger;
  let backupService: IBackupService;
  let gitService: IGitService;
  let envFileService: IEnvFileService;
  let dockerService: IDockerService;
  let upgradeUseCase: UpgradeUseCase;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'webakus-upgrader-test-'));
    stateStore = new JsonStateStore(tempDir);
    await stateStore.init();

    lockManager = new UpgraderLockManager(stateStore);
    await lockManager.initialize();

    logger = createMockLogger();

    backupService = {
      createBackup: vi.fn().mockResolvedValue({
        filePath: path.join(tempDir, 'backups', 'webakus_v1.2.0.sql'),
        sizeBytes: 4096,
        createdAt: new Date().toISOString(),
      }),
    };

    gitService = {
      isRepository: vi.fn().mockResolvedValue(true),
      cloneRepository: vi.fn().mockResolvedValue(undefined),
      getCurrentRef: vi.fn().mockResolvedValue('v1.1.0'),
      fetchTags: vi.fn().mockResolvedValue(undefined),
      checkoutRef: vi.fn().mockResolvedValue(undefined),
    };

    envFileService = {
      readValue: vi.fn().mockResolvedValue('v1.1.0'),
      upsertValueAtomic: vi.fn().mockResolvedValue(undefined),
      ensureEnvFileExists: vi.fn().mockResolvedValue(undefined),
    };

    dockerService = {
      checkHealth: vi.fn().mockResolvedValue({ healthy: true }),
      loginRegistry: vi.fn().mockResolvedValue(undefined),
      composePull: vi.fn().mockResolvedValue(undefined),
      composeUp: vi.fn().mockResolvedValue(undefined),
      composeDown: vi.fn().mockResolvedValue(undefined),
      waitForContainersHealthy: vi.fn().mockResolvedValue(undefined),
      isContainerRunning: vi.fn().mockResolvedValue(true),
    };

    const steps = [
      new BackupStep(backupService),
      new GitCheckoutStep(gitService),
      new EnvUpdateStep(envFileService),
      new DockerDeployStep(dockerService, {
        healthcheckTimeoutMs: 5_000,
        healthcheckIntervalMs: 100,
      }),
    ];

    const rollbackUseCase = new RollbackUseCase(
      gitService,
      envFileService,
      dockerService,
      logger,
      {
        healthcheckTimeoutMs: 5_000,
        healthcheckIntervalMs: 100,
      },
    );

    upgradeUseCase = new UpgradeUseCase(
      steps,
      rollbackUseCase,
      lockManager,
      stateStore,
      logger,
      {
        webakusDir: path.join(tempDir, 'webakus'),
        webakusEnvFile: '.env',
        webakusComposeFile: 'docker-compose.yml',
      },
    );
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('tüm pipeline adımlarını sırayla çalıştırıp yükseltmeyi başarıyla tamamlamalıdır', async () => {
    const job = await upgradeUseCase.executeUpgrade('v1.2.0');

    expect(job.status).toBe('SUCCEEDED');
    expect(job.targetTag).toBe('v1.2.0');
    expect(job.previousRef).toBe('v1.1.0');
    expect(job.previousVersion).toBe('v1.1.0');
    expect(job.backupFilePath).toContain('webakus_v1.2.0.sql');
    expect(job.steps.every((s) => s.status === 'SUCCEEDED')).toBe(true);
    expect(job.logs.length).toBeGreaterThan(0);

    expect(backupService.createBackup).toHaveBeenCalledWith('v1.2.0', expect.any(Function));
    expect(gitService.getCurrentRef).toHaveBeenCalledTimes(1);
    expect(gitService.fetchTags).toHaveBeenCalledTimes(1);
    expect(gitService.checkoutRef).toHaveBeenCalledWith(
      path.join(tempDir, 'webakus'),
      'v1.2.0',
      expect.any(Function),
    );
    expect(envFileService.upsertValueAtomic).toHaveBeenCalledWith(
      path.join(tempDir, 'webakus', '.env'),
      'APP_VERSION',
      'v1.2.0',
    );
    expect(dockerService.composeUp).toHaveBeenCalledTimes(1);
    expect(dockerService.waitForContainersHealthy).toHaveBeenCalledTimes(1);

    const snapshot = await stateStore.getStatusSnapshot();
    expect(snapshot.state).toBe('IDLE');
    expect(snapshot.activeJobId).toBeNull();
  });

  it('DockerDeployStep başarısız olduğunda otomatik RollbackUseCase tetiklemeli ve önceki sürüme dönmelidir', async () => {
    vi.mocked(dockerService.composeUp)
      .mockRejectedValueOnce(
        new AppError('Container build failed', { code: 'BUILD_FAILED', statusCode: 500 }),
      )
      .mockResolvedValueOnce(undefined);

    const job = await upgradeUseCase.executeUpgrade('v1.2.0');

    expect(job.status).toBe('ROLLED_BACK');
    expect(job.error).toContain('DockerDeployStep');
    expect(job.steps[0]?.status).toBe('SUCCEEDED');
    expect(job.steps[1]?.status).toBe('SUCCEEDED');
    expect(job.steps[2]?.status).toBe('SUCCEEDED');
    expect(job.steps[3]?.status).toBe('FAILED');

    // Rollback çağrılarını doğrula
    expect(gitService.checkoutRef).toHaveBeenNthCalledWith(
      2,
      path.join(tempDir, 'webakus'),
      'v1.1.0',
      expect.any(Function),
    );
    expect(envFileService.upsertValueAtomic).toHaveBeenNthCalledWith(
      2,
      path.join(tempDir, 'webakus', '.env'),
      'APP_VERSION',
      'v1.1.0',
    );
    expect(dockerService.composeUp).toHaveBeenCalledTimes(2);
    expect(dockerService.waitForContainersHealthy).toHaveBeenCalledTimes(1);

    const snapshot = await stateStore.getStatusSnapshot();
    expect(snapshot.state).toBe('ROLLED_BACK');
    expect(snapshot.activeJobId).toBeNull();
  });

  it('aktif bir yükseltme çalışırken ikinci eşzamanlı isteği UpgradeLockError ile reddetmelidir', async () => {
    let releaseBackup!: () => void;
    const backupGate = new Promise<void>((resolve) => {
      releaseBackup = resolve;
    });

    vi.mocked(backupService.createBackup).mockImplementation(async () => {
      await backupGate;
      return {
        filePath: path.join(tempDir, 'backup.sql'),
        sizeBytes: 1024,
        createdAt: new Date().toISOString(),
      };
    });

    const firstRun = upgradeUseCase.executeUpgrade('v1.2.0');

    // İlk işin kilidi almasını garanti altına al
    await new Promise((resolve) => setTimeout(resolve, 20));

    await expect(upgradeUseCase.executeUpgrade('v1.3.0')).rejects.toThrow(UpgradeLockError);

    releaseBackup();
    const completed = await firstRun;
    expect(completed.status).toBe('SUCCEEDED');
  });

  it('komut enjeksiyonu içeren geçersiz sürüm etiketini reddetmelidir', async () => {
    await expect(upgradeUseCase.executeUpgrade('v1.2.0; rm -rf /')).rejects.toThrow(
      ValidationError,
    );
    expect(backupService.createBackup).not.toHaveBeenCalled();
    expect(lockManager.isLocked()).toBe(false);
  });
});
