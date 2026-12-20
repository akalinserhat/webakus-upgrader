/**
 * Docker ve Docker Compose operasyonları için dış dünya adaptörü.
 * Platformdan bağımsız olarak docker CLI ve docker compose v2 komutlarını çalıştırır.
 */

import path from 'node:path';
import { AppError } from '../../domain/errors.js';
import type { ICommandRunner, IDockerService } from '../../domain/ports.js';
import type { DockerHealthResult } from '../../domain/types.js';
import { assertValidContainerName } from '../../domain/validation.js';

interface ComposePsEntry {
  Name?: string;
  Service?: string;
  State?: string;
  Health?: string;
}

export class DockerComposeAdapter implements IDockerService {
  constructor(private readonly commandRunner: ICommandRunner) {}

  public async checkHealth(): Promise<DockerHealthResult> {
    try {
      const [dockerVer, composeVer] = await Promise.all([
        this.commandRunner.run('docker', ['version', '--format', '{{.Server.Version}}'], {
          timeoutMs: 10_000,
        }),
        this.commandRunner.run('docker', ['compose', 'version', '--short'], {
          timeoutMs: 10_000,
        }),
      ]);

      return {
        healthy: true,
        dockerVersion: dockerVer.stdout.trim(),
        composeVersion: composeVer.stdout.trim(),
      };
    } catch (error) {
      return {
        healthy: false,
        error: error instanceof Error ? error.message : 'Docker daemon erişilemiyor.',
      };
    }
  }

  public async loginRegistry(
    registry: string,
    username: string,
    token: string,
    onLog?: (line: string) => void,
  ): Promise<void> {
    if (!token.trim()) {
      return;
    }
    onLog?.(`Konteyner kayıt defterine giriş yapılıyor (${registry})...`);
    await this.commandRunner.run(
      'docker',
      ['login', registry, '--username', username, '--password-stdin'],
      {
        stdin: `${token.trim()}\n`,
        timeoutMs: 30_000,
      },
    );
    onLog?.(`Kayıt defteri girişi başarılı (${registry}).`);
  }

  public async composePull(
    projectDir: string,
    composeFile: string,
    options?: { service?: string; onLog?: (line: string) => void },
  ): Promise<void> {
    const composePath = path.join(projectDir, composeFile);
    const args = ['compose', '-f', composePath, 'pull'];
    if (options?.service) {
      args.push(options.service);
    }

    options?.onLog?.(
      `Hazır Docker imajları indiriliyor (${options?.service ?? 'tüm servisler'})...`,
    );
    await this.commandRunner.run('docker', args, {
      cwd: projectDir,
      onStdoutLine: options?.onLog,
      onStderrLine: options?.onLog,
    });
  }

  public async composeUp(
    projectDir: string,
    composeFile: string,
    options?: { build?: boolean; service?: string; onLog?: (line: string) => void },
  ): Promise<void> {
    const composePath = path.join(projectDir, composeFile);
    const args = ['compose', '-f', composePath, 'up', '-d'];
    if (options?.build === false) {
      args.push('--no-build');
    } else {
      args.push('--build');
    }
    args.push('--remove-orphans');
    if (options?.service) {
      args.push(options.service);
    }

    options?.onLog?.(`Docker Compose başlatılıyor (${composeFile})...`);
    await this.commandRunner.run('docker', args, {
      cwd: projectDir,
      onStdoutLine: options?.onLog,
      onStderrLine: options?.onLog,
    });
  }

  public async composeDown(
    projectDir: string,
    composeFile: string,
    options?: { removeVolumes?: boolean; onLog?: (line: string) => void },
  ): Promise<void> {
    const composePath = path.join(projectDir, composeFile);
    const args = ['compose', '-f', composePath, 'down', '--remove-orphans'];
    if (options?.removeVolumes) {
      args.push('-v');
    }

    options?.onLog?.(
      options?.removeVolumes
        ? `Docker Compose servisleri ve veri volume'ları kaldırılıyor (${composeFile})...`
        : `Docker Compose servisleri durdurulup kaldırılıyor (${composeFile})...`,
    );
    await this.commandRunner.run('docker', args, {
      cwd: projectDir,
      onStdoutLine: options?.onLog,
      onStderrLine: options?.onLog,
    });
  }

  public async waitForContainersHealthy(
    projectDir: string,
    composeFile: string,
    timeoutMs: number,
    intervalMs: number,
    onLog?: (message: string) => void,
  ): Promise<void> {
    const composePath = path.join(projectDir, composeFile);
    const deadline = Date.now() + timeoutMs;

    onLog?.('Konteyner sağlık kontrolleri bekleniyor...');

    while (Date.now() < deadline) {
      const result = await this.commandRunner.run(
        'docker',
        ['compose', '-f', composePath, 'ps', '--format', 'json'],
        { cwd: projectDir, timeoutMs: 15_000 },
      );

      const containers = this.parseComposePsOutput(result.stdout);

      if (containers.length > 0) {
        const unhealthy = containers.filter(
          (c) =>
            c.Health?.toLowerCase() === 'unhealthy' ||
            c.State?.toLowerCase() === 'exited' ||
            c.State?.toLowerCase() === 'dead',
        );

        if (unhealthy.length > 0) {
          const names = unhealthy.map((c) => c.Service ?? c.Name ?? 'unknown').join(', ');
          throw new AppError(`Konteyner(ler) sağlıksız durumda: ${names}`, {
            code: 'CONTAINERS_UNHEALTHY',
            statusCode: 500,
            details: { unhealthy: names },
          });
        }

        const allReady = containers.every((c) => {
          const state = c.State?.toLowerCase() ?? '';
          const health = c.Health?.toLowerCase() ?? '';
          return state === 'running' && (health === '' || health === 'healthy');
        });

        if (allReady) {
          onLog?.(`Tüm konteynerler çalışır ve sağlıklı durumda (${containers.length} servis).`);
          return;
        }
      }

      await new Promise((resolve) => setTimeout(resolve, intervalMs));
    }

    throw new AppError(
      `Konteyner sağlık kontrolü zaman aşımına uğradı (${timeoutMs} ms).`,
      {
        code: 'HEALTHCHECK_TIMEOUT',
        statusCode: 500,
      },
    );
  }

  public async isContainerRunning(containerName: string): Promise<boolean> {
    const safeName = assertValidContainerName(containerName);
    try {
      const result = await this.commandRunner.run(
        'docker',
        ['inspect', '-f', '{{.State.Running}}', safeName],
        { timeoutMs: 10_000 },
      );
      return result.stdout.trim() === 'true';
    } catch {
      return false;
    }
  }

  private parseComposePsOutput(stdout: string): ComposePsEntry[] {
    const trimmed = stdout.trim();
    if (!trimmed) {
      return [];
    }

    // Docker Compose v2.21+ NDJSON (her satır ayrı JSON) veya JSON dizisi dönebilir
    if (trimmed.startsWith('[')) {
      return JSON.parse(trimmed) as ComposePsEntry[];
    }

    return trimmed
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0)
      .map((line) => JSON.parse(line) as ComposePsEntry);
  }
}
