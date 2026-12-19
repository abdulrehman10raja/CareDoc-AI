import { Text } from "@/components/layout/language";
import Link from "next/link";
import { ArrowDown, ArrowRight, FileText, MessagesSquare, ShieldCheck, UploadCloud } from "lucide-react";

const steps = [
  { icon: UploadCloud, title: "Upload a PDF", description: "Start with the fictional Riverside sample and see how CareDoc handles a discharge document." },
  { icon: ShieldCheck, title: "Review the evidence", description: "Read plain-language notes, check source excerpts, and see which details need review." },
  { icon: MessagesSquare, title: "Ask a question", description: "Ask about what the document says and follow citations back to the source." },
];

export default function Home() {
  return (
    <main id="main" className="shell">
      <section className="hero">
        <div>
          <p className="eyebrow"><span /> MEDICAL DOCUMENT DEMO</p>
          <h1><Text value="Find the details in your discharge notes." /></h1>
          <p className="hero-copy"><Text value="Review medications and follow-up instructions, see the evidence behind each detail, and ask questions about the document." /></p>
          <div className="actions"><Link href="/upload?sample=1" className="button primary"><Text value="Try the Riverside sample" /> <ArrowRight size={18} /></Link><Link href="/upload" className="button secondary"><Text value="Upload a PDF" /></Link></div>
          <p className="fine-print"><ShieldCheck size={16} /> <Text value="Fictional documents only. For demonstration, not medical advice." /></p>
        </div>
        <div className="hero-visual" aria-label="From source document to evidence and questions">
          <div className="visual-caption"><span /> HOW CAREDOC WORKS</div>
          <div className="flow-card"><div className="flow-icon"><FileText size={22} /></div><div><strong>Discharge document</strong><p>Read the PDF and preserve its sources</p></div></div>
          <div className="flow-arrow"><ArrowDown size={17} /></div>
          <div className="flow-card flow-active"><div className="flow-icon"><ShieldCheck size={22} /></div><div><strong>Source-linked summary</strong><p>Check medications and care instructions</p></div></div>
          <div className="flow-arrow"><ArrowDown size={17} /></div>
          <div className="flow-card"><div className="flow-icon"><MessagesSquare size={22} /></div><div><strong>Document questions</strong><p>Answers cite original evidence</p></div></div>
        </div>
      </section>
      <section className="how" id="how-it-works">
        <h2>From PDF to answers</h2>
        <div className="step-grid">{steps.map(({icon: Icon, title, description}) => <article className="step-card" key={title}><Icon size={24} aria-hidden="true" /><h3>{title}</h3><p>{description}</p></article>)}</div>
      </section>
      <footer className="site-footer">CareDoc AI · Fictional demonstration only</footer>
    </main>
  );
}
