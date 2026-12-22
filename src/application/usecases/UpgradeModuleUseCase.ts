/**
 * Tekil Modül DLL Güncelleme (UpgradeModuleUseCase) kullanım senaryosu.
 * Host UI veya AdminUI konteynerini yeniden başlatmadan yalnızca ilgili modülün
 * Runtime ES Module (index.js + style.css + manifest.json) dosyalarını yerel bir klasörden
 * (sourceDir) veya uzak bir URL/GitHub Release'den (assetBaseUrl) alarak hedef
 * runtime-modules/<scope>/<moduleId>/<version>/ dizinine yazar ve manifest.json'ı atomik günceller.
 */

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { AppError, ValidationError } from '../../domain/errors.js';
import type { UpgraderLockManager } from '../../domain/lock.js';
import type { ILogger, IStateStore } from '../../domain/ports.js';
import type { LogLevel, UpgradeJob } from '../../domain/types.js';
import { assertValidSemverTag } from '../../domain/validation.js';

export type RuntimeModuleScope = 'ui' | 'adminui';

export interface UpgradeModuleInput {
  scope: RuntimeModuleScope;
  moduleId: string;
  version: string;
  sourceDir?: string;
  assetBaseUrl?: string;
  exportName?: string;
}

interface RuntimeManifestFile {
  modules: Record<
    string,
    {
      package: string;
      version: string;
      exportName?: string;
      entry: string;
      style: string | null;
      builtAt: string;
    }
  >;
}

const SAFE_MODULE_ID_REGEX = /^[a-z0-9_-]{2,64}$/;

export class UpgradeModuleUseCase {
  constructor(
    private readonly lockManager: UpgraderLockManager,
    private readonly stateStore: IStateStore,
    private readonly logger: ILogger,
    private readonly runtimeModulesRoot: string,
    private readonly githubToken = '',
  ) {}

