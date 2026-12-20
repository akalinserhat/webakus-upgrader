/**
 * Güncelleme Pipeline Adım 2: Git Sürüm Geçişi (GitCheckoutStep).
 * Mevcut ref/commit bilgisini rollback için saklar, etiketleri çeker ve hedef etikete geçer.
 */

import type { IGitService } from '../../../domain/ports.js';
import type { IUpgradeStep, UpgradeContext } from '../IUpgradeStep.js';

export class GitCheckoutStep implements IUpgradeStep {
  public readonly name = 'GitCheckoutStep';

  constructor(private readonly gitService: IGitService) {}

  public async execute(context: UpgradeContext): Promise<void> {
    await context.log('info', 'Mevcut Git sürümü tespit ediliyor...');
    const previousRef = await this.gitService.getCurrentRef(context.webakusDir);
    context.previousRef = previousRef;
    await context.log('info', `Rollback için önceki Git referansı kaydedildi: ${previousRef}`);

    await this.gitService.fetchTags(context.webakusDir, (line) => {
      void context.log('info', line);
    });

    await this.gitService.checkoutRef(context.webakusDir, context.targetTag, (line) => {
      void context.log('info', line);
    });

    await context.log('info', `Hedef sürüm etiketine geçildi: ${context.targetTag}`);
  }
}
