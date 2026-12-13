import type { ConnectionInfo } from '../core/api.ts';
import { formatDateTime, formatDay } from './format.ts';

const WARNING_MS = 14 * 24 * 60 * 60 * 1000;

/** Problems that Plaid's window can repair without using another connection. */
const NEEDS_SIGN_IN: Record<string, string> = {
  ITEM_LOGIN_REQUIRED: 'Your bank needs you to sign in again.',
  INVALID_CREDENTIALS: 'Your bank needs you to sign in again.',
  INSUFFICIENT_CREDENTIALS: 'Your bank needs you to sign in again.',
  ACCESS_NOT_GRANTED: "Your bank isn't sharing everything needed. Sign in again and allow it.",
  NO_ACCOUNTS: 'Your bank is sharing no accounts. Sign in again and choose some.',
  ITEM_LOCKED: "Your bank locked the sign-in. Unlock it on the bank's site, then sign in here.",
  PASSWORD_RESET_REQUIRED: "Reset your password on the bank's site, then sign in here.",
  USER_SETUP_REQUIRED: 'Your bank has something for you to do on its site. Then sign in here.',
};

/** The connection has ended, so only a new one would bring in new data. */
const ENDED = ['ITEM_NOT_FOUND', 'INVALID_ACCESS_TOKEN', 'USER_PERMISSION_REVOKED'];

/** What the user has to do, if anything. */
export function actionFor(connection: ConnectionInfo): 'sign-in' | 'replace' | undefined {
  const { problem, disconnectedAt } = connection;
  if (disconnectedAt) return undefined;
  if (problem && ENDED.includes(problem)) return 'replace';
  if ((problem && Object.hasOwn(NEEDS_SIGN_IN, problem)) || isExpiring(connection))
    return 'sign-in';
  return undefined;
}

function isExpiring({ consentExpiresAt }: ConnectionInfo): boolean {
  return consentExpiresAt !== null && Date.parse(consentExpiresAt) - Date.now() < WARNING_MS;
}

export function describeConnection(connection: ConnectionInfo): string {
  const { problem, lastSyncedAt, historyComplete, disconnectedAt, consentExpiresAt } = connection;
  if (disconnectedAt) {
    return `Disconnected ${formatDateTime(disconnectedAt)}. Its history is kept.`;
  }
  const updated = lastSyncedAt ? `Updated ${formatDateTime(lastSyncedAt)}` : 'Not updated yet';
  if (problem) return `${updated}. ${describeProblem(problem)}`;
  if (consentExpiresAt && isExpiring(connection)) {
    const day = formatDay(consentExpiresAt.slice(0, 10));
    return `${updated}. Sign in again by ${day}, or your bank will stop sharing.`;
  }
  return historyComplete ? updated : `${updated}. Older transactions are still arriving.`;
}

function describeProblem(problem: string): string {
  if (Object.hasOwn(NEEDS_SIGN_IN, problem)) return NEEDS_SIGN_IN[problem] ?? '';
  if (ENDED.includes(problem)) {
    return 'This connection has ended, so nothing new will arrive. To replace it, disconnect it, keep its history and add the account again.';
  }
  switch (problem) {
    case 'UNREACHABLE':
      return "Plaid couldn't be reached, so it will retry.";
    case 'INVALID_API_KEYS':
      return 'Plaid no longer accepts your keys. Enter the current ones in Settings.';
    case 'INSTITUTION_DOWN':
    case 'INSTITUTION_NOT_RESPONDING':
      return "Your bank isn't responding, so it will retry.";
    default:
      return `The last sync failed (${problem}), so it will retry.`;
  }
}