  public async execute(input: UpgradeModuleInput): Promise<UpgradeJob> {
    if (!SAFE_MODULE_ID_REGEX.test(input.moduleId)) {
      throw new ValidationError(`Geçersiz modül kimliği: "${input.moduleId}"`, {
        field: 'moduleId',
      });
    }

    if (!input.sourceDir && !input.assetBaseUrl) {
      throw new ValidationError('sourceDir veya assetBaseUrl alanlarından biri zorunludur.');
    }

    const version = assertValidSemverTag(input.version).replace(/^v/, '');
    const jobId = `modupg_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    const stepNames = ['PrepareAndValidateDll', 'CopyDllArtifacts', 'UpdateRuntimeManifest'] as const;

    await this.lockManager.acquire(jobId, stepNames[0]);

    const job: UpgradeJob = {
      jobId,
      type: 'MODULE_UPGRADE',
      status: 'RUNNING',
      targetTag: `${input.moduleId}@${version}`,
      currentStep: stepNames[0],
      steps: stepNames.map((name) => ({ name, status: 'PENDING' })),
      logs: [],
      createdAt: now,
      updatedAt: now,
    };

    await this.stateStore.saveJob(job);
    const jobLogger = this.logger.child({
      jobId,
      useCase: 'UpgradeModuleUseCase',
      scope: input.scope,
      moduleId: input.moduleId,
      version,
    });

    const log = async (level: LogLevel, message: string): Promise<void> => {
      jobLogger[level](message);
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

    const scopeRoot = path.join(this.runtimeModulesRoot, input.scope);
    const targetVersionDir = path.join(scopeRoot, input.moduleId, version);
    const rootManifestPath = path.join(scopeRoot, 'manifest.json');

    let stagingDir = '';
    let isTempStaging = false;
    let hasStyle = false;
    let packageName = `@akalin/${input.moduleId}`;
    let exportName = input.exportName;

    try {
      await runStep(0, async () => {
        if (input.assetBaseUrl) {
          stagingDir = await fs.mkdtemp(path.join(os.tmpdir(), 'webakus-dll-dl-'));
          isTempStaging = true;
          await this.downloadRemoteDll(input.assetBaseUrl, stagingDir, log);
        } else {
          stagingDir = path.resolve(input.sourceDir!);
        }

        const entryFile = path.join(stagingDir, 'index.js');
        try {
          await fs.access(entryFile);
        } catch {
          throw new AppError(`DLL giriş dosyası bulunamadı: ${entryFile}`, {
            code: 'DLL_ENTRY_NOT_FOUND',
            statusCode: 400,
          });
        }

        try {
          await fs.access(path.join(stagingDir, 'style.css'));
          hasStyle = true;
        } catch {
          hasStyle = false;
        }

        try {
          const dllManifestRaw = await fs.readFile(path.join(stagingDir, 'manifest.json'), 'utf8');
          const dllManifest = JSON.parse(dllManifestRaw) as {
            package?: string;
            exportName?: string;
          };
          if (dllManifest.package) packageName = dllManifest.package;
          if (!exportName && dllManifest.exportName) exportName = dllManifest.exportName;
        } catch {
          // manifest.json yoksa varsayılan meta bilgileri kullan
        }

        await log('info', `DLL paketi doğrulandı: ${packageName}@${version} (style: ${hasStyle})`);
      });

      await runStep(1, async () => {
        await fs.mkdir(targetVersionDir, { recursive: true });
        const files = await fs.readdir(stagingDir);
        for (const file of files) {
          const srcFile = path.join(stagingDir, file);
          const stat = await fs.stat(srcFile);
          if (stat.isFile()) {
            await fs.copyFile(srcFile, path.join(targetVersionDir, file));
          }
        }
        await log('info', `DLL dosyaları hedefe kopyalandı: ${targetVersionDir}`);
      });

      await runStep(2, async () => {
        let manifest: RuntimeManifestFile = { modules: {} };
        try {
          const raw = await fs.readFile(rootManifestPath, 'utf8');
          manifest = JSON.parse(raw) as RuntimeManifestFile;
        } catch {
          manifest = { modules: {} };
        }

        manifest.modules = manifest.modules || {};
        const prev = manifest.modules[input.moduleId];
        if (prev?.version) {
          job.previousVersion = prev.version;
        }

        manifest.modules[input.moduleId] = {
          package: packageName,
          version,
          exportName,
          entry: `/runtime-modules/${input.moduleId}/${version}/index.js`,
          style: hasStyle ? `/runtime-modules/${input.moduleId}/${version}/style.css` : null,
          builtAt: new Date().toISOString(),
        };

        await fs.mkdir(path.dirname(rootManifestPath), { recursive: true });
        const tempPath = `${rootManifestPath}.tmp.${process.pid}.${Date.now()}`;
        await fs.writeFile(tempPath, `${JSON.stringify(manifest, null, 2)}\n`, {
          encoding: 'utf8',
          mode: 0o644,
        });
        await fs.rename(tempPath, rootManifestPath);

        await log(
          'info',
          `Runtime manifest güncellendi (${input.scope}): ${input.moduleId} -> v${version}`,
        );
      });

      job.status = 'SUCCEEDED';
      job.currentStep = undefined;
      job.finishedAt = new Date().toISOString();
      job.updatedAt = job.finishedAt;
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
    } finally {
      if (isTempStaging && stagingDir) {
        await fs.rm(stagingDir, { recursive: true, force: true }).catch(() => undefined);
      }
    }
  }

  private async downloadRemoteDll(
    rawBaseUrl: string,
    destDir: string,
    log: (level: LogLevel, message: string) => Promise<void>,
  ): Promise<void> {
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(rawBaseUrl);
    } catch {
      throw new ValidationError(`Geçersiz assetBaseUrl: "${rawBaseUrl}"`);
    }

    if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
      throw new ValidationError('assetBaseUrl yalnızca http veya https protokolünü destekler.');
    }

    const baseUrl = rawBaseUrl.replace(/\/+$/, '');
    const headers: Record<string, string> = {
      'User-Agent': 'Webakus-Upgrader/1.0',
    };
    if (this.githubToken.trim().length > 0) {
      headers.Authorization = `Bearer ${this.githubToken.trim()}`;
    }

    await log('info', `Uzak DLL dosyaları indiriliyor: ${baseUrl}`);

    const downloadFile = async (fileName: string, required: boolean): Promise<void> => {
      const response = await fetch(`${baseUrl}/${fileName}`, {
        headers,
        signal: AbortSignal.timeout(30_000),
      });

      if (!response.ok) {
        if (!required && response.status === 404) {
          return;
        }
        throw new AppError(
          `Uzak DLL dosyası indirilemedi (${fileName} -> HTTP ${response.status}).`,
          {
            code: 'REMOTE_DLL_DOWNLOAD_FAILED',
            statusCode: 502,
          },
        );
      }

      const content = Buffer.from(await response.arrayBuffer());
      await fs.writeFile(path.join(destDir, fileName), content);
    };

    await downloadFile('index.js', true);
    await downloadFile('manifest.json', false);
    await downloadFile('style.css', false);
  }
}
