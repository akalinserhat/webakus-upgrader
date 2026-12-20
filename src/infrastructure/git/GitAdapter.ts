/**
 * Git işlemleri için dış dünya adaptörü.
 * Tüm git çağrıları argüman dizisiyle ve sıkı referans/URL doğrulamasıyla gerçekleştirilir.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import type { ICommandRunner, IGitService } from '../../domain/ports.js';
import { assertValidGitRef, assertValidGitRepoUrl } from '../../domain/validation.js';

export class GitAdapter implements IGitService {
  constructor(private readonly commandRunner: ICommandRunner) {}

  public async isRepository(directory: string): Promise<boolean> {
    try {
      const gitDir = path.join(directory, '.git');
      await fs.access(gitDir);
      return true;
    } catch {
      return false;
    }
  }

  public async cloneRepository(
    repoUrl: string,
    targetDir: string,
    ref: string,
    githubToken?: string,
    onLog?: (message: string) => void,
  ): Promise<void> {
    const safeUrl = assertValidGitRepoUrl(repoUrl);
    const safeRef = assertValidGitRef(ref);

    await fs.mkdir(path.dirname(targetDir), { recursive: true });

    const args: string[] = [];
    if (githubToken && githubToken.trim().length > 0 && safeUrl.startsWith('https://')) {
      const basicAuth = Buffer.from(`x-access-token:${githubToken.trim()}`).toString('base64');
      args.push('-c', `http.extraheader=AUTHORIZATION: basic ${basicAuth}`);
    }

    args.push('clone', '--branch', safeRef, safeUrl, targetDir);

    onLog?.(`Repository klonlanıyor (ref: ${safeRef})...`);
    await this.commandRunner.run('git', args, {
      onStdoutLine: onLog,
      onStderrLine: onLog,
    });
  }

  public async getCurrentRef(directory: string): Promise<string> {
    try {
      const exactTag = await this.commandRunner.run(
        'git',
        ['describe', '--tags', '--exact-match'],
        { cwd: directory },
      );
      const tag = exactTag.stdout.trim();
      if (tag.length > 0) {
        return tag;
      }
    } catch {
      // Mevcut commit bir tag üzerinde değilse commit SHA'sını al
    }

    const revParse = await this.commandRunner.run('git', ['rev-parse', 'HEAD'], {
      cwd: directory,
    });
    return revParse.stdout.trim();
  }

  public async fetchTags(directory: string, onLog?: (message: string) => void): Promise<void> {
    onLog?.('Uzak depodan sürüm etiketleri çekiliyor (git fetch --tags)...');
    await this.commandRunner.run('git', ['fetch', '--tags', '--prune', 'origin'], {
      cwd: directory,
      onStdoutLine: onLog,
      onStderrLine: onLog,
    });
  }

  public async checkoutRef(
    directory: string,
    ref: string,
    onLog?: (message: string) => void,
  ): Promise<void> {
    const safeRef = assertValidGitRef(ref);
    onLog?.(`Git referansına geçiş yapılıyor: ${safeRef}`);
    await this.commandRunner.run('git', ['checkout', '--force', safeRef], {
      cwd: directory,
      onStdoutLine: onLog,
      onStderrLine: onLog,
    });
  }
}
