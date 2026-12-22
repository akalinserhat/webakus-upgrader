/**
 * UpgradeModuleUseCase birim testleri.
 * Tekil modül DLL paketinin (index.js, style.css, manifest.json) hedef runtime-modules
 * dizinine kopyalanmasını, kök manifest.json dosyasının atomik güncellenmesini ve
 * önceki sürüm bilgisinin korunmasını doğrular.
 */

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UpgradeModuleUseCase } from '../src/application/usecases/UpgradeModuleUseCase.js';
import { UpgraderLockManager } from '../src/domain/lock.js';
import type { ILogger } from '../src/domain/ports.js';
import { JsonStateStore } from '../src/infrastructure/state/JsonStateStore.js';

function createMockLogger(): ILogger {
  const logger: ILogger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    child: vi.fn(),
  };
  vi.mocked(logger.child).mockReturnValue(logger);
  return logger;
}

describe('UpgradeModuleUseCase', () => {
  let tempDir: string;
  let stateStore: JsonStateStore;
  let lockManager: UpgraderLockManager;
  let useCase: UpgradeModuleUseCase;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'webakus-modupg-test-'));
    stateStore = new JsonStateStore(path.join(tempDir, 'state'));
    await stateStore.init();
    lockManager = new UpgraderLockManager(stateStore);
    await lockManager.initialize();

    useCase = new UpgradeModuleUseCase(
      lockManager,
      stateStore,
      createMockLogger(),
      path.join(tempDir, 'runtime-modules'),
      'test-gh-token',
    );
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('tekil modül DLL paketini kopyalayıp runtime manifest.json dosyasını atomik güncellemelidir', async () => {
    const srcDllDir = path.join(tempDir, 'src-dll');
    await fs.mkdir(srcDllDir, { recursive: true });
    await fs.writeFile(path.join(srcDllDir, 'index.js'), 'export default { id: "yardim" };');
    await fs.writeFile(path.join(srcDllDir, 'style.css'), '.help { color: red; }');
    await fs.writeFile(
      path.join(srcDllDir, 'manifest.json'),
      JSON.stringify({
        id: 'yardim',
        package: '@akalin/help_module',
        version: '1.0.1',
        exportName: 'HelpModuleDefinition',
      }),
    );

    const job = await useCase.execute({
      scope: 'ui',
      moduleId: 'yardim',
      version: '1.0.1',
      sourceDir: srcDllDir,
    });

    expect(job.status).toBe('SUCCEEDED');
    expect(job.type).toBe('MODULE_UPGRADE');
    expect(job.targetTag).toBe('yardim@1.0.1');

    const deployedJs = await fs.readFile(
      path.join(tempDir, 'runtime-modules/ui/yardim/1.0.1/index.js'),
      'utf8',
    );
    expect(deployedJs).toContain('yardim');

    const manifestRaw = await fs.readFile(
      path.join(tempDir, 'runtime-modules/ui/manifest.json'),
      'utf8',
    );
    const manifest = JSON.parse(manifestRaw) as {
      modules: Record<string, { version: string; entry: string; style: string | null }>;
    };
    expect(manifest.modules.yardim?.version).toBe('1.0.1');
    expect(manifest.modules.yardim?.entry).toBe('/runtime-modules/yardim/1.0.1/index.js');
    expect(manifest.modules.yardim?.style).toBe('/runtime-modules/yardim/1.0.1/style.css');
  });

  it('index.js eksikse FAILED durumuna geçip kilidi serbest bırakmalıdır', async () => {
    const emptyDir = path.join(tempDir, 'empty-dll');
    await fs.mkdir(emptyDir, { recursive: true });

    const job = await useCase.execute({
      scope: 'adminui',
      moduleId: 'yardim',
      version: '1.0.2',
      sourceDir: emptyDir,
    });

    expect(job.status).toBe('FAILED');
    expect(job.error).toContain('DLL giriş dosyası bulunamadı');
    expect(lockManager.isLocked()).toBe(false);
  });

  it('assetBaseUrl üzerinden uzak DLL dosyalarını indirip manifest.json dosyasını güncellemelidir', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith('/index.js')) {
        return new Response('export default { id: "yardim", version: "1.0.2" };', { status: 200 });
      }
      if (url.endsWith('/manifest.json')) {
        return new Response(
          JSON.stringify({ id: 'yardim', package: '@akalin/help_module', exportName: 'HelpModuleDefinition' }),
          { status: 200 },
        );
      }
      return new Response('', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    try {
      const job = await useCase.execute({
        scope: 'ui',
        moduleId: 'yardim',
        version: '1.0.2',
        assetBaseUrl: 'https://github.com/akalinserhat/akalin-help-module/releases/download/v1.0.2',
      });

      expect(job.status).toBe('SUCCEEDED');
      const deployedJs = await fs.readFile(
        path.join(tempDir, 'runtime-modules/ui/yardim/1.0.2/index.js'),
        'utf8',
      );
      expect(deployedJs).toContain('1.0.2');
      expect(fetchMock).toHaveBeenCalledWith(
        'https://github.com/akalinserhat/akalin-help-module/releases/download/v1.0.2/index.js',
        expect.objectContaining({
          headers: expect.objectContaining({ Authorization: 'Bearer test-gh-token' }),
        }),
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
