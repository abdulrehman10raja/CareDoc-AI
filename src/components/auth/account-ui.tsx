"use client";

import Image from "next/image";
import { Eye, EyeOff, KeyRound, UserRound } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { z } from "zod";
import { LanguageSelect, useHydrated, useLanguage } from "@/components/layout/language";
import { json, request, RequestError } from "@/lib/caredoc-client";

const outcome = z.object({ confirmation: z.boolean() });
const account = z.object({ email: z.string(), documentId: z.uuid().nullable() });
type Mode = "sign-in" | "sign-up" | "forgot-password" | "reset-password";
const titles = { "sign-in": "Sign in", "sign-up": "Create an account", "forgot-password": "Send reset email", "reset-password": "Reset password" };

export function AuthForm({ mode }: { mode: Mode }) {
  const [confirmEmail, setConfirmEmail] = useState("");
  const search = useSearchParams();
  const interactive = useHydrated();
  const { t } = useLanguage();
  const [visible, setVisible] = useState(false);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const action = titles[mode];
  const confirmationHint = "Check your inbox and spam folder. Open the newest confirmation link in this browser, then sign in.";
  function report(error: unknown, email: string) {
    const code = error instanceof RequestError ? error.detail.code : "";
    if (code === "EMAIL_UNCONFIRMED") {
      setConfirmEmail(email);
      setError("Confirm your email before signing in. Open the newest link in this browser.");
    } else if (code === "RATE_LIMIT") setError("Too many attempts. Wait before trying again.");
    else if (code === "WEAK_PASSWORD") setError("Choose a stronger password with letters, numbers and symbols.");
    else if (["CONFIG_MISSING", "AUTH_UNAVAILABLE", "NETWORK_ERROR", "INTERNAL_ERROR"].includes(code))
      setError("Account service unavailable. Try again later or continue as a guest.");
    else setError("The account request could not be completed. Check your details and try again.");
  }

  async function resend() {
    setPending(true);
    setError("");
    setNotice("");
    try {
      await request("/api/auth/resend", outcome, json({ email: confirmEmail }));
      setNotice(confirmationHint);
      setConfirmEmail("");
    } catch (error) { report(error, confirmEmail); }
    finally { setPending(false); }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || !interactive) return;
    setConfirmEmail("");
    const values = Object.fromEntries(new FormData(event.currentTarget));
    setPending(true);
    setError("");
    setNotice("");
    try {
      const result = await request("/api/auth/" + mode, outcome, json(values));
      if (result.confirmation) {
        if (mode === "sign-up") setConfirmEmail(String(values.email));
        setNotice(mode === "sign-up" ? confirmationHint : "Check your email to continue.");
      } else {
        // Re-evaluate server cookies after auth instead of reusing a signed-out redirect.
        window.location.replace(mode === "reset-password" ? "/sign-in" : "/account");
      }
    } catch (error) {
      report(error, String(values.email));
    } finally { setPending(false); }
  }
  return <main id="main" className="shell auth-page">
    <div className="auth-visual"><Image src="/images/review.webp" fill alt="" unoptimized /></div>
    <section className="panel auth-panel">
      <KeyRound aria-hidden="true" size={30}/>
      <h1>{t(action)}</h1>
      {search.has("error") && !notice && !error && <p role="alert" className="alert">{t("This link could not be opened. Try signing in or request a new link in this browser.")}</p>}
      <form method="post" onSubmit={submit} onChange={() => { setConfirmEmail(""); setError(""); setNotice(""); }}>
        {mode !== "reset-password" && <label>{t("Email address")}<input name="email" type="email" autoComplete="email" required maxLength={254} dir="ltr" disabled={pending || !interactive}/></label>}
        {mode !== "forgot-password" && <div className="password-field"><label>{t("Password")}<input name="password" type={visible ? "text" : "password"} autoComplete={mode === "sign-in" ? "current-password" : "new-password"} required minLength={mode === "sign-in" ? 1 : 8} maxLength={128} dir="ltr" disabled={pending || !interactive}/></label><button type="button" className="text-button" aria-label={t(visible ? "Hide password" : "Show password")} onClick={() => setVisible(!visible)}>{visible ? <EyeOff size={20}/> : <Eye size={20}/>}</button></div>}
        {error && <p className="alert" role="alert">{t(error)}</p>}
        {notice && <p role="status">{t(notice)}</p>}
        <button type="submit" className="button primary" disabled={pending || !interactive}>{t(pending ? "Please wait…" : action)}</button>
      </form>
      {confirmEmail && <button type="button" className="text-button" disabled={pending} onClick={resend}>{t("Resend confirmation email")}</button>}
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
    request("/api/auth/account", account, { signal: controller.signal }).then(setInfo, (error) => {
      if (controller.signal.aborted) return;
      if (error instanceof RequestError && error.detail.code === "NOT_FOUND") router.replace("/sign-in");
      else setError(true);
    });
    return () => controller.abort();
  }, [router]);

  async function change(action: "logout" | "reset") {
    setPending(true);
    setError(false);
    try {
      if (action === "logout") {
        await request("/api/auth/logout", outcome, json({}));
        window.location.replace("/");
      } else {
        await request("/api/session", z.object({ deleted: z.literal(true) }), { method: "DELETE" });
        setInfo((previous) => previous && { ...previous, documentId: null });
      }
    } catch { setError(true); }
    finally { setPending(false); }
  }
  return <main id="main" className="shell auth-page">
    <div className="auth-visual"><Image src="/images/review.webp" fill alt="" unoptimized /></div>
    {!info && error ? <p role="alert">{t("Account service unavailable. Try again later or continue as a guest.")}</p> : !info ? <p role="status">{t("Please wait…")}</p> : <section className="panel auth-panel">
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
