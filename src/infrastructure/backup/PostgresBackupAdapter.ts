/**
 * PostgreSQL veritabanı yedekleme adaptörü.
 * Mevcut postgres_webakus konteyneri üzerinden pg_dump çalıştırarak tarihli yedek dosyasını
 * shell kullanmadan doğrudan hedef dizine atomik olarak yazar.
 */

import path from 'node:path';
import { AppError } from '../../domain/errors.js';
import type { IBackupService, ICommandRunner } from '../../domain/ports.js';
import type { BackupResult } from '../../domain/types.js';
import { assertValidContainerName } from '../../domain/validation.js';

export interface PostgresBackupConfig {
  containerName: string;
  database: string;
  user: string;
  password: string;
  backupDir: string;
}

export class PostgresBackupAdapter implements IBackupService {
  constructor(
    private readonly commandRunner: ICommandRunner,
    private readonly config: PostgresBackupConfig,
  ) {}

  public async createBackup(
    tagOrLabel: string,
    onLog?: (message: string) => void,
  ): Promise<BackupResult> {
    const safeContainer = assertValidContainerName(this.config.containerName);
    const sanitizedLabel = tagOrLabel.replace(/[^A-Za-z0-9._-]/g, '_');
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const fileName = `${this.config.database}_${sanitizedLabel}_${timestamp}.sql`;
    const filePath = path.join(this.config.backupDir, fileName);

    onLog?.(
      `PostgreSQL yedeği alınıyor (konteyner: ${safeContainer}, hedef: ${fileName})...`,
    );

    const args = [
      'exec',
      '-e',
      `PGPASSWORD=${this.config.password}`,
      safeContainer,
      'pg_dump',
      '-U',
      this.config.user,
      '-d',
      this.config.database,
      '--clean',
      '--if-exists',
      '--no-owner',
      '--no-privileges',
    ];

    const result = await this.commandRunner.runToFile('docker', args, filePath, {
      onStderrLine: onLog,
    });

    if (result.sizeBytes === 0) {
      throw new AppError('Oluşturulan PostgreSQL yedek dosyası boş (0 bayt).', {
        code: 'EMPTY_BACKUP_FILE',
        statusCode: 500,
        details: { filePath },
      });
    }

    onLog?.(`Veritabanı yedeği tamamlandı: ${fileName} (${result.sizeBytes} bayt).`);

    return {
      filePath,
      sizeBytes: result.sizeBytes,
      createdAt: new Date().toISOString(),
    };
  }
}
