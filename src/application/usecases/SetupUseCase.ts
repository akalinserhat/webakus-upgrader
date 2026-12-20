/**
 * İlk kurulum (SetupUseCase) kullanım senaryosu.
 * Varsayılan 'image' (Release) modunda kaynak kod indirmeden veya derleme yapmadan
 * GitHub Releases üzerinden son sürümleri bulur, docker-compose.yml ve .env dosyalarını
 * kendisi üretir, hazır GHCR imajlarını çekip tüm Webakus servislerini ayağa kaldırır.
 * İsteğe bağlı 'source' modunda ise git clone + docker compose build akışını çalıştırır.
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
  IReleaseService,
  IStateStore,
} from '../../domain/ports.js';
import type { DeploymentMode, LogLevel, UpgradeJob } from '../../domain/types.js';
import { assertValidGitRef, assertValidGitRepoUrl } from '../../domain/validation.js';
import { ensureWebakusImageComposeFile } from '../../infrastructure/docker/WebakusComposeGenerator.js';

export interface SetupInput {
  deploymentMode: DeploymentMode;
  repoUrl: string;
  githubToken?: string;
  ghcrUsername?: string;
  dockerNetwork?: string;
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
  initialAdmin?: {
    email: string;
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
    private readonly releaseService: IReleaseService,
    private readonly lockManager: UpgraderLockManager,
    private readonly stateStore: IStateStore,
    private readonly logger: ILogger,
  ) {}

  public async execute(input: SetupInput): Promise<UpgradeJob> {
    const isImageMode = input.deploymentMode === 'image';
    const repoUrl = isImageMode ? input.repoUrl : assertValidGitRepoUrl(input.repoUrl);
    const gitRef = assertValidGitRef(input.gitRef);
    const jobId = `setup_${crypto.randomUUID()}`;
    const now = new Date().toISOString();

    const stepNames = isImageMode
      ? (['DockerHealthCheck', 'DiscoverReleases', 'ComposeAndEnvBootstrap', 'DockerPullAndUp'] as const)
      : (['DockerHealthCheck', 'GitCloneOrSync', 'EnvBootstrap', 'DockerComposeUp'] as const);

    await this.lockManager.acquire(jobId, stepNames[0]);

    const job: UpgradeJob = {
      jobId,
      type: 'SETUP',
      status: 'RUNNING',
      targetTag: isImageMode ? 'latest-release' : gitRef,
      currentStep: stepNames[0],
      steps: stepNames.map((name) => ({ name, status: 'PENDING' })),
      logs: [],
      createdAt: now,
      updatedAt: now,
    };

    await this.stateStore.saveJob(job);
    const jobLogger = this.logger.child({ jobId, useCase: 'SetupUseCase', mode: input.deploymentMode });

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

    const resolvedVersions: Record<string, string> = {
      UI_VERSION: '1.0.0',
      ADMINUI_VERSION: '1.0.0',
      API_VERSION: '1.0.0',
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

      if (isImageMode) {
        await runStep(1, async () => {
          await log('info', 'GitHub Releases üzerinden en güncel uygulama sürümleri sorgulanıyor...');
          const releases = await this.releaseService.checkAllReleases();
          for (const rel of releases) {
            if (!rel.latestVersion) continue;
            if (rel.appId === 'webakus-ui') resolvedVersions.UI_VERSION = rel.latestVersion;
            if (rel.appId === 'webakus-adminui') resolvedVersions.ADMINUI_VERSION = rel.latestVersion;
            if (rel.appId === 'webakus-api') resolvedVersions.API_VERSION = rel.latestVersion;
            await log('info', `${rel.name}: hedef release sürümü v${rel.latestVersion}`);
          }
        });

        await runStep(2, async () => {
          const composePath = await ensureWebakusImageComposeFile({
            targetDir: input.webakusDir,
            composeFileName: input.composeFileName,
            dockerNetwork: input.dockerNetwork ?? 'webakus_network',
          });
          await log('info', `Webakus docker-compose.yml oluşturuldu: ${composePath}`);

          const envPath = path.join(input.webakusDir, input.envFileName);
          const jwtSecret = crypto.randomBytes(32).toString('hex');
          await this.envFileService.ensureEnvFileExists(envPath, {
            UI_VERSION: resolvedVersions.UI_VERSION ?? '1.0.0',
            ADMINUI_VERSION: resolvedVersions.ADMINUI_VERSION ?? '1.0.0',
            API_VERSION: resolvedVersions.API_VERSION ?? '1.0.0',
            JWT_SECRET_KEY: jwtSecret,
            POSTGRES_CONTAINER_NAME: input.postgres.host,
            POSTGRES_HOST: input.postgres.host,
            POSTGRES_PORT: String(input.postgres.port),
            POSTGRES_DB: input.postgres.database,
            POSTGRES_USER: input.postgres.user,
            POSTGRES_PASSWORD: input.postgres.password,
            INITIAL_ADMIN_EMAIL: input.initialAdmin?.email ?? '',
            INITIAL_ADMIN_PASSWORD: input.initialAdmin?.password ?? '',
            WEBAKUS_DOCKER_NETWORK: input.dockerNetwork ?? 'webakus_network',
          });
          if (input.initialAdmin?.email) {
            await this.envFileService.upsertValueAtomic(
              envPath,
              'INITIAL_ADMIN_EMAIL',
              input.initialAdmin.email,
            );
          }
          if (input.initialAdmin?.password) {
            await this.envFileService.upsertValueAtomic(
              envPath,
              'INITIAL_ADMIN_PASSWORD',
              input.initialAdmin.password,
            );
          }
          await this.envFileService.upsertValueAtomic(envPath, 'UI_VERSION', resolvedVersions.UI_VERSION ?? '1.0.0');
          await this.envFileService.upsertValueAtomic(envPath, 'ADMINUI_VERSION', resolvedVersions.ADMINUI_VERSION ?? '1.0.0');
          await this.envFileService.upsertValueAtomic(envPath, 'API_VERSION', resolvedVersions.API_VERSION ?? '1.0.0');
          await log('info', `Webakus .env yapılandırması hazırlandı: ${envPath}`);
        });

        await runStep(3, async () => {
          if (input.githubToken) {
            await this.dockerService.loginRegistry(
              'ghcr.io',
              input.ghcrUsername ?? 'akalinserhat',
              input.githubToken,
              (msg) => {
                void log('info', msg);
              },
            );
          }

          await this.dockerService.composePull(input.webakusDir, input.composeFileName, {
            onLog: (msg) => {
              void log('info', msg);
            },
          });

          await this.dockerService.composeUp(input.webakusDir, input.composeFileName, {
            build: false,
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
      } else {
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
      }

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
