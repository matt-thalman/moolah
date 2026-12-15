import { useState } from 'react';
import { confirmRecoveryKeySaved } from './client.ts';
import { RecoveryKey } from './RecoveryKey.tsx';

export function Setup({ onDone }: { onDone: () => Promise<void> }) {
  const [shown, setShown] = useState(false);
  const [saved, setSaved] = useState(false);
  const [failed, setFailed] = useState(false);

  async function finish() {
    try {
      await confirmRecoveryKeySaved();
      await onDone();
    } catch {
      setFailed(true);
    }
  }

  return (
    <section className="section narrow">
      <h1>Save your recovery key</h1>
      <p>
        You'll need this key to open your backups on another computer, or if this one loses its
        copy. Nobody can recover it for you.
      </p>
      <p>Keep it in a password manager, not in the same place as your backups.</p>
      <RecoveryKey onShown={() => setShown(true)} />
      <label className="check">
        <input
          type="checkbox"
          checked={saved}
          disabled={!shown}
          onChange={(event) => setSaved(event.target.checked)}
        />
        I've saved my recovery key
      </label>
      <button type="button" className="primary" disabled={!saved} onClick={finish}>
        Continue
      </button>
      {failed && <p role="alert">That didn't work. Try again.</p>}
    </section>
  );
}
