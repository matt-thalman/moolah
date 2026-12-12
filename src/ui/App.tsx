import { useCallback, useEffect, useState } from 'react';
import type { AppStatus } from '../core/api.ts';
import { getStatus, SignedOutError } from './client.ts';
import { Home } from './Home.tsx';
import { Setup } from './Setup.tsx';

export function App() {
  const [status, setStatus] = useState<AppStatus>();
  const [problem, setProblem] = useState<'signed-out' | 'unreachable'>();

  const refresh = useCallback(async () => {
    try {
      setStatus(await getStatus());
      setProblem(undefined);
    } catch (error) {
      setProblem(error instanceof SignedOutError ? 'signed-out' : 'unreachable');
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return (
    <>
      <header className="top">
        <img src="/icon.svg" alt="" width="28" height="28" />
        <strong>Finance Tracker</strong>
        {status?.mode === 'development' && <span className="badge">Development data</span>}
      </header>
      <main>
        {problem === 'signed-out' && (
          <Message title="Open the app from the terminal">
            This window isn't signed in. Use the link shown in the terminal where Finance Tracker is
            running.
          </Message>
        )}
        {problem === 'unreachable' && (
          <Message title="Finance Tracker isn't responding">
            Check that it's still running in the terminal, then reload this page.
          </Message>
        )}
        {!problem && status && !status.recoveryKeySaved && <Setup onDone={refresh} />}
        {!problem && status?.recoveryKeySaved && <Home status={status} onChange={refresh} />}
      </main>
    </>
  );
}

function Message({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="card narrow" role="alert">
      <h1>{title}</h1>
      <p>{children}</p>
    </section>
  );
}
