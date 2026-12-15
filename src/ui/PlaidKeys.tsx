import { type FormEvent, useState } from 'react';
import type { AppStatus } from '../core/api.ts';
import { messageFor, savePlaidKeys } from './client.ts';

interface Props {
  status: AppStatus;
  onChange: () => Promise<void>;
}

export function PlaidKeys({ status, onChange }: Props) {
  const [clientId, setClientId] = useState('');
  const [secret, setSecret] = useState('');
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [saved, setSaved] = useState(false);

  const isReal = status.mode === 'real';

  async function save(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setSaved(false);
    setProblem(undefined);
    try {
      await savePlaidKeys(clientId, secret);
      setClientId('');
      setSecret('');
      setSaved(true);
      await onChange();
    } catch (error) {
      setProblem(messageFor(error));
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="section">
      <h2>Plaid keys</h2>
      <p>
        {status.plaid === 'ready'
          ? 'Your keys are saved. Enter new ones only to replace them.'
          : "Find these in Plaid's dashboard, under Developers, then Keys. They're stored encrypted on this computer."}
      </p>
      {isReal && status.plaid === 'needs-keys' && (
        <p>
          Real banks need Plaid's{' '}
          <a href="https://dashboard.plaid.com/trial-plan" target="_blank" rel="noreferrer">
            free Trial plan
          </a>
          , which allows 10 connections. Apply for it and fill in your company profile there first.
        </p>
      )}
      <form onSubmit={save}>
        <label>
          Client ID
          <input
            required
            autoComplete="off"
            spellCheck={false}
            value={clientId}
            onChange={(event) => setClientId(event.target.value)}
          />
        </label>
        <label>
          {isReal ? 'Production secret' : 'Sandbox secret'}
          <input
            required
            type="password"
            autoComplete="off"
            value={secret}
            onChange={(event) => setSecret(event.target.value)}
          />
        </label>
        <button type="submit" className="primary" disabled={saving}>
          {saving ? 'Checking…' : 'Save keys'}
        </button>
      </form>
      {problem && (
        <p className="problem" role="alert">
          {problem}
        </p>
      )}
      <p role="status">{saved && 'Keys saved. You can add an account now.'}</p>
    </section>
  );
}
