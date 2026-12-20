/**
 * Güncelleme Pipeline Adım 3: Ortam Dosyası Sürüm Güncelleme (EnvUpdateStep).
 * Webakus .env dosyasındaki APP_VERSION değerini rollback için okuyup atomik olarak günceller.
 */

import type { IEnvFileService } from '../../../domain/ports.js';
import type { IUpgradeStep, UpgradeContext } from '../IUpgradeStep.js';

export class EnvUpdateStep implements IUpgradeStep {
  public readonly name = 'EnvUpdateStep';

  constructor(private readonly envFileService: IEnvFileService) {}

  public async execute(context: UpgradeContext): Promise<void> {
    const previousVersion = await this.envFileService.readValue(
      context.envFilePath,
      'APP_VERSION',
    );
    context.previousVersion = previousVersion;

    await context.log('info', `APP_VERSION güncelleniyor: ${previousVersion ?? '(yok)'} -> ${context.targetTag}`);
    await this.envFileService.upsertValueAtomic(
      context.envFilePath,
      'APP_VERSION',
      context.targetTag,
    );
    await context.log('info', 'APP_VERSION atomik olarak güncellendi.');
  }
}
