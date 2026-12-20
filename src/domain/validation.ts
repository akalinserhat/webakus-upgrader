/**
 * Güvenlik ve komut enjeksiyonu koruması için domain seviyesi doğrulama yardımcıları.
 * Sürüm etiketleri (semver), git referansları, konteyner adları ve repo URL'lerini sıkı regex ile denetler.
 */

import { ValidationError } from './errors.js';

/**
 * Standart veya uygulama ön ekli SemVer sürüm etiketi formatı
 * (örn. v1.2.0, ui-v1.2.0, adminui-v1.0.1-rc.1, api-v2.0.0+build.42).
 */
export const SEMVER_TAG_REGEX =
  /^(?:[a-z][a-z0-9-]{0,31}-)?v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

/**
 * Git branch, tag veya commit SHA referansları için güvenli karakter seti.
 */
export const SAFE_GIT_REF_REGEX = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,127}$/;

/**
 * Docker konteyner adı için güvenli karakter seti.
 */
export const SAFE_CONTAINER_NAME_REGEX = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;

/**
 * Git repository URL doğrulama (https:// veya ssh/git@).
 */
export const SAFE_GIT_URL_REGEX =
  /^(https:\/\/[A-Za-z0-9._-]+(?::\d+)?\/[A-Za-z0-9._/-]+(?:\.git)?|git@[A-Za-z0-9._-]+:[A-Za-z0-9._/-]+(?:\.git)?)$/;

export function assertValidSemverTag(tag: string): string {
  const trimmed = tag.trim();
  if (!SEMVER_TAG_REGEX.test(trimmed)) {
    throw new ValidationError(
      `Geçersiz sürüm etiketi formatı: "${tag}". Beklenen format: v1.2.0 veya 1.2.0-rc.1`,
      { field: 'tag', value: tag },
    );
  }
  return trimmed;
}

export function assertValidGitRef(ref: string): string {
  const trimmed = ref.trim();
  if (
    !SAFE_GIT_REF_REGEX.test(trimmed) ||
    trimmed.includes('..') ||
    trimmed.includes('@{') ||
    trimmed.endsWith('/') ||
    trimmed.endsWith('.lock')
  ) {
    throw new ValidationError(`Geçersiz veya güvensiz Git referansı: "${ref}"`, {
      field: 'ref',
      value: ref,
    });
  }
  return trimmed;
}

export function assertValidContainerName(name: string): string {
  const trimmed = name.trim();
  if (!SAFE_CONTAINER_NAME_REGEX.test(trimmed)) {
    throw new ValidationError(`Geçersiz Docker konteyner adı: "${name}"`, {
      field: 'containerName',
      value: name,
    });
  }
  return trimmed;
}

export function assertValidGitRepoUrl(url: string): string {
  const trimmed = url.trim();
  if (!SAFE_GIT_URL_REGEX.test(trimmed)) {
    throw new ValidationError(`Geçersiz Git repository URL'si: "${url}"`, {
      field: 'repoUrl',
    });
  }
  return trimmed;
}

/**
 * İki SemVer sürümünü karşılaştırır: a > b ise 1, a < b ise -1, eşitse 0 döner.
 */
export function compareSemver(a: string, b: string): number {
  const parse = (raw: string): [number, number, number] => {
    const cleaned = raw.trim().replace(/^(?:[a-z][a-z0-9-]*-)?v?/i, '').split(/[-+]/)[0] ?? '0.0.0';
    const [maj = '0', min = '0', pat = '0'] = cleaned.split('.');
    return [Number.parseInt(maj, 10) || 0, Number.parseInt(min, 10) || 0, Number.parseInt(pat, 10) || 0];
  };

  const [aMaj, aMin, aPat] = parse(a);
  const [bMaj, bMin, bPat] = parse(b);

  if (aMaj !== bMaj) return aMaj > bMaj ? 1 : -1;
  if (aMin !== bMin) return aMin > bMin ? 1 : -1;
  if (aPat !== bPat) return aPat > bPat ? 1 : -1;
  return 0;
}
