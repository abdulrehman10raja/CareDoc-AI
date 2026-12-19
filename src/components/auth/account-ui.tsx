"use client";

import { Eye, EyeOff, KeyRound, UserRound } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { z } from "zod";
import { LanguageSelect, useHydrated, useLanguage } from "@/components/layout/language";
import { json, request } from "@/lib/caredoc-client";

const outcome = z.object({ confirmation: z.boolean() });
const account = z.object({ email: z.string(), documentId: z.uuid().nullable() });
type Mode = "sign-in" | "sign-up" | "forgot-password" | "reset-password";
const titles = { "sign-in": "Sign in", "sign-up": "Create an account", "forgot-password": "Send reset email", "reset-password": "Reset password" };

export function AuthForm({ mode }: { mode: Mode }) {
  const router = useRouter();
  const search = useSearchParams();
  const interactive = useHydrated();
  const { t } = useLanguage();
  const [visible, setVisible] = useState(false);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const action = titles[mode];
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || !interactive) return;
    const values = Object.fromEntries(new FormData(event.currentTarget));
    setPending(true);
    setError("");
    setNotice("");
    try {
      const result = await request("/api/auth/" + mode, outcome, json(values));
      if (result.confirmation) setNotice("Check your email to continue.");
      else router.replace(mode === "reset-password" ? "/sign-in" : "/account");
    } catch {
      setError("The account request could not be completed. Check your details and try again.");
    } finally { setPending(false); }
  }
  return <main id="main" className="shell page-narrow auth-page">
    <section className="panel auth-panel">
      <KeyRound aria-hidden="true" size={30}/>
      <h1>{t(action)}</h1>
      {search.has("error") && <p role="alert" className="alert">{t("The account request could not be completed. Check your details and try again.")}</p>}
      <form method="post" onSubmit={submit}>
        {mode !== "reset-password" && <label>{t("Email address")}<input name="email" type="email" autoComplete="email" required maxLength={254} dir="ltr" disabled={pending || !interactive}/></label>}
        {mode !== "forgot-password" && <div className="password-field"><label>{t("Password")}<input name="password" type={visible ? "text" : "password"} autoComplete={mode === "sign-in" ? "current-password" : "new-password"} required minLength={mode === "sign-in" ? 1 : 8} maxLength={128} dir="ltr" disabled={pending || !interactive}/></label><button type="button" className="text-button" aria-label={t(visible ? "Hide password" : "Show password")} onClick={() => setVisible(!visible)}>{visible ? <EyeOff size={20}/> : <Eye size={20}/>}</button></div>}
        {error && <p className="alert" role="alert">{t(error)}</p>}
        {notice && <p role="status">{t(notice)}</p>}
        <button type="submit" className="button primary" disabled={pending || !interactive}>{t(pending ? "Please wait…" : action)}</button>
      </form>
      <div className="actions auth-links">
        {mode !== "sign-in" && <Link href="/sign-in">{t("Sign in")}</Link>}
        {mode === "sign-in" && <><Link href="/sign-up">{t("Create an account")}</Link><Link href="/forgot-password">{t("Forgot password?")}</Link></>}
        <Link className="button secondary" href="/upload">{t("Continue as a guest")}</Link>
      </div>
    </section>
  </main>;
}

export function AccountDashboard() {
  const router = useRouter();
  const { t } = useLanguage();
  const [info, setInfo] = useState<z.infer<typeof account> | null>(null);
  const [error, setError] = useState(false);
  const [pending, setPending] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    request("/api/auth/account", account, { signal: controller.signal }).then(setInfo, () => {
      if (!controller.signal.aborted) router.replace("/sign-in");
    });
    return () => controller.abort();
  }, [router]);

  async function change(action: "logout" | "reset") {
    setPending(true);
    setError(false);
    try {
      if (action === "logout") {
        await request("/api/auth/logout", outcome, json({}));
        router.replace("/");
      } else {
        await request("/api/session", z.object({ deleted: z.literal(true) }), { method: "DELETE" });
        setInfo((previous) => previous && { ...previous, documentId: null });
      }
    } catch { setError(true); }
    finally { setPending(false); }
  }
  return <main id="main" className="shell page-narrow auth-page">
    {!info ? <p role="status">{t("Please wait…")}</p> : <section className="panel auth-panel">
      <UserRound aria-hidden="true" size={30}/>
      <h1>{t("Account")}</h1>
      <p dir="ltr" className="account-email">{info.email}</p>
      <div className="actions">{t("Language")} <LanguageSelect /></div>
      {error && <p className="alert" role="alert">{t("CareDoc could not complete the request. Please try again.")}</p>}
      <div className="actions auth-links">
        {info.documentId ? <Link className="button primary" href={`/document/${info.documentId}`}>{t("Open current document")}</Link>
          : <Link className="button primary" href="/upload">{t("Upload a document")}</Link>}
        {info.documentId && <button type="button" className="button secondary" disabled={pending} onClick={() => change("reset")}>{t("Reset session")}</button>}
        <button type="button" className="button secondary" disabled={pending} onClick={() => change("logout")}>{t("Sign out")}</button>
      </div>
    </section>}
  </main>;
}
