import Link from "next/link";
import { HeartPulse } from "lucide-react";

export function SiteHeader() {
  return (
    <header className="site-header">
      <nav className="shell nav-row" aria-label="Main navigation">
        <Link href="/" className="brand"><span className="brand-icon"><HeartPulse size={22} aria-hidden="true" /></span>CareDoc <span>AI</span></Link>
        <div className="nav-links"><Link href="/#how-it-works">How it works</Link><Link href="/upload" className="button secondary">Open workspace</Link></div>
      </nav>
    </header>
  );
}
