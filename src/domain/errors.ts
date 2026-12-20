/**
 * Domain katmanı özel hata hiyerarşisi.
 * RFC 7807 uyumlu HTTP hata yanıtları ve güvenli hata sınıflandırması için temel oluşturur.
 */

export class AppError extends Error {
  public readonly code: string;
  public readonly statusCode: number;
  public readonly isOperational: boolean;
  public readonly details?: Record<string, unknown>;

  constructor(
    message: string,
    options: {
      code: string;
      statusCode?: number;
      isOperational?: boolean;
      details?: Record<string, unknown>;
      cause?: unknown;
    },
  ) {
    super(message, { cause: options.cause });
    this.name = new.target.name;
    this.code = options.code;
    this.statusCode = options.statusCode ?? 500;
    this.isOperational = options.isOperational ?? true;
    this.details = options.details;
    Error.captureStackTrace?.(this, new.target);
  }
}

export class ValidationError extends AppError {
  constructor(message: string, details?: Record<string, unknown>) {
    super(message, {
      code: 'VALIDATION_ERROR',
      statusCode: 400,
      details,
    });
  }
}

export class AuthenticationError extends AppError {
  constructor(message = 'Kimlik doğrulama başarısız: geçersiz veya eksik dağıtım anahtarı.') {
    super(message, {
      code: 'UNAUTHORIZED',
      statusCode: 401,
    });
  }
}

export class NotFoundError extends AppError {
  constructor(message: string, details?: Record<string, unknown>) {
    super(message, {
      code: 'NOT_FOUND',
      statusCode: 404,
      details,
    });
  }
}

export class UpgradeLockError extends AppError {
  public readonly activeJobId: string | null;

  constructor(activeJobId: string | null, message?: string) {
    super(
      message ??
        `Devam eden bir işlem zaten mevcut (${activeJobId ?? 'bilinmeyen iş'}). Eşzamanlı kurulum veya güncelleme başlatılamaz.`,
      {
        code: 'UPGRADE_LOCK_ACTIVE',
        statusCode: 409,
        details: { activeJobId },
      },
    );
    this.activeJobId = activeJobId;
  }
}

export class CommandExecutionError extends AppError {
  public readonly command: string;
  public readonly args: readonly string[];
  public readonly exitCode: number | null;
  public readonly stdout: string;
  public readonly stderr: string;

  constructor(params: {
    message: string;
    command: string;
    args: readonly string[];
    exitCode: number | null;
    stdout: string;
    stderr: string;
    cause?: unknown;
  }) {
    super(params.message, {
      code: 'COMMAND_EXECUTION_FAILED',
      statusCode: 500,
      details: {
        command: params.command,
        exitCode: params.exitCode,
      },
      cause: params.cause,
    });
    this.command = params.command;
    this.args = params.args;
    this.exitCode = params.exitCode;
    this.stdout = params.stdout;
    this.stderr = params.stderr;
  }
}

export class RollbackError extends AppError {
  constructor(message: string, details?: Record<string, unknown>, cause?: unknown) {
    super(message, {
      code: 'ROLLBACK_FAILED',
      statusCode: 500,
      details,
      cause,
    });
  }
}
