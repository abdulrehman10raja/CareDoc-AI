import "server-only";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { createHmac } from "node:crypto";
import { Fault } from "../platform/core";

export const authCookie = "caredoc_auth";
export const accountCookie = "caredoc_account_document";
export const recoveryCookie = "caredoc_recovery";

export const secureCookie = { httpOnly: true, sameSite: "lax", path: "/", secure: process.env.NODE_ENV === "production" } as const;

export function accountSessionKey(userId: string, nonce: string, key: string) {
  return createHmac("sha256", key).update(JSON.stringify(["caredoc-account-document-v1", userId, nonce])).digest("hex");
}

export function bindAccountToken(userId: string, nonce: string) {
  const key = process.env.CAREDOC_ACCOUNT_SESSION_KEY;
  if (!key || key.length < 32) throw new Fault("CONFIG_MISSING");
  return accountSessionKey(userId, nonce, key);
}

export function isRecoveryCookie(name: string) {
  return name === recoveryCookie || /^caredoc_recovery\.\d+$/.test(name);
}

export function isAuthCookie(name: string) {
  return name === authCookie || /^caredoc_auth\.\d+$/.test(name);
}

export async function authClient(recovery = false) {
  const url = process.env.SUPABASE_URL;
  const publishable = process.env.SUPABASE_ANON_KEY;
  if (!url || !publishable || !process.env.CAREDOC_ACCOUNT_SESSION_KEY || process.env.CAREDOC_ACCOUNT_SESSION_KEY.length < 32) throw new Fault("CONFIG_MISSING");
  const jar = await cookies();
  const client = createServerClient(url, publishable, {
    cookieOptions: { name: recovery ? recoveryCookie : authCookie, ...secureCookie },
    cookies: {
      getAll: () => jar.getAll(),
      setAll: (values) => values.forEach(({ name, value, options }) =>
        jar.set(name, value, { ...options, ...secureCookie, ...(recovery && value ? { maxAge: 900 } : {}) })),
    },
  });
  return { client, jar };
}

export async function verifiedUser() {
  const jar = await cookies();
  if (!jar.getAll().some(({ name }) => isAuthCookie(name))) return null;
  const { client } = await authClient();
  const { data, error } = await client.auth.getUser();
  if (error) return null;
  return data.user;
}
