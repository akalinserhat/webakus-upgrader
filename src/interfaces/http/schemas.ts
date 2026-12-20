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

export type StartUpgradeBody = z.infer<typeof startUpgradeBodySchema>;
