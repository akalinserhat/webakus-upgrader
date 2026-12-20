/**
 * Hexagonal Architecture port (arayüz) tanımları.
 * Application katmanı yalnızca bu arayüzlere bağımlıdır; somut adaptörler infrastructure katmanında uygulanır.
 */

import type {
  AppReleaseStatus,
  BackupResult,
  CommandOptions,
  CommandResult,
  DockerHealthResult,
  JobLogEntry,
  UpgraderState,
  UpgraderStatusSnapshot,
  UpgradeJob,
} from './types.js';

export interface ICommandRunner {
  run(command: string, args: readonly string[], options?: CommandOptions): Promise<CommandResult>;
  runToFile(
    command: string,
    args: readonly string[],
    outputFilePath: string,
    options?: CommandOptions,
  ): Promise<{ exitCode: number; stderr: string; durationMs: number; sizeBytes: number }>;
}

export interface IBackupService {
  createBackup(
    tagOrLabel: string,
    onLog?: (message: string) => void,
  ): Promise<BackupResult>;
}

export interface IGitService {
  isRepository(directory: string): Promise<boolean>;
  cloneRepository(
    repoUrl: string,
    targetDir: string,
    ref: string,
    githubToken?: string,
    onLog?: (message: string) => void,
  ): Promise<void>;
  getCurrentRef(directory: string): Promise<string>;
  fetchTags(directory: string, onLog?: (message: string) => void): Promise<void>;
  checkoutRef(directory: string, ref: string, onLog?: (message: string) => void): Promise<void>;
}

export interface IDockerService {
  checkHealth(): Promise<DockerHealthResult>;
  loginRegistry(
    registry: string,
    username: string,
    token: string,
    onLog?: (line: string) => void,
  ): Promise<void>;
  composePull(
    projectDir: string,
    composeFile: string,
    options?: { service?: string; onLog?: (line: string) => void },
  ): Promise<void>;
  composeUp(
    projectDir: string,
    composeFile: string,
    options?: { build?: boolean; service?: string; onLog?: (line: string) => void },
  ): Promise<void>;
  composeDown(
    projectDir: string,
    composeFile: string,
    options?: { removeVolumes?: boolean; onLog?: (line: string) => void },
  ): Promise<void>;
  waitForContainersHealthy(
    projectDir: string,
    composeFile: string,
    timeoutMs: number,
    intervalMs: number,
    onLog?: (message: string) => void,
  ): Promise<void>;
  isContainerRunning(containerName: string): Promise<boolean>;
}

export interface IEnvFileService {
  readValue(envFilePath: string, key: string): Promise<string | undefined>;
  upsertValueAtomic(envFilePath: string, key: string, value: string): Promise<void>;
  ensureEnvFileExists(envFilePath: string, defaults: Record<string, string>): Promise<void>;
}

export interface IStateStore {
  init(): Promise<void>;
  getStatusSnapshot(): Promise<UpgraderStatusSnapshot>;
  setSystemState(
    state: UpgraderState,
    activeJobId: string | null,
    activeStep: string | null,
  ): Promise<void>;
  saveJob(job: UpgradeJob): Promise<void>;
  appendJobLog(jobId: string, entry: JobLogEntry): Promise<void>;
  getJob(jobId: string): Promise<UpgradeJob | null>;
  listJobs(limit?: number): Promise<UpgradeJob[]>;
}

export interface IReleaseService {
  checkAllReleases(): Promise<AppReleaseStatus[]>;
}

export interface ILogger {
  debug(message: string, meta?: Record<string, unknown>): void;
  info(message: string, meta?: Record<string, unknown>): void;
  warn(message: string, meta?: Record<string, unknown>): void;
  error(message: string, meta?: Record<string, unknown>): void;
  child(bindings: Record<string, unknown>): ILogger;
}
