/**
 * .env dosyalarını atomik olarak okuyan ve güncelleyen dosya adaptörü.
 * APP_VERSION gibi anahtarları geçici dosya + rename stratejisiyle güvenli biçimde günceller.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import type { IEnvFileService } from '../../domain/ports.js';

export class EnvFileAdapter implements IEnvFileService {
  public async readValue(envFilePath: string, key: string): Promise<string | undefined> {
    try {
      const content = await fs.readFile(envFilePath, 'utf8');
      const lines = content.split(/\r?\n/);
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) {
          continue;
        }
        const eqIndex = trimmed.indexOf('=');
        if (eqIndex === -1) {
          continue;
        }
        const currentKey = trimmed.slice(0, eqIndex).trim();
        if (currentKey === key) {
          return trimmed
            .slice(eqIndex + 1)
            .trim()
            .replace(/^["']|["']$/g, '');
        }
      }
      return undefined;
    } catch {
      return undefined;
    }
  }

  public async upsertValueAtomic(
    envFilePath: string,
    key: string,
    value: string,
  ): Promise<void> {
    const resolvedPath = path.resolve(envFilePath);
    await fs.mkdir(path.dirname(resolvedPath), { recursive: true });

    let existingContent = '';
    try {
      existingContent = await fs.readFile(resolvedPath, 'utf8');
    } catch {
      existingContent = '';
    }

    const lines = existingContent.length > 0 ? existingContent.split(/\r?\n/) : [];
    let updated = false;

    const newLines = lines.map((line) => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) {
        return line;
      }
      const eqIndex = trimmed.indexOf('=');
      if (eqIndex === -1) {
        return line;
      }
      const currentKey = trimmed.slice(0, eqIndex).trim();
      if (currentKey === key) {
        updated = true;
        return `${key}=${value}`;
      }
      return line;
    });

    if (!updated) {
      if (newLines.length > 0 && newLines[newLines.length - 1] !== '') {
        newLines.push('');
      }
      newLines.push(`${key}=${value}`);
    }

    const finalContent = `${newLines.join('\n').replace(/\n+$/, '')}\n`;
    const tempPath = `${resolvedPath}.tmp.${process.pid}.${Date.now()}`;

    await fs.writeFile(tempPath, finalContent, { encoding: 'utf8', mode: 0o644 });
    await fs.rename(tempPath, resolvedPath);
  }

  public async ensureEnvFileExists(
    envFilePath: string,
    defaults: Record<string, string>,
  ): Promise<void> {
    try {
      await fs.access(envFilePath);
    } catch {
      const lines = Object.entries(defaults).map(([k, v]) => `${k}=${v}`);
      const resolvedPath = path.resolve(envFilePath);
      await fs.mkdir(path.dirname(resolvedPath), { recursive: true });
      const tempPath = `${resolvedPath}.tmp.${process.pid}.${Date.now()}`;
      await fs.writeFile(tempPath, `${lines.join('\n')}\n`, { encoding: 'utf8', mode: 0o644 });
      await fs.rename(tempPath, resolvedPath);
    }
  }
}
