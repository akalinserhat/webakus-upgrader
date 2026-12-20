/**
 * Yönetilen uygulamaların kayıt defteri yükleyicisi (appRegistry.ts).
 * apps.json dosyasını Zod ile doğrular; ileride yardımcı servislerin (proxy, think-port-api vb.)
 * kod değişikliği yapılmadan sadece yapılandırma ile eklenmesini mümkün kılar.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import type { ManagedAppDefinition } from '../../domain/types.js';

const managedAppSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/, 'Uygulama id küçük harf, rakam ve tire içerebilir.'),
  name: z.string().min(1),
  repo: z.string().regex(/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/, 'repo formatı owner/name olmalıdır.'),
  image: z.string().min(1).optional(),
  directory: z.string().min(1),
  versionFile: z.string().min(1),
  releaseTagPrefix: z.string().min(1),
  envVersionKey: z.string().min(1).optional(),
  composeFile: z.string().min(1).default('docker-compose.yml'),
  composeService: z.string().optional(),
  requiresDbBackup: z.boolean().default(true),
});

const appRegistrySchema = z.array(managedAppSchema).min(1);

export async function loadAppRegistry(registryFilePath: string): Promise<ManagedAppDefinition[]> {
  const resolved = path.resolve(registryFilePath);
  const raw = await fs.readFile(resolved, 'utf8');
  const parsedJson: unknown = JSON.parse(raw);
  return appRegistrySchema.parse(parsedJson);
}
