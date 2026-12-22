import { describe, expect, it } from 'vitest';
import { DEMO_URL, validateRepositoryUrl, validateSnapshotDate } from '../src/utils/validation';

describe('validateRepositoryUrl', () => {
  it.each([
    'https://github.com/expressjs/express',
    'https://github.com/expressjs/express/',
    'https://github.com/expressjs/express.git',
    '  https://github.com/colinhacks/zod  ',
    'https://GitHub.com/a/b',
    'https://github.com:443/a/b', // default port is normalised away by URL
    DEMO_URL,
  ])('accepts %s', (url) => expect(validateRepositoryUrl(url)).toBeNull());

  it.each([
    ['', /enter/i],
    ['not a url', /valid url/i],
    ['http://github.com/a/b', /https/i],
    ['https://gitlab.com/a/b', /github\.com/i],
    ['https://user:pw@github.com/a/b', /credentials/i],
    ['https://github.com/a/b?x=1', /query/i],
    ['https://github.com/a', /repository root/i],
    ['https://github.com/a/b/tree/main', /repository root/i],
    ['file:///etc/passwd', /https/i],
    ['https://github.com/-bad/repo', /unsupported/i],
    // found by comparing with the server's parseRepositoryUrl: these were accepted client-side but rejected by the API
    ['https://github.com:8443/a/b', /port/i],
    ['https://github.com/a/b//', /slash/i],
    ['https://github.com//a/b', /slash/i],
    ['https://github.com/a/b#readme', /fragment/i],
    ['https://www.github.com/a/b', /github\.com/i],
    ['https://github.com/a/..', /unsupported|root/i],
  ])('rejects %s', (url, message) => expect(validateRepositoryUrl(url)).toMatch(message));
});

describe('validateSnapshotDate', () => {
  const today = new Date('2025-06-01T00:00:00Z');
  it('requires a value', () => expect(validateSnapshotDate('', today)).toMatch(/choose/i));
  it('rejects malformed and impossible dates', () => {
    expect(validateSnapshotDate('06/01/2024', today)).toMatch(/valid date/i);
    expect(validateSnapshotDate('2024-13-45', today)).toMatch(/valid date/i);
  });
  it('rejects future and implausibly early dates', () => {
    expect(validateSnapshotDate('2025-06-02', today)).toMatch(/future/i);
    expect(validateSnapshotDate('1999-01-01', today)).toMatch(/early/i);
  });
  it('accepts a normal past date', () => expect(validateSnapshotDate('2024-06-01', today)).toBeNull());
});
