export const DEMO_URL = 'demo://synthetic-shop';

/** Mirrors the server's strict allow-list so mistakes are caught before a request is made. */
export function validateRepositoryUrl(input: string): string | null {
  const raw = input.trim();
  if (!raw) return 'Enter a public GitHub repository URL.';
  if (raw === DEMO_URL) return null;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return 'That is not a valid URL. Use https://github.com/<owner>/<repository>.';
  }
  if (u.protocol !== 'https:') return 'Only https:// GitHub URLs are accepted.';
  if (u.hostname.toLowerCase() !== 'github.com') return 'Only github.com repositories are supported.';
  if (u.username || u.password) return 'URLs containing credentials are not accepted.';
  if (u.search || u.hash) return 'Remove the query string or fragment from the URL.';
  if (u.port) return 'Do not include a port number.';
  if (/\/\//.test(u.pathname.replace(/^\/+$/, ''))) return 'Remove the doubled slash from the URL.';
  const parts = u.pathname.split('/').filter(Boolean);
  if (parts.length !== 2) return 'Use the repository root: https://github.com/<owner>/<repository>.';
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(parts[0]) || !/^[A-Za-z0-9._-]{1,100}$/.test(parts[1].replace(/\.git$/i, ''))) {
    return 'The owner or repository name contains unsupported characters.';
  }
  return null;
}

export function validateSnapshotDate(value: string, today: Date = new Date()): string | null {
  if (!value) return 'Choose a snapshot date for historical analysis.';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`))) return 'Use a valid date (YYYY-MM-DD).';
  if (value < '2005-01-01') return 'The date is too early to be a Git snapshot.';
  if (new Date(`${value}T00:00:00Z`).getTime() > today.getTime()) return 'The snapshot date cannot be in the future.';
  return null;
}
