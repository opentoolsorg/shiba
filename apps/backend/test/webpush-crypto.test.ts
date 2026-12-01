import { describe, expect, it } from "vitest";
import {
  base64UrlDecode,
  base64UrlEncode,
  encryptWebPushPayload,
  validP256PublicKey,
} from "../src/notifications/webpush-crypto.js";

const vector = {
  plaintext: "When I grow up, I want to be a watermelon",
  authSecret: "BTBZMqHH6r4Tts7J_aSIgg",
  userPublicKey:
    "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
  serverPrivateKey: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw",
  serverPublicKey:
    "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8",
  salt: "DGv6ra1nlYgDCS1FRnbzlw",
  encrypted:
    "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
};

describe("RFC 8291 Web Push encryption", () => {
  it("matches the RFC 8291 Appendix A aes128gcm test vector", async () => {
    const encrypted = await encryptWebPushPayload({
      plaintext: vector.plaintext,
      authSecret: vector.authSecret,
      userPublicKey: vector.userPublicKey,
      salt: base64UrlDecode(vector.salt),
      serverPublicKey: base64UrlDecode(vector.serverPublicKey),
      serverPrivateKey: base64UrlDecode(vector.serverPrivateKey),
      padToBytes: vector.plaintext.length + 1,
    });
    expect(base64UrlEncode(encrypted.body)).toBe(vector.encrypted);
    expect(encrypted.body).toHaveLength(
      86 + new TextEncoder().encode(vector.plaintext).length + 1 + 16,
    );
  });

  it("uses a random salt and ephemeral valid P-256 application key by default", async () => {
    const first = await encryptWebPushPayload({
      plaintext: "hello",
      authSecret: vector.authSecret,
      userPublicKey: vector.userPublicKey,
    });
    const second = await encryptWebPushPayload({
      plaintext: "hello",
      authSecret: vector.authSecret,
      userPublicKey: vector.userPublicKey,
    });
    expect(first.body.slice(0, 16)).not.toEqual(second.body.slice(0, 16));
    expect(first.serverPublicKey).not.toBe(second.serverPublicKey);
    expect(validP256PublicKey(base64UrlDecode(first.serverPublicKey))).toBe(true);
    expect(first.body.length).toBe(86 + 1024 + 16);
  });

  it("rejects malformed keys, auth secrets, and oversized plaintext", async () => {
    await expect(
      encryptWebPushPayload({
        plaintext: "x",
        authSecret: base64UrlEncode(new Uint8Array(15)),
        userPublicKey: vector.userPublicKey,
      }),
    ).rejects.toThrow("16 bytes");
    const notOnCurve = base64UrlDecode(vector.userPublicKey);
    notOnCurve[64] = (notOnCurve[64]! + 1) % 256;
    await expect(
      encryptWebPushPayload({
        plaintext: "x",
        authSecret: vector.authSecret,
        userPublicKey: base64UrlEncode(notOnCurve),
      }),
    ).rejects.toThrow("valid P-256 point");
    await expect(
      encryptWebPushPayload({
        plaintext: new Uint8Array(3994),
        authSecret: vector.authSecret,
        userPublicKey: vector.userPublicKey,
      }),
    ).rejects.toThrow("3993-byte");
  });
});
