import crypto from 'node:crypto';

export type ChangeStatus = 'A' | 'M' | 'D' | 'R' | 'T';

export interface RawChange {
  status: ChangeStatus;
  path: string;
  oldPath?: string;
  added: number;
  deleted: number;
  binary: boolean;
}

export interface RawCommit {
  sha: string;
  parents: string[];
  /** committer timestamp, epoch seconds */
  time: number;
  /** salted-free SHA-1 prefix of the lower-cased author e-mail (no personal data retained) */
  authorKey: string;
  subject: string;
  body: string;
  changes: RawChange[];
}

/**
 * The exact `git log` arguments whose output {@link parseGitLog} understands:
 *   --first-parent --diff-merges=first-parent --root -M --raw --numstat -z --reverse
 *   --format=%x01%H%x00%P%x00%ct%x00%ae%x00%s%x00%b%x02
 * Records:  \x01 sha \0 parents \0 ct \0 email \0 subject \0 body \x02 \0 \n
 *           (:oldmode newmode oldsha newsha STATUS \0 path [\0 newpath])*
 *           (added \t deleted \t path \0 | added \t deleted \t \0 old \0 new \0)*
 */
export const GIT_LOG_ARGS = [
  'log',
  '--first-parent',
  '--diff-merges=first-parent',
  '--root',
  '-M',
  '--no-ext-diff',
  '--no-textconv',
  '--raw',
  '--numstat',
  '-z',
  '--reverse',
  '--format=%x01%H%x00%P%x00%ct%x00%ae%x00%s%x00%b%x02',
];

export function hashAuthor(email: string): string {
  return crypto.createHash('sha1').update(email.trim().toLowerCase()).digest('hex').slice(0, 12);
}

const NUMSTAT_RE = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/;

function normaliseStatus(s: string): ChangeStatus | null {
  const c = s[0];
  if (c === 'A' || c === 'M' || c === 'D' || c === 'R' || c === 'T') return c;
  return null; // 'C' (copy) / 'U' (unmerged) / 'X' are not produced with these options
}

export function parseGitLog(output: Buffer | string): RawCommit[] {
  const text = typeof output === 'string' ? output : output.toString('utf8');
  const commits: RawCommit[] = [];
  const chunks = text.split('\x01');
  for (let ci = 1; ci < chunks.length; ci++) {
    const chunk = chunks[ci];
    const endHeader = chunk.indexOf('\x02');
    if (endHeader < 0) continue;
    const header = chunk.slice(0, endHeader).split('\0');
    const [sha, parentStr, ct, email, subject, ...bodyParts] = header;
    if (!sha || !/^[0-9a-f]{40,64}$/.test(sha)) continue;
    const body = bodyParts.join('\0');
    let rest = chunk.slice(endHeader + 1);
    // after \x02 comes "\0\n"
    if (rest.startsWith('\0')) rest = rest.slice(1);
    if (rest.startsWith('\n')) rest = rest.slice(1);
    const tokens = rest.length ? rest.split('\0') : [];
    // split leaves a trailing '' (and possibly a leading '\n' from the next record) – drop empties at the end
    while (tokens.length && (tokens[tokens.length - 1] === '' || tokens[tokens.length - 1] === '\n')) tokens.pop();

    const raws: { status: ChangeStatus; path: string; oldPath?: string }[] = [];
    let i = 0;
    while (i < tokens.length && tokens[i].startsWith(':')) {
      const meta = tokens[i].split(' ');
      const statusField = meta[meta.length - 1];
      const st = normaliseStatus(statusField);
      i++;
      if (statusField[0] === 'R' || statusField[0] === 'C') {
        const oldPath = tokens[i++];
        const newPath = tokens[i++];
        if (st) raws.push({ status: st, path: newPath, oldPath });
      } else {
        const p = tokens[i++];
        if (st) raws.push({ status: st, path: p });
      }
    }

    const stats: { added: number; deleted: number; binary: boolean }[] = [];
    while (i < tokens.length) {
      const m = NUMSTAT_RE.exec(tokens[i]);
      if (!m) {
        i++;
        continue;
      }
      const binary = m[1] === '-' || m[2] === '-';
      stats.push({ added: binary ? 0 : Number(m[1]), deleted: binary ? 0 : Number(m[2]), binary });
      if (m[3] === '') i += 3; // rename: "a\td\t" + old + new
      else i += 1;
    }

    const changes: RawChange[] = raws.map((r, idx) => ({
      status: r.status,
      path: r.path,
      oldPath: r.oldPath,
      added: stats[idx]?.added ?? 0,
      deleted: stats[idx]?.deleted ?? 0,
      binary: stats[idx]?.binary ?? false,
    }));

    commits.push({
      sha,
      parents: parentStr ? parentStr.split(' ').filter(Boolean) : [],
      time: Number(ct) || 0,
      authorKey: hashAuthor(email ?? ''),
      subject: subject ?? '',
      body: body.trim(),
      changes,
    });
  }
  return commits;
}
