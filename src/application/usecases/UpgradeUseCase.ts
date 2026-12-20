/**
 * Sürüm yükseltme (UpgradeUseCase) kullanım senaryosu.
 * Eşzamanlılık kilidini yönetir, Step Pipeline adımlarını sırayla çalıştırır,
 * tüm log/durum kayıtlarını kalıcı depoya yazar ve hata halinde otomatik RollbackUseCase tetikler.
 */

import crypto from 'node:crypto';
import path from 'node:path';
import type { UpgraderLockManager } from '../../domain/lock.js';
import type { ILogger, IStateStore } from '../../domain/ports.js';
import type { LogLevel, UpgradeJob } from '../../domain/types.js';
import { assertValidSemverTag } from '../../domain/validation.js';
import type { IUpgradeStep, UpgradeContext } from '../pipeline/IUpgradeStep.js';
import type { RollbackUseCase } from './RollbackUseCase.js';

export interface UpgradeUseCaseConfig {
  webakusDir: string;
  webakusEnvFile: string;
  webakusComposeFile: string;
}

export class UpgradeUseCase {
  constructor(
    private readonly steps: readonly IUpgradeStep[],
    private readonly rollbackUseCase: RollbackUseCase,
    private readonly lockManager: UpgraderLockManager,
    private readonly stateStore: IStateStore,
    private readonly logger: ILogger,
    private readonly config: UpgradeUseCaseConfig,
  ) {}

  /**
   * HTTP API (202 Accepted) için yükseltmeyi asenkron olarak başlatır ve job kaydını hemen döner.
   */
  public async startUpgrade(rawTag: string): Promise<UpgradeJob> {
    const { job, context } = await this.prepareJob(rawTag);

    // Arka planda pipeline yürütmesini başlat; unhandled rejection önle
    void this.runPipeline(job, context).catch((err) => {
      this.logger.error('Arka plan upgrade yürütmesinde beklenmeyen hata', {
        jobId: job.jobId,
        error: err instanceof Error ? err.message : String(err),
      });
    });

    return structuredClone(job);
  }

  /**
   * CLI veya testler için yükseltmeyi tamamlanana kadar bekleyerek çalıştırır.
   */
  public async executeUpgrade(rawTag: string): Promise<UpgradeJob> {
    const { job, context } = await this.prepareJob(rawTag);
    return this.runPipeline(job, context);
  }

  private async prepareJob(
    rawTag: string,
  ): Promise<{ job: UpgradeJob; context: UpgradeContext }> {
    const targetTag = assertValidSemverTag(rawTag);
    const jobId = `upg_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    const firstStepName = this.steps[0]?.name ?? 'Initialization';

    await this.lockManager.acquire(jobId, firstStepName);

    const job: UpgradeJob = {
      jobId,
      type: 'UPGRADE',
      status: 'RUNNING',
      targetTag,
      currentStep: firstStepName,
      steps: this.steps.map((step) => ({
        name: step.name,
        status: 'PENDING',
      })),
      logs: [],
      createdAt: now,
      updatedAt: now,
    };

    try {
      await this.stateStore.saveJob(job);
    } catch (error) {
      await this.lockManager.release('FAILED');
      throw error;
    }

    const jobLogger = this.logger.child({ jobId, targetTag });
    const envFilePath = path.join(this.config.webakusDir, this.config.webakusEnvFile);

    const context: UpgradeContext = {
      jobId,
      targetTag,
      webakusDir: this.config.webakusDir,
      envFilePath,
      composeFile: this.config.webakusComposeFile,
      log: async (level: LogLevel, message: string, metadata?: Record<string, unknown>) => {
        jobLogger[level](message, metadata);
        const entry = {
          timestamp: new Date().toISOString(),
          level,
          step: job.currentStep,
          message,
          metadata,
        };
        job.logs.push(entry);
        job.updatedAt = entry.timestamp;
        await this.stateStore.appendJobLog(jobId, entry);
      },
    };

    return { job, context };
  }

  private async runPipeline(job: UpgradeJob, context: UpgradeContext): Promise<UpgradeJob> {
    await context.log('info', `Sürüm yükseltme başlatıldı: hedef etiket ${context.targetTag}`);

    try {
      for (let i = 0; i < this.steps.length; i++) {
        const step = this.steps[i];
        const stepRecord = job.steps[i];
        if (!step || !stepRecord) {
          continue;
        }

        job.currentStep = step.name;
        stepRecord.status = 'RUNNING';
        stepRecord.startedAt = new Date().toISOString();
        job.updatedAt = stepRecord.startedAt;

        await this.lockManager.updateActiveStep(step.name);
        await this.stateStore.saveJob(job);

        try {
          await step.execute(context);
          stepRecord.status = 'SUCCEEDED';
          stepRecord.finishedAt = new Date().toISOString();
          job.previousRef = context.previousRef;
          job.previousVersion = context.previousVersion;
          job.backupFilePath = context.backupFilePath;
          job.updatedAt = stepRecord.finishedAt;
          await this.stateStore.saveJob(job);
        } catch (stepError) {
          const message = stepError instanceof Error ? stepError.message : String(stepError);
          stepRecord.status = 'FAILED';
          stepRecord.finishedAt = new Date().toISOString();
          stepRecord.error = message;
          job.error = `${step.name} adımında hata: ${message}`;
          job.updatedAt = stepRecord.finishedAt;

          // Kalan adımları SKIPPED olarak işaretle
          for (let j = i + 1; j < job.steps.length; j++) {
            const remaining = job.steps[j];
            if (remaining) {
              remaining.status = 'SKIPPED';
            }
          }

          await context.log('error', job.error);
          await this.stateStore.saveJob(job);
          throw stepError;
        }
      }

      job.status = 'SUCCEEDED';
      job.currentStep = undefined;
      job.finishedAt = new Date().toISOString();
      job.updatedAt = job.finishedAt;
      await context.log('info', `Sürüm yükseltme başarıyla tamamlandı: ${context.targetTag}`);
      await this.stateStore.saveJob(job);
      await this.lockManager.release('IDLE');

      return structuredClone(job);
    } catch {
      job.currentStep = 'RollbackUseCase';
      await this.lockManager.updateActiveStep('RollbackUseCase');

      try {
        await this.rollbackUseCase.execute(context);
        job.status = 'ROLLED_BACK';
        job.currentStep = undefined;
        job.finishedAt = new Date().toISOString();
        job.updatedAt = job.finishedAt;
        await this.stateStore.saveJob(job);
        await this.lockManager.release('ROLLED_BACK');
      } catch (rollbackError) {
        const rbMessage =
          rollbackError instanceof Error ? rollbackError.message : String(rollbackError);
        job.status = 'FAILED';
        job.currentStep = undefined;
        job.error = `${job.error ?? 'Upgrade hatası'} | Rollback hatası: ${rbMessage}`;
        job.finishedAt = new Date().toISOString();
        job.updatedAt = job.finishedAt;
        await context.log('error', `Rollback başarısız oldu: ${rbMessage}`);
        await this.stateStore.saveJob(job);
        await this.lockManager.release('FAILED');
      }

      return structuredClone(job);
    }
  }
}
