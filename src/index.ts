/**
 * Webakus.Upgrader HTTP API ana giriş noktası.
 * Bağımlılık kapsayıcısını başlatır, Express sunucusunu ayağa kaldırır ve
 * SIGTERM/SIGINT sinyallerinde kontrollü kapanış (graceful shutdown) uygular.
 */

import { createContainer } from './container.js';
import { createHttpApp } from './interfaces/http/server.js';

async function bootstrap(): Promise<void> {
  const container = await createContainer();
  const app = createHttpApp(container);

  const server = app.listen(container.config.port, container.config.host, () => {
    container.logger.info('Webakus.Upgrader HTTP sunucusu başlatıldı', {
      host: container.config.host,
      port: container.config.port,
      nodeEnv: container.config.nodeEnv,
      webakusDir: container.config.webakusDir,
      postgresBackupDir: container.config.postgresBackupDir,
    });
  });

  let shuttingDown = false;

  const shutdown = (signal: NodeJS.Signals): void => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;

    container.logger.info('Kapanış sinyali alındı; sunucu kontrollü olarak kapatılıyor', {
      signal,
      activeJobId: container.lockManager.getActiveJobId(),
    });

    server.close((err) => {
      if (err) {
        container.logger.error('Sunucu kapatılırken hata oluştu', { error: err.message });
        process.exit(1);
      }
      container.logger.info('HTTP sunucusu temiz şekilde kapatıldı');
      process.exit(0);
    });

    setTimeout(() => {
      container.logger.warn('Kapanış zaman aşımına uğradı; zorla sonlandırılıyor');
      process.exit(1);
    }, 15_000).unref();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

bootstrap().catch((error) => {
  process.stderr.write(
    `Webakus.Upgrader başlatılamadı: ${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exit(1);
});
