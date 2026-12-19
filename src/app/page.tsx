import Image from "next/image";
import Link from "next/link";
import { ArrowUpRight, FileText, ShieldCheck, Upload } from "lucide-react";
import { Text } from "@/components/layout/language";
import paperwork from "./paperwork.svg";

const steps = [
  ["Upload a PDF", "Use the fictional Riverside discharge summary to try the full process."],
  ["Check the details", "Compare each detail with the original text. Unclear wording is flagged for review."],
  ["Ask a question", "Ask about a medication or follow-up and see the supporting text."],
];

function Illustration({ step }: { step: number }) {
  return (
    <svg viewBox="0 0 80 70" width="80" height="70" aria-hidden="true" fill="#fffdf5" stroke="#183f34" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      {step === 0 && <g transform="rotate(-9 40 36)">
        <rect x="16" y="10" width="40" height="52" rx="3" fill="#85b19c"/>
        <path d="M23 6h28l12 12v37H23zM51 6v13h12"/>
        <path d="M31 27h21m-21 7h13m-13 7h10"/>
        <circle cx="57" cy="50" r="14" fill="#f5c86d"/><path d="M57 57V43m-6 5 6-6 6 6"/>
      </g>}
      {step === 1 && <g>
        <path d="m44 39 20 20" strokeWidth="10"/><path d="m44 39 20 20" stroke="#82a991" strokeWidth="6"/>
        <circle cx="34" cy="29" r="23" fill="#7da892"/><circle cx="34" cy="29" r="18"/>
        <path d="m25 29 6 7 13-14" strokeWidth="4" stroke="#21594b"/>
        <path d="M60 16l6-6m-4 15 10-1" stroke="#ae582f" strokeWidth="3"/>
      </g>}
      {step === 2 && <g>
        <path d="M42 25h19q10 0 10 10v9q0 11-9 11v9l-12-9H36q-10 0-10-11V34Z" fill="#8bb49e"/>
        <path d="M22 9h22q13 0 13 12v10q0 11-13 11H31L17 53V42q-8-2-8-11V21Q9 9 22 9Z" fill="#f8d07f"/>
        <path d="M22 26h.1m10.9 0h.1m10.9 0h.1" strokeWidth="5"/>
      </g>}
    </svg>
  );
}

export default function Home() {
  return (
    <main id="main">
      <section className="hero shell">
        <div>
          <h1><Text value="Understand your" /> <em><Text value="discharge notes." /></em></h1>
          <p className="hero-copy"><Text value="Read medication instructions and follow-ups in plain language. Ask questions and see exactly where each answer comes from." /></p>
          <div className="actions">
            <Link href="/upload" className="button primary"><Upload size={19}/><Text value="Upload a PDF" /></Link>
            <Link href="/upload?sample=1" className="button secondary"><FileText size={19}/><Text value="Try the Riverside sample" /></Link>
          </div>
          <p className="fine-print"><ShieldCheck size={17} /><Text value="Fictional documents only. For demonstration, not medical advice." /></p>
        </div>
        <Image className="paperwork" src={paperwork} alt="" width={640} height={520} unoptimized preload />
      </section>
      <section className="how" id="how-it-works">
        <div className="shell">
          <h2><Text value="How it works" /></h2>
          <ol className="steps">{steps.map(([title, description], index) => (
            <li key={title}>
              <Illustration step={index}/>
              <div><h3><Text value={title}/></h3><p><Text value={description}/></p></div>
            </li>
          ))}</ol>
        </div>
      </section>
      <footer className="shell site-footer">
        <span>CareDoc AI</span>
        <a className="text-button" href="/samples/riverside.pdf" target="_blank" rel="noopener"><Text value="View sample PDF"/><ArrowUpRight size={16}/></a>
      </footer>
    </main>
  );
}
