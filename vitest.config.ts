/**
 * Vitest test çalıştırıcı yapılandırma dosyası.
 * Birim testlerinin Node.js ortamında çalıştırılmasını ve kapsama ayarlarını tanımlar.
 */
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    globals: false,
    include: ['tests/**/*.test.ts'],
    clearMocks: true,
    restoreMocks: true,
  },
});
