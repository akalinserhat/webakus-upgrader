/**
 * Genişletilebilir güncelleme adımı (Step Pipeline) sözleşmesi ve bağlam tanımı.
 * Yeni güncelleme adımları bu arayüzü uygulayarak pipeline'a kolayca eklenip çıkarılabilir.
 */

import type { LogLevel } from '../../domain/types.js';

export interface UpgradeContext {
  readonly jobId: string;
  readonly targetTag: string;
  readonly webakusDir: string;
  readonly envFilePath: string;
  readonly composeFile: string;
  previousRef?: string;
  previousVersion?: string;
  backupFilePath?: string;
  log: (level: LogLevel, message: string, metadata?: Record<string, unknown>) => Promise<void>;
}

export interface IUpgradeStep {
  readonly name: string;
  execute(context: UpgradeContext): Promise<void>;
}
