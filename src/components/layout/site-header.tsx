"use client";

import { useRef, useState } from "react";
import { ChevronDown, Globe2, Menu, UserRound, X } from "lucide-react";
import Link from "next/link";
import { LanguageSelect, Text } from "./language";

export function SiteHeader() {
  const [open, setOpen] = useState(false);
  const menu = useRef<HTMLButtonElement>(null);
  return (
    <header className="site-header">
      <nav className="shell nav-row" aria-label="Main navigation"
        onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}
        onKeyDown={(e) => {
          if (e.key === "Escape" && open) { setOpen(false); menu.current?.focus(); }
        }}>
        <Link href="/" dir="ltr" className="brand" onClick={() => setOpen(false)}>CareDoc <span>AI</span></Link>
        <div className="nav-tools">
          <div className="locale"><Globe2 size={18}/><LanguageSelect/><ChevronDown size={15}/></div>
          <Link className="account-link" href="/account" prefetch={false} onClick={() => setOpen(false)}><UserRound size={18}/><Text value="Account" /></Link>
          <button type="button" className="menu" ref={menu} aria-label="Menu" aria-controls="navigation" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? <X /> : <Menu />}
          </button>
        </div>
        <div id="navigation" className="nav-links" data-open={open} onClick={() => setOpen(false)}>
          <Link href="/"><Text value="Home" /></Link>
          <Link href="/#how-it-works"><Text value="How it works" /></Link>
          <Link href="/#faq"><Text value="FAQs" /></Link>
          <Link href="/upload"><Text value="Open workspace" /></Link>
          <Link className="mobile-account" href="/account" prefetch={false}><UserRound size={18}/><Text value="Account" /></Link>
        </div>
      </nav>
    </header>
  );
}
