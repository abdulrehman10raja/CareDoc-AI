import Image from "next/image";
import Link from "next/link";
import { ArrowUpRight, FileCheck2, FileText, MessagesSquare, Plus, ScanSearch, ShieldCheck, Upload } from "lucide-react";
import { Text } from "@/components/layout/language";

const features = [
  [FileCheck2, "Plain-language summaries", "See medications, follow-ups and precautions in one place."],
  [ScanSearch, "Traceable sources", "Check each detail against the original page of the PDF."],
  [MessagesSquare, "Document Q&A", "Ask follow-up questions in English, Urdu or Roman Urdu."],
] as const;

const steps = [
  ["Upload a PDF", "Use the fictional Riverside discharge summary to try the full process."],
  ["Check the details", "Compare each detail with the original text. Unclear wording is flagged for review."],
  ["Ask a question", "Ask about a medication or follow-up and see the supporting text."],
];

const questions = [
  ["Can I upload my own medical records?", "No. This demo accepts only approved fictional PDFs. Never upload personal health information."],
  ["Which files can I use?", "Choose the Riverside sample or an approved text PDF up to 3 MB and 10 pages. Scans and handwritten notes are not supported."],
  ["Do I need an account?", "You can try the sample as a guest. Reset your session to remove the current document and chat."],
  ["What does “Needs review” mean?", "CareDoc couldn’t verify that detail from the document. Check the original wording with a clinician or pharmacist."],
];

export default function Home() {
  return (
    <main id="main" className="home">
      <section className="hero">
        <Image className="hero-photo" src="/images/notes.webp" alt="" fill preload unoptimized />
        <div className="shell hero-inner">
          <div className="hero-text">
            <h1><Text value="Understand your" /> <em><Text value="discharge notes." /></em></h1>
            <p className="hero-copy"><Text value="Read medication instructions and follow-ups in plain language. Ask questions and see exactly where each answer comes from." /></p>
            <div className="actions">
              <Link href="/upload" className="button primary"><Upload size={19}/><Text value="Upload a PDF" /></Link>
              <Link href="/upload?sample=1" className="button secondary"><FileText size={19}/><Text value="Try the Riverside sample" /></Link>
            </div>
            <p className="fine-print"><ShieldCheck size={17} /><Text value="Fictional documents only. For demonstration, not medical advice." /></p>
          </div>
        </div>
      </section>
      <ul className="shell features">
        {features.map(([Icon, title, copy]) => <li key={title}>
          <span className="feature-icon"><Icon size={27} strokeWidth={1.7}/></span>
          <div><h2><Text value={title} /></h2><p><Text value={copy} /></p></div>
        </li>)}
      </ul>
      <section className="how" id="how-it-works">
        <div className="shell split">
          <div className="consult-photo"><Image src="/images/consultation.webp" alt="" fill unoptimized /></div>
          <div>
            <h2><Text value="How it works" /></h2>
            <ol className="steps">{steps.map(([title, description], index) => (
              <li key={title}>
                <span aria-hidden="true">{index + 1}</span>
                <div><h3><Text value={title}/></h3><p><Text value={description}/></p></div>
              </li>
            ))}</ol>
            <a className="text-button" href="/samples/riverside.pdf" target="_blank" rel="noopener"><Text value="View sample PDF"/><ArrowUpRight size={17}/></a>
          </div>
        </div>
      </section>
      <section id="faq" className="shell split faq">
        <h2><Text value="Frequently asked questions" /></h2>
        <div>{questions.map(([title, copy]) => <details key={title}>
          <summary><Text value={title}/><Plus size={21}/></summary>
          <p><Text value={copy}/></p>
        </details>)}</div>
      </section>
      <footer><div className="shell site-footer">
        <Link href="/" className="brand" dir="ltr">CareDoc <span>AI</span></Link>
        <p><Text value="Fictional documents only. For demonstration, not medical advice."/></p>
      </div></footer>
    </main>
  );
}
