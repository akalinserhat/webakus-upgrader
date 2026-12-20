/**
 * Güncelleme Pipeline Adım 3: Ortam Dosyası Sürüm Güncelleme (EnvUpdateStep).
 * Webakus .env dosyasındaki APP_VERSION değerini rollback için okuyup atomik olarak günceller.
 */

import type { IEnvFileService } from '../../../domain/ports.js';
import type { IUpgradeStep, UpgradeContext } from '../IUpgradeStep.js';

function resolveEnvKeyAndValue(targetTag: string): { key: string; value: string } {
  if (targetTag.startsWith('ui-v')) {
    return { key: 'UI_VERSION', value: targetTag.slice(4) };
  }
  if (targetTag.startsWith('adminui-v')) {
    return { key: 'ADMINUI_VERSION', value: targetTag.slice(9) };
  }
  if (targetTag.startsWith('api-v')) {
    return { key: 'API_VERSION', value: targetTag.slice(5) };
  }
  return { key: 'APP_VERSION', value: targetTag };
}

export class EnvUpdateStep implements IUpgradeStep {
  public readonly name = 'EnvUpdateStep';

  constructor(private readonly envFileService: IEnvFileService) {}

  public async execute(context: UpgradeContext): Promise<void> {
    const { key, value } = resolveEnvKeyAndValue(context.targetTag);
    const previousVersion = await this.envFileService.readValue(context.envFilePath, key);
    context.previousVersion = previousVersion;

    await context.log('info', `${key} güncelleniyor: ${previousVersion ?? '(yok)'} -> ${value}`);
    await this.envFileService.upsertValueAtomic(context.envFilePath, key, value);
    if (key !== 'APP_VERSION') {
      await this.envFileService.upsertValueAtomic(context.envFilePath, 'APP_VERSION', context.targetTag);
    }
    await context.log('info', `${key} atomik olarak güncellendi.`);
  }
}
