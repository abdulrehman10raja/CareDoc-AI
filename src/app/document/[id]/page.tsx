import { Suspense } from "react";
import { notFound } from "next/navigation";
import { z } from "zod";
import { DocumentWorkspace } from "@/components/dashboard/document-workspace";

type DocumentPageProps = { params: Promise<{ id: string }> };

async function Workspace({ params }: DocumentPageProps) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  return <DocumentWorkspace key={id} id={id} />;
}

export default function DocumentPage(props: DocumentPageProps) {
  return <Suspense fallback={<main id="main" className="shell page-narrow" role="status">Opening your document…</main>}><Workspace {...props} /></Suspense>;
}
