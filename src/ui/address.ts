import { useCallback, useEffect, useState } from 'react';
import { lastDayOf } from '../core/cashFlow.ts';
import { focusScreen } from './focus.ts';
import { formatMonth } from './format.ts';

/**
 * An address such as `#transactions?flow=income` names a screen and what to show on it, so that the
 * browser's Back button returns to the same place.
 */
export interface Address {
  screen: string;
  query: string;
  /**
   * What was searched for. The browser keeps it with the page instead of in the address, because
   * addresses end up in its history, which may be synced elsewhere.
   */
  search: string;
  /** Changes when the user goes to another address, but not when a screen changes its own. */
  visit: number;
  /** What Cash flow showed last, for links that lead back to it. */
  cashFlowQuery: string;
}

/** A screen's way to change its own address, without adding a step for the Back button. */
export type ChangeAddress = (query: URLSearchParams, search?: string) => void;

function readAddress(): Pick<Address, 'screen' | 'query' | 'search'> {
  const [screen = '', query = ''] = window.location.hash.slice(1).split('?');
  const { search } = (window.history.state ?? {}) as { search?: unknown };
  return { screen: screen || 'cash-flow', query, search: typeof search === 'string' ? search : '' };
}

export function useAddress(): [Address, ChangeAddress] {
  const [address, setAddress] = useState<Address>(() => {
    const first = readAddress();
    const cashFlowQuery = first.screen === 'cash-flow' ? first.query : '';
    return { ...first, visit: 0, cashFlowQuery };
  });

  const update = useCallback((visits: number) => {
    const read = readAddress();
    setAddress(({ visit, cashFlowQuery }) => ({
      ...read,
      visit: visit + visits,
      cashFlowQuery: read.screen === 'cash-flow' ? read.query : cashFlowQuery,
    }));
  }, []);

  useEffect(() => {
    const onNavigate = () => {
      update(1);
      window.scrollTo(0, 0);
      focusScreen();
    };
    window.addEventListener('hashchange', onNavigate);
    return () => window.removeEventListener('hashchange', onNavigate);
  }, [update]);

  const change = useCallback<ChangeAddress>(
    (query, search = '') => {
      const { screen } = readAddress();
      window.history.replaceState({ search }, '', addressOf(screen, query));
      update(0);
    },
    [update],
  );
  return [address, change];
}

export function addressOf(screen: string, query: URLSearchParams | string): string {
  const text = String(query);
  return text ? `#${screen}?${text}` : `#${screen}`;
}

/** Leads back to Cash flow, showing `month` if given or else what it showed last. */
export function backToCashFlow(cashFlowQuery: string, month?: string) {
  const query = new URLSearchParams(cashFlowQuery);
  if (month) query.set('month', month);
  const shown = query.get('month');
  return {
    href: addressOf('cash-flow', query),
    label: `Back to ${shown ? formatMonth(shown) : 'cash flow'}`,
  };
}

/** The month that a range of days covers exactly, as YYYY-MM. */
export function wholeMonth(from: string, to: string): string | undefined {
  const month = from.slice(0, 7);
  return from.endsWith('-01') && to === lastDayOf(month) ? month : undefined;
}
