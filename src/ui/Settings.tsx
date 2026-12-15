import { useState } from 'react';
import type { AppStatus } from '../core/api.ts';
import type { Category } from '../core/classify.ts';
import { backUpNow } from './client.ts';
import { formatDateTime } from './format.ts';
import { InsightsSettings } from './InsightsSettings.tsx';
import { PlaidKeys } from './PlaidKeys.tsx';
import { RecoveryKey } from './RecoveryKey.tsx';
import { Rules } from './Rules.tsx';

const DISK_ENCRYPTION = {
  on: 'On',
  off: 'Off',
  unknown: "Couldn't check",
};

interface Props {
  status: AppStatus;
  categories: Category[];
  onChange: () => Promise<void>;
  onCategoriesChange: () => Promise<void>;
}

export function Settings({ status, categories, onChange, onCategoriesChange }: Props) {
  const [backup, setBackup] = useState<'idle' | 'working' | 'done' | 'failed'>('idle');
  const latest = status.backups[0];
  const isDemo = status.mode === 'demo';

  const plaidKeys = <PlaidKeys status={status} onChange={onChange} />;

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
      <div className="heading">
        <h1>Settings</h1>
      </div>

      {status.diskEncryption === 'off' && (
        <p className="warning" role="alert">
          <strong>Disk encryption is off.</strong> Anyone with this computer's drive could read your
          transactions. Turn on BitLocker or Device Encryption in Windows Settings.
        </p>
      )}

      <div className="settings">
        {/* First while nothing works without them, and out of the way after that. */}
        {status.plaid === 'needs-keys' && !isDemo && plaidKeys}
        <Rules categories={categories} onCategoriesChange={onCategoriesChange} />
        {status.plaid === 'ready' && plaidKeys}
        <InsightsSettings status={status} />

        <section className="section">
          <h2>Your data</h2>
          <dl>
            <dt>Folder</dt>
            <dd className="path">{status.dataFolder}</dd>
            <dt>Disk encryption</dt>
            <dd>{DISK_ENCRYPTION[status.diskEncryption]}</dd>
          </dl>
        </section>

        <section className="section">
          <h2>Backups</h2>
          <dl>
            <dt>Latest</dt>
            <dd>{latest ? formatDateTime(latest.createdAt) : 'None yet'}</dd>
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

        <section className="section">
          <h2>Recovery key</h2>
          <p>Opens your backups on another computer. Keep a copy in your password manager.</p>
          <RecoveryKey />
        </section>
      </div>
    </>
  );
}
