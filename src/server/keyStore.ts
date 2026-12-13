import { Entry } from '@napi-rs/keyring';
import { AppKey } from './appKey.ts';

/** Holds the app key for one data folder, so development and real data never share a key. */
export interface KeyStore {
  load(): AppKey | undefined;
  save(key: AppKey): void;
}

/** Forgets the key when the app stops, for data that isn't kept either. */
export function memoryKeyStore(): KeyStore {
  let saved: AppKey | undefined;
  return {
    load: () => saved,
    save(key) {
      saved = key;
    },
  };
}

const SERVICE = 'finance-tracker';

/** Windows Credential Manager, macOS Keychain or the Linux Secret Service. */
export function osKeyStore(dataFolder: string): KeyStore {
  const entry = new Entry(SERVICE, dataFolder);
  return {
    load() {
      const saved = entry.getPassword();
      return saved ? AppKey.fromRecoveryKey(saved) : undefined;
    },
    save(key) {
      const replaced = entry.getPassword();
      if (replaced && !AppKey.fromRecoveryKey(replaced).equals(key)) {
        // Data set aside by a restore may still need the old key.
        new Entry(SERVICE, `${dataFolder} (replaced ${new Date().toISOString()})`).setPassword(
          replaced,
        );
      }
      entry.setPassword(key.toRecoveryKey());
    },
  };
}
