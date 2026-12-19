import { describe, expect, it, vi } from "vitest";
import { accountSessionKey, isAuthCookie, isRecoveryCookie } from "../../src/server/auth/session";
import { newToken, readToken } from "../../src/server/platform/core";

vi.mock("server-only", () => ({}));

describe("account document namespace", () => {
  it("binds a nonce to one authenticated identity and domain", () => {
    const secret = "unit-test-only-independent-secret";
    const nonce = newToken();
    const a = accountSessionKey("user-a", nonce, secret);
    expect(a).toMatch(/^[a-f0-9]{64}$/);
    expect(accountSessionKey("user-a", nonce, secret)).toBe(a);
    expect(accountSessionKey("user-b", nonce, secret)).not.toBe(a);
    expect(a).not.toBe(nonce);
  });
  it("reads the guest and account document cookies independently", () => {
    const guest = newToken();
    const account = newToken();
    const request = new Request("https://example.test", { headers: {
      cookie: `caredoc_session=${guest}; caredoc_account_document=${account}`,
    } });
    expect(readToken(request)).toBe(guest);
    expect(readToken(request, "caredoc_account_document")).toBe(account);
  });
  it("never considers an isolated password recovery session to be a sign-in session", () => {
    expect(isAuthCookie("caredoc_auth.0")).toBe(true);
    expect(isAuthCookie("caredoc_auth-code-verifier")).toBe(false);
    expect(isAuthCookie("caredoc_recovery.0")).toBe(false);
    expect(isRecoveryCookie("caredoc_recovery.0")).toBe(true);
  });
});
