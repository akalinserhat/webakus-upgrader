/**
 * Webakus kaldırma (UninstallUseCase) kullanım senaryosu.
 * Çalışan Webakus servislerini (ve isteğe bağlı olarak PostgreSQL veri volume'ları ile
 * kurulum dosyalarını) güvenli biçimde durdurup sistemden kaldırır.
 */

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { UpgraderLockManager } from '../../domain/lock.js';
import type { IDockerService, ILogger, IStateStore } from '../../domain/ports.js';
import type { LogLevel, UpgradeJob } from '../../domain/types.js';

export interface UninstallInput {
  webakusDir: string;
  composeFileName: string;
  purgeData: boolean;
  removeFiles: boolean;
  onProgress?: (line: string) => void;
}

export class UninstallUseCase {
  constructor(
    private readonly dockerService: IDockerService,
    private readonly lockManager: UpgraderLockManager,
    private readonly stateStore: IStateStore,
    private readonly logger: ILogger,
  ) {}

  public async execute(input: UninstallInput): Promise<UpgradeJob> {
    const jobId = `uninstall_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    const stepNames = ['DockerComposeDown', 'CleanupFiles'] as const;

    await this.lockManager.acquire(jobId, stepNames[0]);

    const job: UpgradeJob = {
      jobId,
      type: 'UNINSTALL',
      status: 'RUNNING',
      currentStep: stepNames[0],
      steps: stepNames.map((name) => ({ name, status: 'PENDING' })),
      logs: [],
      createdAt: now,
      updatedAt: now,
    };

    await this.stateStore.saveJob(job);
    const jobLogger = this.logger.child({ jobId, useCase: 'UninstallUseCase' });

    const log = async (level: LogLevel, message: string): Promise<void> => {
      jobLogger[level](message);
      input.onProgress?.(`[${level.toUpperCase()}] ${message}`);
      const entry = {
        timestamp: new Date().toISOString(),
        level,
        step: job.currentStep,
        message,
      };
      job.logs.push(entry);
      job.updatedAt = entry.timestamp;
      await this.stateStore.appendJobLog(jobId, entry);
    };

    const runStep = async (index: number, fn: () => Promise<void>): Promise<void> => {
      const record = job.steps[index];
      if (!record) return;
      job.currentStep = record.name;
      record.status = 'RUNNING';
      record.startedAt = new Date().toISOString();
      await this.lockManager.updateActiveStep(record.name);
      await this.stateStore.saveJob(job);

      try {
        await fn();
        record.status = 'SUCCEEDED';
        record.finishedAt = new Date().toISOString();
        await this.stateStore.saveJob(job);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        record.status = 'FAILED';
        record.finishedAt = new Date().toISOString();
        record.error = message;
        job.error = `${record.name} hatası: ${message}`;
        await log('error', job.error);
        await this.stateStore.saveJob(job);
        throw error;
      }
    };

    try {
      await runStep(0, async () => {
        const composePath = path.join(input.webakusDir, input.composeFileName);
        let composeExists = true;
        try {
          await fs.access(composePath);
        } catch {
          composeExists = false;
        }

        if (!composeExists) {
          await log('warn', `Compose dosyası bulunamadı (${composePath}); konteyner kaldırma adımı atlandı.`);
          return;
        }

        await this.dockerService.composeDown(input.webakusDir, input.composeFileName, {
          removeVolumes: input.purgeData,
          onLog: (msg) => {
            void log('info', msg);
          },
        });
      });

      await runStep(1, async () => {
        if (!input.removeFiles) {
          await log('info', 'Kurulum dosyaları korundu (--remove-files verilmedi).');
          return;
        }

        const targets = [
          path.join(input.webakusDir, input.composeFileName),
          path.join(input.webakusDir, '.env'),
        ];

        for (const target of targets) {
          await fs.rm(target, { force: true });
          await log('info', `Dosya silindi: ${target}`);
        }
      });

      job.status = 'SUCCEEDED';
      job.currentStep = undefined;
      job.finishedAt = new Date().toISOString();
      job.updatedAt = job.finishedAt;
      await log('info', 'Webakus kaldırma işlemi başarıyla tamamlandı.');
      await this.stateStore.saveJob(job);
      await this.lockManager.release('IDLE');

      return structuredClone(job);
    } catch {
      job.status = 'FAILED';
      job.currentStep = undefined;
      job.finishedAt = new Date().toISOString();
      job.updatedAt = job.finishedAt;
      await this.stateStore.saveJob(job);
      await this.lockManager.release('FAILED');
      return structuredClone(job);
    }
  }
}
