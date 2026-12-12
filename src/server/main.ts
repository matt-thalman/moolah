import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import type { AppStatus } from '../core/api.ts';
import { createBackup, isBackupDue } from './backup.ts';
import { openDataFolder } from './dataFolder.ts';
import { checkDiskEncryption } from './diskEncryption.ts';
import { osKeyStore } from './keyStore.ts';
import { readOptions } from './options.ts';
import { createServer } from './server.ts';
import { openStore } from './store.ts';
import { UserError } from './userError.ts';

const HOUR_MS = 60 * 60 * 1000;

async function run(): Promise<void> {
  const options = readOptions();
  const folder = openDataFolder(options.dataFolder);
  const store = await openStore(folder, osKeyStore(folder.root));

  let diskEncryption: AppStatus['diskEncryption'] = 'unknown';
  void checkDiskEncryption(folder.root).then((result) => {
    diskEncryption = result;
  });

  const token = randomBytes(32).toString('base64url');
  const app = await createServer({
    store,
    port: options.port,
    token,
    dev: options.dev,
    diskEncryption: () => diskEncryption,
  });
  try {
    await app.listen({ host: '127.0.0.1', port: options.port });
  } catch (error) {
    store.db.close();
    if ((error as NodeJS.ErrnoException).code === 'EADDRINUSE') {
      throw new UserError(`Port ${options.port} is in use. Choose another with --port.`);
    }
    throw error;
  }

  const backUpIfDue = async () => {
    try {
      if (isBackupDue(folder)) await createBackup(store.db, store.key, folder);
    } catch (error) {
      console.error('The automatic backup failed:', error);
    }
  };
  await backUpIfDue();
  const backupTimer = setInterval(backUpIfDue, HOUR_MS);

  const stop = async () => {
    clearInterval(backupTimer);
    await app.close();
    store.db.close();
    process.exit();
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);

  const url = `http://127.0.0.1:${options.port}/launch?token=${token}`;
  console.log(`Finance Tracker${options.dev ? ' (development data)' : ''} is running.`);
  console.log(`Data folder: ${folder.root}`);
  console.log(`Open: ${url}`);
  console.log('Press Ctrl+C to stop.');
  if (options.openBrowser) openInBrowser(url);
}

function openInBrowser(url: string): void {
  const [command, ...args] =
    process.platform === 'win32'
      ? ['rundll32.exe', 'url.dll,FileProtocolHandler', url]
      : [process.platform === 'darwin' ? 'open' : 'xdg-open', url];
  // The link is already printed, so failing to open a browser is not a problem.
  execFile(command as string, args, () => {});
}

try {
  await run();
} catch (error) {
  if (!(error instanceof UserError)) throw error;
  console.error(error.message);
  process.exit(1);
}
