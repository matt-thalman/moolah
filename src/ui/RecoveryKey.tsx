import { useState } from 'react';
import { getRecoveryKey } from './client.ts';

export function RecoveryKey({ onShown }: { onShown?: () => void }) {
  const [recoveryKey, setRecoveryKey] = useState<string>();
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);

  async function show() {
    try {
      setRecoveryKey(await getRecoveryKey());
      setFailed(false);
      onShown?.();
    } catch {
      setFailed(true);
    }
  }

  async function copy() {
    if (!recoveryKey) return;
    await navigator.clipboard.writeText(recoveryKey);
    setCopied(true);
  }

  if (!recoveryKey) {
    return (
      <>
        <button type="button" onClick={show}>
          Show recovery key
        </button>
        {failed && <p role="alert">The key couldn't be loaded. Try again.</p>}
      </>
    );
  }
  return (
    <>
      <code className="key-text">{recoveryKey}</code>
      <button type="button" onClick={copy}>
        {copied ? 'Copied' : 'Copy'}
      </button>
    </>
  );
}
