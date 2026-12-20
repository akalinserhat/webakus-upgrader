/**
 * Otomatik geri alma (RollbackUseCase) kullanım senaryosu.
 * Güncelleme pipeline'ında hata oluştuğunda önceki Git referansına, önceki APP_VERSION değerine
 * ve önceki Docker çalışma durumuna güvenli biçimde geri döner.
 */

import { RollbackError } from '../../domain/errors.js';
import type { IDockerService, IEnvFileService, IGitService, ILogger } from '../../domain/ports.js';
import type { UpgradeContext } from '../pipeline/IUpgradeStep.js';

export interface RollbackOptions {
  deploymentMode?: 'image' | 'source';
  healthcheckTimeoutMs: number;
  healthcheckIntervalMs: number;
}

export class RollbackUseCase {
  constructor(
    private readonly gitService: IGitService,
    private readonly envFileService: IEnvFileService,
    private readonly dockerService: IDockerService,
    private readonly logger: ILogger,
    private readonly options: RollbackOptions,
  ) {}

  public async execute(context: UpgradeContext): Promise<void> {
    const log = this.logger.child({ jobId: context.jobId, useCase: 'RollbackUseCase' });
    log.warn('Otomatik rollback süreci başlatılıyor', {
      previousRef: context.previousRef,
      previousVersion: context.previousVersion,
    });
    await context.log('warn', 'Hata tespit edildi; otomatik geri alma (rollback) başlatılıyor...');

    const errors: string[] = [];

    if (context.previousRef) {
      try {
        await context.log('warn', `Git önceki referansa geri alınıyor: ${context.previousRef}`);
        await this.gitService.checkoutRef(context.webakusDir, context.previousRef, (line) => {
          void context.log('info', line);
        });
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        errors.push(`Git rollback hatası: ${msg}`);
        await context.log('error', `Git rollback başarısız: ${msg}`);
      }
    }

    if (context.previousVersion) {
      try {
        await context.log(
          'warn',
          `APP_VERSION önceki değere geri alınıyor: ${context.previousVersion}`,
        );
        await this.envFileService.upsertValueAtomic(
          context.envFilePath,
          'APP_VERSION',
          context.previousVersion,
        );
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        errors.push(`Env rollback hatası: ${msg}`);
        await context.log('error', `Env rollback başarısız: ${msg}`);
      }
    }

    if (context.previousRef || context.previousVersion) {
      try {
        await context.log('warn', 'Önceki sürüm için Docker konteynerleri yeniden ayağa kaldırılıyor...');
        await this.dockerService.composeUp(context.webakusDir, context.composeFile, {
          build: this.options.deploymentMode !== 'image',
          onLog: (line) => {
            void context.log('info', line);
          },
        });
        await this.dockerService.waitForContainersHealthy(
          context.webakusDir,
          context.composeFile,
          this.options.healthcheckTimeoutMs,
          this.options.healthcheckIntervalMs,
          (line) => {
            void context.log('info', line);
          },
        );
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        errors.push(`Docker rollback hatası: ${msg}`);
        await context.log('error', `Docker rollback başarısız: ${msg}`);
      }
    }

    if (errors.length > 0) {
      log.error('Rollback sırasında hata(lar) oluştu', { errors });
      throw new RollbackError(`Rollback kısmen veya tamamen başarısız oldu: ${errors.join(' | ')}`, {
        errors,
      });
    }

    log.info('Rollback başarıyla tamamlandı');
    await context.log('warn', 'Otomatik rollback başarıyla tamamlandı; önceki sürüme dönüldü.');
  }
}
