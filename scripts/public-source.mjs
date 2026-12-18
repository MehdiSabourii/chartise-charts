import { execFileSync } from 'node:child_process';
import { mkdirSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const out = resolve(root, 'dist-public/licenses');
mkdirSync(out, { recursive: true });
// Export the actual working tree used for the build, not a possibly older HEAD.
// Restrict untracked inputs to files under source-controlled build directories.
const tracked = execFileSync('git', ['ls-files', '-z', '--cached'], { cwd: root }).toString().split('\0');
const newFiles = execFileSync('git', ['ls-files', '-z', '--others', '--exclude-standard'], { cwd: root }).toString().split('\0')
  .filter(p => /^(apps\/public-chart\/|src\/|scripts\/|test\/|packages\/vela-ui\/src\/)/.test(p));
const files = [...new Set([...tracked, ...newFiles])]
  .filter(p => p && existsSync(resolve(root,p)) && !/(^|\/)\.env(?:\.|$)/.test(p));
execFileSync('tar', ['-czf', resolve(out, 'chartise-public-source.tar.gz'), '--null', '-T', '-'], {
  cwd: root, input: files.join('\0') + '\0', maxBuffer: 8 * 1024 * 1024
});
