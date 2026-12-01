const encoder = new TextEncoder();
const decoder = new TextDecoder();

export type Bytes = Uint8Array<ArrayBuffer>;

export function bytesToBase64(bytes: Bytes): string {
  let binary = "";
  for (let index = 0; index < bytes.length; index += 0x8000) {
    const chunk = bytes.subarray(index, index + 0x8000);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

export function base64ToBytes(value: string): Bytes {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

export function base64UrlEncode(bytes: Bytes | ArrayBuffer): string {
  const array = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  return bytesToBase64(array).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/u, "");
}

export function base64UrlDecode(value: string): Bytes {
  if (!/^[A-Za-z0-9_-]*$/u.test(value)) throw new Error("invalid base64url input");
  const base64 = value.replaceAll("-", "+").replaceAll("_", "/");
  const padded = `${base64}${"=".repeat((4 - (base64.length % 4)) % 4)}`;
  return base64ToBytes(padded);
}

export function utf8(value: string): Bytes {
  return encoder.encode(value);
}

export function utf8Decode(bytes: Bytes | ArrayBuffer): string {
  return decoder.decode(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
}

export function randomBase64Url(byteLength = 32): string {
  return base64UrlEncode(crypto.getRandomValues(new Uint8Array(byteLength)));
}

export async function sha256Hex(bytes: Bytes | ArrayBuffer | string): Promise<string> {
  const input = typeof bytes === "string" ? utf8(bytes) : bytes;
  const digest = new Uint8Array(
    await crypto.subtle.digest(
      "SHA-256",
      input instanceof Uint8Array ? input : new Uint8Array(input),
    ),
  );
  return [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function constantTimeEqual(left: string, right: string): boolean {
  const a = utf8(left);
  const b = utf8(right);
  const length = Math.max(a.length, b.length);
  let difference = a.length === b.length ? 0 : 1;
  for (let index = 0; index < length; index += 1) {
    difference |= (a[index % Math.max(a.length, 1)] ?? 0) ^ (b[index % Math.max(b.length, 1)] ?? 0);
  }
  return difference === 0;
}

export interface EncryptedPayload {
  v: 1;
  alg: "A256GCM";
  kid: "installer-token-key";
  iv: string;
  ct: string;
}

export function parseInstallerKeyMaterial(secret: string): Bytes {
  const compact = secret.trim();
  let bytes: Bytes | null = null;
  if (/^[a-fA-F0-9]{64}$/u.test(compact)) {
    bytes = new Uint8Array(32);
    for (let index = 0; index < 32; index += 1) {
      bytes[index] = Number.parseInt(compact.slice(index * 2, index * 2 + 2), 16);
    }
  } else if (
    /^[A-Za-z0-9+/]{43,44}={0,2}$/u.test(compact) ||
    /^[A-Za-z0-9_-]{43,44}$/u.test(compact)
  ) {
    try {
      bytes =
        compact.includes("-") || compact.includes("_")
          ? base64UrlDecode(compact)
          : base64ToBytes(compact);
    } catch {
      bytes = null;
    }
  }
  if (bytes?.length !== 32) {
    throw new Error(
      "INSTALLER_TOKEN_KEY must be 32 random bytes encoded as 64 hex characters or base64/base64url",
    );
  }
  return bytes;
}

/**
 * Key separation is explicit: one high-entropy INSTALLER_TOKEN_KEY derives an
 * AES-GCM key for OAuth material and an independent HMAC key for browser
 * session cookies. Neither key nor plaintext token material is ever exposed by
 * this class.
 */
export class InstallerCrypto {
  readonly #material: Bytes;
  #encryptionKey: Promise<CryptoKey> | null = null;
  #signingKey: Promise<CryptoKey> | null = null;

  constructor(secret: string) {
    this.#material = parseInstallerKeyMaterial(secret);
  }

  async #hkdfKey(
    info: string,
    algorithm: AesKeyAlgorithm | HmacImportParams,
    usages: KeyUsage[],
  ): Promise<CryptoKey> {
    const baseKey = await crypto.subtle.importKey("raw", this.#material, "HKDF", false, [
      "deriveKey",
    ]);
    return crypto.subtle.deriveKey(
      {
        name: "HKDF",
        hash: "SHA-256",
        salt: new Uint8Array(32),
        info: utf8(info),
      },
      baseKey,
      algorithm,
      false,
      usages,
    );
  }

  async #aesKey(): Promise<CryptoKey> {
    this.#encryptionKey ??= this.#hkdfKey(
      "shiba-installer/oauth-token-encryption/v1",
      { name: "AES-GCM", length: 256 },
      ["encrypt", "decrypt"],
    );
    return this.#encryptionKey;
  }

  async #hmacKey(): Promise<CryptoKey> {
    this.#signingKey ??= this.#hkdfKey(
      "shiba-installer/session-cookie-signing/v1",
      { name: "HMAC", hash: "SHA-256", length: 256 },
      ["sign", "verify"],
    );
    return this.#signingKey;
  }

  async encryptJson(purpose: string, sessionId: string, value: unknown): Promise<EncryptedPayload> {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const plaintext = utf8(JSON.stringify(value));
    const ciphertext = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData: utf8(`${sessionId}:${purpose}`) },
      await this.#aesKey(),
      plaintext,
    );
    return {
      v: 1,
      alg: "A256GCM",
      kid: "installer-token-key",
      iv: base64UrlEncode(iv),
      ct: base64UrlEncode(ciphertext),
    };
  }

  async decryptJson<T>(purpose: string, sessionId: string, payload: EncryptedPayload): Promise<T> {
    if (payload?.v !== 1 || payload.alg !== "A256GCM" || payload.kid !== "installer-token-key") {
      throw new Error("encrypted installer payload has an unsupported format");
    }
    const plaintext = await crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: base64UrlDecode(payload.iv),
        additionalData: utf8(`${sessionId}:${purpose}`),
      },
      await this.#aesKey(),
      base64UrlDecode(payload.ct),
    );
    return JSON.parse(utf8Decode(plaintext)) as T;
  }

  async sign(value: string): Promise<string> {
    const signature = await crypto.subtle.sign("HMAC", await this.#hmacKey(), utf8(value));
    return base64UrlEncode(signature);
  }

  async verifySignature(value: string, signature: string): Promise<boolean> {
    const expected = await this.sign(value);
    return constantTimeEqual(expected, signature);
  }
}
