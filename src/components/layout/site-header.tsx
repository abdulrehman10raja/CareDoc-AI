import { LanguageSelect, Text } from "./language";
import Link from "next/link";
import { HeartPulse } from "lucide-react";

export function SiteHeader() {
  return (
    <header className="site-header">
      <nav className="shell nav-row" aria-label="Main navigation">
        <Link href="/" className="brand"><span className="brand-icon"><HeartPulse size={22} aria-hidden="true" /></span>CareDoc <span>AI</span></Link>
        <div className="nav-links"><Link href="/#how-it-works"><Text value="How it works" /></Link><Link href="/upload" className="button secondary"><Text value="Open workspace" /></Link><Link className="account-link" href="/account"><Text value="Account" /></Link><LanguageSelect /></div>
      </nav>
    </header>
  );
}
