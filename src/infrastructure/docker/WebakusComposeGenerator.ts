/**
 * Hazır GHCR imajları için Webakus docker-compose.yml üreticisi (WebakusComposeGenerator.ts).
 * Sunucuda kaynak kod indirme veya derleme gerektirmeden Webakus.Api, Webakus.UI ve Webakus.AdminUI
 * konteynerlerini .env tabanlı sürüm etiketleriyle çalıştıran compose tanımını atomik olarak yazar.
 */

import fs from 'node:fs/promises';
import path from 'node:path';

export interface GenerateComposeOptions {
  targetDir: string;
  composeFileName: string;
  dockerNetwork: string;
}

export async function ensureWebakusImageComposeFile(
  options: GenerateComposeOptions,
): Promise<string> {
  const composePath = path.join(path.resolve(options.targetDir), options.composeFileName);
  await fs.mkdir(path.dirname(composePath), { recursive: true });

  const content = `# Webakus.Upgrader tarafından otomatik oluşturulmuştur (Release / Image Modu)
services:
  webakus-api:
    image: ghcr.io/akalinserhat/webakus-api:\${API_VERSION:-1.0.0}
    container_name: webakus_api
    restart: unless-stopped
    env_file:
      - .env
    environment:
      ASPNETCORE_ENVIRONMENT: Production
      ConnectionStrings__DefaultConnection: "Host=\${POSTGRES_HOST:-postgres_webakus};Port=\${POSTGRES_PORT:-5432};Database=\${POSTGRES_DB:-webakus};Username=\${POSTGRES_USER:-webakus};Password=\${POSTGRES_PASSWORD};Pooling=true;Command Timeout=60;"
    ports:
      - "\${API_PORT:-5005}:5005"
    networks:
      - webakus_network

  webakus-ui:
    image: ghcr.io/akalinserhat/webakus-ui:\${UI_VERSION:-1.0.0}
    container_name: webakus_ui
    restart: unless-stopped
    depends_on:
      - webakus-api
    ports:
      - "\${UI_PORT:-3000}:80"
    networks:
      - webakus_network

  webakus-adminui:
    image: ghcr.io/akalinserhat/webakus-adminui:\${ADMINUI_VERSION:-1.0.0}
    container_name: webakus_adminui
    restart: unless-stopped
    depends_on:
      - webakus-api
    ports:
      - "\${ADMINUI_PORT:-3002}:80"
    networks:
      - webakus_network

networks:
  webakus_network:
    name: "\${WEBAKUS_DOCKER_NETWORK:-${options.dockerNetwork}}"
    external: true
`;

  const tempPath = `${composePath}.tmp.${process.pid}.${Date.now()}`;
  await fs.writeFile(tempPath, content, { encoding: 'utf8', mode: 0o644 });
  await fs.rename(tempPath, composePath);
  return composePath;
}
