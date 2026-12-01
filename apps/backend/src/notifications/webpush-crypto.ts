/** RFC 8291 Web Push payload encryption (aes128gcm content coding). */

const encoder = new TextEncoder();
const P256_P = BigInt("0xffffffff00000001000000000000000000000000ffffffffffffffffffffffff");
const P256_B = BigInt("0x5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604b");
const P256_A = P256_P - 3n;
const RECORD_SIZE = 4096;
const MAX_PLAINTEXT_BYTES = 3993;
const DEFAULT_PAD_TO_BYTES = 1024;

export function base64UrlDecode(value: string): Uint8Array<ArrayBuffer> {
  const base64 = value
    .replaceAll("-", "+")
    .replaceAll("_", "/")
    .padEnd(Math.ceil(value.length / 4) * 4, "=");
  return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
}

export function base64UrlEncode(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

function concat(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function bigintFrom(bytes: Uint8Array): bigint {
  return BigInt(`0x${[...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`);
}

function mod(value: bigint, modulus = P256_P): bigint {
  const result = value % modulus;
  return result >= 0n ? result : result + modulus;
}

/** X9.62 uncompressed-point validation required by RFC 8291 §7. */
export function validP256PublicKey(bytes: Uint8Array): boolean {
  if (bytes.length !== 65 || bytes[0] !== 4) return false;
  const x = bigintFrom(bytes.slice(1, 33));
  const y = bigintFrom(bytes.slice(33, 65));
  if (x <= 0n || y <= 0n || x >= P256_P || y >= P256_P) return false;
  return mod(y * y) === mod(x * x * x + P256_A * x + P256_B);
}

async function hmac(
  keyBytes: Uint8Array<ArrayBuffer>,
  data: Uint8Array,
): Promise<Uint8Array<ArrayBuffer>> {
  const key = await crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, data as Uint8Array<ArrayBuffer>));
}

function jwkFor(publicKey: Uint8Array, privateKey?: Uint8Array): JsonWebKey {
  return {
    kty: "EC",
    crv: "P-256",
    x: base64UrlEncode(publicKey.slice(1, 33)),
    y: base64UrlEncode(publicKey.slice(33, 65)),
    ...(privateKey ? { d: base64UrlEncode(privateKey) } : {}),
  };
}

async function importPrivateEcdh(
  publicKey: Uint8Array,
  privateKey: Uint8Array,
): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "jwk",
    jwkFor(publicKey, privateKey),
    { name: "ECDH", namedCurve: "P-256" },
    false,
    ["deriveBits"],
  );
}

async function generateServerKey(): Promise<{ publicKey: Uint8Array; privateKey: Uint8Array }> {
  const pair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
    "deriveBits",
  ]);
  const publicKey = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const privateJwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
  if (!privateJwk.d) throw new Error("Could not export ephemeral Web Push key.");
  return { publicKey, privateKey: base64UrlDecode(privateJwk.d) };
}

export type WebPushEncryptionInput = {
  plaintext: Uint8Array | string;
  authSecret: string;
  userPublicKey: string;
  /** Test seam for the RFC 8291 vector; production sends random values. */
  salt?: Uint8Array<ArrayBuffer>;
  serverPublicKey?: Uint8Array;
  serverPrivateKey?: Uint8Array;
  /** Zero-pad small messages to this plaintext record length for coarse length hiding. */
  padToBytes?: number;
};

export type WebPushEncryptedPayload = {
  body: Uint8Array<ArrayBuffer>;
  recordSize: number;
  serverPublicKey: string;
};

/** Encrypt one push message as exactly one RFC 8188 record using the RFC 8291 key schedule. */
export async function encryptWebPushPayload(
  input: WebPushEncryptionInput,
): Promise<WebPushEncryptedPayload> {
  const plaintext =
    typeof input.plaintext === "string" ? encoder.encode(input.plaintext) : input.plaintext;
  if (plaintext.length > MAX_PLAINTEXT_BYTES)
    throw new Error("Web Push plaintext exceeds the 3993-byte aes128gcm limit.");
  const authSecret = base64UrlDecode(input.authSecret);
  const userPublic = base64UrlDecode(input.userPublicKey);
  if (authSecret.length !== 16) throw new Error("Web Push auth secrets must decode to 16 bytes.");
  if (!validP256PublicKey(userPublic))
    throw new Error("Web Push user public key is not a valid P-256 point.");
  const salt = input.salt ?? crypto.getRandomValues(new Uint8Array(16));
  if (salt.length !== 16) throw new Error("Web Push salt must be 16 bytes.");
  const server =
    input.serverPublicKey && input.serverPrivateKey
      ? { publicKey: input.serverPublicKey, privateKey: input.serverPrivateKey }
      : await generateServerKey();
  if (!validP256PublicKey(server.publicKey) || server.privateKey.length !== 32) {
    throw new Error("Web Push application-server key is invalid.");
  }

  const userKey = await crypto.subtle.importKey(
    "raw",
    userPublic,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );
  const serverPrivate = await importPrivateEcdh(server.publicKey, server.privateKey);
  const ecdhSecret = new Uint8Array(
    await crypto.subtle.deriveBits({ name: "ECDH", public: userKey }, serverPrivate, 256),
  );

  // RFC 8291 §3.3: combine the ECDH secret and authentication secret into the RFC 8188 IKM.
  const prkKey = await hmac(authSecret, ecdhSecret);
  const keyInfo = concat(
    encoder.encode("WebPush: info"),
    new Uint8Array([0]),
    userPublic,
    server.publicKey,
    new Uint8Array([1]),
  );
  const ikm = await hmac(prkKey, keyInfo);

  // RFC 8188 §§2.2–2.3, first and only record (sequence number zero).
  const prk = await hmac(salt, ikm);
  const cekBlock = await hmac(
    prk,
    concat(encoder.encode("Content-Encoding: aes128gcm"), new Uint8Array([0, 1])),
  );
  const nonceBlock = await hmac(
    prk,
    concat(encoder.encode("Content-Encoding: nonce"), new Uint8Array([0, 1])),
  );
  const cek = cekBlock.slice(0, 16);
  const nonce = nonceBlock.slice(0, 12);

  const padTo = input.padToBytes ?? DEFAULT_PAD_TO_BYTES;
  const paddedLength = plaintext.length + 1 <= padTo ? padTo : plaintext.length + 1;
  if (paddedLength + 16 > RECORD_SIZE)
    throw new Error("Web Push padded plaintext exceeds the aes128gcm record size.");
  const record = new Uint8Array(paddedLength);
  record.set(plaintext, 0);
  record[plaintext.length] = 2;
  const key = await crypto.subtle.importKey("raw", cek, { name: "AES-GCM" }, false, ["encrypt"]);
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, record),
  );

  const header = new Uint8Array(16 + 4 + 1 + 65);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, RECORD_SIZE, false);
  header[20] = 65;
  header.set(server.publicKey, 21);
  return {
    body: concat(header, ciphertext),
    recordSize: RECORD_SIZE,
    serverPublicKey: base64UrlEncode(server.publicKey),
  };
}
