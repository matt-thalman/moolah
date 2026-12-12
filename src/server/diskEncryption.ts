import { execFile } from 'node:child_process';
import { parse } from 'node:path';
import { promisify } from 'node:util';
import type { AppStatus } from '../core/api.ts';

/** Reads BitLocker's state through the Windows shell, which needs no administrator rights. */
export async function checkDiskEncryption(folder: string): Promise<AppStatus['diskEncryption']> {
  if (process.platform !== 'win32') return 'unknown';
  const drive = parse(folder).root.slice(0, 2);
  if (!/^[A-Z]:$/i.test(drive)) return 'unknown';
  const script = `(New-Object -ComObject Shell.Application).NameSpace('${drive}').Self.ExtendedProperty('System.Volume.BitLockerProtection')`;
  try {
    const { stdout } = await promisify(execFile)(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { windowsHide: true, timeout: 15_000 },
    );
    const state = stdout.trim();
    if (state === '1') return 'on';
    // 2 is off and 5 is suspended, when the disk can be read without the key.
    return state === '2' || state === '5' ? 'off' : 'unknown';
  } catch {
    return 'unknown';
  }
}
