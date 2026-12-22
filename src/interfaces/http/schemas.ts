/**
 * HTTP API istekleri için Zod doğrulama şemaları.
 * Tüm gelen gövde ve parametre verilerini katı kurallarla doğrular.
 */

import { z } from 'zod';
import { SEMVER_TAG_REGEX } from '../../domain/validation.js';

export const startUpgradeBodySchema = z.object({
  tag: z
    .string({ required_error: 'Hedef sürüm etiketi (tag) zorunludur.' })
    .trim()
    .regex(
      SEMVER_TAG_REGEX,
      'Geçersiz sürüm etiketi formatı. Örnek geçerli format: v1.1.0 veya 1.1.0-rc.1',
    ),
});

export const jobIdParamSchema = z.object({
  jobId: z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9_-]{8,80}$/, 'Geçersiz jobId formatı.'),
});

export const upgradeModuleBodySchema = z
  .object({
    scope: z.enum(['ui', 'adminui']),
    moduleId: z.string().trim().regex(/^[a-z0-9_-]{2,64}$/, 'Geçersiz modül kimliği.'),
    version: z.string().trim().regex(SEMVER_TAG_REGEX, 'Geçersiz SemVer sürümü.'),
    sourceDir: z.string().trim().min(1).optional(),
    assetBaseUrl: z.string().trim().url().optional(),
    exportName: z.string().trim().min(1).optional(),
  })
  .refine((data) => Boolean(data.sourceDir || data.assetBaseUrl), {
    message: 'sourceDir veya assetBaseUrl alanlarından biri zorunludur.',
  });

export type StartUpgradeBody = z.infer<typeof startUpgradeBodySchema>;
export type UpgradeModuleBody = z.infer<typeof upgradeModuleBodySchema>;
