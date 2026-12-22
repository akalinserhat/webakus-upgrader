/**
 * Webakus.Upgrader Terminal (CLI) giriş noktası.
 * İlk kurulum (setup), manuel sürüm yükseltme (upgrade), durum sorgulama (status)
 * ve Docker sağlık kontrolü (health) komutlarını canlı terminal çıktısıyla çalıştırır.
 */

import { createContainer } from '../../container.js';

function printUsage(): void {
  console.log(`
Webakus.Upgrader CLI

Kullanım:
  webakus-upgrader setup [--ref <branch|tag>]           İlk kurulumu gerçekleştirir
  webakus-upgrader upgrade <tag>                        Belirtilen SemVer sürüm etiketine yükseltir
  webakus-upgrader upgrade-module <ui|adminui> <id> <ver> <dir>  Tekil modül DLL'ini günceller
  webakus-upgrader uninstall [--purge-data] [--remove-files]  Webakus servislerini kaldırır
  webakus-upgrader status                               Güncel durum ve son iş özetini gösterir
  webakus-upgrader health                               Docker Engine ve Compose sağlığını doğrular
`);
}

function parseOption(args: string[], flag: string): string | undefined {
  const index = args.indexOf(flag);
  if (index === -1) {
    return undefined;
  }
  return args[index + 1];
}

async function main(): Promise<void> {
  const [, , command, ...rest] = process.argv;

  if (!command || command === '--help' || command === '-h') {
    printUsage();
    process.exit(0);
  }

  const container = await createContainer({ prettyLogs: true });

  switch (command) {
    case 'health': {
      const result = await container.dockerService.checkHealth();
      console.log(JSON.stringify(result, null, 2));
      process.exit(result.healthy ? 0 : 1);
      break;
    }

    case 'status': {
      const snapshot = await container.stateStore.getStatusSnapshot();
      console.log(JSON.stringify(snapshot, null, 2));
      process.exit(0);
      break;
    }

    case 'setup': {
      const ref = parseOption(rest, '--ref') ?? container.config.defaultGitRef;
      console.log(`Webakus ilk kurulumu başlatılıyor (ref: ${ref})...`);

      const job = await container.setupUseCase.execute({
        deploymentMode: container.config.deploymentMode,
        repoUrl: container.config.webakusRepoUrl,
        githubToken: container.config.githubToken,
        ghcrUsername: container.config.ghcrUsername,
        dockerNetwork: container.config.dockerNetwork,
        gitRef: ref,
        webakusDir: container.config.webakusDir,
        envFileName: container.config.webakusEnvFile,
        composeFileName: container.config.webakusComposeFile,
        postgres: {
          host: container.config.postgres.host,
          port: container.config.postgres.port,
          database: container.config.postgres.database,
          user: container.config.postgres.user,
          password: container.config.postgres.password,
        },
        initialAdmin: container.config.initialAdmin,
        healthcheckTimeoutMs: container.config.healthcheckTimeoutMs,
        healthcheckIntervalMs: container.config.healthcheckIntervalMs,
        onProgress: (line) => {
          console.log(line);
        },
      });

      if (job.status === 'SUCCEEDED') {
        console.log(`\nKurulum başarıyla tamamlandı (jobId: ${job.jobId}).`);
        process.exit(0);
      } else {
        console.error(`\nKurulum başarısız oldu (jobId: ${job.jobId}): ${job.error ?? 'Bilinmeyen hata'}`);
        process.exit(1);
      }
      break;
    }

    case 'upgrade': {
      const targetTag = rest[0];
      if (!targetTag) {
        console.error('Hata: Hedef sürüm etiketi belirtilmelidir. Örnek: upgrade v1.1.0');
        process.exit(1);
      }

      console.log(`Webakus sürüm yükseltme başlatılıyor (tag: ${targetTag})...`);
      const job = await container.upgradeUseCase.executeUpgrade(targetTag);

      if (job.status === 'SUCCEEDED') {
        console.log(`\nYükseltme başarıyla tamamlandı (jobId: ${job.jobId}, tag: ${targetTag}).`);
        process.exit(0);
      } else {
        console.error(
          `\nYükseltme tamamlanamadı (durum: ${job.status}, jobId: ${job.jobId}): ${job.error ?? ''}`,
        );
        process.exit(1);
      }
      break;
    }

    case 'upgrade-module': {
      const [scope, moduleId, version, sourceOrUrl] = rest;
      if ((scope !== 'ui' && scope !== 'adminui') || !moduleId || !version || !sourceOrUrl) {
        console.error(
          'Kullanım: upgrade-module <ui|adminui> <moduleId> <version> <sourceDir|assetBaseUrl>',
        );
        process.exit(1);
      }

      const isRemoteUrl = /^https?:\/\//i.test(sourceOrUrl);
      const job = await container.upgradeModuleUseCase.execute({
        scope,
        moduleId,
        version,
        sourceDir: isRemoteUrl ? undefined : sourceOrUrl,
        assetBaseUrl: isRemoteUrl ? sourceOrUrl : undefined,
      });

      if (job.status === 'SUCCEEDED') {
        console.log(
          `\nModül DLL güncellendi (${scope}/${moduleId}@${version}, jobId: ${job.jobId}).`,
        );
        process.exit(0);
      } else {
        console.error(
          `\nModül DLL güncellenemedi (jobId: ${job.jobId}): ${job.error ?? ''}`,
        );
        process.exit(1);
      }
      break;
    }

    case 'uninstall': {
      const purgeData = rest.includes('--purge-data');
      const removeFiles = rest.includes('--remove-files');

      console.log(
        `Webakus kaldırma işlemi başlatılıyor (veri silme: ${purgeData ? 'EVET' : 'HAYIR'}, dosya silme: ${removeFiles ? 'EVET' : 'HAYIR'})...`,
      );

      const job = await container.uninstallUseCase.execute({
        webakusDir: container.config.webakusDir,
        composeFileName: container.config.webakusComposeFile,
        purgeData,
        removeFiles,
        onProgress: (line) => {
          console.log(line);
        },
      });

      if (job.status === 'SUCCEEDED') {
        console.log(`\nKaldırma başarıyla tamamlandı (jobId: ${job.jobId}).`);
        process.exit(0);
      } else {
        console.error(
          `\nKaldırma başarısız oldu (jobId: ${job.jobId}): ${job.error ?? 'Bilinmeyen hata'}`,
        );
        process.exit(1);
      }
      break;
    }

    default: {
      console.error(`Bilinmeyen komut: ${command}`);
      printUsage();
      process.exit(1);
    }
  }
}

main().catch((error) => {
  console.error('CLI çalışma hatası:', error instanceof Error ? error.message : String(error));
  process.exit(1);
});
