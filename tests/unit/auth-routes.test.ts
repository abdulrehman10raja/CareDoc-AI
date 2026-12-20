import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET, POST } from "../../src/app/api/auth/[action]/route";

const stubs = vi.hoisted(() => ({
  auth: {
    signInWithPassword: vi.fn(), signUp: vi.fn(), resend: vi.fn(), resetPasswordForEmail: vi.fn(),
    getUser: vi.fn(), updateUser: vi.fn(), signOut: vi.fn(),
  },
  jar: { get: vi.fn(), delete: vi.fn(), getAll: vi.fn(), set: vi.fn() },
  verifiedUser: vi.fn(),
  authClient: vi.fn(),
  getSession: vi.fn(),
  currentDocumentId: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("../../src/server/auth/session", () => ({
  ...stubs, accountCookie: "caredoc_account_document", secureCookie: { httpOnly: true },
  isAuthCookie: (name: string) => name === "caredoc_auth",
  isRecoveryCookie: (name: string) => name === "caredoc_recovery",
  bindAccountToken: (user: string, nonce: string) => user + ":" + nonce,
}));
vi.mock("../../src/server/db", () => ({ createRepository: () => stubs }));

const origin = "https://caredoc.example";
const context = (action: string) => ({ params: Promise.resolve({ action }) });
const send = (action: string, input: object, requestOrigin = origin) => POST(new Request(origin + "/api/auth/" + action, {
  method: "POST", headers: { origin: requestOrigin, "content-type": "application/json" }, body: JSON.stringify(input),
}), context(action));
const credentials = { email: "fixture@example.test", password: "fictional-password" };
const account = () => GET(new Request(origin + "/api/auth/account"), context("account"));

beforeEach(() => {
  vi.resetAllMocks();
  stubs.authClient.mockResolvedValue({ client: { auth: stubs.auth }, jar: stubs.jar });
  stubs.jar.getAll.mockReturnValue([]);
  stubs.auth.signOut.mockResolvedValue({ error: null });
});

describe("Supabase Auth routes with an isolated provider double", () => {
  it("registers with confirmation and signs in with the password provider", async () => {
    stubs.auth.signUp.mockResolvedValue({ data: { session: null }, error: null });
    const signUp = await send("sign-up", credentials);
    expect(await signUp.json()).toMatchObject({ ok: true, data: { confirmation: true } });
    expect(stubs.auth.signUp).toHaveBeenCalledWith({ ...credentials, options: { emailRedirectTo: origin + "/auth/confirm" } });
    stubs.auth.signInWithPassword.mockResolvedValue({ data: { session: {} }, error: null });
    expect((await send("sign-in", credentials)).status).toBe(200);
  });

  it("separates pending confirmation from bad credentials and resends only to the approved callback", async () => {
    stubs.auth.signInWithPassword.mockResolvedValue({ error: { code: "email_not_confirmed", status: 400 } });
    expect(await (await send("sign-in", credentials)).json()).toMatchObject({ error: { code: "EMAIL_UNCONFIRMED" } });
    const input = { email: credentials.email };
    expect((await send("resend", input, "https://other.example")).status).toBe(400);
    expect((await send("resend", credentials)).status).toBe(400);
    expect(stubs.auth.resend).not.toHaveBeenCalled();
    stubs.auth.resend.mockResolvedValueOnce({ error: null }).mockResolvedValueOnce({ error: { status: 429 } });
    expect((await send("resend", input)).status).toBe(200);
    expect(stubs.auth.resend).toHaveBeenCalledWith({ ...input, type: "signup", options: { emailRedirectTo: origin + "/auth/confirm" } });
    expect((await send("resend", input)).status).toBe(429);
  });

  it("sanitizes a rejected sign-in and rejects cross-origin auth mutations", async () => {
    stubs.auth.signInWithPassword.mockResolvedValue({ data: {}, error: { message: "Provider internals", status: 400 } });
    const response = await send("sign-in", credentials);
    expect(response.status).toBe(401);
    expect(await response.text()).not.toContain("Provider internals");
    expect((await send("sign-in", credentials, "https://other.example")).status).toBe(400);
    expect(stubs.auth.signInWithPassword).toHaveBeenCalledOnce();
  });

  it("uses isolated recovery credentials and requires an active recovery identity", async () => {
    stubs.auth.resetPasswordForEmail.mockResolvedValue({ error: null });
    expect((await send("forgot-password", { email: credentials.email })).status).toBe(200);
    expect(stubs.authClient).toHaveBeenLastCalledWith(true);
    expect(stubs.auth.resetPasswordForEmail).toHaveBeenCalledWith(credentials.email, { redirectTo: origin + "/auth/confirm?mode=recovery" });
    stubs.auth.getUser.mockResolvedValueOnce({ data: { user: null } });
    expect((await send("reset-password", { password: credentials.password })).status).toBe(401);
    expect(stubs.auth.updateUser).not.toHaveBeenCalled();
    stubs.auth.getUser.mockResolvedValueOnce({ data: { user: { id: "fixture" } } });
    stubs.auth.updateUser.mockResolvedValue({ error: null });
    expect((await send("reset-password", { password: credentials.password })).status).toBe(200);
  });

  it("clears account cookies at logout and retains the independent guest cookie", async () => {
    stubs.jar.getAll.mockReturnValue([{ name: "caredoc_auth" }, { name: "caredoc_recovery" }, { name: "caredoc_session" }]);
    expect((await send("logout", {})).status).toBe(200);
    expect(stubs.auth.signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(stubs.jar.set.mock.calls.map(([name]) => name)).toEqual(["caredoc_auth", "caredoc_recovery"]);
    expect(stubs.jar.delete).toHaveBeenCalledWith("caredoc_account_document");
  });

  it("returns no account or document for expired authentication and uses a user-bound lookup", async () => {
    stubs.verifiedUser.mockResolvedValue(null);
    expect((await account()).status).toBe(404);
    expect(stubs.getSession).not.toHaveBeenCalled();
    stubs.verifiedUser.mockResolvedValue({ id: "account-b", email: credentials.email });
    stubs.jar.get.mockReturnValue({ value: "b".repeat(64) });
    stubs.getSession.mockResolvedValue(null);
    const response = await account();
    expect(await response.json()).toMatchObject({ ok: true, data: { documentId: null } });
    expect(stubs.getSession).toHaveBeenCalledWith("account-b:" + "b".repeat(64));
  });
});
