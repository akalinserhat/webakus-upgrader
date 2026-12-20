/**
 * Merkezi HTTP hata yakalama ara yazılımı.
 * Tüm uygulama, Zod doğrulama ve beklenmeyen hataları RFC 7807 (Problem Details) formatında döner.
 */

import type { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import { AppError } from '../../../domain/errors.js';
import type { ILogger } from '../../../domain/ports.js';

interface ProblemDetailsResponse {
  type: string;
  title: string;
  status: number;
  detail: string;
  code: string;
  instance: string;
  details?: Record<string, unknown>;
}

export function createErrorHandlerMiddleware(logger: ILogger) {
  return (err: unknown, req: Request, res: Response, _next: NextFunction): void => {
    if (err instanceof ZodError) {
      const payload: ProblemDetailsResponse = {
        type: 'https://webakus.dev/problems/validation-error',
        title: 'Doğrulama Hatası',
        status: 400,
        detail: 'İstek verisi doğrulama kurallarına uymuyor.',
        code: 'VALIDATION_ERROR',
        instance: req.originalUrl,
        details: {
          issues: err.issues.map((issue) => ({
            path: issue.path.join('.'),
            message: issue.message,
          })),
        },
      };
      res.status(400).type('application/problem+json').json(payload);
      return;
    }

    if (err instanceof AppError) {
      if (err.statusCode >= 500) {
        logger.error('İşlemsel sunucu hatası', {
          code: err.code,
          message: err.message,
          path: req.originalUrl,
        });
      }

      const payload: ProblemDetailsResponse = {
        type: `https://webakus.dev/problems/${err.code.toLowerCase().replace(/_/g, '-')}`,
        title: err.name,
        status: err.statusCode,
        detail: err.message,
        code: err.code,
        instance: req.originalUrl,
        details: err.details,
      };
      res.status(err.statusCode).type('application/problem+json').json(payload);
      return;
    }

    // JSON parse hatası (Express body-parser SyntaxError)
    if (
      err instanceof SyntaxError &&
      'status' in err &&
      (err as { status?: number }).status === 400
    ) {
      const payload: ProblemDetailsResponse = {
        type: 'https://webakus.dev/problems/invalid-json',
        title: 'Geçersiz JSON Gövdesi',
        status: 400,
        detail: 'İstek gövdesi geçerli bir JSON formatında değil.',
        code: 'INVALID_JSON',
        instance: req.originalUrl,
      };
      res.status(400).type('application/problem+json').json(payload);
      return;
    }

    logger.error('Beklenmeyen sunucu hatası', {
      path: req.originalUrl,
      error: err instanceof Error ? err.message : String(err),
    });

    const payload: ProblemDetailsResponse = {
      type: 'https://webakus.dev/problems/internal-server-error',
      title: 'Sunucu Hatası',
      status: 500,
      detail: 'İşlem sırasında beklenmeyen bir sunucu hatası oluştu.',
      code: 'INTERNAL_SERVER_ERROR',
      instance: req.originalUrl,
    };

    res.status(500).type('application/problem+json').json(payload);
  };
}
