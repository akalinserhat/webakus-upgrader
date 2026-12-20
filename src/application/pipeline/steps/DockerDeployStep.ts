/**
 * Güncelleme Pipeline Adım 4: Docker Dağıtım ve Sağlık Kontrolü (DockerDeployStep).
 * Webakus konteynerlerini yeniden derleyip başlatır ve sağlıklı duruma gelmelerini doğrular.
 */

import { AppError } from '../../../domain/errors.js';
import type { IDockerService } from '../../../domain/ports.js';
import type { IUpgradeStep, UpgradeContext } from '../IUpgradeStep.js';

export interface DockerDeployOptions {
  deploymentMode?: 'image' | 'source';
  githubToken?: string;
  ghcrUsername?: string;
  healthcheckTimeoutMs: number;
  healthcheckIntervalMs: number;
  healthcheckUrl?: string;
}

export class DockerDeployStep implements IUpgradeStep {
  public readonly name = 'DockerDeployStep';

  constructor(
    private readonly dockerService: IDockerService,
    private readonly options: DockerDeployOptions,
  ) {}

  public async execute(context: UpgradeContext): Promise<void> {
    const isImageMode = this.options.deploymentMode === 'image';

    if (isImageMode) {
      if (this.options.githubToken) {
        await this.dockerService.loginRegistry(
          'ghcr.io',
          this.options.ghcrUsername ?? 'akalinserhat',
          this.options.githubToken,
          (line) => {
            void context.log('info', line);
          },
        );
      }

      await this.dockerService.composePull(context.webakusDir, context.composeFile, {
        onLog: (line) => {
          void context.log('info', line);
        },
      });
    }

    await context.log(
      'info',
      isImageMode
        ? 'Hazır release imajlarıyla Webakus konteynerleri başlatılıyor...'
        : 'Webakus konteynerleri yeniden derleniyor ve başlatılıyor...',
    );

    await this.dockerService.composeUp(context.webakusDir, context.composeFile, {
      build: !isImageMode,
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

    if (this.options.healthcheckUrl && this.options.healthcheckUrl.trim().length > 0) {
      await this.verifyHttpHealth(this.options.healthcheckUrl.trim(), context);
    }

    await context.log('info', 'Docker dağıtımı ve sağlık kontrolleri başarıyla tamamlandı.');
  }

  private async verifyHttpHealth(url: string, context: UpgradeContext): Promise<void> {
    await context.log('info', `HTTP sağlık kontrolü doğrulanıyor: ${url}`);
    const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (!response.ok) {
      throw new AppError(`Webakus HTTP sağlık kontrolü başarısız oldu (HTTP ${response.status}).`, {
        code: 'HTTP_HEALTHCHECK_FAILED',
        statusCode: 500,
        details: { url, status: response.status },
      });
    }
  }
}
