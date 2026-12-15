import { useEffect, useState } from 'react';

/** Lets Escape hide a chart's tooltip. `reset` lets the next one show. */
export function useDismiss(): { dismissed: boolean; reset: () => void } {
  const [dismissed, setDismissed] = useState(false);
  useEffect(() => {
    // On the window, because a tooltip can be showing under the pointer with the focus elsewhere.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setDismissed(true);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
  return { dismissed, reset: () => setDismissed(false) };
}
