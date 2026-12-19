import { NextResponse } from "next/server";
import { authClient } from "@/server/auth/session";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const recovery = url.searchParams.get("mode") === "recovery";
  const finish = (path: string) => NextResponse.redirect(new URL(path, url.origin), {
    headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
  });
  if (!code || code.length > 512)
    return finish("/sign-in?error=link");
  try {
    const { client } = await authClient(recovery);
    const { data, error } = await client.auth.exchangeCodeForSession(code);
    if (error || !data.user) return finish("/sign-in?error=link");
    if (recovery) {
      return finish("/reset-password");
    }
    return finish("/account");
  } catch { return finish("/sign-in?error=link"); }
}
