/**
 * Bağımlılık Enjeksiyonu Merkezi (Composition Root).
 * Tüm adaptörleri, port implementasyonlarını, pipeline adımlarını ve kullanım senaryolarını
 * tek merkezden oluşturur ve birbirine bağlar.
 */

import { BackupStep } from './application/pipeline/steps/BackupStep.js';
import { DockerDeployStep } from './application/pipeline/steps/DockerDeployStep.js';
import { EnvUpdateStep } from './application/pipeline/steps/EnvUpdateStep.js';
import { GitCheckoutStep } from './application/pipeline/steps/GitCheckoutStep.js';
import { RollbackUseCase } from './application/usecases/RollbackUseCase.js';
import { SetupUseCase } from './application/usecases/SetupUseCase.js';
import { UninstallUseCase } from './application/usecases/UninstallUseCase.js';
import { UpgradeModuleUseCase } from './application/usecases/UpgradeModuleUseCase.js';
import { UpgradeUseCase } from './application/usecases/UpgradeUseCase.js';
import { UpgraderLockManager } from './domain/lock.js';
import type {
  IBackupService,
  ICommandRunner,
  IDockerService,
  IEnvFileService,
  IGitService,
  ILogger,
  IReleaseService,
  IStateStore,
} from './domain/ports.js';
import type { ManagedAppDefinition } from './domain/types.js';
import { PostgresBackupAdapter } from './infrastructure/backup/PostgresBackupAdapter.js';
import { loadAppRegistry } from './infrastructure/config/appRegistry.js';
import { type AppConfig, loadConfig } from './infrastructure/config/env.js';
import { DockerComposeAdapter } from './infrastructure/docker/DockerComposeAdapter.js';
import { EnvFileAdapter } from './infrastructure/env/EnvFileAdapter.js';
import { GitAdapter } from './infrastructure/git/GitAdapter.js';
import { PinoLoggerAdapter } from './infrastructure/logging/pinoLogger.js';
import { ChildProcessRunner } from './infrastructure/process/ChildProcessRunner.js';
import { GitHubReleaseAdapter } from './infrastructure/releases/GitHubReleaseAdapter.js';
import { JsonStateStore } from './infrastructure/state/JsonStateStore.js';

export interface AppContainer {
  config: AppConfig;
  logger: ILogger;
  stateStore: IStateStore;
  lockManager: UpgraderLockManager;
  commandRunner: ICommandRunner;
  gitService: IGitService;
  dockerService: IDockerService;
  backupService: IBackupService;
  envFileService: IEnvFileService;
  releaseService: IReleaseService;
  managedApps: ManagedAppDefinition[];
  rollbackUseCase: RollbackUseCase;
  upgradeUseCase: UpgradeUseCase;
  setupUseCase: SetupUseCase;
  uninstallUseCase: UninstallUseCase;
  upgradeModuleUseCase: UpgradeModuleUseCase;
}

export async function createContainer(options?: {
  envSource?: NodeJS.ProcessEnv;
  prettyLogs?: boolean;
}): Promise<AppContainer> {
  const config = loadConfig(options?.envSource);
  const logger = PinoLoggerAdapter.create({
    level: config.logLevel,
    pretty: options?.prettyLogs ?? config.nodeEnv === 'development',
  });

  const stateStore: IStateStore = new JsonStateStore(config.stateDir);
  await stateStore.init();

  const lockManager = new UpgraderLockManager(stateStore);
  await lockManager.initialize();

  const commandRunner: ICommandRunner = new ChildProcessRunner(config.commandTimeoutMs);
  const gitService: IGitService = new GitAdapter(commandRunner);
  const dockerService: IDockerService = new DockerComposeAdapter(commandRunner);
  const envFileService: IEnvFileService = new EnvFileAdapter();
  const managedApps = await loadAppRegistry(config.appsConfigPath);
  const releaseService: IReleaseService = new GitHubReleaseAdapter(
    managedApps,
    config.baseDockerDir,
    config.githubToken,
    logger,
  );
  const backupService: IBackupService = new PostgresBackupAdapter(commandRunner, {
    containerName: config.postgres.containerName,
    database: config.postgres.database,
    user: config.postgres.user,
    password: config.postgres.password,
    backupDir: config.postgresBackupDir,
  });

  const pipelineSteps =
    config.deploymentMode === 'image'
      ? [
          new BackupStep(backupService),
          new EnvUpdateStep(envFileService),
          new DockerDeployStep(dockerService, {
            deploymentMode: 'image',
            githubToken: config.githubToken,
            ghcrUsername: config.ghcrUsername,
            healthcheckTimeoutMs: config.healthcheckTimeoutMs,
            healthcheckIntervalMs: config.healthcheckIntervalMs,
            healthcheckUrl: config.webakusHealthcheckUrl,
          }),
        ]
      : [
          new BackupStep(backupService),
          new GitCheckoutStep(gitService),
          new EnvUpdateStep(envFileService),
          new DockerDeployStep(dockerService, {
            deploymentMode: 'source',
            healthcheckTimeoutMs: config.healthcheckTimeoutMs,
            healthcheckIntervalMs: config.healthcheckIntervalMs,
            healthcheckUrl: config.webakusHealthcheckUrl,
          }),
        ];

  const rollbackUseCase = new RollbackUseCase(
    gitService,
    envFileService,
    dockerService,
    logger,
    {
      deploymentMode: config.deploymentMode,
      healthcheckTimeoutMs: config.healthcheckTimeoutMs,
      healthcheckIntervalMs: config.healthcheckIntervalMs,
    },
  );

  const upgradeUseCase = new UpgradeUseCase(
    pipelineSteps,
    rollbackUseCase,
    lockManager,
    stateStore,
    logger,
    {
      webakusDir: config.webakusDir,
      webakusEnvFile: config.webakusEnvFile,
      webakusComposeFile: config.webakusComposeFile,
    },
  );

  const setupUseCase = new SetupUseCase(
    gitService,
    envFileService,
    dockerService,
    releaseService,
    lockManager,
    stateStore,
    logger,
  );

  const uninstallUseCase = new UninstallUseCase(
    dockerService,
    lockManager,
    stateStore,
    logger,
  );

  const upgradeModuleUseCase = new UpgradeModuleUseCase(
    lockManager,
    stateStore,
    logger,
    config.runtimeModulesDir,
    config.githubToken,
  );

  return {
    config,
    logger,
    stateStore,
    lockManager,
    commandRunner,
    gitService,
    dockerService,
    backupService,
    envFileService,
    releaseService,
    managedApps,
    rollbackUseCase,
    upgradeUseCase,
    setupUseCase,
    uninstallUseCase,
    upgradeModuleUseCase,
  };
}
