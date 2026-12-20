/**
 * Domain güvenlik doğrulama ve adaptör komut argümanı birim testleri.
 * SemVer etiketleri, Git referansları ve PostgreSQL yedekleme komut argümanlarını test eder.
 */

import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { ValidationError } from '../src/domain/errors.js';
import type { ICommandRunner } from '../src/domain/ports.js';
import {
  assertValidContainerName,
  assertValidGitRef,
  assertValidSemverTag,
  compareSemver,
} from '../src/domain/validation.js';
import { PostgresBackupAdapter } from '../src/infrastructure/backup/PostgresBackupAdapter.js';

describe('Domain güvenlik doğrulamaları', () => {
  it('geçerli SemVer ve uygulama ön ekli etiketleri kabul etmelidir', () => {
    expect(assertValidSemverTag('v1.0.0')).toBe('v1.0.0');
    expect(assertValidSemverTag('ui-v1.2.0')).toBe('ui-v1.2.0');
    expect(assertValidSemverTag('adminui-v1.0.1-rc.1')).toBe('adminui-v1.0.1-rc.1');
    expect(assertValidSemverTag('api-v2.3.4+build.42')).toBe('api-v2.3.4+build.42');
  });

  it('compareSemver sürümleri doğru karşılaştırmalıdır', () => {
    expect(compareSemver('1.2.0', '1.1.9')).toBe(1);
    expect(compareSemver('ui-v1.2.0', '1.2.0')).toBe(0);
    expect(compareSemver('1.0.0', '1.0.1')).toBe(-1);
  });

  it('shell metakarakter içeren etiketleri reddetmelidir', () => {
    expect(() => assertValidSemverTag('v1.0.0 && whoami')).toThrow(ValidationError);
    expect(() => assertValidSemverTag('$(cat /etc/passwd)')).toThrow(ValidationError);
    expect(() => assertValidSemverTag('../v1.0.0')).toThrow(ValidationError);
  });

  it('tehlikeli Git referanslarını ve konteyner adlarını reddetmelidir', () => {
    expect(() => assertValidGitRef('--upload-pack=evil')).toThrow(ValidationError);
    expect(() => assertValidGitRef('main..dev')).toThrow(ValidationError);
    expect(() => assertValidContainerName('postgres_webakus;id')).toThrow(ValidationError);
    expect(assertValidContainerName('postgres_webakus')).toBe('postgres_webakus');
  });
});

describe('PostgresBackupAdapter', () => {
  it('ICommandRunner.runToFile metodunu güvenli docker exec pg_dump argümanlarıyla çağırmalıdır', async () => {
    const mockRunner: ICommandRunner = {
      run: vi.fn(),
      runToFile: vi.fn().mockResolvedValue({
        exitCode: 0,
        stderr: '',
        durationMs: 120,
        sizeBytes: 2048,
      }),
    };

    const adapter = new PostgresBackupAdapter(mockRunner, {
      containerName: 'postgres_webakus',
      database: 'webakus',
      user: 'webakus',
      password: 'secret-password',
      backupDir: path.join('/workspace', 'backups', 'postgres'),
    });

    const result = await adapter.createBackup('v1.1.0');

    expect(result.sizeBytes).toBe(2048);
    expect(result.filePath).toContain('webakus_v1.1.0_');
    expect(mockRunner.runToFile).toHaveBeenCalledWith(
      'docker',
      [
        'exec',
        '-e',
        'PGPASSWORD=secret-password',
        'postgres_webakus',
        'pg_dump',
        '-U',
        'webakus',
        '-d',
        'webakus',
        '--clean',
        '--if-exists',
        '--no-owner',
        '--no-privileges',
      ],
      expect.stringMatching(/webakus_v1\.1\.0_.*\.sql$/),
      expect.any(Object),
    );
  });
});
