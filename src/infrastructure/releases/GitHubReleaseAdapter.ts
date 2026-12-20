/**
 * GitHub Releases tabanlı sürüm keşif adaptörü (GitHubReleaseAdapter.ts).
 * Her yönetilen uygulamanın yerel version.json dosyasını okur, GitHub Releases API'den
 * (özel repolar için GITHUB_TOKEN ile) ilgili ön ekli en son sürümü çeker ve karşılaştırır.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import type { ILogger, IReleaseService } from '../../domain/ports.js';
import type { AppReleaseStatus, ManagedAppDefinition } from '../../domain/types.js';
import { compareSemver } from '../../domain/validation.js';

interface GitHubReleaseDto {
  tag_name: string;
  name: string | null;
  body: string | null;
  html_url: string;
  published_at: string | null;
  draft: boolean;
  prerelease: boolean;
}

interface LocalVersionJson {
  version?: string;
  minMobileVersion?: string;
}

export class GitHubReleaseAdapter implements IReleaseService {
  constructor(
    private readonly apps: readonly ManagedAppDefinition[],
    private readonly baseDockerDir: string,
    private readonly githubToken: string,
    private readonly logger: ILogger,
  ) {}

  public async checkAllReleases(): Promise<AppReleaseStatus[]> {
    // Aynı GitHub reposunu paylaşan uygulamalar için tek HTTP isteği at (DRY & rate-limit koruması)
    const uniqueRepos = [...new Set(this.apps.map((app) => app.repo))];
    const releasesByRepo = new Map<string, GitHubReleaseDto[]>();

    await Promise.all(
      uniqueRepos.map(async (repo) => {
        try {
          const releases = await this.fetchRepoReleases(repo);
          releasesByRepo.set(repo, releases);
        } catch (error) {
          this.logger.warn('GitHub Releases sorgusu başarısız oldu', {
            repo,
            error: error instanceof Error ? error.message : String(error),
          });
          releasesByRepo.set(repo, []);
        }
      }),
    );

    const results: AppReleaseStatus[] = [];

    for (const app of this.apps) {
      const localManifest = await this.readLocalVersion(app);
      const currentVersion = localManifest.version ?? '0.0.0';
      const repoReleases = releasesByRepo.get(app.repo) ?? [];

      const matchingReleases = repoReleases
        .filter((r) => !r.draft && !r.prerelease && r.tag_name.startsWith(app.releaseTagPrefix))
        .map((r) => ({
          release: r,
          cleanVersion: r.tag_name.slice(app.releaseTagPrefix.length),
        }))
        .sort((a, b) => compareSemver(b.cleanVersion, a.cleanVersion));

      const latest = matchingReleases[0];
      const hasUpdate = latest ? compareSemver(latest.cleanVersion, currentVersion) > 0 : false;

      results.push({
        appId: app.id,
        name: app.name,
        repo: app.repo,
        currentVersion,
        latestVersion: latest?.cleanVersion ?? null,
        latestTag: latest?.release.tag_name ?? null,
        hasUpdate,
        releaseName: latest?.release.name ?? null,
        releaseNotes: latest?.release.body ?? null,
        releaseUrl: latest?.release.html_url ?? null,
        publishedAt: latest?.release.published_at ?? null,
        minMobileVersion: localManifest.minMobileVersion,
      });
    }

    return results;
  }

  private async readLocalVersion(app: ManagedAppDefinition): Promise<LocalVersionJson> {
    const versionFilePath = path.join(this.baseDockerDir, app.directory, app.versionFile);
    try {
      const raw = await fs.readFile(versionFilePath, 'utf8');
      return JSON.parse(raw) as LocalVersionJson;
    } catch (error) {
      this.logger.debug('Yerel version.json okunamadı', {
        appId: app.id,
        versionFilePath,
        error: error instanceof Error ? error.message : String(error),
      });
      return {};
    }
  }

  private async fetchRepoReleases(repo: string): Promise<GitHubReleaseDto[]> {
    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'Webakus-Upgrader/1.0',
      'X-GitHub-Api-Version': '2022-11-28',
    };

    if (this.githubToken.trim().length > 0) {
      headers.Authorization = `Bearer ${this.githubToken.trim()}`;
    }

    const response = await fetch(`https://api.github.com/repos/${repo}/releases?per_page=50`, {
      headers,
      signal: AbortSignal.timeout(15_000),
    });

    if (!response.ok) {
      throw new Error(`GitHub API HTTP ${response.status} döndü (${repo}).`);
    }

    return (await response.json()) as GitHubReleaseDto[];
  }
}
