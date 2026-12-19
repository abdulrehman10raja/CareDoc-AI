import { Suspense } from "react";
import { Text } from "@/components/layout/language";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { UploadForm } from "@/components/upload/upload-form";

type UploadPageProps = { searchParams: Promise<{ sample?: string }> };

async function UploadSelection({ searchParams }: UploadPageProps) {
  return <UploadForm initialSample={(await searchParams).sample === "1"} />;
}

export default function UploadPage(props: UploadPageProps) {
  return (
    <main id="main" className="shell page-narrow">
      <Link className="back-link" href="/"><ArrowLeft size={17} /> <Text value="Home" /></Link>
      <div className="page-heading"><h1><Text value="Upload a document" /></h1><p><Text value="Use the fictional Riverside sample or select a PDF allowed by this demo." /></p></div>
      <Suspense fallback={<p role="status">Loading upload options…</p>}><UploadSelection {...props} /></Suspense>
    </main>
  );
}
