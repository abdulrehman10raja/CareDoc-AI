import { Suspense } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AccountDashboard } from "@/components/auth/account-ui";
import { isAuthCookie } from "@/server/auth/session";

async function AccountGate() {
  if (!(await cookies()).getAll().some(({ name }) => isAuthCookie(name))) redirect("/sign-in");
  // The dashboard receives account data only through the server-validated account route.
  return <AccountDashboard />;
}

export default function AccountPage() {
  return <Suspense><AccountGate /></Suspense>;
}
