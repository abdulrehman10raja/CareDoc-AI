import { Suspense } from "react";
import { Text } from "@/components/layout/language";
import Image from "next/image";
import Link from "next/link";
import { ArrowLeft, ShieldCheck } from "lucide-react";
import { UploadForm } from "@/components/upload/upload-form";

type UploadPageProps = { searchParams: Promise<{ sample?: string }> };

async function UploadSelection({ searchParams }: UploadPageProps) {
  return <UploadForm initialSample={(await searchParams).sample === "1"} />;
}

export default function UploadPage(props: UploadPageProps) {
  return (
    <main id="main" className="shell upload-page">
      <div className="page-heading">
        <Link className="back-link" href="/"><ArrowLeft size={17} /> <Text value="Home" /></Link>
        <h1><Text value="Upload a document" /></h1>
        <p><Text value="Use the fictional Riverside sample or select a PDF allowed by this demo." /></p>
        <Image className="upload-photo" src="/images/handoff.webp" width={720} height={400} alt="" unoptimized />
        <p className="fine-print"><ShieldCheck size={20}/><Text value="Fictional documents only. For demonstration, not medical advice."/></p>
      </div>
      <Suspense fallback={<p role="status">Loading upload options…</p>}><UploadSelection {...props} /></Suspense>
    </main>
  );
}
