import { execFileSync } from 'node:child_process';
import { mkdirSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const out = resolve(root, 'dist-public/licenses');
mkdirSync(out, { recursive: true });

// CHREL30-01: Export strictly git-tracked files for reproducible release source archives.
// Never bundle arbitrary untracked files or secret/key material.
const tracked = execFileSync('git', ['ls-files', '-z', '--cached'], { cwd: root })
  .toString()
  .split('\0');

const files = [...new Set(tracked)].filter(
  (p) =>
    p &&
    existsSync(resolve(root, p)) &&
    !/(^|\/)\.env(?:\.|$)/i.test(p) &&
    !/\.(?:pem|key|p12|pfx)$/i.test(p)
);

execFileSync(
  'tar',
  ['-czf', resolve(out, 'chartise-public-source.tar.gz'), '--null', '-T', '-'],
  {
    cwd: root,
    input: files.join('\0') + '\0',
    maxBuffer: 8 * 1024 * 1024,
  }
);
