/**
 * Ortam değişkenlerini (.env) Zod şeması ile fail-fast doğrulayan yapılandırma modülü.
 * Tüm dosya yolları path.resolve/path.join ile platformdan bağımsız çözümlenir.
 */

import path from 'node:path';
import dotenv from 'dotenv';
import { z } from 'zod';
import { SAFE_CONTAINER_NAME_REGEX, SAFE_GIT_REF_REGEX } from '../../domain/validation.js';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('production'),
  DEPLOYMENT_MODE: z.enum(['image', 'source']).default('image'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4090),
  HOST: z.string().min(1).default('0.0.0.0'),
  LOG_LEVEL: z.enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal']).default('info'),

  UPDATER_SECRET: z
    .string()
    .min(16, 'UPDATER_SECRET güvenlik için en az 16 karakter olmalıdır.'),

  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60_000),
  RATE_LIMIT_MAX_REQUESTS: z.coerce.number().int().positive().default(60),

  BASE_DOCKER_DIR: z.string().min(1).default(path.resolve(process.cwd(), 'workspace')),
  WEBAKUS_DIR: z.string().optional(),
  POSTGRES_BACKUP_DIR: z.string().optional(),
  STATE_DIR: z.string().min(1).default(path.resolve(process.cwd(), 'data')),
  RUNTIME_MODULES_DIR: z.string().optional(),
  APPS_CONFIG_PATH: z.string().min(1).default(path.resolve(process.cwd(), 'apps.json')),
  WEBAKUS_ENV_FILE: z.string().min(1).default('.env'),
  WEBAKUS_COMPOSE_FILE: z.string().min(1).default('docker-compose.yml'),

  WEBAKUS_REPO_URL: z.string().min(1).default('https://github.com/akalinserhat/webakus.git'),
  GITHUB_TOKEN: z.string().optional().default(''),
  GHCR_USERNAME: z.string().min(1).default('akalinserhat'),
  WEBAKUS_DOCKER_NETWORK: z.string().min(1).default('webakus_network'),
  DEFAULT_GIT_REF: z
    .string()
    .regex(SAFE_GIT_REF_REGEX, 'DEFAULT_GIT_REF geçerli bir Git referansı olmalıdır.')
    .default('main'),

  POSTGRES_CONTAINER_NAME: z
    .string()
    .regex(SAFE_CONTAINER_NAME_REGEX, 'Geçersiz POSTGRES_CONTAINER_NAME değeri.')
    .default('postgres_webakus'),
  POSTGRES_HOST: z.string().min(1).default('postgres_webakus'),
  POSTGRES_PORT: z.coerce.number().int().min(1).max(65535).default(5432),
  POSTGRES_DB: z.string().min(1).default('webakus'),
  POSTGRES_USER: z.string().min(1).default('webakus'),
  POSTGRES_PASSWORD: z.string().min(1).default('postgres'),

  INITIAL_ADMIN_EMAIL: z.string().optional().default(''),
  INITIAL_ADMIN_PASSWORD: z.string().optional().default(''),

  COMMAND_TIMEOUT_MS: z.coerce.number().int().positive().default(600_000),
  HEALTHCHECK_TIMEOUT_MS: z.coerce.number().int().positive().default(120_000),
  HEALTHCHECK_INTERVAL_MS: z.coerce.number().int().positive().default(5_000),
  WEBAKUS_HEALTHCHECK_URL: z.string().optional().default(''),
});

export interface AppConfig {
  nodeEnv: 'development' | 'production' | 'test';
  deploymentMode: 'image' | 'source';
  port: number;
  host: string;
  logLevel: 'trace' | 'debug' | 'info' | 'warn' | 'error' | 'fatal';
  updaterSecret: string;
  rateLimitWindowMs: number;
  rateLimitMaxRequests: number;
  baseDockerDir: string;
  webakusDir: string;
  postgresBackupDir: string;
  stateDir: string;
  runtimeModulesDir: string;
  appsConfigPath: string;
  webakusEnvFile: string;
  webakusComposeFile: string;
  webakusRepoUrl: string;
  githubToken: string;
  ghcrUsername: string;
  dockerNetwork: string;
  defaultGitRef: string;
  postgres: {
    containerName: string;
    host: string;
    port: number;
    database: string;
    user: string;
    password: string;
  };
  initialAdmin: {
    email: string;
    password: string;
  };
  commandTimeoutMs: number;
  healthcheckTimeoutMs: number;
  healthcheckIntervalMs: number;
  webakusHealthcheckUrl: string;
}

export function loadConfig(envSource: NodeJS.ProcessEnv = process.env): AppConfig {
  dotenv.config();

  const parsed = envSchema.safeParse(envSource);
  if (!parsed.success) {
    const formattedErrors = parsed.error.issues
      .map((issue) => `  - ${issue.path.join('.') || 'root'}: ${issue.message}`)
      .join('\n');
    throw new Error(`Ortam yapılandırması (.env) doğrulaması başarısız:\n${formattedErrors}`);
  }

  const data = parsed.data;
  const baseDockerDir = path.resolve(data.BASE_DOCKER_DIR);
  const webakusDir = data.WEBAKUS_DIR
    ? path.resolve(data.WEBAKUS_DIR)
    : path.join(baseDockerDir, 'webakus');
  const postgresBackupDir = data.POSTGRES_BACKUP_DIR
    ? path.resolve(data.POSTGRES_BACKUP_DIR)
    : path.join(baseDockerDir, 'backups', 'postgres');
  const stateDir = path.resolve(data.STATE_DIR);

  return {
    nodeEnv: data.NODE_ENV,
    deploymentMode: data.DEPLOYMENT_MODE,
    port: data.PORT,
    host: data.HOST,
    logLevel: data.LOG_LEVEL,
    updaterSecret: data.UPDATER_SECRET,
    rateLimitWindowMs: data.RATE_LIMIT_WINDOW_MS,
    rateLimitMaxRequests: data.RATE_LIMIT_MAX_REQUESTS,
    baseDockerDir,
    webakusDir,
    postgresBackupDir,
    stateDir,
    runtimeModulesDir: data.RUNTIME_MODULES_DIR
      ? path.resolve(data.RUNTIME_MODULES_DIR)
      : path.join(webakusDir, 'runtime-modules'),
    appsConfigPath: path.resolve(data.APPS_CONFIG_PATH),
    webakusEnvFile: data.WEBAKUS_ENV_FILE,
    webakusComposeFile: data.WEBAKUS_COMPOSE_FILE,
    webakusRepoUrl: data.WEBAKUS_REPO_URL,
    githubToken: data.GITHUB_TOKEN,
    ghcrUsername: data.GHCR_USERNAME,
    dockerNetwork: data.WEBAKUS_DOCKER_NETWORK,
    defaultGitRef: data.DEFAULT_GIT_REF,
    postgres: {
      containerName: data.POSTGRES_CONTAINER_NAME,
      host: data.POSTGRES_HOST,
      port: data.POSTGRES_PORT,
      database: data.POSTGRES_DB,
      user: data.POSTGRES_USER,
      password: data.POSTGRES_PASSWORD,
    },
    initialAdmin: {
      email: data.INITIAL_ADMIN_EMAIL,
      password: data.INITIAL_ADMIN_PASSWORD,
    },
    commandTimeoutMs: data.COMMAND_TIMEOUT_MS,
    healthcheckTimeoutMs: data.HEALTHCHECK_TIMEOUT_MS,
    healthcheckIntervalMs: data.HEALTHCHECK_INTERVAL_MS,
    webakusHealthcheckUrl: data.WEBAKUS_HEALTHCHECK_URL,
  };
}
