import { z } from "zod";
import { authClient, accountCookie, bindAccountToken, isAuthCookie, isRecoveryCookie, secureCookie, verifiedUser } from "../../../../server/auth/session";
import { createRepository } from "../../../../server/db";
import { checkOrigin, failure, Fault, json, send } from "../../../../server/platform/core";

const credentials = z.strictObject({ email: z.string().trim().pipe(z.email().max(254)), password: z.string().min(8).max(128) });
const emailOnly = credentials.pick({ email: true });
const passwordOnly = credentials.pick({ password: true });
const empty = z.strictObject({});
const ok = (confirmation = false) => send({ ok: true, data: { confirmation } });

function authFailure(error: { status?: number; code?: string }) {
  if (error.status === 429) return failure(new Fault("RATE_LIMIT"));
  if (error.code === "email_not_confirmed") return failure(new Fault("EMAIL_UNCONFIRMED"));
  if (error.code === "weak_password") return failure(new Fault("WEAK_PASSWORD"));
  if (!error.status || error.status >= 500) return failure(new Fault("AUTH_UNAVAILABLE"));
  return failure(new Fault("AUTH_REJECTED"));
}

export async function GET(_request: Request, { params }: RouteContext<"/api/auth/[action]">) {
  if ((await params).action !== "account") return failure(new Fault("NOT_FOUND"));
  try {
    const user = await verifiedUser();
    if (!user) return failure(new Fault("NOT_FOUND"));
    const { jar } = await authClient();
    const nonce = jar.get(accountCookie)?.value;
    const db = createRepository();
    const session = nonce && /^[a-f0-9]{64}$/.test(nonce) ? await db.getSession(bindAccountToken(user.id, nonce)) : null;
    const documentId = session ? await db.currentDocumentId(session.id) : null;
    return send({ ok: true, data: { email: user.email ?? "", documentId } });
  } catch (error) { return failure(error); }
}

export async function POST(request: Request, { params }: RouteContext<"/api/auth/[action]">) {
  try {
    checkOrigin(request);
    const action = (await params).action;
    const { client, jar } = await authClient(action === "reset-password" || action === "forgot-password");
    const origin = new URL(request.url).origin;
    if (action === "sign-in" || action === "sign-up") {
      const input = await json(request, action === "sign-in" ? credentials.extend({ password: z.string().min(1).max(128) }) : credentials);
      const result = action === "sign-in" ? await client.auth.signInWithPassword(input)
        : await client.auth.signUp({ ...input, options: { emailRedirectTo: origin + "/auth/confirm" } });
      if (result.error) return authFailure(result.error);
      return ok(!result.data.session);
    }
    if (action === "resend") {
      const { email } = await json(request, emailOnly);
      const { error } = await client.auth.resend({
        type: "signup", email, options: { emailRedirectTo: origin + "/auth/confirm" },
      });
      // Do not disclose whether an address has an account.
      if (error && (!error.status || error.status === 429 || error.status >= 500)) return authFailure(error);
      return ok(true);
    }
    if (action === "forgot-password") {
      const { email } = await json(request, emailOnly);
      const { error } = await client.auth.resetPasswordForEmail(email, { redirectTo: origin + "/auth/confirm?mode=recovery" });
      if (error?.status === 429) return failure(new Fault("RATE_LIMIT"));
      if (error && error.status && error.status >= 500) return failure(new Fault("AUTH_UNAVAILABLE"));
      return ok(true);
    }
    if (action === "reset-password") {
      const { password } = await json(request, passwordOnly);
      const { data } = await client.auth.getUser();
      if (!data.user) return failure(new Fault("AUTH_REJECTED"));
      const { error } = await client.auth.updateUser({ password });
      if (error) return authFailure(error);
      await client.auth.signOut({ scope: "local" });
      for (const { name } of jar.getAll()) if (isRecoveryCookie(name)) jar.set(name, "", { ...secureCookie, maxAge: 0 });
      jar.delete(accountCookie);
      return ok();
    }
    if (action === "logout") {
      await json(request, empty);
      await client.auth.signOut({ scope: "local" });
      for (const { name } of jar.getAll()) if (isAuthCookie(name) || isRecoveryCookie(name)) jar.set(name, "", { ...secureCookie, maxAge: 0 });
      jar.delete(accountCookie);
      return ok();
    }
    return failure(new Fault("NOT_FOUND"));
  } catch (error) { return failure(error); }
}
