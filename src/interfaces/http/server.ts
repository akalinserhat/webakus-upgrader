/**
 * Express HTTP uygulamasını oluşturan fabrika modülü.
 * Helmet güvenlik başlıkları, rate-limiting, kimlik doğrulama, /api/v1 yönlendirmesi
 * ve RFC 7807 merkezi hata yakalayıcıyı yapılandırır.
 */

import express, { type Express, Router } from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import type { AppContainer } from '../../container.js';
import { NotFoundError } from '../../domain/errors.js';
import { UpgraderController } from './controllers/UpgraderController.js';
import { createDeployTokenAuthMiddleware } from './middleware/authMiddleware.js';
import { createErrorHandlerMiddleware } from './middleware/errorHandler.js';

export function createHttpApp(container: AppContainer): Express {
  const app = express();

  app.disable('x-powered-by');
  app.use(helmet());
  app.use(express.json({ limit: '64kb' }));

  const limiter = rateLimit({
    windowMs: container.config.rateLimitWindowMs,
    max: container.config.rateLimitMaxRequests,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: {
      type: 'https://webakus.dev/problems/rate-limit-exceeded',
      title: 'İstek Limiti Aşıldı',
      status: 429,
      detail: 'Çok fazla istek gönderildi. Lütfen kısa süre sonra tekrar deneyin.',
      code: 'RATE_LIMIT_EXCEEDED',
    },
  });

  app.use(limiter);

  const controller = new UpgraderController(
    container.upgradeUseCase,
    container.stateStore,
    container.dockerService,
    container.releaseService,
    container.upgradeModuleUseCase,
  );

  // Sağlık kontrolü endpoint'i (Docker healthcheck ve izleme araçları için açık)
  app.get('/health', controller.health);

  // Versiyonlu korumalı API rotaları (/api/v1/)
  const v1Router = Router();
  v1Router.use(createDeployTokenAuthMiddleware(container.config.updaterSecret));

  v1Router.post('/upgrades', controller.startUpgrade);
  v1Router.get('/upgrades/:jobId', controller.getUpgradeJob);
  v1Router.post('/modules/upgrade', controller.upgradeModule);
  v1Router.get('/status', controller.getStatus);
  v1Router.get('/releases', controller.getReleases);

  app.use('/api/v1', v1Router);

  // Tanımsız rotalar için 404
  app.use((req, _res, next) => {
    next(new NotFoundError(`Endpoint bulunamadı: ${req.method} ${req.originalUrl}`));
  });

  // Merkezi RFC 7807 hata yakalayıcı
  app.use(createErrorHandlerMiddleware(container.logger));

  return app;
}
