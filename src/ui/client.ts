import type { AppStatus } from '../core/api.ts';

export class SignedOutError extends Error {}

async function request(path: string, method: 'GET' | 'POST'): Promise<Response> {
  const response = await fetch(`/api/${path}`, { method });
  if (response.status === 401) throw new SignedOutError();
  if (!response.ok) throw new Error(`Request to ${path} failed with status ${response.status}`);
  return response;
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
