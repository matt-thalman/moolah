import { chmodSync, existsSync, mkdirSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { UserError } from './userError.ts';

export interface DataFolder {
  root: string;
  database: string;
  backups: string;
}

export function defaultDataFolder(dev: boolean): string {
  return join(homedir(), dev ? '.finance-tracker-dev' : '.finance-tracker');
}

export function openDataFolder(path: string): DataFolder {
  // Checked before creating anything, and again afterwards in case a link leads into a repo.
  assertOutsideGit(resolve(path));
  mkdirSync(path, { recursive: true });
  const root = realpathSync(path);
  assertOutsideGit(root);

  const backups = join(root, 'backups');
  mkdirSync(backups, { recursive: true });
  if (process.platform !== 'win32') {
    chmodSync(root, 0o700);
    chmodSync(backups, 0o700);
  }
  return { root, database: join(root, 'finance.db'), backups };
}

function assertOutsideGit(path: string): void {
  for (let folder = path; ; folder = dirname(folder)) {
    if (existsSync(join(folder, '.git'))) {
      throw new UserError(
        `The data folder ${path} is inside the Git repository ${folder}. ` +
          'Choose a folder outside any repository so your finances cannot be committed.',
      );
    }
    if (dirname(folder) === folder) return;
  }
}
