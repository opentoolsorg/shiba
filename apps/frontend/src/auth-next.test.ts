import { describe, expect, it } from "vitest";
import { signInReturnPath } from "./auth-next";

const ORIGIN = "https://shiba.example.test";

describe("signInReturnPath", () => {
  it("returns the OAuth consent path the Worker redirected from", () => {
    const next = "/oauth/authorize?response_type=code&client_id=c1&state=s1";
    expect(signInReturnPath(`?next=${encodeURIComponent(next)}`, ORIGIN)).toBe(next);
  });

  it("returns a private hosted page the Worker redirected from", () => {
    expect(signInReturnPath(`?next=${encodeURIComponent("/p/page_0123456789abcdef01234567/")}`, ORIGIN))
      .toBe("/p/page_0123456789abcdef01234567/");
  });

  it.each([
    "",
    `?next=${encodeURIComponent("/p/page_0123456789abcdef01234567/../../api/runs")}`,
    `?next=${encodeURIComponent("/p/v/0123/index.html")}`,
    "?next=",
    "?next=https://evil.example/oauth/authorize",
    "?next=//evil.example",
    "?next=/api/runs",
    "?next=/oauth/authorizeX",
    `?next=${encodeURIComponent("/\\evil.example/oauth/authorize")}`,
    `?next=${encodeURIComponent("//evil.example/oauth/authorize")}`,
    `?next=${encodeURIComponent("/%2f%2fevil.example/oauth/authorize")}`,
    `?next=${encodeURIComponent("/oauth/authorize/../../%5Cevil.example")}`,
    `?next=${encodeURIComponent("javascript:alert(1)//oauth/authorize")}`,
    `?next=${encodeURIComponent("https://evil.example/oauth/authorize?x=1")}`,
  ])(
    "refuses %s",
    (search) => {
      expect(signInReturnPath(search, ORIGIN)).toBeNull();
    },
  );
});
