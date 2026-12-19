import { Suspense } from "react";
import { AuthForm } from "@/components/auth/account-ui";

export default function Page() {
  return <Suspense><AuthForm mode="forgot-password" /></Suspense>;
}
