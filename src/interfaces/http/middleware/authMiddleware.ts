/**
 * X-Deploy-Token kimlik doğrulama ara yazılımı.
 * Zamanlama saldırılarına (timing attack) karşı SHA-256 özet + crypto.timingSafeEqual kullanır.
 */

import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { AuthenticationError } from '../../../domain/errors.js';

function constantTimeCompare(provided: string, expected: string): boolean {
  const providedHash = crypto.createHash('sha256').update(provided, 'utf8').digest();
  const expectedHash = crypto.createHash('sha256').update(expected, 'utf8').digest();
  return crypto.timingSafeEqual(providedHash, expectedHash);
}

export function createDeployTokenAuthMiddleware(expectedSecret: string) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const tokenHeader = req.header('X-Deploy-Token');
    if (!tokenHeader || !constantTimeCompare(tokenHeader, expectedSecret)) {
      next(new AuthenticationError());
      return;
    }
    next();
  };
}
