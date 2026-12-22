/**
 * Domain katmanı temel tip, varlık ve durum makinesi tanımları.
 * Kurulum, sürüm yükseltme ve geri alma (rollback) işlerinin yaşam döngüsünü modeller.
 */

export type UpgraderState = 'IDLE' | 'RUNNING' | 'FAILED' | 'ROLLED_BACK';

export type JobType = 'SETUP' | 'UPGRADE' | 'ROLLBACK' | 'UNINSTALL' | 'MODULE_UPGRADE';

export type JobStatus = 'PENDING' | 'RUNNING' | 'SUCCEEDED' | 'FAILED' | 'ROLLED_BACK';

export type StepStatus = 'PENDING' | 'RUNNING' | 'SUCCEEDED' | 'FAILED' | 'SKIPPED';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface JobLogEntry {
  timestamp: string;
  level: LogLevel;
  step?: string;
  message: string;
  metadata?: Record<string, unknown>;
}

export interface StepExecutionRecord {
  name: string;
  status: StepStatus;
  startedAt?: string;
  finishedAt?: string;
  error?: string;
}

export interface UpgradeJob {
  jobId: string;
  type: JobType;
  status: JobStatus;
  targetTag?: string;
  previousRef?: string;
  previousVersion?: string;
  backupFilePath?: string;
  currentStep?: string;
  steps: StepExecutionRecord[];
  logs: JobLogEntry[];
  error?: string;
  createdAt: string;
  updatedAt: string;
  finishedAt?: string;
}

export interface UpgraderStatusSnapshot {
  state: UpgraderState;
  activeJobId: string | null;
  activeStep: string | null;
  lastJob: UpgradeJob | null;
  updatedAt: string;
}

export interface CommandOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
  stdin?: string;
  onStdoutLine?: (line: string) => void;
  onStderrLine?: (line: string) => void;
}

export interface CommandResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  durationMs: number;
}

export interface BackupResult {
  filePath: string;
  sizeBytes: number;
  createdAt: string;
}

export interface DockerHealthResult {
  healthy: boolean;
  dockerVersion?: string;
  composeVersion?: string;
  error?: string;
}

export interface PersistedStateData {
  state: UpgraderState;
  activeJobId: string | null;
  activeStep: string | null;
  updatedAt: string;
  jobs: Record<string, UpgradeJob>;
}

export type DeploymentMode = 'image' | 'source';

export interface ManagedAppDefinition {
  id: string;
  name: string;
  repo: string;
  image?: string;
  directory: string;
  versionFile: string;
  releaseTagPrefix: string;
  envVersionKey?: string;
  composeFile: string;
  composeService?: string;
  requiresDbBackup: boolean;
}

export interface AppReleaseStatus {
  appId: string;
  name: string;
  repo: string;
  currentVersion: string;
  latestVersion: string | null;
  latestTag: string | null;
  hasUpdate: boolean;
  releaseName: string | null;
  releaseNotes: string | null;
  releaseUrl: string | null;
  publishedAt: string | null;
  minMobileVersion?: string;
}
