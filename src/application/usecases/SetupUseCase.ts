/**
 * İlk kurulum (SetupUseCase) kullanım senaryosu.
 * CLI veya ilk kurulum scriptleri üzerinden çağrılarak Docker sağlığını kontrol eder,
 * Webakus deposunu klonlar/günceller, .env dosyasını hazırlar ve servisleri ayağa kaldırır.
 */

import crypto from 'node:crypto';
import path from 'node:path';
import { AppError } from '../../domain/errors.js';
import type { UpgraderLockManager } from '../../domain/lock.js';
import type {
  IDockerService,
  IEnvFileService,
  IGitService,
  ILogger,
  IStateStore,
} from '../../domain/ports.js';
import type { LogLevel, UpgradeJob } from '../../domain/types.js';
import { assertValidGitRef, assertValidGitRepoUrl } from '../../domain/validation.js';

export interface SetupInput {
  repoUrl: string;
  githubToken?: string;
  gitRef: string;
  webakusDir: string;
  envFileName: string;
  composeFileName: string;
  postgres: {
    host: string;
    port: number;
    database: string;
    user: string;
    password: string;
  };
  healthcheckTimeoutMs: number;
  healthcheckIntervalMs: number;
  onProgress?: (line: string) => void;
}

export class SetupUseCase {
  constructor(
    private readonly gitService: IGitService,
    private readonly envFileService: IEnvFileService,
    private readonly dockerService: IDockerService,
    private readonly lockManager: UpgraderLockManager,
    private readonly stateStore: IStateStore,
    private readonly logger: ILogger,
  ) {}

  public async execute(input: SetupInput): Promise<UpgradeJob> {
    const repoUrl = assertValidGitRepoUrl(input.repoUrl);
    const gitRef = assertValidGitRef(input.gitRef);
    const jobId = `setup_${crypto.randomUUID()}`;
    const now = new Date().toISOString();

    const stepNames = [
      'DockerHealthCheck',
      'GitCloneOrSync',
      'EnvBootstrap',
      'DockerComposeUp',
    ] as const;

    await this.lockManager.acquire(jobId, stepNames[0]);

    const job: UpgradeJob = {
      jobId,
      type: 'SETUP',
      status: 'RUNNING',
      targetTag: gitRef,
      currentStep: stepNames[0],
      steps: stepNames.map((name) => ({ name, status: 'PENDING' })),
      logs: [],
      createdAt: now,
      updatedAt: now,
    };

    await this.stateStore.saveJob(job);
    const jobLogger = this.logger.child({ jobId, useCase: 'SetupUseCase' });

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
        await log('info', 'Docker ve Docker Compose sağlık kontrolü yapılıyor...');
        const health = await this.dockerService.checkHealth();
        if (!health.healthy) {
          throw new AppError(`Docker erişilebilir değil: ${health.error ?? 'bilinmeyen hata'}`, {
            code: 'DOCKER_UNAVAILABLE',
            statusCode: 503,
          });
        }
        await log(
          'info',
          `Docker hazır (Engine: ${health.dockerVersion ?? '-'}, Compose: ${health.composeVersion ?? '-'}).`,
        );
      });

      await runStep(1, async () => {
        const isRepo = await this.gitService.isRepository(input.webakusDir);
        if (!isRepo) {
          await this.gitService.cloneRepository(
            repoUrl,
            input.webakusDir,
            gitRef,
            input.githubToken,
            (msg) => {
              void log('info', msg);
            },
          );
        } else {
          await log('info', 'Mevcut Webakus deposu bulundu; güncel etiketler çekiliyor...');
          await this.gitService.fetchTags(input.webakusDir, (msg) => {
            void log('info', msg);
          });
          await this.gitService.checkoutRef(input.webakusDir, gitRef, (msg) => {
            void log('info', msg);
          });
        }
      });

      await runStep(2, async () => {
        const envPath = path.join(input.webakusDir, input.envFileName);
        await log('info', `Webakus ortam dosyası hazırlanıyor: ${envPath}`);
        await this.envFileService.ensureEnvFileExists(envPath, {
          APP_VERSION: gitRef,
          POSTGRES_HOST: input.postgres.host,
          POSTGRES_PORT: String(input.postgres.port),
          POSTGRES_DB: input.postgres.database,
          POSTGRES_USER: input.postgres.user,
          POSTGRES_PASSWORD: input.postgres.password,
        });
        await this.envFileService.upsertValueAtomic(envPath, 'APP_VERSION', gitRef);
        await log('info', 'Webakus .env yapılandırması doğrulandı.');
      });

      await runStep(3, async () => {
        await this.dockerService.composeUp(input.webakusDir, input.composeFileName, {
          build: true,
          onLog: (msg) => {
            void log('info', msg);
          },
        });
        await this.dockerService.waitForContainersHealthy(
          input.webakusDir,
          input.composeFileName,
          input.healthcheckTimeoutMs,
          input.healthcheckIntervalMs,
          (msg) => {
            void log('info', msg);
          },
        );
      });

      job.status = 'SUCCEEDED';
      job.currentStep = undefined;
      job.finishedAt = new Date().toISOString();
      job.updatedAt = job.finishedAt;
      await log('info', 'Webakus ilk kurulumu başarıyla tamamlandı.');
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
