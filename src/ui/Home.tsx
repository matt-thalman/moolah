import { useState } from 'react';
import type { AppStatus } from '../core/api.ts';
import { backUpNow } from './client.ts';
import { RecoveryKey } from './RecoveryKey.tsx';

const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

const DISK_ENCRYPTION = {
  on: 'On',
  off: 'Off',
  unknown: "Couldn't check",
};

interface Props {
  status: AppStatus;
  onChange: () => Promise<void>;
}

export function Home({ status, onChange }: Props) {
  const [backup, setBackup] = useState<'idle' | 'working' | 'done' | 'failed'>('idle');
  const latest = status.backups[0];

  async function createBackup() {
    setBackup('working');
    try {
      await backUpNow();
      await onChange();
      setBackup('done');
    } catch {
      setBackup('failed');
    }
  }

  return (
    <>
      <h1>Ready for your accounts</h1>
      <p className="lead">
        Your data folder, encryption and backups are set up. Connecting accounts comes next.
      </p>

      {status.diskEncryption === 'off' && (
        <p className="warning" role="alert">
          <strong>Disk encryption is off.</strong> Anyone with this computer's drive could read your
          transactions. Turn on BitLocker or Device Encryption in Windows Settings.
        </p>
      )}

      <div className="grid">
        <section className="card">
          <h2>Your data</h2>
          <dl>
            <dt>Folder</dt>
            <dd className="path">{status.dataFolder}</dd>
            <dt>Disk encryption</dt>
            <dd>{DISK_ENCRYPTION[status.diskEncryption]}</dd>
          </dl>
        </section>

        <section className="card">
          <h2>Backups</h2>
          <dl>
            <dt>Latest</dt>
            <dd>{latest ? dateTime.format(new Date(latest.createdAt)) : 'None yet'}</dd>
            <dt>Folder</dt>
            <dd className="path">{status.backupFolder}</dd>
          </dl>
          <p>
            One is made each day you use the app, and the newest 30 are kept. Copy them to another
            drive to protect against losing this one.
          </p>
          <button type="button" onClick={createBackup} disabled={backup === 'working'}>
            {backup === 'working' ? 'Backing up…' : 'Back up now'}
          </button>
          <p role="status">
            {backup === 'done' && 'Backup saved.'}
            {backup === 'failed' && "The backup couldn't be saved. Check the terminal for details."}
          </p>
        </section>

        <section className="card">
          <h2>Recovery key</h2>
          <p>Opens your backups on another computer. Keep a copy in your password manager.</p>
          <RecoveryKey />
        </section>
      </div>
    </>
  );
}
