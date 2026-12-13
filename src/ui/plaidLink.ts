import { ApiError, type LinkedInstitution } from './client.ts';

// Plaid requires this script to be loaded from its own site.
const SCRIPT = 'https://cdn.plaid.com/link/v2/stable/link-initialize.js';

interface LinkHandler {
  open(): void;
  destroy(): void;
}

interface LinkOptions {
  token: string;
  onSuccess(
    publicToken: string,
    metadata: {
      institution: { name: string; institution_id: string } | null;
      accounts: { name: string; mask: string | null }[];
    },
  ): void;
  onExit(error: { display_message: string | null; error_code: string } | null): void;
}

declare global {
  interface Window {
    Plaid?: { create(options: LinkOptions): LinkHandler };
  }
}

let loading: Promise<void> | undefined;

function loadScript(): Promise<void> {
  loading ??= new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = SCRIPT;
    script.onload = () => resolve();
    script.onerror = () => {
      script.remove();
      loading = undefined;
      reject(new ApiError("Plaid's sign-in window couldn't be loaded. Check your connection."));
    };
    document.head.append(script);
  });
  return loading;
}

/** Opens Plaid's sign-in window. Resolves to undefined if the user closes it. */
export async function openPlaidLink(token: string): Promise<LinkedInstitution | undefined> {
  await loadScript();
  return new Promise((resolve, reject) => {
    const handler = window.Plaid?.create({
      token,
      onSuccess(publicToken, { institution, accounts }) {
        handler?.destroy();
        resolve({
          publicToken,
          institution: {
            id: institution?.institution_id ?? null,
            name: institution?.name ?? 'Unknown institution',
          },
          accounts: accounts.map(({ name, mask }) => ({ name, mask })),
        });
      },
      onExit(error) {
        handler?.destroy();
        if (!error) resolve(undefined);
        else reject(new ApiError(error.display_message ?? `Plaid reported ${error.error_code}.`));
      },
    });
    if (handler) handler.open();
    else reject(new ApiError("Plaid's sign-in window couldn't be opened. Reload the page."));
  });
}
