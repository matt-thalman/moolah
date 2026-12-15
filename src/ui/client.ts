import type {
  AppStatus,
  AssetKind,
  CashFlow,
  ConnectionInfo,
  DownloadResult,
  ImportInfo,
  ImportPreview,
  Investments,
  NetWorth,
  NetWorthItemDetails,
  ReadingOptions,
  Review,
  RuleReach,
  StatementPeriod,
  TransactionPage,
  Undoable,
} from '../core/api.ts';
import type { Category, CategoryKind, Rule } from '../core/classify.ts';
import type {
  CommandSettings,
  Decision,
  InsightInfo,
  InsightKind,
  InsightsOverview,
  InsightsSettings,
  Preview,
  ProgramInfo,
  TestResult,
} from '../core/insights/types.ts';
import type { Balance } from '../core/netWorth.ts';

export class SignedOutError extends Error {}

/** A failure with a message that can be shown as it is. */
export class ApiError extends Error {}

async function request(path: string, method: 'GET' | 'POST', body?: object): Promise<Response> {
  const response = await fetch(`/api/${path}`, {
    method,
    ...(body && {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  });
  if (response.status === 401) throw new SignedOutError();
  if (!response.ok) {
    const { error } = await response.json().catch(() => ({ error: undefined }));
    throw new ApiError(error ?? 'Something went wrong. Try again.');
  }
  return response;
}

export function messageFor(error: unknown): string {
  return error instanceof ApiError
    ? error.message
    : "Finance Tracker isn't responding. Check that it's still running in the terminal.";
}

export async function getStatus(): Promise<AppStatus> {
  return (await request('status', 'GET')).json();
}

export async function getRecoveryKey(): Promise<string> {
  const { recoveryKey } = await (await request('recovery-key', 'POST')).json();
  return recoveryKey;
}

export async function confirmRecoveryKeySaved(): Promise<void> {
  await request('recovery-key/saved', 'POST');
}

export async function backUpNow(): Promise<void> {
  await request('backups', 'POST');
}

export async function savePlaidKeys(clientId: string, secret: string): Promise<void> {
  await request('plaid/keys', 'POST', { clientId, secret });
}

export async function createLinkToken(
  connectionId?: number,
  chooseAccounts = false,
): Promise<string> {
  const body = { connectionId, chooseAccounts };
  const { linkToken } = await (await request('plaid/link-token', 'POST', body)).json();
  return linkToken;
}

export interface LinkedInstitution {
  publicToken: string;
  institution: { id: string | null; name: string };
  accounts: { name: string; mask: string | null }[];
}

export async function getConnections(): Promise<ConnectionInfo[]> {
  return (await request('connections', 'GET')).json();
}

export async function addConnection(linked: LinkedInstitution): Promise<void> {
  await request('connections', 'POST', linked);
}

export async function syncConnection(id: number): Promise<void> {
  await request(`connections/${id}/sync`, 'POST');
}

export async function downloadAgain(id: number): Promise<DownloadResult> {
  return (await request(`connections/${id}/download-again`, 'POST')).json();
}

export async function removeConnection(id: number, keepHistory: boolean): Promise<void> {
  await request(`connections/${id}/remove`, 'POST', { keepHistory });
}

/** Moves a disconnected account's history into the account that replaces it. */
export async function combineAccounts(id: number, intoId: number): Promise<void> {
  await request(`accounts/${id}/combine`, 'POST', { intoId });
}

export async function previewImport(
  accountId: number,
  text: string,
  options: ReadingOptions,
): Promise<ImportPreview> {
  const body = { text, ...options };
  return (await request(`accounts/${accountId}/import/preview`, 'POST', body)).json();
}

/** Returns how many transactions were added. */
export async function importFile(
  accountId: number,
  file: { name: string; text: string; lines: number[] },
  options: ReadingOptions,
): Promise<number> {
  const body = { ...file, ...options };
  const { added } = await (await request(`accounts/${accountId}/import`, 'POST', body)).json();
  return added;
}

export async function getImports(): Promise<ImportInfo[]> {
  return (await request('imports', 'GET')).json();
}

export async function undoImport(id: number): Promise<void> {
  await request(`imports/${id}/undo`, 'POST');
}

export async function getStatementPeriod(
  accountId: number,
  from: string,
  to: string,
): Promise<StatementPeriod> {
  const query = new URLSearchParams({ from, to });
  return (await request(`accounts/${accountId}/statement?${query}`, 'GET')).json();
}

export async function getTransactions(query: URLSearchParams): Promise<TransactionPage> {
  return (await request(`transactions?${query}`, 'GET')).json();
}

export async function setCategory(id: number, categoryId: string | null): Promise<Undoable> {
  return (await request(`transactions/${id}/category`, 'POST', { categoryId })).json();
}

/** Sets the category of several transactions as one change, which can be undone. */
export async function setCategories(
  changes: { id: number; categoryId: string }[],
): Promise<Undoable> {
  return (await request('transactions/categories', 'POST', { changes })).json();
}

/** Undoes the latest change to a category, a transfer or a rule. */
export async function undo(undoId: number): Promise<void> {
  await request('undo', 'POST', { undoId });
}

export async function getCashFlow(): Promise<CashFlow> {
  return (await request('cash-flow', 'GET')).json();
}

export async function getReview(): Promise<Review> {
  return (await request('review', 'GET')).json();
}

export async function decideTransfer(
  outId: number,
  inId: number,
  isTransfer: boolean,
): Promise<Undoable> {
  return (await request('transfers', 'POST', { outId, inId, isTransfer })).json();
}

export async function getCategories(): Promise<Category[]> {
  return (await request('categories', 'GET')).json();
}

export async function addCategory(name: string, kind: CategoryKind): Promise<void> {
  await request('categories', 'POST', { name, kind });
}

export async function getRules(): Promise<Rule[]> {
  return (await request('rules', 'GET')).json();
}

/** What a rule would change if it were added. */
export async function getRuleReach(text: string, categoryId: string): Promise<RuleReach> {
  const query = new URLSearchParams({ text, categoryId });
  return (await request(`rules/reach?${query}`, 'GET')).json();
}

/** Also returns how many transactions it changed. */
export async function saveRule(
  text: string,
  categoryId: string,
): Promise<Undoable & { changed: number }> {
  return (await request('rules', 'POST', { text, categoryId })).json();
}

export async function deleteRule(id: number): Promise<void> {
  await request(`rules/${id}/delete`, 'POST');
}

/** `days` is how far back to go, or null for everything. */
export async function getNetWorth(days: number | null): Promise<NetWorth> {
  return (await request(days === null ? 'net-worth' : `net-worth?days=${days}`, 'GET')).json();
}

export async function getNetWorthItem(id: string): Promise<NetWorthItemDetails> {
  return (await request(`net-worth/items/${encodeURIComponent(id)}`, 'GET')).json();
}

export async function enterBalance(id: string, balance: Balance): Promise<void> {
  await request(`net-worth/items/${id}/balances`, 'POST', balance);
}

export async function removeBalance(id: string, date: string): Promise<void> {
  await request(`net-worth/items/${id}/balances/delete`, 'POST', { date });
}

export async function setIncluded(accountId: number, included: boolean): Promise<void> {
  await request(`accounts/${accountId}/included`, 'POST', { included });
}

export async function addAsset(asset: { name: string; kind: AssetKind } & Balance): Promise<void> {
  await request('assets', 'POST', asset);
}

export async function removeAsset(id: number): Promise<void> {
  await request(`assets/${id}/delete`, 'POST');
}

export async function getInvestments(): Promise<Investments> {
  return (await request('investments', 'GET')).json();
}

export async function getInsights(): Promise<InsightsOverview> {
  return (await request('insights', 'GET')).json();
}

export async function getInsight(id: number): Promise<InsightInfo> {
  return (await request(`insights/${id}`, 'GET')).json();
}

export async function getInsightsSettings(): Promise<InsightsSettings> {
  return (await request('insights/settings', 'GET')).json();
}

/** `agree` says that you agreed, on screen, to where the data goes. */
export async function saveInsightsSettings(
  settings: CommandSettings & { enabled: boolean; agree?: boolean },
): Promise<InsightsSettings> {
  return (await request('insights/settings', 'POST', settings)).json();
}

/** Looks for each command on this computer. */
export async function findPrograms(): Promise<ProgramInfo[]> {
  return (await request('insights/programs', 'POST')).json();
}

/** Runs the command with made-up figures. */
export async function testCommand(settings: CommandSettings): Promise<TestResult> {
  return (await request('insights/test', 'POST', settings)).json();
}

/** What a run would send, without sending it. */
export async function previewInsight(kind: InsightKind, subject: string | null): Promise<Preview> {
  return (await request('insights/preview', 'POST', { kind, subject })).json();
}

/** Starts a run, which finishes in the background. Returns its id. */
export async function runInsight(kind: InsightKind, subject: string | null): Promise<number> {
  const { id } = await (await request('insights/run', 'POST', { kind, subject })).json();
  return id;
}

export async function cancelInsight(id: number): Promise<void> {
  await request(`insights/${id}/cancel`, 'POST');
}

/** Records what you decided about suggestions, by transaction id or `rule:<text>`. Null forgets it. */
export async function decideSuggestions(
  id: number,
  keys: string[],
  decision: Decision | null,
): Promise<void> {
  await request(`insights/${id}/decide`, 'POST', { keys, decision });
}
