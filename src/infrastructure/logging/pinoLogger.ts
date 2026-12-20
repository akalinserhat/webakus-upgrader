/**
 * Pino tabanlı yapılandırılmış loglama adaptörü.
 * Hassas alanları otomatik maskeler ve domain ILogger arayüzünü uygular.
 */

import pino, { type Logger as PinoInstance } from 'pino';
import type { ILogger } from '../../domain/ports.js';

export class PinoLoggerAdapter implements ILogger {
  private readonly logger: PinoInstance;

  constructor(logger: PinoInstance) {
    this.logger = logger;
  }

  public static create(options: { level: string; pretty?: boolean }): PinoLoggerAdapter {
    const instance = pino({
      level: options.level,
      redact: {
        paths: [
          'req.headers["x-deploy-token"]',
          'req.headers.authorization',
          '*.password',
          '*.token',
          '*.secret',
          '*.githubToken',
          '*.updaterSecret',
        ],
        censor: '[REDACTED]',
      },
      transport: options.pretty
        ? {
            target: 'pino-pretty',
            options: {
              colorize: true,
              translateTime: 'SYS:yyyy-mm-dd HH:MM:ss.l',
              ignore: 'pid,hostname',
            },
          }
        : undefined,
    });

    return new PinoLoggerAdapter(instance);
  }

  public debug(message: string, meta?: Record<string, unknown>): void {
    if (meta) {
      this.logger.debug(meta, message);
    } else {
      this.logger.debug(message);
    }
  }

  public info(message: string, meta?: Record<string, unknown>): void {
    if (meta) {
      this.logger.info(meta, message);
    } else {
      this.logger.info(message);
    }
  }

  public warn(message: string, meta?: Record<string, unknown>): void {
    if (meta) {
      this.logger.warn(meta, message);
    } else {
      this.logger.warn(message);
    }
  }

  public error(message: string, meta?: Record<string, unknown>): void {
    if (meta) {
      this.logger.error(meta, message);
    } else {
      this.logger.error(message);
    }
  }

  public child(bindings: Record<string, unknown>): ILogger {
    return new PinoLoggerAdapter(this.logger.child(bindings));
  }
}
