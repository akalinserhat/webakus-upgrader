/**
 * Hazır GHCR imajları için Webakus docker-compose.yml üreticisi (WebakusComposeGenerator.ts).
 * Sunucuda kaynak kod indirme veya derleme gerektirmeden postgres_webakus (PostgreSQL 16 + pgvector),
 * Webakus.Api, Webakus.UI ve Webakus.AdminUI konteynerlerini .env tabanlı sürüm etiketleriyle
 * çalıştıran compose tanımını atomik olarak yazar.
 */

import fs from 'node:fs/promises';
import path from 'node:path';

export interface GenerateComposeOptions {
  targetDir: string;
  composeFileName: string;
  dockerNetwork: string;
  includePostgres?: boolean;
}

export async function ensureWebakusImageComposeFile(
  options: GenerateComposeOptions,
): Promise<string> {
  const composePath = path.join(path.resolve(options.targetDir), options.composeFileName);
  await fs.mkdir(path.dirname(composePath), { recursive: true });

  const includePostgres = options.includePostgres !== false;

  const postgresServiceBlock = includePostgres
    ? `  postgres_webakus:
    image: pgvector/pgvector:pg16
    container_name: \${POSTGRES_CONTAINER_NAME:-postgres_webakus}
    restart: unless-stopped
    environment:
      POSTGRES_DB: \${POSTGRES_DB:-webakus}
      POSTGRES_USER: \${POSTGRES_USER:-webakus}
      POSTGRES_PASSWORD: \${POSTGRES_PASSWORD}
    ports:
      - "\${POSTGRES_PORT:-5432}:5432"
    volumes:
      - postgres_webakus_data:/var/lib/postgresql/data
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U \${POSTGRES_USER:-webakus} -d \${POSTGRES_DB:-webakus}"]
      interval: 10s
      timeout: 5s
      retries: 10
      start_period: 10s
    networks:
      - webakus_network

`
    : '';

  const apiDependsOnBlock = includePostgres
    ? `    depends_on:
      postgres_webakus:
        condition: service_healthy
`
    : '';

  const volumesBlock = includePostgres
    ? `volumes:
  postgres_webakus_data:
  webakus_ui_runtime_modules:
    name: webakus_ui_runtime_modules
    external: true
  webakus_adminui_runtime_modules:
    name: webakus_adminui_runtime_modules
    external: true

`
    : `volumes:
  webakus_ui_runtime_modules:
    name: webakus_ui_runtime_modules
    external: true
  webakus_adminui_runtime_modules:
    name: webakus_adminui_runtime_modules
    external: true

`;

  const content = `# Webakus.Upgrader tarafından otomatik oluşturulmuştur (Release / Image Modu)
services:
${postgresServiceBlock}  webakus-api:
    image: ghcr.io/akalinserhat/webakus-api:\${API_VERSION:-1.0.0}
    container_name: webakus_api
    restart: unless-stopped
${apiDependsOnBlock}    env_file:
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
    volumes:
      - webakus_ui_runtime_modules:/usr/share/nginx/html/runtime-modules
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
    volumes:
      - webakus_adminui_runtime_modules:/usr/share/nginx/html/runtime-modules
    networks:
      - webakus_network

${volumesBlock}networks:
  webakus_network:
    name: "\${WEBAKUS_DOCKER_NETWORK:-${options.dockerNetwork}}"
    external: true
`;

  const tempPath = `${composePath}.tmp.${process.pid}.${Date.now()}`;
  await fs.writeFile(tempPath, content, { encoding: 'utf8', mode: 0o644 });
  await fs.rename(tempPath, composePath);
  return composePath;
}
