/**
 * Güncelleme Pipeline Adım 1: Veritabanı Yedekleme (BackupStep).
 * postgres_webakus konteynerinden hedef sürüm etiketiyle tarihli pg_dump yedeği alır.
 */

import type { IBackupService } from '../../../domain/ports.js';
import type { IUpgradeStep, UpgradeContext } from '../IUpgradeStep.js';

export class BackupStep implements IUpgradeStep {
  public readonly name = 'BackupStep';

  constructor(private readonly backupService: IBackupService) {}

  public async execute(context: UpgradeContext): Promise<void> {
    await context.log('info', 'Veritabanı yedeği alma adımı başlatıldı.');
    const backup = await this.backupService.createBackup(context.targetTag, (msg) => {
      void context.log('info', msg);
    });
    context.backupFilePath = backup.filePath;
    await context.log('info', 'Veritabanı yedeği başarıyla kaydedildi.', {
      backupFilePath: backup.filePath,
      sizeBytes: backup.sizeBytes,
    });
  }
}
