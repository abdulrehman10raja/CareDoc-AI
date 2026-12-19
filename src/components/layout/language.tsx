"use client";

import { useEffect, useSyncExternalStore } from "react";
import { Lang } from "@/contracts";
import { languageOptions, textFor } from "@/lib/language";

const storageKey = "caredoc-language";
const changed = "caredoc-language-change";
function read(): Lang {
  try {
    const parsed = Lang.safeParse(localStorage.getItem(storageKey));
    return parsed.success ? parsed.data : "en";
  } catch { return "en"; }
}
let transient: Lang | undefined;
const current = () => transient ?? read();
const server = (): Lang => "en";
function subscribe(listener: () => void) {
  window.addEventListener("storage", listener);
  window.addEventListener(changed, listener);
  return () => {
    window.removeEventListener("storage", listener);
    window.removeEventListener(changed, listener);
  };
}
export function useLanguage() {
  const language = useSyncExternalStore(subscribe, current, server);
  return { language, t: (value: string) => textFor(language, value) };
}
const subscribeHydration = () => () => {};
const hydrated = () => true;
const serverRendered = () => false;
export function useHydrated() {
  return useSyncExternalStore(subscribeHydration, hydrated, serverRendered);
}
export function Text({ value }: { value: string }) {
  return useLanguage().t(value);
}
export function LanguageDirection() {
  const { language } = useLanguage();
  useEffect(() => {
    document.documentElement.lang = language === "roman_ur" ? "ur-Latn" : language;
    document.documentElement.dir = language === "ur" ? "rtl" : "ltr";
  }, [language]);
  return null;
}
export function LanguageSelect({ disabled = false }: { disabled?: boolean }) {
  const { language, t } = useLanguage();
  return <label className="language-select"><span className="sr-only">{t("Language")}</span><select value={language} disabled={disabled} onChange={(event) => {
    const next = Lang.parse(event.target.value);
    try { localStorage.setItem(storageKey, next); transient = undefined; }
    catch { transient = next; }
    window.dispatchEvent(new Event(changed));
  }}>{Object.entries(languageOptions).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>;
}
