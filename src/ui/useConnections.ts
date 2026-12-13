import { useCallback, useEffect, useState } from 'react';
import type { ConnectionInfo } from '../core/api.ts';
import { getConnections } from './client.ts';

const BUSY_INTERVAL_MS = 2000;
const IDLE_INTERVAL_MS = 60_000;

/** True while more transactions are expected shortly. */
export function isBusy(connection: ConnectionInfo): boolean {
  if (connection.disconnectedAt) return false;
  return connection.syncing || (!connection.historyComplete && connection.problem === null);
}

/** Keeps the list of connections current, checking more often while data is arriving. */
export function useConnections(enabled: boolean) {
  const [connections, setConnections] = useState<ConnectionInfo[]>();

  const refresh = useCallback(async () => {
    try {
      setConnections(await getConnections());
    } catch {
      // The last known list stays on screen, and the next check tries again.
    }
  }, []);

  const busy = connections?.some(isBusy) ?? true;
  useEffect(() => {
    if (!enabled) return;
    void refresh();
    const timer = setInterval(refresh, busy ? BUSY_INTERVAL_MS : IDLE_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [enabled, busy, refresh]);

  return { connections, refresh };
}
