import { env } from '../../config/env';
import { Repository } from '../../models/Repository';
import { ApiError, unprocessable } from '../../utils/errors';
import { fetchGithubMeta, parseRepositoryUrl } from '../git/repository.service';

const SUPPORTED_LANGUAGES = new Set(['JavaScript', 'TypeScript', 'Vue', 'JSX', 'TSX']);

/** Validates + canonicalises the URL, pre-checks eligibility via the GitHub API when reachable, and upserts. */
export async function registerRepository(rawUrl: string): Promise<{ repository: InstanceType<typeof Repository>; created: boolean }> {
  const parsed = parseRepositoryUrl(rawUrl);
  const existing = await Repository.findOne({ canonicalKey: parsed.canonicalKey });
  if (existing) {
    if (existing.status === 'deleting') throw new ApiError(409, 'REPOSITORY_BEING_DELETED', 'This repository is currently being deleted.');
    return { repository: existing, created: false };
  }

  let meta = null;
  if (parsed.source === 'github') {
    meta = await fetchGithubMeta(parsed.owner, parsed.name); // throws 404 for unknown / private repositories
    if (meta) {
      if (meta.isPrivate) throw new ApiError(404, 'REPOSITORY_NOT_FOUND', 'The repository was not found or is not public.');
      if (meta.language && !SUPPORTED_LANGUAGES.has(meta.language)) {
        throw unprocessable('UNSUPPORTED_REPOSITORY', `The repository's main language is ${meta.language}; BugForecast supports JavaScript and TypeScript projects.`);
      }
      if (meta.sizeKb !== null && meta.sizeKb > env.MAX_REPO_MB * 1024) {
        throw unprocessable('REPO_TOO_LARGE', `The repository is about ${Math.round(meta.sizeKb / 1024)} MB; the limit is ${env.MAX_REPO_MB} MB.`);
      }
    }
  }

  try {
    const repository = await Repository.create({
      owner: parsed.owner,
      name: parsed.name,
      canonicalKey: parsed.canonicalKey,
      url: parsed.url,
      source: parsed.source,
      defaultBranch: meta?.defaultBranch ?? null,
      description: parsed.source === 'demo' ? 'Bundled, deterministic SYNTHETIC repository for offline demos. Its history is generated, not real.' : (meta?.description ?? null),
      language: meta?.language ?? (parsed.source === 'demo' ? 'JavaScript' : null),
      license: meta?.license ?? (parsed.source === 'demo' ? 'MIT' : null),
      sizeKb: meta?.sizeKb ?? null,
      stars: meta?.stars ?? null,
      status: 'registered',
    });
    return { repository, created: true };
  } catch (e) {
    if ((e as { code?: number }).code === 11000) {
      const again = await Repository.findOne({ canonicalKey: parsed.canonicalKey });
      if (again) return { repository: again, created: false };
    }
    throw e;
  }
}
