import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from 'node:crypto';
import { UserError } from './userError.ts';

const IV_BYTES = 12;
const TAG_BYTES = 16;
const KEY_BYTES = 32;
const CHECKSUM_BYTES = 3;
const PREFIX = 'FTKEY';
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/** What is being encrypted. Each purpose gets its own derived key. */
export type Purpose = 'secrets' | 'backup';

/** The one key that protects Plaid secrets and backups. */
export class AppKey {
  readonly #key: Buffer;

  private constructor(key: Buffer) {
    this.#key = key;
  }

  static generate(): AppKey {
    return new AppKey(randomBytes(KEY_BYTES));
  }

  static fromRecoveryKey(text: string): AppKey {
    const bytes = decodeBase32(text.toUpperCase().replace(/^\s*FTKEY/, ''));
    const key = bytes?.subarray(0, KEY_BYTES);
    if (!bytes || !key || !checksum(key).equals(bytes.subarray(KEY_BYTES))) {
      throw new UserError('That recovery key is not valid. Check it for typing mistakes.');
    }
    return new AppKey(Buffer.from(key));
  }

  toRecoveryKey(): string {
    const encoded = encodeBase32(Buffer.concat([this.#key, checksum(this.#key)]));
    return [PREFIX, ...(encoded.match(/.{4}/g) ?? [])].join('-');
  }

  equals(other: AppKey): boolean {
    return this.#key.equals(other.#key);
  }

  /** `context` must match when decrypting, so one encrypted value cannot stand in for another. */
  encrypt(purpose: Purpose, context: string, data: Uint8Array): Buffer {
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv('aes-256-gcm', this.#derive(purpose), iv);
    cipher.setAAD(Buffer.from(context));
    const body = Buffer.concat([cipher.update(data), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), body]);
  }

  /** Throws if the key is wrong or the data was changed. */
  decrypt(purpose: Purpose, context: string, sealed: Uint8Array): Buffer {
    const data = Buffer.from(sealed);
    const tag = data.subarray(IV_BYTES, IV_BYTES + TAG_BYTES);
    const decipher = createDecipheriv(
      'aes-256-gcm',
      this.#derive(purpose),
      data.subarray(0, IV_BYTES),
      { authTagLength: TAG_BYTES },
    );
    decipher.setAAD(Buffer.from(context));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]);
  }

  #derive(purpose: Purpose): Buffer {
    return Buffer.from(hkdfSync('sha256', this.#key, '', `finance-tracker/${purpose}`, KEY_BYTES));
  }
}

function checksum(key: Uint8Array): Buffer {
  return createHash('sha256').update(key).digest().subarray(0, CHECKSUM_BYTES);
}

// 35 bytes (key and checksum) is exactly 56 base32 characters, so no padding is needed.
function encodeBase32(bytes: Uint8Array): string {
  let bits = '';
  for (const byte of bytes) bits += byte.toString(2).padStart(8, '0');
  return (bits.match(/.{5}/g) ?? []).map((group) => BASE32[Number.parseInt(group, 2)]).join('');
}

function decodeBase32(text: string): Buffer | undefined {
  const characters = text.replace(/[\s-]/g, '');
  if (!/^[A-Z2-7]{56}$/.test(characters)) return undefined;
  const bits = [...characters]
    .map((character) => BASE32.indexOf(character).toString(2).padStart(5, '0'))
    .join('');
  return Buffer.from((bits.match(/.{8}/g) ?? []).map((group) => Number.parseInt(group, 2)));
}
